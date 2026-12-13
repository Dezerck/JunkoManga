import { expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '.' }, net: {}, nativeImage: {}, protocol: {}, safeStorage: {} }))
const { spreadBox } = await import('../src/main/ocr/index')

it('maps a box across the gutter onto the spread and clips it to the spread', () => {
  const spread = { pages: [{ id: 1, aspect: 0.7 }, { id: 2, aspect: 0.7 }] }
  const r4 = (o: { x: number; y: number; w: number; h: number }) => Object.values(o).map((v) => +v.toFixed(4))
  // From the left page's middle across to the right page's middle: half of the spread, centred.
  const a = spreadBox(1, { x: 0.5, y: 0.2, w: 1, h: 0.1 }, spread)!
  expect(r4(a.layout)).toEqual([0.25, 0.2, 0.5, 0.1])
  expect(r4(a.box)).toEqual([0.5, 0.2, 1, 0.1])
  // Drawn from the right page leftwards (negative x), and running off the spread's right edge: clipped.
  expect(r4(spreadBox(2, { x: -0.5, y: 0, w: 1, h: 1 }, spread)!.layout)).toEqual([0.25, 0, 0.5, 1])
  expect(r4(spreadBox(1, { x: 0.5, y: 0, w: 3, h: 1 }, spread)!.box)).toEqual([0.5, 0, 1.5, 1])
  expect(spreadBox(3, { x: 0, y: 0, w: 1, h: 1 }, spread)).toBeNull()
})
