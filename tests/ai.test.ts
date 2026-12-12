import { expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '.' }, safeStorage: {} }))
const { parseLoose } = await import('../src/main/ai')

it('turns list or object fields from small models into readable text', () => {
  const r = parseLoose('{"natural":"Hi","literal":["a","b"],"grammar":{"騙された":"passive of 騙す","の":"nominaliser"}}')
  expect(r).toEqual({ natural: 'Hi', literal: 'a\nb', grammar: '騙された: passive of 騙す\nの: nominaliser' })
})
