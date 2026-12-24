import { readdir, stat, readFile, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { imageSize } from 'image-size'
import AdmZip from 'adm-zip'
import { db, now, mediaDir } from './db'
import { SeriesMatcher, seriesKey } from './seriesMatching'
import { ARCHIVE_EXT, IMAGE_EXT, coverCandidates, naturalCompare, parseVolumeName, sortPages } from './naming'
import type { Bookmark, ImportPlan, ImportVolumePlan, Language, Page, Series, Volume } from '../shared/types'

type Dims = Map<string, { w: number; h: number }>
// Last scan kept in main so commit doesn't need large file lists back from the renderer.
const scanned = new Map<string, { plan: ImportVolumePlan; dims: Dims }>()

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const k = i++
        out[k] = await fn(items[k])
      }
    })
  )
  return out
}

const sha1 = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex')

async function planFolder(folder: string, files: string[], seriesHint: string): Promise<{ plan: ImportVolumePlan; dims: Dims }> {
  const dims: Dims = new Map()
  const invalid: string[] = []
  const sizes = new Map<string, number>()
  await mapLimit(files, 16, async (f) => {
    try {
      const buf = await readFile(join(folder, f))
      const s = imageSize(buf)
      if (!s.width || !s.height) throw new Error('no size')
      dims.set(f, { w: s.width, h: s.height })
      sizes.set(f, buf.length)
    } catch {
      invalid.push(f)
    }
  })
  const valid = sortPages(files.filter((f) => dims.has(f)))
  return { plan: await finishPlan(folder, 'folder', valid, invalid, seriesHint, (f) => readFile(join(folder, f)), sizes), dims }
}

async function planArchive(file: string, seriesHint: string): Promise<{ plan: ImportVolumePlan; dims: Dims }> {
  const zip = new AdmZip(file)
  const dims: Dims = new Map()
  const invalid: string[] = []
  const sizes = new Map<string, number>()
  const entries = zip.getEntries().filter((e) => !e.isDirectory && IMAGE_EXT.test(e.entryName))
  for (const e of entries) {
    try {
      const s = imageSize(e.getData())
      if (!s.width || !s.height) throw new Error('no size')
      dims.set(e.entryName, { w: s.width, h: s.height })
      sizes.set(e.entryName, e.header.size)
    } catch {
      invalid.push(e.entryName)
    }
  }
  const valid = sortPages([...dims.keys()])
  return {
    plan: await finishPlan(file, 'archive', valid, invalid, seriesHint, async (f) => zip.getEntry(f)!.getData(), sizes),
    dims
  }
}

async function finishPlan(
  path: string,
  sourceType: 'folder' | 'archive',
  files: string[],
  invalidFiles: string[],
  seriesHint: string,
  read: (f: string) => Promise<Uint8Array>,
  sizes: Map<string, number>
): Promise<ImportVolumePlan> {
  const name = basename(path)
  const parsed = parseVolumeName(name)
  const candidates = coverCandidates(files)
  const coverFile = candidates[0] ?? files[0] ?? null
  // Duplicate cover: the cover file has the same bytes as a regular page (common in scans).
  let duplicateCoverOf: string | null = null
  if (candidates.length && coverFile) {
    const size = sizes.get(coverFile)
    const same = files.filter((f) => f !== coverFile && sizes.get(f) === size)
    if (same.length) {
      const h = sha1(await read(coverFile))
      for (const f of same) if (sha1(await read(f)) === h) duplicateCoverOf = f
    }
  }
  const seriesTitle = parsed.series || parseVolumeName(seriesHint).series || seriesHint || name
  const existing = db.prepare('SELECT id FROM volumes WHERE folder_path = ?').get(path) as { id: number } | undefined
  return {
    folderPath: path,
    sourceType,
    title: name.replace(ARCHIVE_EXT, ''),
    number: parsed.number,
    author: parsed.author,
    seriesTitle,
    files,
    coverFile,
    coverCandidates: candidates,
    duplicateCoverOf,
    invalidFiles,
    existingVolumeId: existing?.id ?? null,
    duplicateOf: null,
    language: null
  }
}

