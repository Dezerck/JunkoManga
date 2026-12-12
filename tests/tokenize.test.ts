import { describe, expect, it } from 'vitest'
import { furigana, tokenize } from '../src/main/dict/tokenize'

const words = async (s: string) => (await tokenize(s)).filter((t) => t.isWord)

describe('deinflection via tokenizer', () => {
  it.each([
    ['勝った', '勝つ', 'past'],
    ['負けない', '負ける', 'negative'],
    ['騙された', '騙す', 'passive / potential'],
    ['食べている', '食べる', 'ongoing / resulting state (～ている)']
  ])('%s -> %s', async (input, base, label) => {
    const w = await words(input)
    expect(w).toHaveLength(1)
    expect(w[0].base).toBe(base)
    expect(w[0].surface).toBe(input)
    expect(w[0].conjugation).toContain(label)
  })
  it('keeps nouns and copula separate (ギャンブルだろ)', async () => {
    const w = await words('ギャンブルだろ…')
    expect(w.map((t) => t.surface)).toEqual(['ギャンブル', 'だろ'])
    expect(w[1].base).toBe('だ')
  })
  it('groups compounds the dictionary knows', async () => {
    const toks = await tokenize('屋形越え', (s) => s === '屋形越え')
    expect(toks[0].surface).toBe('屋形越え')
  })
})

describe('furigana', () => {
  it('puts ruby only over kanji', () => {
    expect(furigana('食べる', 'たべる')).toEqual([{ text: '食', ruby: 'た' }, { text: 'べる' }])
    expect(furigana('引き出し', 'ヒキダシ')).toEqual([{ text: '引', ruby: 'ひ' }, { text: 'き' }, { text: '出', ruby: 'だ' }, { text: 'し' }])
    expect(furigana('ギャンブル', 'ギャンブル')).toEqual([{ text: 'ギャンブル' }])
  })
})

describe('readings the user taught', () => {
  it('overrides a name and joins the tokens it spans', async () => {
    const { applyReadings } = await import('../src/main/dict/tokenize')
    const text = '潔世一…!?'
    const toks = applyReadings(await tokenize(text), text, new Map([['潔', 'いさぎ'], ['世一', 'よいち']]))
    const w = toks.filter((t) => t.isWord)
    expect(w.map((t) => [t.surface, t.reading])).toEqual([['潔', 'いさぎ'], ['世一', 'よいち']])
    expect(w[0].furigana).toEqual([{ text: '潔', ruby: 'いさぎ' }])
    expect(toks.map((t) => t.surface).join('')).toBe(text)
    // A longer word that merely starts with the name is left alone.
    expect((applyReadings(await tokenize('潔い'), '潔い', new Map([['潔', 'いさぎ']])))[0].surface).toBe('潔い')
  })
})
