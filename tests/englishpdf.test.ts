import { describe, expect, it } from 'vitest'
import { englishPdf } from '../src/renderer/src/novel/englishPdf'
import { textChapters } from '../src/renderer/src/novel/text'
import type { PdfLine } from '../src/shared/types'

// A 300 pt wide column of 10 pt text, 6 pt per character; `[text, gap above, indent, size]`.
type L = [text: string, gap?: number, indent?: number, size?: number]
const page = (lines: L[], left = 50, footer?: string): PdfLine[] => {
  let y = 700
  const out = lines.map(([text, gap = 14, indent = 0, size = 10]) => ({ text, x: left + indent, right: left + indent + text.replace(/[\uE000\uE001]/g, '').length * 6, y: (y -= gap), size }))
  return footer ? [...out, { text: footer, x: 200, right: 210, y: 30, size: 8 }] : out
}
const FULL = 'The old man walked along the river until the shore' // 50 characters: a full line

describe('English PDFs', () => {
  it('puts spaces between lines and splits paragraphs at gaps, keeping italics', () => {
    const c = englishPdf([page([['Chapter 1 - It Rains', 14, 60, 20], ['When You Faint.', 22, 60, 20], ['\uE000“Flowers drenched in the rain are truly charming and\uE001', 40], ['\uE000fascinating.”\uE001'], ['Hikaru spoke.', 26], [FULL, 26], ['ended.']])])
    expect(c).toEqual([{ title: 'Chapter 1 - It Rains When You Faint.', html: `<h2>Chapter 1 - It Rains When You Faint.</h2><p><em>“Flowers drenched in the rain are truly charming and fascinating.”</em></p><p>Hikaru spoke.</p><p>${FULL} ended.</p>` }])
  })
  it('splits indented paragraphs, joins them across pages and drops headers and page numbers', () => {
    const c = englishPdf([
      page([[FULL, 14, 15], [FULL], ['ended.'], ['“Yes.”', 14, 15], [FULL, 14, 15]], 50, '1'),
      page([['went on. ' + FULL.slice(9)], ['ended.'], [FULL, 14, 15], [FULL]], 70, '2')
    ])
    expect(c[0].html).toBe(`<p>${FULL} ${FULL} ended.</p><p>“Yes.”</p><p>${FULL} went on. ${FULL.slice(9)} ended.</p><p>${FULL} ${FULL}</p>`)
  })
  it('drops a repeated header but not a repeated line of dialogue', () => {
    const p = (first: string, n: number): PdfLine[] => page([[first], [FULL, 40], [`ended ${n}.`]])
    expect(englishPdf([1, 2, 3].map((n) => p('The Rain Book', n)))[0].html).not.toContain('Rain Book')
    expect(englishPdf([1, 2, 3].map((n) => p('“Really?”', n)))[0].html!.match(/<p>“Really\?”<\/p>/g)).toHaveLength(3)
  })
  it('rejoins hyphenated words but keeps real hyphens', () => {
    const c = englishPdf([page([['Such consideration was rare. He showed her consid-'], ['eration under the wide light of a rainbow-colored'], ['arch, and she thought the light was a rainbow-'], ['colored gift.']])])
    expect(c[0].html).toContain('her consideration under')
    expect(c[0].html).toContain('was a rainbow-colored gift')
  })
  it('starts chapters at headings in English text files and drops blank lines', () => {
    const c = textChapters('Chapter 1: Rain\n\nIt rained (a lot).\n\nPart of me knew.\n\nEpilogue\n\nDone.', 'en')
    expect(c).toEqual([{ title: 'Chapter 1: Rain', html: '<h2>Chapter 1: Rain</h2><p>It rained (a lot).</p><p>Part of me knew.</p>' }, { title: 'Epilogue', html: '<h2>Epilogue</h2><p>Done.</p>' }])
  })
})
