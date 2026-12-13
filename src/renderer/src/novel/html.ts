// HTML side of novels: cleaning EPUB chapters and web pages down to text, headings, furigana and local images,
// and reading Syosetu's contents and episode pages. Anything else (scripts, styles, links, layout) is dropped.
import { esc, type Chapter } from './text'

const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'RP', 'SVG', 'TEMPLATE', 'LINK', 'META', 'HEAD', 'TITLE', 'VIDEO', 'AUDIO', 'CANVAS'])
const KEEP = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'RUBY', 'RT', 'RB', 'EM', 'STRONG', 'B', 'I', 'BLOCKQUOTE'])
const BLOCKS = 'p, div, section, article, main, h1, h2, h3, h4, h5, h6, blockquote, ul, ol, li, table, tr, figure, dl, dd, dt'
const BOXES = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'LI', 'TR', 'TD', 'DD', 'DT', 'FIGURE', 'FIGCAPTION', 'CENTER', 'UL', 'OL', 'DL', 'TABLE', 'TBODY', 'BODY'])

export const parseHtml = (html: string): Document => new DOMParser().parseFromString(html, 'text/html')

/** Clean, safe HTML for a node's content. Only images already copied into JunkoManga's media folder are kept. */
export function cleanHtml(root: Node): string {
  let out = ''
  const walk = (n: Node): void => {
    if (n.nodeType === Node.TEXT_NODE) return void (out += esc(n.textContent ?? ''))
    if (n.nodeType !== Node.ELEMENT_NODE) return
    const el = n as Element
    const tag = el.tagName.toUpperCase()
    if (DROP.has(tag)) return
    if (tag === 'IMG') {
      const src = el.getAttribute('src') ?? ''
      if (src.startsWith('junko://media/')) out += `<img src="${esc(src)}" alt="">`
      return
    }
    if (tag === 'BR' || tag === 'HR') return void (out += `<${tag.toLowerCase()}>`)
    // A layout box holding only text is a paragraph; one holding blocks is just walked.
    const wrap = KEEP.has(tag) ? tag.toLowerCase() : BOXES.has(tag) && !el.querySelector(BLOCKS) && el.textContent?.trim() ? 'p' : null
    if (wrap) out += `<${wrap}>`
    el.childNodes.forEach(walk)
    if (wrap) out += `</${wrap}>`
  }
  root.childNodes.forEach(walk)
  return out
}

/** True when cleaned HTML has something to read or look at. */
export const hasContent = (html: string): boolean => /<img /.test(html) || !!html.replace(/<[^>]+>/g, '').replace(/&\w+;/g, ' ').trim()

/** EPUB spine documents → chapters, titled by their first heading. Empty ones (blank pages, leftovers) are dropped. */
export function epubChapters(docs: { title: string; html: string }[]): Chapter[] {
  return docs
    .map((d, i) => {
      const doc = parseHtml(d.html)
      const html = cleanHtml(doc.body)
      const h = doc.querySelector('h1, h2, h3')?.textContent?.trim()
      return { title: (h || d.title || `Chapter ${i + 1}`).slice(0, 120), html }
    })
    .filter((c) => hasContent(c.html))
}

// ── Web pages ─────────────────────────────────────────────────────────────────────────────────────────────

const SYOSETU = /^https?:\/\/(ncode|novel18)\.syosetu\.com\/(n\w+)/i
export const syosetuBase = (url: string): string | null => {
  const m = SYOSETU.exec(url)
  return m ? `https://${m[1].toLowerCase()}.syosetu.com/${m[2].toLowerCase()}/` : null
}
const text = (doc: ParentNode, sel: string): string => doc.querySelector(sel)?.textContent?.trim() ?? ''

/** A Syosetu contents page: title, author, episodes (with the arc each sits under) and how many contents pages there are. */
export function syosetuToc(url: string, html: string, part = ''): { title: string; author: string; pages: number; episodes: Chapter[]; part: string; body: string | null } {
  const doc = parseHtml(html)
  const episodes: Chapter[] = []
  for (const el of doc.querySelectorAll('.p-eplist__chapter-title, .p-eplist__subtitle')) {
    if (el.classList.contains('p-eplist__chapter-title')) part = el.textContent?.trim() ?? ''
    else episodes.push({ title: el.textContent?.trim() ?? '', part, url: new URL(el.getAttribute('href') ?? '', url).href, html: null })
  }
  const last = doc.querySelector('.c-pager__item--last')?.getAttribute('href')
  // A short story has no episode list: its text is on this page.
  const body = episodes.length ? null : syosetuEpisode(html).html
  return {
    title: text(doc, '.p-novel__title'),
    author: text(doc, '.p-novel__author').replace(/^作者[:：]\s*/, ''),
    pages: last ? Number(new URL(last, url).searchParams.get('p')) || 1 : 1,
    episodes,
    part,
    body
  }
}

/** A Syosetu episode: its title and text (foreword and afterword, when present, set off by a rule). */
export function syosetuEpisode(html: string): { title: string; html: string } {
  const doc = parseHtml(html)
  const parts = [...doc.querySelectorAll('.p-novel__body .p-novel__text, .p-novel__text')].filter((el, i, all) => !all.slice(0, i).some((p) => p.contains(el)))
  return { title: text(doc, '.p-novel__title'), html: [...new Set(parts)].map(cleanHtml).filter(hasContent).join('<hr>') }
}

/** Any other page: the element holding the most paragraph text is taken as the story. Layouts vary, so this can pick oddly. */
export function genericPage(html: string): { title: string; html: string } {
  const doc = parseHtml(html)
  let best: Element = doc.body
  let bestScore = 0
  for (const el of doc.body.querySelectorAll('article, main, section, div, td')) {
    let score = 0
    for (const c of el.children) if (c.tagName === 'P') score += c.textContent?.length ?? 0
    for (const c of el.childNodes) if (c.nodeType === Node.TEXT_NODE) score += c.textContent?.trim().length ?? 0
    if (score > bestScore) (best = el), (bestScore = score)
  }
  const title = doc.querySelector('h1')?.textContent?.trim() || doc.title.trim() || 'Web page'
  return { title: title.slice(0, 200), html: cleanHtml(best) }
}

export const webChapter = (url: string, html: string): { title: string; html: string } => (syosetuBase(url) ? syosetuEpisode(html) : genericPage(html))
