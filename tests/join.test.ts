import { expect, it } from 'vitest'
import { joinParts } from '../src/renderer/src/store'
import type { OcrRegion } from '../src/shared/types'

const r = (id: number, pageId: number, x: number, text: string, correctedText: string | null = null): OcrRegion =>
  ({ id, pageId, x, y: 0.1, w: 0.1, h: 0.2, lines: [], text, correctedText, vertical: true, readingOrder: id, confidence: 1, model: 'm', manual: false })

it('joins bubbles in click order, preferring corrections, boxing the first page only', () => {
  const j = joinParts([r(1, 10, 0.6, '早く負けろ'), r(2, 10, 0.1, 'x', 'この死神め'), r(3, 11, 0.9, '!')])!
  expect(j.text).toBe('早く負けろ　この死神め　!')
  expect(j.correctedText).toBeNull()
  expect([j.id, j.pageId, j.x, +j.w.toFixed(2)]).toEqual([1, 10, 0.1, 0.6])
  expect(j.parts?.map((p) => p.id)).toEqual([1, 2, 3])
  expect(joinParts([r(1, 10, 0.6, 'a')])?.parts).toBeUndefined()
  expect(joinParts([])).toBeNull()
})
