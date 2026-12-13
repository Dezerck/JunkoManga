import { describe, expect, it } from 'vitest'
import { findNames, resolveSelection, visibleCharacters, type CharacterFact } from '../src/shared/characters'

const fact = (id: number, characterId: number, kind: CharacterFact['kind'], value: string, reading = '', pos: [number, number] | null = null): CharacterFact => ({
  id, characterId, kind, value, reading, romaji: '', volumeId: pos?.[0] ?? null, pageIdx: pos?.[1] ?? null
})
// Volume ids 10 and 20, read in that order.
const order = new Map([[10, 0], [20, 1]])
const chars = [{ id: 1, volumeId: 10, pageIdx: 7 }, { id: 2, volumeId: 20, pageIdx: 50 }]
const facts = [
  fact(1, 1, 'name', '朝倉 蓮', 'あさくら れん'),
  fact(2, 1, 'alias', '朝倉', 'あさくら'),
  fact(3, 1, 'alias', '蓮', 'れん'),
  fact(4, 1, 'portrait', 'characters/old.png'),
  fact(5, 1, 'alias', 'レン', 'れん', [20, 37]),
  fact(6, 1, 'portrait', 'characters/new.png', '', [20, 37]),
  fact(7, 2, 'name', '朝倉 透', 'あさくら とおる'),
  fact(8, 2, 'alias', '朝倉', 'あさくら')
]

describe('character visibility', () => {
  it('shows nothing before the first appearance', () => {
    expect(visibleCharacters(chars, facts, order, { volumeId: 10, pageIdx: 6 })).toEqual([])
  })
  it('follows the reading position both ways', () => {
    const early = visibleCharacters(chars, facts, order, { volumeId: 10, pageIdx: 25 })
    expect(early.map((c) => c.id)).toEqual([1])
    expect(early[0].portrait).toBe('characters/old.png')
    expect(early[0].aliases.map((a) => a.text)).toEqual(['朝倉', '蓮'])
    const later = visibleCharacters(chars, facts, order, { volumeId: 20, pageIdx: 37 })
    expect(later[0].portrait).toBe('characters/new.png')
    expect(later[0].aliases.map((a) => a.text)).toContain('レン')
    expect(later.map((c) => c.id)).toEqual([1]) // 透 appears later in vol 2
    expect(visibleCharacters(chars, facts, order, { volumeId: 10, pageIdx: 25 })[0].portrait).toBe('characters/old.png')
  })
  it('hides details from volumes whose order is unknown', () => {
    expect(visibleCharacters(chars, [...facts, fact(9, 1, 'note', 'spoiler', '', [99, 0])], order, { volumeId: 20, pageIdx: 60 })[0].note).toBe('')
    expect(visibleCharacters(chars, facts, order, { volumeId: 99, pageIdx: 0 })).toEqual([])
  })
})

describe('name matching', () => {
  const all = visibleCharacters(chars, facts, order, { volumeId: 20, pageIdx: 60 })
  const ren = all.filter((c) => c.id === 1)
  it('prefers the longest name and reports where it is', () => {
    expect(findNames('朝倉蓮、待って！', all)).toEqual([{ start: 0, end: 3, form: '朝倉蓮', ids: [1] }])
    expect(findNames('朝倉 蓮！', all)[0]).toMatchObject({ start: 0, end: 4, form: '朝倉蓮' })
  })
  it('keeps one-kanji names apart from words', () => {
    expect(findNames('蓮、待って', ren).map((m) => m.form)).toEqual(['蓮'])
    expect(findNames('蓮くん！', ren).map((m) => m.form)).toEqual(['蓮'])
    expect(findNames('蓮様', ren).map((m) => m.form)).toEqual(['蓮'])
    expect(findNames('蓮根を食べた', ren)).toEqual([])
    expect(findNames('レンジで温めて', ren)).toEqual([])
  })
  it('treats width differences as the same name', () => {
    expect(findNames('ﾚﾝ！', ren).map((m) => m.form)).toEqual(['レン'])
  })
  it('lists every person who shares a name', () => {
    expect(resolveSelection('朝倉', all)?.ids).toEqual([1, 2])
  })
  it('resolves a clicked token to the name around it', () => {
    expect(resolveSelection('蓮', all, '朝倉蓮、待って', 2)?.form).toBe('朝倉蓮')
    expect(resolveSelection('蓮根', all, '蓮根を食べた', 0)).toBeNull()
    expect(resolveSelection('蓮くん', ren)?.form).toBe('蓮')
    expect(resolveSelection('凪', all)).toBeNull()
  })
})

