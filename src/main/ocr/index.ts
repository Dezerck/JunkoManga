import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { db, now } from '../db'
import { getSettings } from '../settings'
import { broadcast } from '../events'
import { pageBuffer, pageFilePath, spreadCropImage } from '../images'
import { pageLocation } from '../library'
import { LocalWorker } from './local'
import { httpOcr, type RawBlock } from './http'
import { iou, orderLines, readingOrder } from './order'
import type { OcrQueueState, OcrRegion, Rect } from '../../shared/types'
import { pageRectToLayout, spreadLayout, type SpreadSource } from '../../shared/spread'
import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpDir } from '../db'

export const worker = new LocalWorker()

const high: number[] = [] // pages the user is looking at
const low: number[] = [] // prefetch + batch
let paused = false
let running = false
let current: number | null = null
let doneCount = 0
let failedCount = 0

export function queueState(): OcrQueueState {
  return {
    running,
    paused,
    queued: high.length + low.length,
    current,
    done: doneCount,
    failed: failedCount,
    workerStatus: getSettings().ocrProvider === 'http' ? 'ready' : worker.status,
    workerError: worker.error,
    device: getSettings().ocrProvider === 'http' ? 'remote' : worker.device
  }
}
const emitState = (): void => broadcast('ocr:state', queueState())
worker.onStatus = emitState

const setStatus = (pageId: number, status: string, error: string | null = null): void => {
  db.prepare('UPDATE pages SET ocr_status = ?, ocr_error = ? WHERE id = ?').run(status, error, pageId)
  broadcast('ocr:page', { pageId, status, error })
}

const rowToRegion = (r: Record<string, unknown>): OcrRegion => ({
  id: r.id as number,
  pageId: r.page_id as number,
  x: r.x as number,
  y: r.y as number,
  w: r.w as number,
  h: r.h as number,
  lines: JSON.parse(r.lines as string),
  text: r.text as string,
  correctedText: r.corrected_text as string | null,
  vertical: !!r.vertical,
  readingOrder: r.reading_order as number,
  confidence: r.confidence as number | null,
  model: r.model as string,
  manual: !!r.manual
})

export function getRegions(pageId: number): OcrRegion[] {
  return (db.prepare('SELECT * FROM ocr_regions WHERE page_id = ? ORDER BY reading_order, id').all(pageId) as Record<string, unknown>[]).map(rowToRegion)
}