/** Recursively scans a folder (or one archive) and returns an import plan without touching the database. */
export async function scan(root: string): Promise<ImportPlan> {
  const titles = db.prepare('SELECT title FROM series ORDER BY title').pluck().all() as string[]
  const matcher = new SeriesMatcher()
  for (const title of titles) matcher.remember(title)
  const volumes = db.prepare('SELECT s.title, v.folder_path FROM volumes v JOIN series s ON s.id = v.series_id').all() as { title: string; folder_path: string }[]
  for (const v of volumes) matcher.remember(v.title, v.folder_path)
  const plan: ImportPlan = { root, volumes: [], emptyFolders: [], seriesTitles: titles }
  const findDuplicate = db.prepare('SELECT v.id FROM volumes v JOIN series s ON s.id = v.series_id WHERE s.title = ? AND v.number = ? AND v.folder_path != ?')
  const findLanguage = db.prepare('SELECT v.language FROM volumes v JOIN series s ON s.id = v.series_id WHERE v.folder_path = ? OR s.title = ? ORDER BY v.folder_path = ? DESC, v.id DESC LIMIT 1').pluck()
  const add = (result: { plan: ImportVolumePlan; dims: Dims }): void => {
    const v = result.plan
    v.seriesTitle = matcher.match(v.folderPath, v.seriesTitle)
    const dup = findDuplicate.get(v.seriesTitle, v.number, v.folderPath) as { id: number } | undefined
    v.duplicateOf = dup?.id ?? null
    v.language = (findLanguage.get(v.folderPath, v.seriesTitle, v.folderPath) as Language | undefined) ?? null
    matcher.remember(v.seriesTitle, v.folderPath)
    scanned.set(v.folderPath, result)
    plan.volumes.push(v)
  }
  const rootStat = await stat(root)
  if (rootStat.isFile()) {
    if (!ARCHIVE_EXT.test(root)) throw new Error('Only folders, .cbz and .zip files can be imported.')
    add(await planArchive(root, basename(dirname(root))))
    return plan
  }
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 8) return
    const entries = await readdir(dir, { withFileTypes: true })
    const images = entries.filter((e) => e.isFile() && IMAGE_EXT.test(e.name)).map((e) => e.name)
    const archives = entries.filter((e) => e.isFile() && ARCHIVE_EXT.test(e.name)).map((e) => join(dir, e.name))
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => join(dir, e.name))
    const hint = basename(dirname(dir))
    if (images.length) {
      add(await planFolder(dir, images, hint))
    } else if (!archives.length && !dirs.length) plan.emptyFolders.push(dir)
    for (const a of archives) {
      try {
        add(await planArchive(a, basename(dir)))
      } catch {
        plan.emptyFolders.push(a)
      }
    }
    for (const d of dirs.sort(naturalCompare)) await walk(d, depth + 1)
  }
  await walk(root, 0)
  plan.volumes.sort((a, b) => naturalCompare(a.seriesTitle, b.seriesTitle) || (a.number ?? 1e9) - (b.number ?? 1e9) || naturalCompare(a.title, b.title))
  return plan
}

export interface ImportChoice {
  folderPath: string
  seriesTitle: string
  author: string | null
  number: number | null
  title: string
  coverFile: string | null
  skipDuplicateCover: boolean
  language: Language
}

/** Commits the user-confirmed plan. Existing folders are re-synced (pages matched by file name, keeping OCR & bookmarks). */
export function commitImport(choices: ImportChoice[]): { imported: number; updated: number } {
  let imported = 0
  let updated = 0
  const t = now()
  db.transaction(() => {
    const titles = db.prepare('SELECT id, title FROM series ORDER BY id').all() as { id: number; title: string }[]
    for (const c of choices) {
      const s = scanned.get(c.folderPath)
      if (!s) throw new Error(`Folder was not scanned: ${c.folderPath}`)
      const title = c.seriesTitle.trim()
      let series = titles.find((s) => s.title === title) ?? titles.find((s) => seriesKey(s.title) === seriesKey(title))
      if (!series) {
        const r = db.prepare('INSERT INTO series(title, author, created_at, updated_at) VALUES(?,?,?,?)').run(c.seriesTitle.trim(), c.author, t, t)
        series = { id: Number(r.lastInsertRowid), title }
        titles.push(series)
      } else if (c.author) db.prepare('UPDATE series SET author = coalesce(author, ?) WHERE id = ?').run(c.author, series.id)
      const files = s.plan.files.filter((f) => !(c.skipDuplicateCover && f === s.plan.duplicateCoverOf))
      let vol = db.prepare('SELECT id FROM volumes WHERE folder_path = ?').get(c.folderPath) as { id: number } | undefined
      if (vol) {
        db.prepare('UPDATE volumes SET series_id=?, title=?, number=?, language=?, missing=0 WHERE id=?').run(series.id, c.title, c.number, c.language, vol.id)
        updated++
      } else {
        const r = db
          .prepare('INSERT INTO volumes(series_id, title, number, folder_path, source_type, language, created_at) VALUES(?,?,?,?,?,?,?)')
          .run(series.id, c.title, c.number, c.folderPath, s.plan.sourceType, c.language, t)
        vol = { id: Number(r.lastInsertRowid) }
        imported++
      }
      syncPages(vol.id, files, s.dims, c.coverFile)
    }
  })()
  return { imported, updated }
}

