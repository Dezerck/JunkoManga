// Importing a novel from a file or a link. Web novels store their contents list now and each episode's text when it is first opened.
import { api } from '../api'
import { useStore } from '../store'
import { epubChapters, genericPage, hasContent, syosetuBase, syosetuToc } from './html'
import { englishPdf } from './englishPdf'
import { type Chapter, pdfText, seriesName, textChapters, volumeNumber } from './text'
import type { Language, Novel, NovelFile } from '../../../shared/types'

export const NOVEL_FILTERS = [{ name: 'Novels (EPUB, PDF, text)', extensions: ['epub', 'pdf', 'txt'] }]
export const isNovelFile = (p: string): boolean => /\.(epub|pdf|txt)$/i.test(p)

const done = (title: string, id: number, verb = 'Imported'): number => {
  window.dispatchEvent(new Event('junko:novels-changed'))
  useStore.getState().toast('ok', `${verb} “${title}”`)
  return id
}

type Into = { series?: string | null; volume?: number | null; quiet?: boolean }

const fileChapters = (f: Exclude<NovelFile, { kind: 'epub' }>, language: Language): Chapter[] =>
  f.kind === 'txt' ? textChapters(f.text, language) : language === 'en' ? englishPdf(f.lines) : textChapters(pdfText(f.pages))

/** Changes a novel's language. PDF and text files are read again, because their paragraphs depend on it. */
export async function setNovelLanguage(n: Novel, language: Language): Promise<void> {
  const f = n.source === 'pdf' || n.source === 'txt' ? await api('novels.read', n.location, language) : null
  await api('novels.setLanguage', n.id, language, f && f.kind !== 'epub' ? fileChapters(f, language) : null)
}

const key = (p: string): string => p.replace(/\\/g, '/').toLowerCase() // the same file however its path is written

export async function importNovelFile(path: string, language: Language, into: Into = {}): Promise<number> {
  const old = (await api('novels.list')).find((n) => key(n.location) === key(path))
  if (old) {
    await setNovelLanguage(old, language)
    if (into.series) await api('novels.setSeries', old.id, into.series, into.volume)
    return into.quiet ? old.id : done(old.title, old.id, 'Updated')
  }
  const f = await api('novels.read', path, language)
  const put = (title: string, n: Omit<Parameters<typeof createNovel>[0], 'title' | 'series' | 'volume' | 'language'>): Promise<number> =>
    createNovel({ title, ...n, language, series: into.series ?? null, volume: into.volume ?? null }).then((id) => (into.quiet ? id : done(title, id)))
  if (f.kind === 'epub') return put(f.title, { author: f.author, source: 'epub', location: path, cover: f.cover, mediaDir: f.mediaDir, chapters: epubChapters(f.chapters) })
  const chapters = fileChapters(f, language)
  return put(f.title, { author: f.kind === 'pdf' ? f.author : null, source: f.kind, location: path, cover: null, mediaDir: null, chapters })
}

const createNovel = (n: Parameters<typeof api<'novels.create'>>[1]): Promise<number> => api('novels.create', n)

/** Import every novel file in a folder as one series. Files already in the library are updated and join the series instead of being imported twice. */
export async function importNovelFolder(dir: string, language: Language, progress: (text: string) => void): Promise<number> {
  const files = await api('novels.filesIn', dir)
  if (!files.length) throw new Error('That folder has no EPUB, PDF or TXT files.')
  const series = seriesName(dir.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, ''))
  const failed: string[] = []
  let first = 0
  for (const [i, file] of files.entries()) {
    progress(`Importing ${i + 1} of ${files.length}…`)
    const volume = volumeNumber(file) ?? i + 1
    try {
      const id = await importNovelFile(file, language, { series, volume, quiet: true })
      first ||= id
    } catch (e) {
      failed.push(`${file.replace(/^.*[\\/]/, '')}: ${(e as Error).message}`)
    }
  }
  window.dispatchEvent(new Event('junko:novels-changed'))
  const ok = files.length - failed.length
  if (!ok) throw new Error(failed.join('\n'))
  useStore.getState().toast(failed.length ? 'info' : 'ok', `Imported “${series}”: ${ok} volume${ok === 1 ? '' : 's'}${failed.length ? `. Skipped ${failed.length}: ${failed.join('; ')}` : ''}`)
  return first
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function importNovelUrl(url: string, language: Language, progress: (text: string) => void): Promise<number> {
  const base = syosetuBase(url)
  if (!base) {
    const page = await api('novels.fetch', url)
    const p = genericPage(page.html)
    if (!hasContent(p.html)) throw new Error('No story text was found on that page.')
    return done(p.title, await api('novels.create', { title: p.title, author: null, source: 'web', location: page.url, cover: null, mediaDir: null, language, chapters: [{ title: p.title, url: page.url, html: p.html }] }))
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
  return done(first.title, await api('novels.create', { title: first.title, author: first.author || null, source: 'web', location: base, cover: null, mediaDir: null, language, chapters }))
}
