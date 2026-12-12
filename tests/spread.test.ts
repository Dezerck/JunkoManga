import { describe, expect, it } from 'vitest'
import { AUTO_LINK, buildUnits, dimsCompatible, pageRectToLayout, resolveSpreads, seamConfidence, spreadLayout, type PageEdges, type SpreadRow } from '../src/shared/spread'
import type { Page } from '../src/shared/types'

// Deterministic "artwork": a bumpy luminance profile down a page edge.
const art = (seed: number, n = 480): number[] => Array.from({ length: n }, (_, y) => 128 + 90 * Math.sin(y / (7 + seed)) * Math.cos(y / (23 + 2 * seed)))
const blank = (n = 480): number[] => Array(n).fill(250)
const page = (left: number[], right: number[]): PageEdges => ({ left, right })

describe('seamConfidence (right-to-left)', () => {
  it('is high when the artwork continues across the seam, even with a small vertical offset', () => {
    const seam = art(1)
    const shifted = [...seam.slice(3), 0, 0, 0].map((v, i) => (i >= 477 ? seam[476] : v))
    // First page (right side) has the seam on its left; second page (left side) has it on its right.
    expect(seamConfidence([page(seam, art(5)), page(art(9), shifted)], 0, true)).toBeGreaterThanOrEqual(AUTO_LINK)
  })
  it('is zero when either inner edge is a blank margin', () => {
    expect(seamConfidence([page(blank(), art(2)), page(art(3), blank())], 0, true)).toBe(0)
  })
  it('is low for unrelated artwork', () => {
    expect(seamConfidence([page(art(1), art(2)), page(art(3), art(8))], 0, true)).toBeLessThan(0.3)
  })
  it('ignores a frame that repeats every other page', () => {
    const frame = art(4)
    const edges = [page(frame, art(6)), page(art(7), frame), page(frame, art(6)), page(art(7), frame)]
    expect(seamConfidence(edges, 1, true)).toBeLessThanOrEqual(0.25)
  })
  it('uses the other edges for left-to-right books', () => {
    const seam = art(2)
    expect(seamConfidence([page(art(5), seam), page(seam, art(9))], 0, false)).toBeGreaterThanOrEqual(AUTO_LINK)
    expect(seamConfidence([page(art(5), seam), page(seam, art(9))], 0, true)).toBeLessThan(0.3)
  })
})

const row = (first: number, conf: number | null, manual: SpreadRow['manual'] = null): SpreadRow => ({ firstPageId: first, secondPageId: first + 1, autoConfidence: conf, manual, swapped: false, seam: null })

describe('resolveSpreads', () => {
  it('lets manual decisions beat detection and keeps pairs from overlapping', () => {
    const { links, suggestions } = resolveSpreads([row(1, 0.9), row(2, 0.95), row(5, 0.2, 'linked'), row(8, 0.99, 'unlinked'), row(10, 0.4)], true)
    expect([...links.keys()].sort()).toEqual([2, 5]) // 1–2 overlaps the stronger 2–3; 8–9 was unlinked by the user
    expect(links.get(5)!.source).toBe('manual')
    expect([...suggestions.keys()]).toEqual([10])
  })
  it('keeps only manual links when detection is off', () => {
    const { links, suggestions } = resolveSpreads([row(1, 0.9), row(5, null, 'linked')], false)
    expect([...links.keys()]).toEqual([5])
    expect(suggestions.size).toBe(0)
  })
})

const mk = (n: number, wide: number[] = []): Page[] =>
  Array.from({ length: n }, (_, i) => ({ id: 100 + i, volumeId: 1, idx: i, fileName: `${i}.jpg`, width: wide.includes(i) ? 1688 : 844, height: 1200, isCover: i === 0, ocrStatus: 'none', ocrError: null }))
const links = (...firstIdx: number[]) => resolveSpreads(firstIdx.map((i) => row(100 + i, null, 'linked')), true).links

describe('buildUnits', () => {
  it('shows a linked pair together in single-page mode, so one page turn passes both', () => {
    expect(buildUnits(mk(5), 'single', true, false, links(2)).map((u) => u.pages)).toEqual([[0], [1], [2, 3], [4]])
  })
  it('re-aligns two-page mode around a spread', () => {
    // Without links: [0] [1,2] [3,4] [5]. With 2–3 linked, 1 stands alone and pairing resumes after the spread.
    expect(buildUnits(mk(6), 'double', true, false, new Map()).map((u) => u.pages)).toEqual([[0], [1, 2], [3, 4], [5]])
    expect(buildUnits(mk(6), 'double', true, false, links(2)).map((u) => u.pages)).toEqual([[0], [1], [2, 3], [4, 5]])
  })
  it('never pairs a landscape page', () => {
    expect(buildUnits(mk(5, [2]), 'double', true, false, new Map()).map((u) => u.pages)).toEqual([[0], [1], [2], [3, 4]])
    expect(dimsCompatible(mk(3, [1])[0], mk(3, [1])[1])).toBe(false)
  })
})

describe('spreadLayout', () => {
  it('places pages edge to edge, trimming the inner edges and offsetting the left page', () => {
    const lay = spreadLayout([{ pageId: 1, aspect: 0.7 }, { pageId: 2, aspect: 0.7 }], { trim: 0.05, offsetY: 0.02 })
    expect(lay.width).toBeCloseTo(0.7 * 0.95 * 2)
    expect(lay.height).toBeCloseTo(1.02)
    expect(lay.parts[0]).toMatchObject({ x: 0, y: 0.02, clipX0: 0, clipX1: 0.95 })
    expect(lay.parts[1].x).toBeCloseTo(0.665)
    expect(lay.parts[1]).toMatchObject({ y: 0, clipX0: 0.05, clipX1: 1 })
  })
  it('maps a rect on either page into spread coordinates', () => {
    const lay = spreadLayout([{ pageId: 1, aspect: 0.7 }, { pageId: 2, aspect: 0.7 }])
    expect(pageRectToLayout(lay, 1, { x: 0.5, y: 0.25, w: 0.5, h: 0.5 })).toEqual({ x: 0.25, y: 0.25, w: 0.25, h: 0.5 })
    expect(pageRectToLayout(lay, 2, { x: 0, y: 0, w: 1, h: 1 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 })
  })
})