function syncPages(volumeId: number, files: string[], dims: Dims, coverFile: string | null): void {
  const old = db.prepare('SELECT id, file_name FROM pages WHERE volume_id = ?').all(volumeId) as { id: number; file_name: string }[]
  const byName = new Map(old.map((p) => [p.file_name, p.id]))
  // Park existing rows at negative idx to avoid UNIQUE(volume_id, idx) clashes while reordering.
  db.prepare('UPDATE pages SET idx = -id WHERE volume_id = ?').run(volumeId)
  const upd = db.prepare('UPDATE pages SET idx=?, width=?, height=?, is_cover=? WHERE id=?')
  const ins = db.prepare('INSERT INTO pages(volume_id, idx, file_name, width, height, is_cover) VALUES(?,?,?,?,?,?)')
  let coverId: number | null = null
  files.forEach((f, i) => {
    const d = dims.get(f)
    const isCover = f === coverFile ? 1 : 0
    const id = byName.get(f)
    if (id) {
      upd.run(i, d?.w ?? null, d?.h ?? null, isCover, id)
      byName.delete(f)
      if (isCover) coverId = id
    } else {
      const r = ins.run(volumeId, i, f, d?.w ?? null, d?.h ?? null, isCover)
      if (isCover) coverId = Number(r.lastInsertRowid)
    }
  })
  // Pages whose files disappeared are removed (their saved sentences keep text + context image).
  for (const id of byName.values()) db.prepare('DELETE FROM pages WHERE id = ?').run(id)
  const firstId = (db.prepare('SELECT id FROM pages WHERE volume_id = ? AND idx = 0').get(volumeId) as { id: number } | undefined)?.id ?? null
  db.prepare('UPDATE volumes SET page_count = ?, cover_page_id = ? WHERE id = ?').run(files.length, coverId ?? firstId, volumeId)
}

/** Marks volumes whose folders/archives are gone. Cheap: one existsSync per volume. */
export function refreshMissing(): void {
  const vols = db.prepare('SELECT id, folder_path, missing FROM volumes').all() as { id: number; folder_path: string; missing: number }[]
  const upd = db.prepare('UPDATE volumes SET missing = ? WHERE id = ?')
  for (const v of vols) {
    const m = existsSync(v.folder_path) ? 0 : 1
    if (m !== v.missing) upd.run(m, v.id)
  }
}

export function listSeries(): Series[] {
  refreshMissing()
  const rows = db
    .prepare(
      `SELECT s.id, s.title, s.author, s.custom_cover, s.favorite,
        (SELECT count(*) FROM volumes v WHERE v.series_id = s.id) AS volume_count,
        (SELECT coalesce(sum(v.page_count),0) FROM volumes v WHERE v.series_id = s.id) AS page_count,
        (SELECT count(*) FROM page_reads pr JOIN pages p ON p.id = pr.page_id JOIN volumes v ON v.id = p.volume_id WHERE v.series_id = s.id) AS pages_read,
        (SELECT v.cover_page_id FROM volumes v WHERE v.series_id = s.id ORDER BY coalesce(v.number, 1e9), v.title LIMIT 1) AS cover_page_id,
        (SELECT max(rp.updated_at) FROM reading_progress rp JOIN volumes v ON v.id = rp.volume_id WHERE v.series_id = s.id) AS last_read_at,
        (SELECT rp.volume_id FROM reading_progress rp JOIN volumes v ON v.id = rp.volume_id WHERE v.series_id = s.id ORDER BY rp.updated_at DESC LIMIT 1) AS last_volume_id,
        (SELECT group_concat(DISTINCT v.language) FROM volumes v WHERE v.series_id = s.id) AS languages
      FROM series s ORDER BY s.title`
    )
    .all() as Record<string, unknown>[]
  return rows.map((r) => ({
    id: r.id as number,
    title: r.title as string,
    author: r.author as string | null,
    coverPageId: r.cover_page_id as number | null,
    customCover: r.custom_cover as string | null,
    favorite: !!r.favorite,
    volumeCount: r.volume_count as number,
    pagesRead: r.pages_read as number,
    pageCount: r.page_count as number,
    lastReadAt: r.last_read_at as number | null,
    lastVolumeId: r.last_volume_id as number | null,
    languages: ((r.languages as string | null)?.split(',') ?? []).sort().reverse() as Language[] // JP before EN
  }))
}

