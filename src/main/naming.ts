// Pure helpers for import: natural sorting and Japanese volume-name parsing. Unit tested in tests/naming.test.ts.

export const IMAGE_EXT = /\.(jpe?g|png|webp|bmp|gif|avif)$/i
export const ARCHIVE_EXT = /\.(cbz|zip)$/i

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' })
export const naturalCompare = (a: string, b: string): number => collator.compare(toHalfWidth(a), toHalfWidth(b))

export function toHalfWidth(s: string): string {
  return s.replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
}

const KANJI_DIGITS: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

export function kanjiToNumber(s: string): number | null {
  if (!/^[〇零一二三四五六七八九十百千]+$/.test(s)) return null
  let total = 0
  let cur = 0
  for (const c of s) {
    if (c in KANJI_DIGITS) cur = cur * 10 + KANJI_DIGITS[c]
    else {
      const mult = c === '十' ? 10 : c === '百' ? 100 : 1000
      total += (cur || 1) * mult
      cur = 0
    }
  }
  return total + cur
}

export interface ParsedName {
  author: string | null
  series: string | null
  number: number | null
}

/** Parses names like "[迫稔雄] 嘘喰い 第48巻 別スキャン", "Usogui v48", "嘘喰い 48巻", "Vol.12". */
export function parseVolumeName(raw: string): ParsedName {
  let name = toHalfWidth(raw.replace(ARCHIVE_EXT, '')).trim()
  let author: string | null = null
  const authorMatch = name.match(/^[[【(（]([^\]】)）]+)[\]】)）]\s*/)
  if (authorMatch) {
    author = authorMatch[1].trim()
    name = name.slice(authorMatch[0].length)
  }
  const patterns: RegExp[] = [
    /第\s*([0-9]+(?:\.[0-9]+)?|[〇零一二三四五六七八九十百千]+)\s*巻/,
    /(?:^|[\s_\-])(?:vol(?:ume)?\.?|v)\s*([0-9]+(?:\.[0-9]+)?)(?![0-9])/i,
    /([0-9]+(?:\.[0-9]+)?)\s*巻/,
    /巻\s*([0-9]+)/,
    /(?:^|\s)([0-9]{1,3})(?:\s|$)/
  ]
  for (const re of patterns) {
    const m = name.match(re)
    if (!m) continue
    const number = /^[0-9.]+$/.test(m[1]) ? parseFloat(m[1]) : kanjiToNumber(m[1])
    const series = name.slice(0, m.index).replace(/[\s_\-–—:：]+$/, '').trim()
    return { author, series: series || null, number }
  }
  return { author, series: name || null, number: null }
}

/** Cover detection: an explicit "cover"/"表紙" file wins, else the first page. */
export function coverCandidates(files: string[]): string[] {
  return files.filter((f) => /cover|表紙|カバー/i.test(f.split(/[\\/]/).pop() || ''))
}

/** Sorts pages naturally, putting explicit cover files first. */
export function sortPages(files: string[]): string[] {
  const covers = new Set(coverCandidates(files))
  return [...files].sort((a, b) => Number(covers.has(b)) - Number(covers.has(a)) || naturalCompare(a, b))
}
