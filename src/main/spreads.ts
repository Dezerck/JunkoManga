import { db, now } from './db'
import { listPages } from './library'
import { dimsCompatible, type SeamAdjust, type SpreadAction, type SpreadRow } from '../shared/spread'

// Spread pairing is presentation-only: rows reference pages, never the image files.

export function listSpreads(volumeId: number): SpreadRow[] {
  return (db.prepare('SELECT * FROM page_spreads WHERE volume_id = ?').all(volumeId) as Record<string, unknown>[]).map((r) => ({
    firstPageId: r.first_page_id as number,
    secondPageId: r.second_page_id as number,
    autoConfidence: r.auto_confidence as number | null,
    manual: r.manual as SpreadRow['manual'],
    swapped: !!r.swapped,
    seam: r.seam ? (JSON.parse(r.seam as string) as SeamAdjust) : null
  }))
}

const upsert = (volumeId: number, first: number, second: number): void =>
  void db.prepare('INSERT OR IGNORE INTO page_spreads(volume_id, first_page_id, second_page_id, updated_at) VALUES(?,?,?,?)').run(volumeId, first, second, now())

/**
 * Adjacent page pairs that still need pixel analysis for this algorithm version. Pairs that cannot be one spread
 * (a landscape page, different sizes) are settled here with confidence 0, so they are not fetched or decoded.
 */
export function pendingPairs(volumeId: number, version: string): [number, number][] {
  const pages = listPages(volumeId)
  const done = new Set((db.prepare('SELECT first_page_id FROM page_spreads WHERE volume_id = ? AND auto_version = ?').all(volumeId, version) as { first_page_id: number }[]).map((r) => r.first_page_id))
  const out: [number, number][] = []
  db.transaction(() => {
    for (let i = 0; i + 1 < pages.length; i++) {
      const [a, b] = [pages[i], pages[i + 1]]
      if (done.has(a.id)) continue
      if (dimsCompatible(a, b)) out.push([a.id, b.id])
      else saveAutoRow(volumeId, version, a.id, b.id, 0)
    }
  })()
  return out
}

function saveAutoRow(volumeId: number, version: string, first: number, second: number, confidence: number): void {
  upsert(volumeId, first, second)
  db.prepare('UPDATE page_spreads SET auto_confidence = ?, auto_version = ?, updated_at = ? WHERE first_page_id = ? AND second_page_id = ?').run(confidence, version, now(), first, second)
}

/** Stores detection results (computed in the renderer from the decoded pages). */
export function saveAuto(volumeId: number, version: string, results: { first: number; second: number; confidence: number }[]): SpreadRow[] {
  db.transaction(() => {
    for (const r of results) {
      assertAdjacent(volumeId, r.first, r.second)
      saveAutoRow(volumeId, version, r.first, r.second, Math.min(1, Math.max(0, Number(r.confidence) || 0)))
    }
  })()
  return listSpreads(volumeId)
}

function assertAdjacent(volumeId: number, first: number, second: number): void {
  const rows = db.prepare('SELECT id, idx FROM pages WHERE volume_id = ? AND id IN (?, ?)').all(volumeId, first, second) as { id: number; idx: number }[]
  const a = rows.find((r) => r.id === first)
  const b = rows.find((r) => r.id === second)
  if (!a || !b || b.idx !== a.idx + 1) throw new Error('Only two consecutive pages of the same volume can form a spread')
}

/** Applies a manual decision. Linking a pair releases any other manual link that shares one of its pages. */
export function setSpread(volumeId: number, first: number, second: number, action: SpreadAction): SpreadRow[] {
  assertAdjacent(volumeId, first, second)
  const where = 'WHERE first_page_id = ? AND second_page_id = ?'
  db.transaction(() => {
    upsert(volumeId, first, second)
    const t = now()
    switch (action.kind) {
      case 'link':
        db.prepare(`UPDATE page_spreads SET manual = NULL, updated_at = ? WHERE volume_id = ? AND manual = 'linked' AND (first_page_id IN (?, ?) OR second_page_id IN (?, ?))`).run(t, volumeId, first, second, first, second)
        db.prepare(`UPDATE page_spreads SET manual = 'linked', updated_at = ? ${where}`).run(t, first, second)
        break
      case 'unlink':
        db.prepare(`UPDATE page_spreads SET manual = 'unlinked', updated_at = ? ${where}`).run(t, first, second)
        break
      case 'reset':
        db.prepare(`UPDATE page_spreads SET manual = NULL, swapped = 0, seam = NULL, updated_at = ? ${where}`).run(t, first, second)
        break
      case 'swap':
        db.prepare(`UPDATE page_spreads SET swapped = 1 - swapped, updated_at = ? ${where}`).run(t, first, second)
        break
      case 'seam': {
        const s = action.seam
        const v = s ? JSON.stringify({ trim: Math.min(0.08, Math.max(0, Number(s.trim) || 0)), offsetY: Math.min(0.05, Math.max(-0.05, Number(s.offsetY) || 0)) }) : null
        db.prepare(`UPDATE page_spreads SET seam = ?, updated_at = ? ${where}`).run(v, t, first, second)
        break
      }
      default:
        throw new Error('Unknown spread action')
    }
  })()
  return listSpreads(volumeId)
}
