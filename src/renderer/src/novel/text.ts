// Plain-text side of novels (no DOM, unit-tested): TXT/PDF chapters, Aozora ruby, and sentence/word positions.
import type { Language } from '../../../shared/types'

export interface Chapter {
  title: string
  part?: string
  url?: string | null
  html: string | null // null: a web chapter not downloaded yet
}

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** One line of Aozora Bunko / Syosetu text to HTML: ｜漢字《かんじ》, 漢字《かんじ》 and |漢字(かんじ) become ruby; ［＃…］ notes go. */
export function aozora(line: string): string {
  return esc(line.replace(/［＃[^］]*］/g, ''))
    .replace(/[｜|]([^｜|《(（\s]+)[《(（]([^》)）]+)[》)）]/g, '<ruby>$1<rt>$2</rt></ruby>')
    .replace(/([々〆ヵヶ\p{Script=Han}]+)《([^》]+)》/gu, '<ruby>$1<rt>$2</rt></ruby>')
}

const HEADING = /^(第[0-9０-９〇一二三四五六七八九十百千]+[章話部幕節回巻]|プロローグ|エピローグ|序章|終章|間章|幕間|あとがき)/
export const ENGLISH_HEADING = /^((chapter|volume|book|part|act|episode)\s+(\d+|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|(prologue|epilogue|interlude|intermission|afterword|foreword|preface|introduction)\s*($|[:.\-–—\d]))/i
const PER_CHAPTER = 400 // lines; long stretches without headings are split so a chapter opens quickly

/** Titled runs of HTML blocks to chapters; empty runs go, long ones are split. */
export function toChapters(groups: { title: string; blocks: string[] }[]): Chapter[] {
  const out: Chapter[] = []
  for (const g of groups) {
    for (let i = 0; i < g.blocks.length; i += PER_CHAPTER) {
      const n = Math.floor(i / PER_CHAPTER)
      out.push({ title: (g.title || `Part ${out.length + 1}`) + (n > 0 ? ` (${n + 1})` : ''), html: g.blocks.slice(i, i + PER_CHAPTER).join('') })
    }
  }
  return out
}

/** Splits a novel's text into chapters at heading lines (第一章, プロローグ, Chapter 1, …), one paragraph per line. */
export function textChapters(text: string, language: Language = 'ja'): Chapter[] {
  const en = language === 'en'
  // Aozora files explain their notation between two dashed lines near the top; that is not part of the story.
  const lines = text.replace(/\r\n?/g, '\n').replace(/^-{10,}\n[\s\S]*?\n-{10,}\n/m, '').split('\n')
  const groups: { title: string; lines: string[] }[] = [{ title: '', lines: [] }]
  for (const line of lines) {
    const plain = line.replace(/［＃[^］]*］/g, '').replace(/《[^》]*》|[｜|]/g, '').trim()
    if (en ? plain.length <= 80 && ENGLISH_HEADING.test(plain) : plain.length <= 40 && HEADING.test(plain)) groups.push({ title: plain, lines: [] })
    // English paragraphs are spaced by the reader, so their blank lines go.
    if (!en || plain) groups[groups.length - 1].lines.push(line)
  }
  return toChapters(
    groups
      .filter((g) => g.lines.some((l) => l.trim()))
      .map((g) => ({ title: g.title, blocks: g.lines.map((l, j) => (g.title && j === 0 ? `<h2>${aozora(l.trim())}</h2>` : l.trim() ? `<p>${en ? esc(l) : aozora(l)}</p>` : '<p><br></p>')) }))
  )
}

// PDF fonts often map kanji to look-alike radical code points (⻑ for 長, ⼈ for 人), which no dictionary knows.
// Kangxi radicals (U+2F00–2FDF) normalize; the supplement block (U+2E80–2EFF) needs a table.
const RADICALS: Record<string, string> = { '⺟': '母', '⺠': '民', '⻄': '西', '⻆': '角', '⻑': '長', '⻘': '青', '⻝': '食', '⻣': '骨', '⻤': '鬼', '⻩': '黄', '⻫': '斉', '⻭': '歯', '⻯': '竜', '⻲': '亀', '⻨': '麦', '⻁': '虎', '⻃': '巳', '⻊': '足', '⻍': '辶', '⻌': '辶', '⻏': '阝', '⻖': '阝' }
export const fixRadicals = (s: string): string => s.replace(/[\u2E80-\u2EFF\u2F00-\u2FDF]/g, (c) => RADICALS[c] ?? c.normalize('NFKC'))

/** PDF text comes as visual lines; rejoin lines that break mid-sentence. A line ending a sentence, or one starting with an indent or quote, starts a new paragraph. */
export function pdfText(pages: string[]): string {
  return pages
    .map((p) =>
      fixRadicals(p).split('\n').reduce((acc, line) => {
        line = line.trimEnd()
        if (!acc) return line
        return !line || /[。」』！？!?…）)]$/.test(acc) || /^[「『（(　]/.test(line) ? `${acc}\n${line}` : acc + line
      }, '')
    )
    .join('\n')
}

const END = /[。！？!?]/
const CLOSE = /[」』）)】〉》！？!?…]/

/** The sentence around character `at`: from after the previous 。！？ (and the quotes closing it) to the next one. */
export function sentenceAround(text: string, at: number): [number, number] {
  let s = at
  while (s > 0 && !END.test(text[s - 1])) s--
  while (s < at && (CLOSE.test(text[s]) || /\s|　/.test(text[s]))) s++
  let e = at
  while (e < text.length && !END.test(text[e])) e++
  while (e < text.length && (END.test(text[e]) || CLOSE.test(text[e]))) e++
  return [s, e]
}

/** Index of the token covering character `at` of the text the tokens were cut from, or -1. */
export function tokenAt(text: string, tokens: { surface: string }[], at: number): number {
  let pos = 0
  for (let i = 0; i < tokens.length; i++) {
    const start = text.indexOf(tokens[i].surface, pos)
    if (start < 0) continue
    pos = start + tokens[i].surface.length
    if (at >= start && at < pos) return i
  }
  return -1
}

/** "Tawakoto shirizu v01-10 epub" -> "Tawakoto shirizu": drop volume ranges, format words and brackets from a folder name. */
export function seriesName(folder: string): string {
  const name = folder
    .replace(/[[(（【][^\])）】]*[\])）】]/g, ' ')
    .replace(/\b(epub|pdf|txt|novels?|light ?novels?|ln)\b/gi, ' ')
    .replace(/\b(v|vol\.?|volumes?)\s*\d+(\s*[-~〜]\s*\d+)?\b/gi, ' ')
    .replace(/(第?\d+\s*[-~〜]\s*\d+\s*巻|全\d+巻)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return name || folder.trim()
}

/** The volume number at the start of a file name ("01 クビキリサイクル.epub" -> 1), or after "v"/"vol"/"第". */
export function volumeNumber(file: string): number | null {
  const name = file.replace(/^.*[\\/]/, '')
  const m = name.match(/^\s*(\d+(?:\.\d+)?)\b/) ?? name.match(/(?:\bv|\bvol\.?\s*|第)(\d+(?:\.\d+)?)/i)
  return m ? Number(m[1]) : null
}
