// English PDFs: rebuild paragraphs and chapters from where each printed line sits on its page (no DOM, unit-tested).
import type { PdfLine } from '../../../shared/types'
import { type Chapter, ENGLISH_HEADING, esc, toChapters } from './text'

const ITALIC = /[\uE000\uE001]/g // readPdf marks italics with these two private characters
const SENTENCE_END = /[.!?…:”"’'*]$/
const plain = (s: string): string => s.replace(ITALIC, '')

const common = (values: number[]): number => {
  const n = new Map<number, number>()
  for (const v of values) n.set(v, (n.get(v) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
}
const percentile = (values: number[], p: number): number => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * p)] ?? 0

/** Drops page numbers and running headers: a line set apart at the top or bottom of its page that is only a number, or that sits there on several pages and is not a sentence (a short line of dialogue can repeat too). */
function withoutRunning(pages: PdfLine[][], leading: number): PdfLine[][] {
  const edges = pages.map((lines) => {
    const byY = [...lines].sort((a, b) => b.y - a.y)
    const apart = (i: number, j: number): boolean => byY.length > 1 && Math.abs(byY[i].y - byY[j].y) > leading * 1.5
    return [apart(0, 1) && byY[0], apart(byY.length - 1, byY.length - 2) && byY[byY.length - 1]].filter((l): l is PdfLine => !!l)
  })
  const key = (l: PdfLine): string => `${Math.round(l.y / 3)}|${plain(l.text).replace(/\d+/g, '#').trim()}`
  const seen = new Map<string, number>()
  for (const l of edges.flat()) seen.set(key(l), (seen.get(key(l)) ?? 0) + 1)
  const pageNumber = /^\W*(page\s*)?(\d{1,4}|[ivxlc]+)(\s*(of|\/)\s*\d+)?\W*$/i
  return pages.map((lines, p) => {
    const drop = new Set(edges[p].filter((l) => pageNumber.test(plain(l.text)) || (seen.get(key(l))! >= 3 && !SENTENCE_END.test(plain(l.text)))))
    return lines.filter((l) => !drop.has(l))
  })
}

type Para = { text: string; size: number }

function paragraphs(raw: PdfLine[][]): { paras: Para[]; body: number } {
  const sizes = raw.flat().flatMap((l) => Array<number>(Math.ceil(l.text.length / 10)).fill(Math.round(l.size * 2) / 2))
  const body = common(sizes) || 12
  const isBody = (l: PdfLine): boolean => Math.abs(l.size - body) <= body * 0.12
  const gapsOf = (pages: PdfLine[][]): number[] =>
    pages.flatMap((ls) => ls.slice(1).flatMap((l, i) => (isBody(l) && isBody(ls[i]) && ls[i].y - l.y > body * 0.8 && ls[i].y - l.y < body * 4 ? [ls[i].y - l.y] : [])))
  const leading = percentile(gapsOf(raw), 0.1) || body * 1.2 // the tightest common spacing: lines within one paragraph
  const pages = withoutRunning(raw, leading)
  const gaps = gapsOf(pages)
  const spaced = gaps.filter((g) => g > leading * 1.3).length > gaps.length * 0.1 // paragraphs are set apart by space

  // Each page's own left edge, because left- and right-hand pages have different margins.
  const left = pages.map((ls) => {
    const xs = ls.filter(isBody).map((l) => Math.round(l.x))
    return Math.min(...xs.filter((x) => xs.filter((o) => Math.abs(o - x) <= 1).length >= Math.min(2, xs.length)))
  })
  const width = percentile(pages.flatMap((ls, p) => ls.filter(isBody).map((l) => l.right - left[p])), 0.95)

  const words = new Set(pages.flat().flatMap((l) => plain(l.text).toLowerCase().match(/[\p{L}'’]+([-‐][\p{L}'’]+)*/gu) ?? []))
  const all = pages.flat()
  const hyphenates = all.filter((l) => /\p{L}[-‐]$/u.test(plain(l.text))).length > all.length * 0.03
  const join = (a: string, b: string): string => {
    const soft = a.replace(/\u00AD(?=[\uE000\uE001]*$)/, '')
    if (soft !== a) return soft + b
    const broken = plain(a).match(/([\p{L}'’]+)[-‐]$/u)
    const rest = plain(b).match(/^[\p{Ll}'’]+/u)
    if (broken && rest) {
      const [one, two] = [broken[1].toLowerCase(), rest[0]]
      const drop = words.has(one + two) || (hyphenates && !words.has(`${one}-${two}`) && !words.has(`${one}‐${two}`))
      return (drop ? a.replace(/[-‐](?=[\uE000\uE001]*$)/, '') : a) + b
    }
    return /[-‐–—]$/.test(plain(a)) ? a + b : `${a} ${b}`
  }

  const paras: Para[] = []
  let prev: { l: PdfLine; page: number } | null = null
  pages.forEach((lines, page) => {
    for (const l of lines) {
      const last = paras[paras.length - 1]
      const starts = (): boolean => {
        if (!prev || !last) return true
        const p = prev.l
        if (Math.abs(p.size - l.size) > body * 0.12) return true
        const same = prev.page === page
        const gap = p.y - l.y
        if (!isBody(l)) return !same || gap > l.size * 1.7 || gap < 0 // a heading's own lines stay together
        if (same && (gap > leading * 1.3 || gap < 0)) return true
        const x = l.x - left[page]
        const px = p.x - left[prev.page]
        const end = p.right - left[prev.page]
        // The next word would have fitted on the line above, so the line was ended on purpose.
        const first = plain(l.text).split(/\s/)[0].length * ((l.right - l.x) / Math.max(1, plain(l.text).length))
        if (end + first + body * 1.8 < width) return true
        const sentenceEnd = SENTENCE_END.test(plain(p.text))
        if (x > body * 0.8 && !(Math.abs(x - px) < 2 && !sentenceEnd)) return true // indented
        return !same && spaced && sentenceEnd
      }
      // A drop cap: one oversized letter belongs to the line after it.
      if (last && last.size > body * 1.4 && /^[“"‘']?\p{Lu}$/u.test(plain(last.text)) && isBody(l)) Object.assign(last, { text: last.text + l.text, size: l.size })
      else if (starts()) paras.push({ text: l.text, size: l.size })
      else last.text = join(last.text, l.text)
      prev = { l, page }
    }
  })
  return { paras, body }
}

const html = (s: string): string => esc(s.replace(/\uE001(\s*)\uE000/g, '$1')).replace(/\uE000/g, '<em>').replace(/\uE001/g, '</em>')

export function englishPdf(pages: PdfLine[][]): Chapter[] {
  const { paras, body } = paragraphs(pages)
  const big = (p: Para): boolean => p.size > body * 1.12 && plain(p.text).length <= 200
  const named = (p: Para): boolean => plain(p.text).length <= 120 && ENGLISH_HEADING.test(plain(p.text))
  // Chapters start at large "Chapter 1" headings; without those at plain ones, and without any at every large line.
  const start = [(p: Para) => big(p) && named(p), named, big].find((rule) => paras.some(rule)) ?? big
  const groups: { title: string; blocks: string[]; text: boolean }[] = [{ title: '', blocks: [], text: false }]
  for (const p of paras) {
    let g = groups[groups.length - 1]
    if (start(p)) {
      if (g.text) groups.push((g = { title: '', blocks: [], text: false }))
      g.title = plain(p.text)
    } else if (big(p) && !g.text) g.title += (g.title && ' – ') + plain(p.text)
    else if (!big(p)) g.text = true
    g.blocks.push(start(p) || big(p) ? `<h2>${esc(plain(p.text))}</h2>` : `<p>${html(p.text)}</p>`)
  }
  return toChapters(groups)
}
