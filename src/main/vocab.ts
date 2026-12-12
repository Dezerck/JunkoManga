import { writeFile } from 'node:fs/promises'
import { unlinkSync, existsSync } from 'node:fs'
import { db, now } from './db'
import { mediaPath } from './images'
import type { LearningStatus, Rect, SavedSentence, VocabBook, VocabEntry } from '../shared/types'

// Books -----------------------------------------------------------------------------------

export function listBooks(): VocabBook[] {
  return db.prepare('SELECT b.id, b.name, (SELECT count(*) FROM vocab_memberships m WHERE m.book_id = b.id) AS count FROM vocab_books b ORDER BY b.name').all() as VocabBook[]
}
export function createBook(name: string): number {
  if (!name.trim()) throw new Error('Book name cannot be empty')
  if (db.prepare('SELECT 1 FROM vocab_books WHERE lower(name) = lower(?)').get(name.trim())) throw new Error(`A book named "${name.trim()}" already exists`)
  return Number(db.prepare('INSERT INTO vocab_books(name, created_at) VALUES(?, ?)').run(name.trim(), now()).lastInsertRowid)
}
export function renameBook(id: number, name: string): void {
  if (!name.trim()) throw new Error('Book name cannot be empty')
  db.prepare('UPDATE vocab_books SET name = ? WHERE id = ?').run(name.trim(), id)
}
/** Deletes the book; words stay in the library (and in other books). */
export function deleteBook(id: number): void {
  db.prepare('DELETE FROM vocab_books WHERE id = ?').run(id)
}

// Entries ---------------------------------------------------------------------------------

const toVocab = (r: Record<string, unknown>): VocabEntry => ({
  id: r.id as number,
  word: r.word as string,
  dictForm: r.dict_form as string,
  reading: r.reading as string,
  furigana: r.furigana as string,
  definitions: r.definitions as string,
  pos: r.pos as string,
  notes: r.notes as string,
  context: r.context as string,
  pageId: r.page_id as number | null,
  regionId: r.region_id as number | null,
  seriesTitle: r.series_title as string,
  volumeNumber: r.volume_number as number | null,
  pageNumber: r.page_number as number | null,
  image: r.image as string | null,
  tags: JSON.parse(r.tags as string),
  status: r.status as LearningStatus,
  ankiNoteId: r.anki_note_id as number | null,
  ankiExportedAt: r.anki_exported_at as number | null,
  createdAt: r.created_at as number,
  bookIds: r.book_ids ? String(r.book_ids).split(',').map(Number) : []
})

const vocabSelect = `SELECT e.*, (SELECT group_concat(book_id) FROM vocab_memberships m WHERE m.entry_id = e.id) AS book_ids FROM vocab_entries e`

export interface VocabQuery {
  bookId?: number
  search?: string
  status?: LearningStatus
  sort?: 'date' | 'reading' | 'status' | 'frequency'
}

export function listVocab(q: VocabQuery = {}): VocabEntry[] {
  const where: string[] = []
  const args: unknown[] = []
  if (q.bookId) (where.push('e.id IN (SELECT entry_id FROM vocab_memberships WHERE book_id = ?)'), args.push(q.bookId))
  if (q.status) (where.push('e.status = ?'), args.push(q.status))
  if (q.search) {
    where.push('(e.word LIKE ? OR e.dict_form LIKE ? OR e.reading LIKE ? OR e.definitions LIKE ? OR e.tags LIKE ? OR e.notes LIKE ?)')
    const s = `%${q.search}%`
    args.push(s, s, s, s, s, s)
  }
  const order =
    q.sort === 'reading'
      ? 'e.reading'
      : q.sort === 'status'
        ? "CASE e.status WHEN 'new' THEN 0 WHEN 'learning' THEN 1 WHEN 'familiar' THEN 2 ELSE 3 END, e.created_at DESC"
        : q.sort === 'frequency'
          ? '(SELECT count(*) FROM ocr_regions r WHERE coalesce(r.corrected_text, r.text) LIKE \'%\' || e.dict_form || \'%\') DESC'
          : 'e.created_at DESC'
  return (db.prepare(`${vocabSelect} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order}`).all(...args) as Record<string, unknown>[]).map(toVocab)
}

export function getVocab(id: number): VocabEntry {
  const r = db.prepare(`${vocabSelect} WHERE e.id = ?`).get(id) as Record<string, unknown> | undefined
  if (!r) throw new Error('Vocabulary entry not found')
  return toVocab(r)
}

export function findDuplicateVocab(dictForm: string, reading: string): VocabEntry | null {
  const r = db.prepare(`${vocabSelect} WHERE e.dict_form = ? AND e.reading = ?`).get(dictForm, reading) as Record<string, unknown> | undefined
  return r ? toVocab(r) : null
}

