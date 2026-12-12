// Japanese manga reading order. Pure functions; unit tested in tests/order.test.ts.
import type { OcrLine } from '../../shared/types'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Orders text blocks the way a Japanese reader scans a page: top band first, right-to-left within a band.
 * Blocks join a band when their vertical span overlaps the band by at least 40% of the shorter one.
 * shortcut: band heuristic, not panel-aware; upgrade to panel detection if ordering complaints appear.
 */
export function readingOrder<T extends Box>(blocks: T[], rtl = true): T[] {
  const sorted = [...blocks].sort((a, b) => a.y - b.y)
  const bands: { top: number; bottom: number; items: T[] }[] = []
  for (const b of sorted) {
    const band = bands.find((g) => {
      const overlap = Math.min(g.bottom, b.y + b.h) - Math.max(g.top, b.y)
      return overlap > 0.4 * Math.min(g.bottom - g.top, b.h)
    })
    if (band) {
      band.items.push(b)
      band.top = Math.min(band.top, b.y)
      band.bottom = Math.max(band.bottom, b.y + b.h)
    } else bands.push({ top: b.y, bottom: b.y + b.h, items: [b] })
  }
  bands.sort((a, b) => a.top - b.top)
  return bands.flatMap((g) => g.items.sort((a, b) => (rtl ? b.x + b.w - (a.x + a.w) : a.x - b.x)))
}

const center = (l: OcrLine): [number, number] => {
  const xs = l.coords.map((p) => p[0])
  const ys = l.coords.map((p) => p[1])
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
}

/** Vertical columns read right-to-left; horizontal lines top-to-bottom. */
export function orderLines(lines: OcrLine[], vertical: boolean): OcrLine[] {
  if (lines.some((l) => !l.coords.length)) return lines
  return [...lines].sort((a, b) => (vertical ? center(b)[0] - center(a)[0] : center(a)[1] - center(b)[1]))
}

export const iou = (a: Box, b: Box): number => {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = ix * iy
  return inter / (a.w * a.h + b.w * b.h - inter || 1)
}

/** Reads a dotted path ("data.regions.0.text") from an object; used for custom OCR endpoint mapping. */
export function getPath(obj: unknown, path: string): unknown {
  if (!path) return obj
  return path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), obj)
}