const volumeSelect = `SELECT v.*, coalesce(rp.page_idx, 0) AS progress_idx, coalesce(rp.completed, 0) AS completed, rp.updated_at AS last_read_at
  FROM volumes v LEFT JOIN reading_progress rp ON rp.volume_id = v.id`

const toVolume = (r: Record<string, unknown>): Volume => ({
  id: r.id as number,
  seriesId: r.series_id as number,
  title: r.title as string,
  number: r.number as number | null,
  folderPath: r.folder_path as string,
  sourceType: r.source_type as 'folder' | 'archive',
  coverPageId: r.cover_page_id as number | null,
  pageCount: r.page_count as number,
  missing: !!r.missing,
  progressIdx: r.progress_idx as number,
  completed: !!r.completed,
  lastReadAt: r.last_read_at as number | null,
  language: r.language as Language
})

export function listVolumes(seriesId: number): Volume[] {
  return (db.prepare(`${volumeSelect} WHERE v.series_id = ? ORDER BY coalesce(v.number, 1e9), v.title`).all(seriesId) as Record<string, unknown>[]).map(toVolume)
}

export function getVolume(id: number): Volume {
  const r = db.prepare(`${volumeSelect} WHERE v.id = ?`).get(id) as Record<string, unknown> | undefined
  if (!r) throw new Error('Volume not found')
  return toVolume(r)
}

export function continueReading(limit = 12): (Volume & { seriesTitle: string })[] {
  return (
    db.prepare(`${volumeSelect.replace('SELECT v.*', 'SELECT v.*, s.title AS series_title')} JOIN series s ON s.id = v.series_id WHERE rp.updated_at IS NOT NULL ORDER BY rp.updated_at DESC LIMIT ?`).all(limit) as Record<string, unknown>[]
  ).map((r) => ({ ...toVolume(r), seriesTitle: r.series_title as string }))
}

export function listPages(volumeId: number): Page[] {
  return (db.prepare('SELECT * FROM pages WHERE volume_id = ? ORDER BY idx').all(volumeId) as Record<string, unknown>[]).map((r) => ({
    id: r.id as number,
    volumeId: r.volume_id as number,
    idx: r.idx as number,
    fileName: r.file_name as string,
    width: r.width as number | null,
    height: r.height as number | null,
    isCover: !!r.is_cover,
    ocrStatus: r.ocr_status as Page['ocrStatus'],
    ocrError: r.ocr_error as string | null
  }))
}

export function pageLocation(pageId: number): { path: string; archive: string | null; entry: string; volumeId: number; idx: number } {
  const r = db.prepare('SELECT p.file_name, p.idx, v.id AS vid, v.folder_path, v.source_type FROM pages p JOIN volumes v ON v.id = p.volume_id WHERE p.id = ?').get(pageId) as
    | { file_name: string; idx: number; vid: number; folder_path: string; source_type: string }
    | undefined
  if (!r) throw new Error(`Page ${pageId} not found`)
  if (r.source_type === 'archive') return { path: r.folder_path, archive: r.folder_path, entry: r.file_name, volumeId: r.vid, idx: r.idx }
  return { path: join(r.folder_path, r.file_name), archive: null, entry: r.file_name, volumeId: r.vid, idx: r.idx }
}

export function saveProgress(volumeId: number, pageIdx: number, pageId: number | null): void {
  const v = db.prepare('SELECT page_count FROM volumes WHERE id = ?').get(volumeId) as { page_count: number } | undefined
  if (!v) return
  const t = now()
  db.prepare(
    `INSERT INTO reading_progress(volume_id, page_idx, completed, updated_at) VALUES(?,?,?,?)
     ON CONFLICT(volume_id) DO UPDATE SET page_idx = excluded.page_idx, completed = max(completed, excluded.completed), updated_at = excluded.updated_at`
  ).run(volumeId, pageIdx, pageIdx >= v.page_count - 1 ? 1 : 0, t)
  if (pageId) db.prepare('INSERT OR IGNORE INTO page_reads(page_id, first_read_at) VALUES(?, ?)').run(pageId, t)
}