export function getRegion(id: number): OcrRegion {
  const r = db.prepare('SELECT * FROM ocr_regions WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!r) throw new Error('Region not found')
  return rowToRegion(r)
}

async function fileHash(pageId: number): Promise<string> {
  const loc = pageLocation(pageId)
  const buf = loc.archive ? await pageBuffer(pageId) : await readFile(loc.path)
  return createHash('sha1').update(buf).digest('hex')
}

async function detect(pageId: number): Promise<{ blocks: RawBlock[]; model: string }> {
  const s = getSettings()
  if (s.ocrProvider === 'http') {
    const loc = pageLocation(pageId)
    const ext = extname(loc.entry).toLowerCase().replace('.', '').replace('jpg', 'jpeg')
    return { blocks: await httpOcr(await pageBuffer(pageId), `image/${ext}`, pageId), model: `http:${new URL(s.ocrHttp.url).host}` }
  }
  const r = await worker.run<{ blocks: { box: number[]; vertical: boolean; confidence: number | null; lines: { text: string; coords: number[][] }[] }[] }>({
    cmd: 'page',
    path: await pageFilePath(pageId)
  })
  return {
    blocks: r.blocks.map((b) => ({ box: b.box as [number, number, number, number], vertical: b.vertical, confidence: b.confidence, lines: b.lines })),
    model: 'manga-ocr-base+comic-text-detector'
  }
}

/** Runs detection + recognition for one page, keeping manual and user-corrected regions. */
async function processPage(pageId: number, force: boolean): Promise<void> {
  const hash = await fileHash(pageId)
  const prev = db.prepare('SELECT ocr_hash, ocr_status FROM pages WHERE id = ?').get(pageId) as { ocr_hash: string | null; ocr_status: string } | undefined
  if (!prev) return
  if (!force && prev.ocr_hash === hash && prev.ocr_status === 'done') return
  setStatus(pageId, 'running')
  const { blocks, model } = await detect(pageId)
  const rtl = getSettings().readingDirection === 'rtl'
  db.transaction(() => {
    db.prepare('DELETE FROM ocr_regions WHERE page_id = ? AND manual = 0 AND corrected_text IS NULL').run(pageId)
    const kept = getRegions(pageId)
    const fresh = blocks
      .map((b) => ({ x: b.box[0], y: b.box[1], w: b.box[2], h: b.box[3], b }))
      .filter((n) => n.w > 0 && n.h > 0 && !kept.some((k) => iou(k, n) > 0.5))
    const ordered = blocks.some((b) => b.order != null) ? fresh.sort((a, b) => (a.b.order ?? 0) - (b.b.order ?? 0)) : readingOrder(fresh, rtl)
    const ins = db.prepare(
      'INSERT INTO ocr_regions(page_id, x, y, w, h, lines, text, vertical, reading_order, confidence, model, manual, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,0,?)'
    )
    for (const n of ordered) {
      const lines = orderLines(n.b.lines, n.b.vertical)
      const text = lines.map((l) => l.text).join('')
      if (!text.trim()) continue
      ins.run(pageId, n.x, n.y, n.w, n.h, JSON.stringify(lines), text, n.b.vertical ? 1 : 0, 0, n.b.confidence, model, now())
    }
    // Renumber everything (kept + new) in reading order.
    const all = getRegions(pageId)
    const upd = db.prepare('UPDATE ocr_regions SET reading_order = ? WHERE id = ?')
    readingOrder(all, rtl).forEach((r, i) => upd.run(i, r.id))
    db.prepare("UPDATE pages SET ocr_hash = ?, ocr_status = 'done', ocr_error = NULL WHERE id = ?").run(hash, pageId)
  })()
  broadcast('ocr:page', { pageId, status: 'done', error: null })
}

const forced = new Set<number>()

async function pump(): Promise<void> {
  if (running) return
  running = true
  emitState()
  try {
    // Pause holds background work only; pages on screen ('now') still run.
    while (high.length || (!paused && low.length)) {
      const pageId = (high.length ? high.shift() : low.shift())!
      current = pageId
      emitState()
      try {
        await processPage(pageId, forced.delete(pageId))
        doneCount++
      } catch (e) {
        const msg = (e as Error).message
        if (msg === 'CONSENT_REQUIRED') {
          setStatus(pageId, 'none')
          broadcast('ocr:consent', { url: getSettings().ocrHttp.url })
          high.length = 0
          low.length = 0
          break
        }
        failedCount++
        setStatus(pageId, 'error', msg)
        // The worker cannot start at all: stop instead of failing every queued page.
        if (worker.status === 'not-installed' || (getSettings().ocrProvider === 'local' && worker.status === 'error' && !worker.device)) {
          for (const id of [...high, ...low]) setStatus(id, 'none')
          high.length = 0
          low.length = 0
        }
      }
    }
  } finally {
    running = false
    current = null
    emitState()
  }
}

/** priority 'now' = page on screen; 'prefetch'/'batch' run after. Already-done unchanged pages are skipped cheaply. */
export function enqueue(pageIds: number[], priority: 'now' | 'prefetch' | 'batch', force = false): void {
  const target = priority === 'now' ? high : low
  for (const id of pageIds) {
    const row = db.prepare('SELECT ocr_status FROM pages WHERE id = ?').get(id) as { ocr_status: string } | undefined
    if (!row) continue
    if (!force && row.ocr_status === 'done') continue
    if (force) forced.add(id)
    const li = low.indexOf(id)
    if (priority === 'now' && li >= 0) low.splice(li, 1)
    if (!high.includes(id) && !low.includes(id)) {
      priority === 'now' ? target.unshift(id) : target.push(id)
      // Persist the queue so an app restart resumes it.
      if (priority !== 'now') db.prepare("UPDATE pages SET ocr_status = 'queued' WHERE id = ? AND ocr_status != 'done'").run(id)
    }
  }
  if (priority === 'batch') paused = false
  emitState()
  void pump()
}

export function enqueueVolume(volumeId: number, force = false): number {
  const ids = (db.prepare('SELECT id FROM pages WHERE volume_id = ? ORDER BY idx').all(volumeId) as { id: number }[]).map((r) => r.id)
  enqueue(ids, 'batch', force)
  return ids.length
}

export function enqueueSeries(seriesId: number): number {
  const ids = (db.prepare('SELECT p.id FROM pages p JOIN volumes v ON v.id = p.volume_id WHERE v.series_id = ? ORDER BY v.number, p.idx').all(seriesId) as { id: number }[]).map((r) => r.id)
  enqueue(ids, 'batch')
  return ids.length
}

export function pause(): void {
  paused = true
  emitState()
}
export function resume(): void {
  paused = false
  emitState()
  void pump()
}
export function cancel(): void {
  for (const id of low) db.prepare("UPDATE pages SET ocr_status = 'none' WHERE id = ? AND ocr_status = 'queued'").run(id)
  low.length = 0
  high.length = 0
  emitState()
}

export function retryFailed(volumeId: number): void {
  const ids = (db.prepare("SELECT id FROM pages WHERE volume_id = ? AND ocr_status = 'error'").all(volumeId) as { id: number }[]).map((r) => r.id)
  enqueue(ids, 'batch', true)
}

/** On startup: pages left 'running' by a crash/restart go back in the queue, together with persisted 'queued' ones. */
export function resumePersistedQueue(): void {
  db.prepare("UPDATE pages SET ocr_status = 'queued' WHERE ocr_status = 'running'").run()
  const ids = (db.prepare("SELECT id FROM pages WHERE ocr_status = 'queued' ORDER BY volume_id, idx").all() as { id: number }[]).map((r) => r.id)
  if (ids.length) {
    paused = true // don't grab the GPU at launch; the UI shows "Resume"
    low.push(...ids)
    emitState()
  }
}

// Region editing ----------------------------------------------------------------------------

export function updateRegionText(id: number, text: string | null): OcrRegion {
  db.prepare('UPDATE ocr_regions SET corrected_text = ? WHERE id = ?').run(text && text.trim() ? text : null, id)
  return getRegion(id)
}

export function updateRegionBox(id: number, box: Rect): OcrRegion {
  db.prepare('UPDATE ocr_regions SET x = ?, y = ?, w = ?, h = ? WHERE id = ?').run(box.x, box.y, box.w, box.h, id)
  return getRegion(id)
}

export function deleteRegion(id: number): void {
  db.prepare('DELETE FROM ocr_regions WHERE id = ?').run(id)
}

const insidePage = (b: Rect): boolean => b.x >= -0.001 && b.y >= -0.001 && b.x + b.w <= 1.001 && b.y + b.h <= 1.001

/** A box drawn from `pageId` that runs on into the other page of `spread`, clipped to the spread, in that page's coordinates. */
export function spreadBox(pageId: number, box: Rect, spread: SpreadSource): { box: Rect; layout: Rect } | null {
  const lay = spreadLayout(spread.pages.map((p) => ({ pageId: Number(p.id), aspect: p.aspect })), spread.seam)
  const p = lay.parts.find((q) => q.pageId === pageId)
  const l = pageRectToLayout(lay, pageId, box)
  if (!p || !l) return null
  const x0 = Math.max(0, l.x), y0 = Math.max(0, l.y), x1 = Math.min(1, l.x + l.w), y1 = Math.min(1, l.y + l.h)
  if (x1 <= x0 || y1 <= y0) return null
  const layout = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  const left = p.x - p.clipX0 * p.aspect
  return { layout, box: { x: (x0 * lay.width - left) / p.aspect, y: y0 * lay.height - p.y, w: ((x1 - x0) * lay.width) / p.aspect, h: (y1 - y0) * lay.height } }
}

async function recognizeBox(pageId: number, box: Rect, spread?: SpreadSource | null): Promise<{ text: string; vertical: boolean }> {
  if (getSettings().ocrProvider === 'http') {
    throw new Error('Region re-recognition uses local OCR. Install local OCR or edit the text manually.')
  }
  if (insidePage(box)) return worker.run<{ text: string; vertical: boolean }>({ cmd: 'region', path: await pageFilePath(pageId), box: [box.x, box.y, box.w, box.h] })
  // A box across both pages of a spread is read as one stitched image, so a word on the gutter isn't cut in two.
  const sb = spread && spreadBox(pageId, box, spread)
  if (!sb) throw new Error('This box runs past the page. Show both pages of the spread, then try again.')
  const file = join(tmpDir, `region-${randomUUID()}.png`)
  await writeFile(file, (await spreadCropImage(spread, sb.layout)).toPNG())
  try {
    return await worker.run<{ text: string; vertical: boolean }>({ cmd: 'region', path: file, box: [0, 0, 1, 1] })
  } finally {
    await rm(file, { force: true })
  }
}

/** Adds a user-drawn region. If OCR is available it is recognised; otherwise it's created empty for manual typing. */
export async function addManualRegion(pageId: number, box: Rect, text?: string, spread?: SpreadSource | null): Promise<OcrRegion> {
  // Stays in this page's coordinates; past its edge only when it runs on into the other page of a spread.
  box = insidePage(box) ? box : (spread && spreadBox(pageId, box, spread)?.box) || clipToPage(box)
  let recognized = { text: text ?? '', vertical: box.h > box.w }
  let model = 'manual'
  if (text == null) {
    recognized = await recognizeBox(pageId, box, spread)
    model = 'manga-ocr-base (region)'
  }
  const order = (db.prepare('SELECT coalesce(max(reading_order), -1) + 1 AS n FROM ocr_regions WHERE page_id = ?').get(pageId) as { n: number }).n
  const r = db
    .prepare('INSERT INTO ocr_regions(page_id, x, y, w, h, lines, text, vertical, reading_order, model, manual, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,1,?)')
    .run(pageId, box.x, box.y, box.w, box.h, JSON.stringify([{ text: recognized.text, coords: [] }]), recognized.text, recognized.vertical ? 1 : 0, order, model, now())
  return getRegion(Number(r.lastInsertRowid))
}

const clipToPage = (b: Rect): Rect => {
  const x = Math.max(0, b.x), y = Math.max(0, b.y)
  return { x, y, w: Math.max(0, Math.min(1, b.x + b.w) - x), h: Math.max(0, Math.min(1, b.y + b.h) - y) }
}

export async function reprocessRegion(id: number, spread?: SpreadSource | null): Promise<OcrRegion> {
  const reg = getRegion(id)
  const r = await recognizeBox(reg.pageId, reg, spread)
  db.prepare('UPDATE ocr_regions SET text = ?, lines = ?, corrected_text = NULL, model = ? WHERE id = ?').run(
    r.text,
    JSON.stringify([{ text: r.text, coords: [] }]),
    'manga-ocr-base (region)',
    id
  )
  return getRegion(id)
}

export function reprocessPage(pageId: number): void {
  enqueue([pageId], 'now', true)
}
