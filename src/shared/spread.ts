// Double-page spreads: detection scoring, link resolution, page grouping and seam geometry.
// Pure functions shared by the main process (crops) and the renderer (reader, crop editor).
import type { Page, Rect } from './types'

/** Bump when the scoring changes so cached results are recomputed. */
export const SPREAD_ALGO = 1
export const AUTO_LINK = 0.55 // at or above: shown as one spread automatically
export const SUGGEST = 0.3 // at or above (and below AUTO_LINK): offered as a suggestion
export const EDGE_HEIGHT = 480 // pages are sampled at this height for edge profiles

/** Luminance (0–255) down a page's left and right edge, sampled at EDGE_HEIGHT rows. */
export interface PageEdges {
  left: number[]
  right: number[]
}

/** Nondestructive seam correction: hide part of each inner edge, and shift the left-hand page vertically. */
export interface SeamAdjust {
  trim: number // fraction of each page's width hidden at the seam (0–0.08)
  offsetY: number // left-hand page offset as a fraction of page height (−0.05–0.05)
}

export interface SpreadRow {
  firstPageId: number
  secondPageId: number
  autoConfidence: number | null // null = not analysed yet
  manual: 'linked' | 'unlinked' | null // the user's decision; always beats detection
  swapped: boolean
  seam: SeamAdjust | null
}

export type SpreadAction = { kind: 'link' } | { kind: 'unlink' } | { kind: 'reset' } | { kind: 'swap' } | { kind: 'seam'; seam: SeamAdjust | null }

export interface SpreadLink extends SpreadRow {
  source: 'manual' | 'auto'
}

/** Which pages are shown side by side (left to right) and how; used for crops that span both pages. */
export interface SpreadSource {
  pages: { id: number; aspect: number }[]
  seam?: SeamAdjust | null
}

const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v))
const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / (a.length || 1)
const std = (a: number[]): number => {
  const m = mean(a)
  return Math.sqrt(mean(a.map((v) => (v - m) ** 2)))
}

export const isLandscape = (p: Pick<Page, 'width' | 'height'>): boolean => !!p.width && !!p.height && p.width > p.height * 1.1

/** Two pages can only be halves of one spread if both are portrait and (nearly) the same size. */
export function dimsCompatible(a: Pick<Page, 'width' | 'height'>, b: Pick<Page, 'width' | 'height'>): boolean {
  if (!a.width || !a.height || !b.width || !b.height || isLandscape(a) || isLandscape(b)) return false
  return Math.abs(a.height - b.height) / Math.max(a.height, b.height) < 0.03 && Math.abs(a.width - b.width) / Math.max(a.width, b.width) < 0.06
}

/** Best normalized cross-correlation of two profiles over small vertical shifts (scans are rarely aligned to the pixel). */
function bestMatch(a: number[], b: number[], maxShift: number): { ncc: number; mad: number } {
  let best = { ncc: -1, mad: 255 }
  for (let s = -maxShift; s <= maxShift; s++) {
    const n = Math.min(a.length, b.length) - Math.abs(s)
    if (n < 16) continue
    const oa = Math.max(0, s)
    const ob = Math.max(0, -s)
    let ma = 0
    let mb = 0
    for (let k = 0; k < n; k++) (ma += a[oa + k]), (mb += b[ob + k])
    ma /= n
    mb /= n
    let sab = 0
    let saa = 0
    let sbb = 0
    let mad = 0
    for (let k = 0; k < n; k++) {
      const x = a[oa + k] - ma
      const y = b[ob + k] - mb
      sab += x * y
      saa += x * x
      sbb += y * y
      mad += Math.abs(a[oa + k] - b[ob + k])
    }
    const d = Math.sqrt(saa * sbb)
    const ncc = d > 1e-6 ? sab / d : 0
    if (ncc > best.ncc) best = { ncc, mad: mad / n }
  }
  return best
}

/**
 * Confidence (0–1) that pages i and i+1 are halves of one split double-page spread, from how well the artwork
 * continues across the seam: line work and tone must line up (correlation), match in brightness (mean
 * difference) and in texture (similar contrast). Blank margins give no evidence, and a frame or template that
 * repeats on every other page (pixel-identical edges two pages apart) is not continuity.
 * `edges` is indexed like the volume's pages; neighbours may be missing. Tuned on 1,987 real page pairs.
 */
export function seamConfidence(edges: (PageEdges | undefined)[], i: number, rtl: boolean): number {
  const first = edges[i]
  const second = edges[i + 1]
  if (!first || !second) return 0
  // Right-to-left: the first page sits on the right, so its left edge meets the second page's right edge.
  const sa: 'left' | 'right' = rtl ? 'left' : 'right'
  const sb: 'left' | 'right' = rtl ? 'right' : 'left'
  const a = first[sa]
  const b = second[sb]
  const da = std(a)
  const db = std(b)
  if (Math.min(da, db) < 12) return 0
  const m = bestMatch(a, b, 10)
  let c = clamp((m.ncc - 0.45) / 0.4) * clamp((70 - m.mad) / 40) * clamp((Math.min(da, db) / Math.max(da, db) - 0.45) / 0.35)
  const twin = (e: number[], j: number, side: 'left' | 'right'): boolean => {
    const o = edges[j]?.[side]
    if (!o) return false
    const r = bestMatch(e, o, 3)
    return r.ncc > 0.97 && r.mad < 4
  }
  if (twin(a, i - 2, sa) || twin(a, i + 2, sa) || twin(b, i - 1, sb) || twin(b, i + 3, sb)) c = Math.min(c, 0.25)
  return Math.round(c * 1000) / 1000
}

