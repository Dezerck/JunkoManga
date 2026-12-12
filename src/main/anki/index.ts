import { readFileSync } from 'node:fs'
import { db, now } from '../db'
import { getSettings } from '../settings'
import { NOTE_FIELDS } from '../../shared/settings'
import { buildNote, renderTemplate, templates, type BuiltNote, type ExportItem, type NoteFields } from './notes'
import { writeApkg } from './apkg'

// AnkiConnect ------------------------------------------------------------------------------

function ankiUrl(): string {
  const u = new URL(getSettings().ankiUrl)
  // Never talk to AnkiConnect anywhere but this machine.
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error('AnkiConnect URL must point to this computer (127.0.0.1 or localhost).')
  return u.toString()
}

export async function invoke<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(ankiUrl(), { method: 'POST', body: JSON.stringify({ action, version: 6, params }), signal: AbortSignal.timeout(30000) })
  } catch (e) {
    if ((e as Error).message.includes('must point')) throw e
    throw new Error('Could not reach AnkiConnect. Make sure Anki is open and the AnkiConnect add-on (code 2055492159) is installed, then try again.')
  }
  const json = (await res.json()) as { result: T; error: string | null }
  if (json.error) throw new Error(`AnkiConnect: ${json.error}`)
  return json.result
}

export async function ankiStatus(): Promise<{ ok: boolean; version?: number; decks?: string[]; models?: string[]; error?: string }> {
  try {
    const version = await invoke<number>('version')
    const [decks, models] = await Promise.all([invoke<string[]>('deckNames'), invoke<string[]>('modelNames')])
    return { ok: true, version, decks, models }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export const modelFields = (model: string): Promise<string[]> => invoke<string[]>('modelFieldNames', { modelName: model })

/** Creates the JunkoManga note type if missing, or pushes the current templates/CSS to it. */
export async function ensureModel(pushTemplates = false): Promise<void> {
  const s = getSettings()
  const t = templates()
  const models = await invoke<string[]>('modelNames')
  if (!models.includes(s.ankiNoteType)) {
    if (s.ankiNoteType !== 'JunkoManga Sentence Mining' && Object.keys(s.ankiFieldMap).length)
      throw new Error(`Note type "${s.ankiNoteType}" does not exist in Anki.`)
    await invoke('createModel', {
      modelName: s.ankiNoteType,
      inOrderFields: [...NOTE_FIELDS],
      css: t.css,
      isCloze: false,
      cardTemplates: [{ Name: 'Card 1', Front: t.front, Back: t.back }]
    })
  } else if (pushTemplates && s.ankiNoteType === 'JunkoManga Sentence Mining') {
    await invoke('updateModelTemplates', { model: { name: s.ankiNoteType, templates: { 'Card 1': { Front: t.front, Back: t.back } } } })
    await invoke('updateModelStyling', { model: { name: s.ankiNoteType, css: t.css } })
  }
}

/** App fields -> Anki fields. Identity for the JunkoManga note type; user mapping for other note types. */
function mapFields(fields: NoteFields): Record<string, string> {
  const s = getSettings()
  if (s.ankiNoteType === 'JunkoManga Sentence Mining') return { ...fields }
  const out: Record<string, string> = {}
  for (const [app, anki] of Object.entries(s.ankiFieldMap)) if (anki && app in fields) out[anki] = (out[anki] ? out[anki] + '<br>' : '') + fields[app as keyof NoteFields]
  if (!Object.keys(out).length) throw new Error('Map at least one field in Settings > Anki before exporting to an existing note type.')
  return out
}

function record(item: ExportItem, method: string, noteId: number | null, deck: string, ok: boolean, error: string | null): void {
  db.prepare('INSERT INTO anki_exports(kind, item_id, method, note_id, deck, exported_at, ok, error) VALUES(?,?,?,?,?,?,?,?)').run(item.kind, item.id, method, noteId, deck, now(), ok ? 1 : 0, error)
  if (ok) {
    const table = item.kind === 'sentence' ? 'sentences' : 'vocab_entries'
    db.prepare(`UPDATE ${table} SET anki_note_id = coalesce(?, anki_note_id), anki_exported_at = ? WHERE id = ?`).run(noteId, now(), item.id)
  }
}

export interface ExportResult {
  item: ExportItem
  status: 'added' | 'updated' | 'duplicate' | 'error'
  noteId?: number
  error?: string
}

export async function exportAnkiConnect(items: ExportItem[], opts: { deck?: string; allowDuplicates?: boolean } = {}): Promise<ExportResult[]> {
  const s = getSettings()
  const deck = opts.deck || s.ankiDeck
  await invoke('version')
  await ensureModel()
  await invoke('createDeck', { deck })
  const results: ExportResult[] = []
  for (const item of items) {
    try {
      const n = await buildNote(item, (m) => m.filename)
      if (n.media) await invoke('storeMediaFile', { filename: n.media.filename, data: readFileSync(n.media.path).toString('base64') })
      const fields = mapFields(n.fields)
      if (n.existingNoteId) {
        const info = await invoke<{ noteId?: number }[]>('notesInfo', { notes: [n.existingNoteId] })
        if (info[0]?.noteId) {
          await invoke('updateNoteFields', { note: { id: n.existingNoteId, fields } })
          record(item, 'ankiconnect', n.existingNoteId, deck, true, null)
          results.push({ item, status: 'updated', noteId: n.existingNoteId })
          continue
        }
      }
      const noteId = await invoke<number>('addNote', {
        note: { deckName: deck, modelName: s.ankiNoteType, fields, tags: n.tags, options: { allowDuplicate: !!opts.allowDuplicates, duplicateScope: 'deck' } }
      })
      record(item, 'ankiconnect', noteId, deck, true, null)
      results.push({ item, status: 'added', noteId })
    } catch (e) {
      const msg = (e as Error).message
      const dup = /duplicate/i.test(msg)
      record(item, 'ankiconnect', null, deck, false, msg)
      results.push({ item, status: dup ? 'duplicate' : 'error', error: dup ? 'Already in this deck (duplicate first field).' : msg })
    }
  }
  return results
}

export async function exportApkg(items: ExportItem[], file: string, deck?: string): Promise<{ notes: number; media: number; skipped: string[] }> {
  const s = getSettings()
  const t = templates()
  const built: BuiltNote[] = []
  const skipped: string[] = []
  for (const item of items) {
    try {
      built.push(await buildNote(item, (m) => m.filename))
    } catch (e) {
      skipped.push(`${item.kind} ${item.id}: ${(e as Error).message}`)
    }
  }
  if (!built.length) throw new Error('Nothing to export.')
  // If Anki is running and already has our note type, reuse its id so importing maps onto it.
  const known = await invoke<Record<string, number>>('modelNamesAndIds').catch(() => ({}) as Record<string, number>)
  const res = writeApkg(
    {
      modelId: known['JunkoManga Sentence Mining'],
      deckName: deck || s.ankiDeck,
      modelName: 'JunkoManga Sentence Mining',
      fieldNames: [...NOTE_FIELDS],
      front: t.front,
      back: t.back,
      css: t.css,
      notes: built.map((n) => ({ guidSeed: `junkomanga:${n.item.kind}:${n.item.id}`, fields: NOTE_FIELDS.map((f) => n.fields[f]), tags: n.tags })),
      media: built.flatMap((n) => (n.media ? [n.media] : []))
    },
    file
  )
  for (const n of built) record(n.item, 'apkg', null, deck || s.ankiDeck, true, null)
  return { ...res, skipped }
}

/** Card preview rendered with the same templates, images served from the app. */
export async function preview(item: ExportItem): Promise<{ front: string; back: string; css: string }> {
  const n = await buildNote(item, (_m, rel) => `junko://media/${rel}`)
  const t = templates()
  const front = renderTemplate(t.front, n.fields)
  return { front, back: renderTemplate(t.back, n.fields, front), css: t.css }
}
