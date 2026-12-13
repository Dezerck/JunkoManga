// Importing a novel from a file or a link. Web novels store their contents list now and each episode's text when it is first opened.
import { api } from '../api'
import { useStore } from '../store'
import { epubChapters, genericPage, hasContent, syosetuBase, syosetuToc } from './html'
import { pdfText, seriesName, textChapters, volumeNumber } from './text'

export const NOVEL_FILTERS = [{ name: 'Novels (EPUB, PDF, text)', extensions: ['epub', 'pdf', 'txt'] }]
export const isNovelFile = (p: string): boolean => /\.(epub|pdf|txt)$/i.test(p)

const done = (title: string, id: number): number => {
  window.dispatchEvent(new Event('junko:novels-changed'))
  useStore.getState().toast('ok', `Imported “${title}”`)
  return id
}

type Into = { series?: string | null; volume?: number | null; quiet?: boolean }

export async function importNovelFile(path: string, into: Into = {}): Promise<number> {
  const f = await api('novels.read', path)
  const put = (title: string, n: Omit<Parameters<typeof createNovel>[0], 'title' | 'series' | 'volume'>): Promise<number> =>
    createNovel({ title, ...n, series: into.series ?? null, volume: into.volume ?? null }).then((id) => (into.quiet ? id : done(title, id)))
  if (f.kind === 'epub') return put(f.title, { author: f.author, source: 'epub', location: path, cover: f.cover, mediaDir: f.mediaDir, chapters: epubChapters(f.chapters) })
  const chapters = textChapters(f.kind === 'pdf' ? pdfText(f.pages) : f.text)
  return put(f.title, { author: f.kind === 'pdf' ? f.author : null, source: f.kind, location: path, cover: null, mediaDir: null, chapters })
}

const createNovel = (n: Parameters<typeof api<'novels.create'>>[1]): Promise<number> => api('novels.create', n)

/** Import every novel file in a folder as one series. Files already in the library join the series instead of being imported twice. */
export async function importNovelFolder(dir: string, progress: (text: string) => void): Promise<number> {
  const files = await api('novels.filesIn', dir)
  if (!files.length) throw new Error('That folder has no EPUB, PDF or TXT files.')
  const series = seriesName(dir.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, ''))
  const key = (p: string): string => p.replace(/\\/g, '/').toLowerCase() // the same file however its path is written
  const have = new Map((await api('novels.list')).map((n) => [key(n.location), n.id]))
  const failed: string[] = []
  let first = 0
  for (const [i, file] of files.entries()) {
    progress(`Importing ${i + 1} of ${files.length}…`)
    const volume = volumeNumber(file) ?? i + 1
    try {
      const old = have.get(key(file))
      const id = old ?? (await importNovelFile(file, { series, volume, quiet: true }))
      if (old) await api('novels.setSeries', old, series, volume)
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