export function updateSeries(id: number, patch: { title?: string; author?: string | null; favorite?: boolean; language?: Language }): void {
  if (patch.title !== undefined) {
    if (!patch.title.trim()) throw new Error('Series title cannot be empty')
    db.prepare('UPDATE series SET title = ?, updated_at = ? WHERE id = ?').run(patch.title.trim(), now(), id)
  }
  if (patch.author !== undefined) db.prepare('UPDATE series SET author = ? WHERE id = ?').run(patch.author, id)
  if (patch.favorite !== undefined) db.prepare('UPDATE series SET favorite = ? WHERE id = ?').run(patch.favorite ? 1 : 0, id)
  if (patch.language !== undefined) db.prepare('UPDATE volumes SET language = ? WHERE series_id = ?').run(patch.language, id)
}

/** Copies a user-chosen cover image into app data (the original file is only read). */
export async function setSeriesCover(id: number, imagePath: string | null): Promise<void> {
  let rel: string | null = null
  if (imagePath) {
    rel = `covers/${randomUUID()}${extname(imagePath).toLowerCase()}`
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(mediaDir, 'covers'), { recursive: true })
    await copyFile(imagePath, join(mediaDir, rel))
  }
  db.prepare('UPDATE series SET custom_cover = ? WHERE id = ?').run(rel, id)
}

export function updateVolume(id: number, patch: { title?: string; number?: number | null; seriesId?: number; coverPageId?: number }): void {
  if (patch.title !== undefined) db.prepare('UPDATE volumes SET title = ? WHERE id = ?').run(patch.title, id)
  if (patch.number !== undefined) db.prepare('UPDATE volumes SET number = ? WHERE id = ?').run(patch.number, id)
  if (patch.seriesId !== undefined) db.prepare('UPDATE volumes SET series_id = ? WHERE id = ?').run(patch.seriesId, id)
  if (patch.coverPageId !== undefined) db.prepare('UPDATE volumes SET cover_page_id = ? WHERE id = ?').run(patch.coverPageId, id)
  db.prepare('DELETE FROM series WHERE id NOT IN (SELECT DISTINCT series_id FROM volumes)').run()
}

/** Removes the volume from the library only. Files on disk are never touched. */
export function removeVolume(id: number): void {
  db.prepare('DELETE FROM volumes WHERE id = ?').run(id)
  db.prepare('DELETE FROM series WHERE id NOT IN (SELECT DISTINCT series_id FROM volumes)').run()
}

export function removeSeries(id: number): void {
  db.prepare('DELETE FROM series WHERE id = ?').run(id)
}

export function mergeSeries(sourceId: number, targetId: number): number {
  return db.transaction(() => {
    if (sourceId === targetId) throw new Error('Choose a different series')
    const source = db.prepare('SELECT author, custom_cover, favorite FROM series WHERE id = ?').get(sourceId) as
      { author: string | null; custom_cover: string | null; favorite: number } | undefined
    const target = db.prepare('SELECT title FROM series WHERE id = ?').get(targetId) as { title: string } | undefined
    if (!source || !target) throw new Error('Series no longer exists')
    db.prepare('UPDATE series SET author=coalesce(author, ?), custom_cover=coalesce(custom_cover, ?), favorite=max(favorite, ?), updated_at=? WHERE id=?')
      .run(source.author, source.custom_cover, source.favorite, now(), targetId)
    db.prepare('INSERT OR IGNORE INTO collection_series SELECT collection_id, ? FROM collection_series WHERE series_id=?').run(targetId, sourceId)
    for (const table of ['sentences', 'vocab_entries']) {
      db.prepare(`UPDATE ${table} SET series_title=? WHERE page_id IN
        (SELECT p.id FROM pages p JOIN volumes v ON v.id=p.volume_id WHERE v.series_id=?)`).run(target.title, sourceId)
    }
    const moved = db.prepare('UPDATE volumes SET series_id=? WHERE series_id=?').run(targetId, sourceId).changes
    db.prepare('UPDATE characters SET series_id=? WHERE series_id=?').run(targetId, sourceId)
    db.prepare('DELETE FROM series WHERE id=?').run(sourceId)
    return moved
  })()
}