/** Effective links (manual decisions first, then confident detections) and leftover suggestions, keyed by first page id. */
export function resolveSpreads(rows: SpreadRow[], autoEnabled: boolean): { links: Map<number, SpreadLink>; suggestions: Map<number, SpreadRow> } {
  const links = new Map<number, SpreadLink>()
  const suggestions = new Map<number, SpreadRow>()
  const used = new Set<number>()
  const take = (r: SpreadRow): boolean => {
    if (used.has(r.firstPageId) || used.has(r.secondPageId)) return false
    used.add(r.firstPageId)
    used.add(r.secondPageId)
    return true
  }
  for (const r of rows) if (r.manual === 'linked' && take(r)) links.set(r.firstPageId, { ...r, source: 'manual' })
  if (!autoEnabled) return { links, suggestions }
  const auto = rows.filter((r) => r.manual == null && (r.autoConfidence ?? 0) >= SUGGEST).sort((x, y) => y.autoConfidence! - x.autoConfidence!)
  for (const r of auto) if (r.autoConfidence! >= AUTO_LINK && take(r)) links.set(r.firstPageId, { ...r, source: 'auto' })
  for (const r of auto) if (r.autoConfidence! < AUTO_LINK && take(r)) suggestions.set(r.firstPageId, r)
  return { links, suggestions }
}

export interface Unit {
  pages: number[] // page indices in reading order
  link?: SpreadLink
}

/** Groups pages into what is shown at once. Linked spreads always stay together; landscape pages stand alone. */
export function buildUnits(pages: Page[], mode: 'single' | 'double' | 'vertical', coverAlone: boolean, shift: boolean, links: Map<number, SpreadLink>): Unit[] {
  const linkAt = (i: number): SpreadLink | undefined => {
    const l = pages[i] && links.get(pages[i].id)
    return l && pages[i + 1]?.id === l.secondPageId ? l : undefined
  }
  const out: Unit[] = []
  let i = 0
  if (mode === 'double' && shift && pages.length && !linkAt(0)) out.push({ pages: [i++] })
  while (i < pages.length) {
    const link = linkAt(i)
    if (link) {
      out.push({ pages: [i, i + 1], link })
      i += 2
      continue
    }
    const p = pages[i]
    const next = pages[i + 1]
    const alone = mode !== 'double' || (coverAlone && (p.isCover || i === 0) && !shift) || isLandscape(p) || !next || isLandscape(next) || !!linkAt(i + 1)
    if (alone) out.push({ pages: [i++] })
    else (out.push({ pages: [i, i + 1] }), (i += 2))
  }
  return out
}

export interface LayoutPart {
  pageId: number
  aspect: number // page width / height
  x: number // left of the visible part, in units of page height
  y: number
  w: number // visible width
  clipX0: number // visible slice of the page, as fractions of its width
  clipX1: number
}

/** Places pages left to right at a common height of 1, applying the seam correction. */
export function spreadLayout(parts: { pageId: number; aspect: number }[], seam?: SeamAdjust | null): { width: number; height: number; parts: LayoutPart[] } {
  const two = parts.length === 2
  const t = two ? clamp(seam?.trim ?? 0, 0, 0.08) : 0
  const dy = two ? clamp(seam?.offsetY ?? 0, -0.05, 0.05) : 0
  const y0 = Math.min(0, dy)
  let x = 0
  const out = parts.map((p, k) => {
    const clipX0 = two && k === 1 ? t : 0
    const clipX1 = two && k === 0 ? 1 - t : 1
    const part = { pageId: p.pageId, aspect: p.aspect, x, y: (two && k === 0 ? dy : 0) - y0, w: p.aspect * (clipX1 - clipX0), clipX0, clipX1 }
    x += part.w
    return part
  })
  return { width: x, height: 1 + Math.abs(dy), parts: out }
}

/** Maps a rect normalized to one page into a rect normalized to the whole layout (not clamped). */
export function pageRectToLayout(lay: ReturnType<typeof spreadLayout>, pageId: number, r: Rect): Rect | null {
  const p = lay.parts.find((q) => q.pageId === pageId)
  if (!p) return null
  const left = p.x - p.clipX0 * p.aspect // where the page's own x=0 sits
  return { x: (left + r.x * p.aspect) / lay.width, y: (p.y + r.y) / lay.height, w: (r.w * p.aspect) / lay.width, h: r.h / lay.height }
}
