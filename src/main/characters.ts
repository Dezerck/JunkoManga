import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { extname, join } from 'node:path'
import { db, mediaDir, now } from './db'
import { listVolumes, getVolume } from './library'
import { pageCropImage, spreadCropImage } from './images'
import { spreadBox } from './ocr'
import { visibleCharacters, type CharacterFact, type CharacterRow, type CharacterView, type ReadingPos } from '../shared/characters'
import type { SpreadSource } from '../shared/spread'
import type { Rect } from '../shared/types'

export type PortraitSource = { pageId: number; rect: Rect; spread?: SpreadSource | null } | { file: string }

export interface CharacterInput {
  id?: number
  at: ReadingPos // the page the editor was opened on: new details become visible from here
  firstSeen: ReadingPos
  name: string
  reading: string
  romaji: string
  note: string
  aliases: { id?: number; text: string; reading: string }[]
  portrait?: PortraitSource | null
}

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]*$/u

/** The series' volumes in reading order (the same order as the library), with their labels. */
function seriesOf(volumeId: number): { seriesId: number; order: Map<number, number>; volumes: { id: number; label: string }[] } {
  const seriesId = getVolume(volumeId).seriesId
  const vols = listVolumes(seriesId)
  return {
    seriesId,
    order: new Map(vols.map((v, i) => [v.id, i])),
    volumes: vols.map((v) => ({ id: v.id, label: v.number != null ? `Vol. ${v.number}` : v.title }))
  }
}

function load(seriesId: number): { chars: CharacterRow[]; facts: CharacterFact[] } {
  const chars = db.prepare('SELECT id, volume_id AS volumeId, page_idx AS pageIdx FROM characters WHERE series_id = ? ORDER BY id').all(seriesId) as CharacterRow[]
  const facts = db
    .prepare(`SELECT f.id, f.character_id AS characterId, f.kind, f.value, f.reading, f.romaji, f.volume_id AS volumeId, f.page_idx AS pageIdx
      FROM character_facts f JOIN characters c ON c.id = f.character_id WHERE c.series_id = ? ORDER BY f.id`)
    .all(seriesId) as CharacterFact[]
  return { chars, facts }
}

/** Characters as known at a page of a volume: only what has appeared by then, in this series. */
export function charactersAt(at: ReadingPos): { characters: CharacterView[]; volumes: { id: number; label: string }[] } {
  const s = seriesOf(Number(at.volumeId))
  const { chars, facts } = load(s.seriesId)
  return { characters: visibleCharacters(chars, facts, s.order, { volumeId: Number(at.volumeId), pageIdx: Number(at.pageIdx) }), volumes: s.volumes }
}

const clean = (v: unknown, max: number): string => String(v ?? '').trim().slice(0, max)