/** Points a moved volume at its new folder if the page files are there. */
export function relocateVolume(id: number, newPath: string): void {
  const names = (db.prepare('SELECT file_name FROM pages WHERE volume_id = ?').all(id) as { file_name: string }[]).map((p) => p.file_name)
  const vol = db.prepare('SELECT source_type FROM volumes WHERE id = ?').get(id) as { source_type: string } | undefined
  if (!vol) throw new Error('Volume not found')
  if (vol.source_type === 'folder') {
    const found = names.filter((n) => existsSync(join(newPath, n))).length
    if (found < Math.max(1, Math.ceil(names.length * 0.9)))
      throw new Error(`Only ${found} of ${names.length} page files were found in that folder. Pick the folder that contains this volume's images.`)
  } else if (!existsSync(newPath)) throw new Error('Archive not found')
  db.prepare('UPDATE volumes SET folder_path = ?, missing = 0 WHERE id = ?').run(newPath, id)
}

/** Searches a new root for missing volumes by folder name and relocates the ones it finds. */
export async function relocateMissing(root: string): Promise<{ fixed: number; stillMissing: number }> {
  refreshMissing()
  const missing = db.prepare('SELECT id, folder_path FROM volumes WHERE missing = 1').all() as { id: number; folder_path: string }[]
  const byName = new Map<string, string[]>()
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 6) return
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = join(dir, e.name)
      byName.set(e.name, [...(byName.get(e.name) ?? []), p])
      if (e.isDirectory()) await walk(p, depth + 1)
    }
  }
  await walk(root, 0)
  let fixed = 0
  for (const m of missing) {
    for (const cand of byName.get(basename(m.folder_path)) ?? []) {
      try {
        relocateVolume(m.id, cand)
        fixed++
        break
      } catch {
        /* try next candidate */
      }
    }
  }
  return { fixed, stillMissing: missing.length - fixed }
}

// Bookmarks
export function addBookmark(pageId: number, note = ''): number {
  return Number(db.prepare('INSERT INTO bookmarks(page_id, note, created_at) VALUES(?,?,?)').run(pageId, note, now()).lastInsertRowid)
}
export function removeBookmark(id: number): void {
  db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id)
}
export function listBookmarks(volumeId?: number): Bookmark[] {
  const rows = db
    .prepare(
      `SELECT b.id, b.page_id, b.note, b.created_at, p.idx, v.id AS vid, v.title AS vtitle, s.title AS stitle
       FROM bookmarks b JOIN pages p ON p.id = b.page_id JOIN volumes v ON v.id = p.volume_id JOIN series s ON s.id = v.series_id
       ${volumeId ? 'WHERE v.id = ?' : ''} ORDER BY b.created_at DESC`
    )
    .all(...(volumeId ? [volumeId] : [])) as Record<string, unknown>[]
  return rows.map((r) => ({
    id: r.id as number,
    pageId: r.page_id as number,
    volumeId: r.vid as number,
    pageIdx: r.idx as number,
    volumeTitle: r.vtitle as string,
    seriesTitle: r.stitle as string,
    note: r.note as string,
    createdAt: r.created_at as number
  }))
}

// Collections
export function listCollections(): { id: number; name: string; seriesIds: number[]; novelSeries: string[] }[] {
  const cols = db.prepare('SELECT id, name FROM collections ORDER BY name').all() as { id: number; name: string }[]
  return cols.map((c) => ({
    ...c,
    seriesIds: (db.prepare('SELECT series_id FROM collection_series WHERE collection_id = ?').all(c.id) as { series_id: number }[]).map((r) => r.series_id),
    novelSeries: (db.prepare('SELECT series FROM collection_novels WHERE collection_id = ?').all(c.id) as { series: string }[]).map((r) => r.series)
  }))
}
export function createCollection(name: string): number {
  if (!name.trim()) throw new Error('Collection name cannot be empty')
  return Number(db.prepare('INSERT INTO collections(name) VALUES(?)').run(name.trim()).lastInsertRowid)
}
export function deleteCollection(id: number): void {
  db.prepare('DELETE FROM collections WHERE id = ?').run(id)
}
export function setCollectionMember(collectionId: number, seriesId: number, member: boolean): void {
  if (member) db.prepare('INSERT OR IGNORE INTO collection_series VALUES(?, ?)').run(collectionId, seriesId)
  else db.prepare('DELETE FROM collection_series WHERE collection_id = ? AND series_id = ?').run(collectionId, seriesId)
}
