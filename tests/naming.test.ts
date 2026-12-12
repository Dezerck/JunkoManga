import { describe, expect, it } from 'vitest'
import { kanjiToNumber, naturalCompare, parseVolumeName, sortPages } from '../src/main/naming'

describe('parseVolumeName', () => {
  it('parses the Usogui scan folder format', () => {
    expect(parseVolumeName('[迫稔雄] 嘘喰い 第48巻 別スキャン')).toEqual({ author: '迫稔雄', series: '嘘喰い', number: 48 })
  })
  it('handles full-width digits, kanji numerals, vol/v patterns and archives', () => {
    expect(parseVolumeName('嘘喰い 第４９巻').number).toBe(49)
    expect(parseVolumeName('嘘喰い 第四十一巻').number).toBe(41)
    expect(parseVolumeName('Usogui v41').series).toBe('Usogui')
    expect(parseVolumeName('Usogui Vol.12.cbz')).toMatchObject({ series: 'Usogui', number: 12 })
    expect(parseVolumeName('嘘喰い 07巻').number).toBe(7)
  })
  it('returns null number when there is none', () => {
    expect(parseVolumeName('Oneshot').number).toBeNull()
  })
})

describe('sorting', () => {
  it('sorts naturally and puts cover files first', () => {
    expect(sortPages(['00010.jpeg', '00002.jpeg', '00cover (1).jpeg', '00001.jpeg'])).toEqual(['00cover (1).jpeg', '00001.jpeg', '00002.jpeg', '00010.jpeg'])
    expect(['p10', 'p9', 'p100'].sort(naturalCompare)).toEqual(['p9', 'p10', 'p100'])
  })
  it('converts kanji numerals', () => {
    expect(kanjiToNumber('百二十三')).toBe(123)
    expect(kanjiToNumber('十')).toBe(10)
  })
})