export async function saveCharacter(input: CharacterInput): Promise<number> {
  const at = { volumeId: Number(input.at.volumeId), pageIdx: Number(input.at.pageIdx) }
  const first = { volumeId: Number(input.firstSeen.volumeId), pageIdx: Math.max(0, Math.round(Number(input.firstSeen.pageIdx))) }
  const s = seriesOf(at.volumeId)
  const name = clean(input.name, 100)
  const reading = clean(input.reading, 100)
  if (!name) throw new Error('Enter the character’s name.')
  if (!KANA.test(reading)) throw new Error('Write the reading in kana.')
  if (!s.order.has(first.volumeId)) throw new Error('“First seen” must be a volume of this series.')
  if (s.order.get(first.volumeId)! > s.order.get(at.volumeId)! || (first.volumeId === at.volumeId && first.pageIdx > at.pageIdx))
    throw new Error('“First seen” can’t be after the page you are on.')
  const aliases = (input.aliases ?? []).map((a) => ({ id: a.id ? Number(a.id) : undefined, text: clean(a.text, 100), reading: clean(a.reading, 100) })).filter((a) => a.text)
  if (aliases.some((a) => !KANA.test(a.reading))) throw new Error('Write each spelling’s reading in kana.')
  const romaji = clean(input.romaji, 100)
  const note = clean(input.note, 1000)
  // Copy the portrait first, so a failed crop or copy leaves the database unchanged.
  const portrait = input.portrait ? await storePortrait(input.portrait) : null

  return db.transaction(() => {
    const t = now()
    const add = db.prepare('INSERT INTO character_facts(character_id, kind, value, reading, romaji, volume_id, page_idx, created_at) VALUES (?,?,?,?,?,?,?,?)')
    if (!input.id) {
      // A new character's details all appear with it, so they follow a corrected first appearance.
      const id = Number(db.prepare('INSERT INTO characters(series_id, volume_id, page_idx, created_at) VALUES (?,?,?,?)').run(s.seriesId, first.volumeId, first.pageIdx, t).lastInsertRowid)
      add.run(id, 'name', name, reading, romaji, null, null, t)
      if (note) add.run(id, 'note', note, '', '', null, null, t)
      for (const a of aliases) add.run(id, 'alias', a.text, a.reading, '', null, null, t)
      if (portrait) add.run(id, 'portrait', portrait, '', '', null, null, t)
      return id
    }
    const id = Number(input.id)
    const owner = db.prepare('SELECT series_id FROM characters WHERE id = ?').pluck().get(id)
    if (owner !== s.seriesId) throw new Error('This character belongs to another series.')
    // Edits change what is visible on this page; details from later pages are left alone.
    const view = charactersAt(at).characters.find((c) => c.id === id)
    if (!view) throw new Error('This character hasn’t appeared yet at this page.')
    db.prepare('UPDATE characters SET volume_id = ?, page_idx = ? WHERE id = ?').run(first.volumeId, first.pageIdx, id)
    db.prepare('UPDATE character_facts SET value = ?, reading = ?, romaji = ? WHERE id = ?').run(name, reading, romaji, view.nameFactId)
    if (view.noteFactId) db.prepare('UPDATE character_facts SET value = ? WHERE id = ?').run(note, view.noteFactId)
    else if (note) add.run(id, 'note', note, '', '', at.volumeId, at.pageIdx, t)
    const kept = new Set(aliases.map((a) => a.id).filter(Boolean))
    for (const a of view.aliases) if (!kept.has(a.id)) db.prepare('DELETE FROM character_facts WHERE id = ? AND kind = ?').run(a.id, 'alias')
    for (const a of aliases) {
      if (a.id && view.aliases.some((v) => v.id === a.id)) db.prepare('UPDATE character_facts SET value = ?, reading = ? WHERE id = ?').run(a.text, a.reading, a.id)
      else add.run(id, 'alias', a.text, a.reading, '', at.volumeId, at.pageIdx, t)
    }
    if (portrait) add.run(id, 'portrait', portrait, '', '', at.volumeId, at.pageIdx, t)
    return id
  })()
}

/** A new portrait from this page on. Earlier pages keep showing the previous one. */
export async function addPortrait(characterId: number, at: ReadingPos, source: PortraitSource): Promise<void> {
  const view = charactersAt(at).characters.find((c) => c.id === Number(characterId))
  if (!view) throw new Error('This character hasn’t appeared yet at this page.')
  const rel = await storePortrait(source)
  db.prepare('INSERT INTO character_facts(character_id, kind, value, volume_id, page_idx, created_at) VALUES (?,?,?,?,?,?)')
    .run(view.id, 'portrait', rel, Number(at.volumeId), Number(at.pageIdx), now())
}

/** Saves a managed copy under media/characters. The page files and earlier portraits are never changed. */
async function storePortrait(src: PortraitSource): Promise<string> {
  await mkdir(join(mediaDir, 'characters'), { recursive: true })
  if ('file' in src) {
    const ext = extname(String(src.file)).toLowerCase()
    if (!IMAGE_EXT.has(ext)) throw new Error('Choose a JPEG, PNG or WebP image.')
    if ((await stat(src.file)).size > 20 * 1024 * 1024) throw new Error('That image is larger than 20 MB.')
    const rel = `characters/${randomUUID()}${ext}`
    await copyFile(src.file, join(mediaDir, rel))
    return rel
  }
  const r = src.rect
  const inside = r.x >= -0.001 && r.y >= -0.001 && r.x + r.w <= 1.001 && r.y + r.h <= 1.001
  const sb = !inside && src.spread?.pages?.length === 2 ? spreadBox(Number(src.pageId), r, src.spread) : null
  let img = sb ? await spreadCropImage(src.spread!, sb.layout) : await pageCropImage(Number(src.pageId), r)
  if (img.getSize().width > 480) img = img.resize({ width: 480, quality: 'best' })
  const rel = `characters/${randomUUID()}.png`
  await writeFile(join(mediaDir, rel), img.toPNG())
  return rel
}

/** A chosen file shown before it is copied, so nothing is stored until the portrait is confirmed. */
export async function previewImage(file: string): Promise<string> {
  const ext = extname(String(file)).toLowerCase()
  if (!IMAGE_EXT.has(ext)) throw new Error('Choose a JPEG, PNG or WebP image.')
  if ((await stat(file)).size > 20 * 1024 * 1024) throw new Error('That image is larger than 20 MB.')
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
  return `data:${mime};base64,${(await readFile(file)).toString('base64')}`
}