export type VocabInput = Omit<VocabEntry, 'id' | 'createdAt' | 'ankiNoteId' | 'ankiExportedAt' | 'bookIds'> & { bookIds: number[] }

export function addVocab(v: VocabInput): number {
  if (!v.word.trim() || !v.dictForm.trim()) throw new Error('A word and its dictionary form are required')
  const t = now()
  return db.transaction(() => {
    const r = db
      .prepare(
        `INSERT INTO vocab_entries(word, dict_form, reading, furigana, definitions, pos, notes, context, page_id, region_id, series_title,
          volume_number, page_number, image, tags, status, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(v.word, v.dictForm, v.reading, v.furigana, v.definitions, v.pos, v.notes, v.context, v.pageId, v.regionId, v.seriesTitle, v.volumeNumber, v.pageNumber, v.image, JSON.stringify(v.tags), v.status, t, t)
    const id = Number(r.lastInsertRowid)
    for (const b of v.bookIds) db.prepare('INSERT OR IGNORE INTO vocab_memberships VALUES(?, ?)').run(b, id)
    return id
  })()
}

export function updateVocab(id: number, patch: Partial<VocabInput>): VocabEntry {
  const cols: Record<string, string> = {
    word: 'word', dictForm: 'dict_form', reading: 'reading', furigana: 'furigana', definitions: 'definitions', pos: 'pos',
    notes: 'notes', context: 'context', image: 'image', status: 'status', tags: 'tags'
  }
  db.transaction(() => {
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'bookIds') {
        db.prepare('DELETE FROM vocab_memberships WHERE entry_id = ?').run(id)
        for (const b of v as number[]) db.prepare('INSERT OR IGNORE INTO vocab_memberships VALUES(?, ?)').run(b, id)
      } else if (cols[k]) db.prepare(`UPDATE vocab_entries SET ${cols[k]} = ?, updated_at = ? WHERE id = ?`).run(k === 'tags' ? JSON.stringify(v) : v, now(), id)
    }
  })()
  return getVocab(id)
}

export function setMembership(entryIds: number[], bookId: number, member: boolean): void {
  const stmt = member ? db.prepare('INSERT OR IGNORE INTO vocab_memberships VALUES(?, ?)') : db.prepare('DELETE FROM vocab_memberships WHERE book_id = ? AND entry_id = ?')
  db.transaction(() => entryIds.forEach((e) => stmt.run(bookId, e)))()
}

export function setStatus(entryIds: number[], status: LearningStatus): void {
  const stmt = db.prepare('UPDATE vocab_entries SET status = ?, updated_at = ? WHERE id = ?')
  db.transaction(() => entryIds.forEach((e) => stmt.run(status, now(), e)))()
}

function removeImage(rel: string | null): void {
  if (!rel) return
  const still = db.prepare('SELECT 1 FROM vocab_entries WHERE image = ? UNION SELECT 1 FROM sentences WHERE image = ?').get(rel, rel)
  if (!still) {
    const p = mediaPath(rel)
    if (existsSync(p)) unlinkSync(p)
  }
}

export function deleteVocab(ids: number[]): void {
  for (const id of ids) {
    const img = (db.prepare('SELECT image FROM vocab_entries WHERE id = ?').get(id) as { image: string | null } | undefined)?.image ?? null
    db.prepare('DELETE FROM vocab_entries WHERE id = ?').run(id)
    removeImage(img)
  }
}

/** Dictionary forms of every saved word, for highlighting in the reader. */
export function savedForms(): string[] {
  return (db.prepare('SELECT DISTINCT dict_form FROM vocab_entries').all() as { dict_form: string }[]).map((r) => r.dict_form)
}

// Sentences -------------------------------------------------------------------------------

const toSentence = (r: Record<string, unknown>): SavedSentence => ({
  id: r.id as number,
  text: r.text as string,
  ocrText: r.ocr_text as string,
  targetWord: r.target_word as string,
  dictForm: r.dict_form as string,
  reading: r.reading as string,
  furigana: r.furigana as string,
  definition: r.definition as string,
  translation: r.translation as string,
  breakdown: r.breakdown as string,
  grammarNotes: r.grammar_notes as string,
  notes: r.notes as string,
  pageId: r.page_id as number | null,
  regionId: r.region_id as number | null,
  seriesTitle: r.series_title as string,
  volumeNumber: r.volume_number as number | null,
  pageNumber: r.page_number as number | null,
  crop: r.crop ? (JSON.parse(r.crop as string) as Rect) : null,
  image: r.image as string | null,
  tags: JSON.parse(r.tags as string),
  ankiNoteId: r.anki_note_id as number | null,
  ankiExportedAt: r.anki_exported_at as number | null,
  createdAt: r.created_at as number
})

export function listSentences(q: { search?: string; tag?: string; series?: string } = {}): SavedSentence[] {
  const where: string[] = []
  const args: unknown[] = []
  if (q.search) {
    const s = `%${q.search}%`
    where.push('(text LIKE ? OR target_word LIKE ? OR translation LIKE ? OR notes LIKE ? OR definition LIKE ?)')
    args.push(s, s, s, s, s)
  }
  if (q.tag) (where.push('tags LIKE ?'), args.push(`%"${q.tag}"%`))
  if (q.series) (where.push('series_title = ?'), args.push(q.series))
  return (db.prepare(`SELECT * FROM sentences ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC`).all(...args) as Record<string, unknown>[]).map(toSentence)
}

export function getSentence(id: number): SavedSentence {
  const r = db.prepare('SELECT * FROM sentences WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!r) throw new Error('Sentence not found')
  return toSentence(r)
}

export type SentenceInput = Omit<SavedSentence, 'id' | 'createdAt' | 'ankiNoteId' | 'ankiExportedAt'>

const SENT_COLS: Record<string, string> = {
  text: 'text', ocrText: 'ocr_text', targetWord: 'target_word', dictForm: 'dict_form', reading: 'reading', furigana: 'furigana',
  definition: 'definition', translation: 'translation', breakdown: 'breakdown', grammarNotes: 'grammar_notes', notes: 'notes',
  pageId: 'page_id', regionId: 'region_id', seriesTitle: 'series_title', volumeNumber: 'volume_number', pageNumber: 'page_number',
  crop: 'crop', image: 'image', tags: 'tags'
}
const encode = (k: string, v: unknown): unknown => (k === 'tags' || k === 'crop' ? (v == null ? null : JSON.stringify(v)) : v)

export function addSentence(s: SentenceInput): number {
  if (!s.text.trim()) throw new Error('Sentence text is empty')
  const keys = Object.keys(SENT_COLS)
  const t = now()
  return Number(
    db
      .prepare(`INSERT INTO sentences(${keys.map((k) => SENT_COLS[k]).join(',')}, created_at, updated_at) VALUES(${keys.map(() => '?').join(',')}, ?, ?)`)
      .run(...keys.map((k) => encode(k, (s as unknown as Record<string, unknown>)[k] ?? (k === 'tags' ? [] : null))), t, t).lastInsertRowid
  )
}

export function updateSentence(id: number, patch: Partial<SentenceInput>): SavedSentence {
  const old = getSentence(id)
  db.transaction(() => {
    for (const [k, v] of Object.entries(patch)) if (SENT_COLS[k]) db.prepare(`UPDATE sentences SET ${SENT_COLS[k]} = ?, updated_at = ? WHERE id = ?`).run(encode(k, v), now(), id)
  })()
  if (patch.image !== undefined && patch.image !== old.image) removeImage(old.image)
  return getSentence(id)
}

export function deleteSentences(ids: number[]): void {
  for (const id of ids) {
    const img = (db.prepare('SELECT image FROM sentences WHERE id = ?').get(id) as { image: string | null } | undefined)?.image ?? null
    db.prepare('DELETE FROM sentences WHERE id = ?').run(id)
    removeImage(img)
  }
}

// Export ----------------------------------------------------------------------------------

const csvCell = (v: unknown): string => {
  const s = Array.isArray(v) ? v.join(' ') : v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export async function exportVocab(ids: number[], file: string, format: 'csv' | 'json'): Promise<number> {
  const rows = ids.length ? ids.map(getVocab) : listVocab()
  if (format === 'json') await writeFile(file, JSON.stringify(rows, null, 2), 'utf8')
  else {
    const cols: (keyof VocabEntry)[] = ['word', 'dictForm', 'reading', 'definitions', 'pos', 'context', 'notes', 'seriesTitle', 'volumeNumber', 'pageNumber', 'tags', 'status', 'createdAt']
    // BOM so Excel opens Japanese text as UTF-8.
    await writeFile(file, '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n'), 'utf8')
  }
  return rows.length
}

export async function exportSentences(ids: number[], file: string, format: 'csv' | 'json'): Promise<number> {
  const rows = ids.length ? ids.map(getSentence) : listSentences()
  if (format === 'json') await writeFile(file, JSON.stringify(rows, null, 2), 'utf8')
  else {
    const cols: (keyof SavedSentence)[] = ['text', 'targetWord', 'dictForm', 'reading', 'definition', 'translation', 'grammarNotes', 'notes', 'seriesTitle', 'volumeNumber', 'pageNumber', 'tags', 'createdAt']
    await writeFile(file, '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n'), 'utf8')
  }
  return rows.length
}
