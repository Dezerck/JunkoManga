import { describe, expect, it } from 'vitest'
import { aozora, fixRadicals, pdfText, sentenceAround, textChapters, tokenAt } from '../src/renderer/src/novel/text'

describe('novel text', () => {
  it('turns Aozora and Syosetu ruby into <ruby> and drops notes', () => {
    expect(aozora('｜明日《あした》は晴れ［＃「晴れ」に傍点］')).toBe('<ruby>明日<rt>あした</rt></ruby>は晴れ')
    expect(aozora('吾輩《わがはい》は猫')).toBe('<ruby>吾輩<rt>わがはい</rt></ruby>は猫')
    expect(aozora('|菜月(なつき)・<b>')).toBe('<ruby>菜月<rt>なつき</rt></ruby>・&lt;b&gt;')
  })
  it('splits chapters at headings and skips the Aozora notation block', () => {
    const t = '吾輩は猫である\n夏目漱石\n-------------------------------------------------------\n【テキスト中に現れる記号について】\n-------------------------------------------------------\n第一章\n　本文。\n\n第二章［＃「第二章」は中見出し］\n　続き。'
    const c = textChapters(t)
    expect(c.map((x) => x.title)).toEqual(['Part 1', '第一章', '第二章'])
    expect(c[1].html).toBe('<h2>第一章</h2><p>　本文。</p><p><br></p>')
    expect(c[0].html).not.toContain('記号')
  })
  it('rejoins PDF lines that break mid-sentence', () => {
    expect(pdfText(['　彼は走っ\nた。\n「待て」\n　次の段落'])).toBe('　彼は走った。\n「待て」\n　次の段落')
  })
  it('maps PDF radical look-alikes back to kanji', () => {
    expect(fixRadicals('彼は⻑い道、主⼈は')).toBe('彼は長い道、主人は')
    expect(pdfText(['⻑い'])).toBe('長い')
  })
  it('finds the sentence and the word under a click', () => {
    const p = '「嘘だろ。」彼は言った。そして走った！'
    const [s, e] = sentenceAround(p, p.indexOf('言'))
    expect(p.slice(s, e)).toBe('彼は言った。')
    expect(p.slice(...sentenceAround(p, 1))).toBe('「嘘だろ。」')
    expect(tokenAt('彼は言った', [{ surface: '彼' }, { surface: 'は' }, { surface: '言っ' }, { surface: 'た' }], 3)).toBe(2)
  })
})

describe('novel folders', () => {
  it('names a series from its folder and numbers volumes from file names', async () => {
    const { seriesName, volumeNumber } = await import('../src/renderer/src/novel/text')
    expect(seriesName('Tawakoto shirizu v01-10 epub')).toBe('Tawakoto shirizu')
    expect(seriesName('[作者] 戯言シリーズ 全10巻 (EPUB)')).toBe('戯言シリーズ')
    expect(seriesName('epub')).toBe('epub')
    expect(volumeNumber('D:\\x\\01 クビキリサイクル.epub')).toBe(1)
    expect(volumeNumber('/x/Re Zero v12.epub')).toBe(12)
    expect(volumeNumber('/x/第3巻.txt')).toBe(3)
    expect(volumeNumber('/x/あとがき.txt')).toBe(null)
  })
})
