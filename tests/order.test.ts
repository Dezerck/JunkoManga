import { describe, expect, it } from 'vitest'
import { getPath, iou, orderLines, readingOrder } from '../src/main/ocr/order'

describe('readingOrder', () => {
  it('reads top band right-to-left, then the next band', () => {
    const b = (id: string, x: number, y: number) => ({ id, x, y, w: 0.1, h: 0.2 })
    const out = readingOrder([b('bottomLeft', 0.1, 0.6), b('topLeft', 0.2, 0.05), b('topRight', 0.7, 0.1), b('bottomRight', 0.8, 0.55)])
    expect(out.map((o) => o.id)).toEqual(['topRight', 'topLeft', 'bottomRight', 'bottomLeft'])
  })
  it('supports left-to-right', () => {
    const out = readingOrder([{ id: 'r', x: 0.7, y: 0, w: 0.1, h: 0.1 }, { id: 'l', x: 0.1, y: 0, w: 0.1, h: 0.1 }], false)
    expect(out.map((o) => o.id)).toEqual(['l', 'r'])
  })
})

describe('orderLines', () => {
  it('orders vertical columns right to left', () => {
    const col = (text: string, x: number) => ({ text, coords: [[x, 0], [x + 0.01, 0], [x + 0.01, 0.1], [x, 0.1]] })
    expect(orderLines([col('second', 0.4), col('first', 0.5)], true).map((l) => l.text)).toEqual(['first', 'second'])
  })
})

describe('helpers', () => {
  it('computes IoU and dotted paths', () => {
    expect(iou({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 1, h: 1 })).toBe(1)
    expect(iou({ x: 0, y: 0, w: 1, h: 1 }, { x: 2, y: 2, w: 1, h: 1 })).toBe(0)
    expect(getPath({ a: { b: [{ c: 5 }] } }, 'a.b.0.c')).toBe(5)
  })
})
