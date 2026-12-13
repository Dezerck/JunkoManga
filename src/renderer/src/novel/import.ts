// Importing a novel from a file or a link. Web novels store their contents list now and each episode's text when it is first opened.
import { api } from '../api'
import { useStore } from '../store'
import { epubChapters, genericPage, hasContent, syosetuBase, syosetuToc } from './html'
import { pdfText, textChapters } from './text'

export const NOVEL_FILTERS = [{ name: 'Novels (EPUB, PDF, text)', extensions: ['epub', 'pdf', 'txt'] }]
export const isNovelFile = (p: string): boolean => /\.(epub|pdf|txt)$/i.test(p)

const done = (title: string, id: number): number => {
  window.dispatchEvent(new Event('junko:novels-changed'))
  useStore.getState().toast('ok', `Imported “${title}”`)
  return id
}

export async function importNovelFile(path: string): Promise<number> {
  const f = await api('novels.read', path)
  if (f.kind === 'epub') {
    const chapters = epubChapters(f.chapters)
    return done(f.title, await api('novels.create', { title: f.title, author: f.author, source: 'epub', location: path, cover: f.cover, mediaDir: f.mediaDir, chapters }))
  }
  const chapters = textChapters(f.kind === 'pdf' ? pdfText(f.pages) : f.text)
  return done(f.title, await api('novels.create', { title: f.title, author: f.kind === 'pdf' ? f.author : null, source: f.kind, location: path, cover: null, mediaDir: null, chapters }))
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function importNovelUrl(url: string, progress: (text: string) => void): Promise<number> {
  const base = syosetuBase(url)
  if (!base) {
    const page = await api('novels.fetch', url)
    const p = genericPage(page.html)
    if (!hasContent(p.html)) throw new Error('No story text was found on that page.')
    return done(p.title, await api('novels.create', { title: p.title, author: null, source: 'web', location: page.url, cover: null, mediaDir: null, chapters: [{ title: p.title, url: page.url, html: p.html }] }))
  }
  // Syosetu: read every contents page (100 episodes each), politely one at a time.
  progress('Reading the contents…')
  const first = syosetuToc(base, (await api('novels.fetch', base)).html)
  if (!first.title) throw new Error('That Syosetu page has no novel on it. It may have been deleted.')
  const episodes = [...first.episodes]
  let part = first.part
  for (let p = 2; p <= first.pages; p++) {
    progress(`Reading the contents (page ${p} of ${first.pages})…`)
    await pause(400)
    const next = syosetuToc(base, (await api('novels.fetch', `${base}?p=${p}`)).html, part)
    episodes.push(...next.episodes)
    part = next.part
  }
  const chapters = episodes.length ? episodes : [{ title: first.title, url: base, html: first.body }]
  return done(first.title, await api('novels.create', { title: first.title, author: first.author || null, source: 'web', location: base, cover: null, mediaDir: null, chapters }))
}
