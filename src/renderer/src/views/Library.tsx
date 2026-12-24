import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ArrowLeft, BookOpen, BookText, FileText, Globe, Loader2, FolderInput, FolderSearch, ImagePlus, Pencil, ScanText, Star, Trash2, FileArchive } from 'lucide-react'
import { api, mediaUrl, thumbUrl } from '../api'
import { attempt, onAction, useStore } from '../store'
import { Badge, Button, cx, Dialog, Empty, Field, IconButton, Input, Progress, Select } from '../ui'
import type { Language, Novel, Series, Volume } from '../../../shared/types'
import type { CoverStyle } from '../../../shared/settings'
import { BookFace, CollectionStrip, LanguageSelect, LanguageTag, NoMatches, ReadAction, seriesCover, Shelf, ShelfHeader } from '../components/Shelf'
import { fraction, initialQuery, shelfItems, type ShelfQuery, type Collection } from '../shelfQuery'
import { importNovelUrl, NOVEL_FILTERS, setNovelLanguage } from '../novel/import'

function useLibrary(): { series: Series[]; reload: () => void } {
  const [series, setSeries] = useState<Series[]>([])
  const reload = useCallback(() => void api('library.series').then(setSeries), [])
  useEffect(() => {
    reload()
    window.addEventListener('junko:library-changed', reload)
    return () => window.removeEventListener('junko:library-changed', reload)
  }, [reload])
  return { series, reload }
}

// ── Series ⇄ volumes navigation ─────────────────────────────────────────────────────────────────────────────
// A View Transition morphs the clicked cover and title into the series screen (and back); headers cross-fade,
// volume covers rise in with a short stagger. Data and thumbnails are loaded before the transition starts, so
// no frame is blank. Reduced-motion users get an instant switch.

const volCache = new Map<number, Volume[]>()
const volLoading = new Map<number, Promise<Volume[]>>()
function loadVolumes(id: number): Promise<Volume[]> {
  let p = volLoading.get(id)
  if (!p) {
    p = api('library.volumes', id)
      .then((v) => (volCache.set(id, v), v))
      .finally(() => volLoading.delete(id))
    volLoading.set(id, p)
  }
  return p
}
const decoded = new Set<string>()
/** Decodes cover thumbnails ahead of time; waits at most `ms`. */
function preloadCovers(vols: Volume[], ms: number): Promise<void> {
  const urls = vols.slice(0, 18).flatMap((v) => (v.coverPageId ? [thumbUrl(v.coverPageId)] : [])).filter((u) => !decoded.has(u))
  const all = Promise.allSettled(
    urls.map((u) => {
      const im = new Image()
      im.src = u
      return im.decode().then(() => void decoded.add(u))
    })
  ).then(() => undefined)
  return Promise.race([all, new Promise<void>((r) => setTimeout(r, ms))])
}
export const prefetchSeries = (id: number): void => void loadVolumes(id).then((v) => preloadCovers(v, 0), () => undefined)

let navSeq = 0
let vtGen = 0
let named: HTMLElement[] = []
const clearNames = (): void => {
  for (const el of named) el.style.viewTransitionName = ''
  named = []
}
type Ends = { card: ParentNode | null; screen: ParentNode | null }
/** Names the shared elements: cover and title inside `card`, header and body of `screen`. */
function tag({ card, screen }: Ends, subtle: boolean): void {
  for (const k of subtle ? ['head', 'body'] : ['cover', 'title', 'head', 'body']) {
    const el = (k === 'cover' || k === 'title' ? card : screen)?.querySelector(`[data-vt="${k}"]`)
    if (el instanceof HTMLElement) {
      el.style.viewTransitionName = `vt-${k}`
      named.push(el)
    }
  }
}
function navigate(dir: 'forward' | 'back', update: () => void, from: () => Ends, to: () => Ends, kind: 'series' | 'section' = 'series'): void {
  // Instant, or reduced motion: switch at once. Subtle: header and content fade and slide. Animated: the full morph.
  const motion = useStore.getState().settings.motion
  if (motion === 'instant' || !document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return update()
  const request = navSeq
  const gen = ++vtGen
  clearNames() // an interrupted transition may have left names behind
  tag(from(), motion === 'subtle')
  document.documentElement.dataset.vt = dir
  document.documentElement.dataset.vtKind = kind
  document.documentElement.dataset.vtMotion = motion
  const t = document.startViewTransition(() => {
    if (gen !== vtGen || request !== navSeq || useStore.getState().view !== 'library') return
    clearNames()
    flushSync(update)
    tag(to(), motion === 'subtle')
  })
  const done = (): void => {
    if (gen !== vtGen) return // a newer transition took over; it cleans up after itself
    clearNames()
    delete document.documentElement.dataset.vt
    delete document.documentElement.dataset.vtKind
    delete document.documentElement.dataset.vtMotion
  }
  // A newer navigation can intentionally skip this snapshot before it is ready.
  void t.ready.catch((e) => {
    if (e.name !== 'AbortError') console.error('Library transition failed', e)
  })
  t.finished.then(done, done)
}

export async function openSeries(id: number, card?: HTMLElement | null): Promise<void> {
  const seq = ++navSeq
  sectionScroll.manga = document.querySelector('[data-library-scroll]')?.scrollTop ?? 0
  const vols = await loadVolumes(id).catch(() => [] as Volume[])
  await preloadCovers(vols, 180)
  if (seq !== navSeq || useStore.getState().view !== 'library') return // the user already went elsewhere
  const detail = (): Ends => ({ card: document.querySelector('[data-series-detail]'), screen: document.querySelector('[data-series-detail]') })
  navigate('forward', () => useStore.setState({ seriesId: id }), () => ({ card: card ?? null, screen: card?.closest('[data-library]') ?? null }), detail)
}

export const gridStyle = (c: CoverStyle): React.CSSProperties => ({ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${c.size}px), 1fr))`, gap: c.gap })

// ── Manga ⇄ Novels ───────────────────────────────────────────────────────────────────────────────────────────
// The same transition: the section heading morphs, the header slides in from the side it comes from, and the
// incoming cards rise in with the volume grid's stagger. Each section keeps its scroll position.

type Section = 'manga' | 'novels'
const sectionScroll: Record<Section, number> = { manga: 0, novels: 0 }
/** Cards of a section that was just switched to rise in; later re-renders render them plainly. */
let riseUntil = 0
export const sectionRising = (): boolean => performance.now() < riseUntil

export function switchSection(to: Section): void {
  const st = useStore.getState()
  const from = st.settings.librarySection
  const set = (): void => {
    useStore.setState((s) => ({ settings: { ...s.settings, librarySection: to } }))
    void api('settings.set', { librarySection: to })
  }
  if (st.view !== 'library') return (set(), st.go('library'))
  ++navSeq // A second click can arrive before the first transition's update callback.
  if (from === to) return
  const screen = (): Ends => {
    const el = document.querySelector('[data-library-section]')
    return { card: el?.querySelector('[data-vt="head"]') ?? null, screen: el } // only the heading is shared, not a cover
  }
  const scroller = document.querySelector('[data-library-section] [data-library-scroll]')
  if (scroller && (from === 'novels' || !st.seriesId)) sectionScroll[from] = scroller.scrollTop
  if (st.settings.motion === 'animated') riseUntil = performance.now() + 900
  navigate(to === 'novels' ? 'forward' : 'back', () => set(), screen, screen, 'section')
}

export function closeSeries(): void {
  const id = useStore.getState().seriesId
  ++navSeq // also cancels a series that is still loading
  if (!id) return
  const detail = document.querySelector('[data-series-detail]')
  navigate('back', () => useStore.setState({ seriesId: null }), () => ({ card: detail, screen: detail }), () => ({ card: document.querySelector(`[data-series-card="${id}"]`), screen: document.querySelector('[data-library]') }))
}

function count(n: number, unit: string): string {
  return `${n.toLocaleString()} ${unit}${n === 1 ? '' : 's'}`
}

const languagesOf = (items: { language: Language }[]): Language[] => (['ja', 'en'] as const).filter((l) => items.some((n) => n.language === l))

function NovelsView({ query, setQuery }: { query: ShelfQuery; setQuery: (q: ShelfQuery) => void }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [novels, setNovels] = useState<Novel[] | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const importFolder = useStore((s) => s.settings.importFolder)
  const covers = useStore((s) => s.settings.novelCovers)
  const openSeries = useStore((s) => s.novelSeries)
  const [collections, setCollections] = useState<Collection[]>([])
  const load = useCallback(() => {
    void api('novels.list').then(setNovels)
    void api('library.collections').then(setCollections)
  }, [])
  useEffect(() => {
    load()
    window.addEventListener('junko:novels-changed', load)
    return () => window.removeEventListener('junko:novels-changed', load)
  }, [load])
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !novels || openSeries) return
    el.scrollTop = sectionScroll.novels
  }, [novels !== null, openSeries])
  const rising = sectionRising()
  const shown = useMemo(() => shelfItems(novels ?? [], query, collections), [novels, query, collections])
  // Volumes of one series share a single card, placed where its first matching volume sorts.
  const entries = useMemo(() => {
    const out: (Novel | { series: string; items: Novel[] })[] = []
    const groups = new Map<string, Novel[]>()
    for (const n of shown) {
      if (!n.series) out.push(n)
      else if (groups.has(n.series)) groups.get(n.series)!.push(n)
      else groups.set(n.series, [n]), out.push({ series: n.series, items: groups.get(n.series)! })
    }
    return out
  }, [shown])
  const pickFile = async (): Promise<void> => {
    const p = await api('dialog.openFile', NOVEL_FILTERS, importFolder)
    if (p) useStore.setState({ novelImport: { path: p, folder: false } })
  }
  const pickFolder = async (): Promise<void> => {
    const p = await api('dialog.openFolder', 'Choose a folder of novel volumes (EPUB, PDF or TXT)', importFolder)
    if (p) useStore.setState({ novelImport: { path: p, folder: true } })
  }
  const remove = async (items: Novel[], name: string): Promise<void> => {
    const what = items.length > 1 ? `the ${items.length} volumes of "${name}"` : `"${name}"`
    if (!confirm(`Remove ${what} from the library? The files on disk are not touched; saved words and sentences are kept.`)) return
    for (const n of items) await attempt(() => api('novels.delete', n.id))
    load()
  }
  const read = (n: Novel): void => useStore.setState({ view: 'novel', novelId: n.id, focusMode: false })
  // Rename or merge: the open page follows the new name in the same render as the list, so it never sees an empty series.
  const renameSeries = async (from: string, to: string, message: string): Promise<boolean> => {
    if (!(await attempt(() => api('novels.renameSeries', from, to).then(() => true), message))) return false
    flushSync(() => {
      setNovels((list) => list && list.map((n) => (n.series === from ? { ...n, series: to } : n)))
      useStore.setState({ novelSeries: to })
    })
    load()
    return true
  }

  if (openSeries && novels) {
    const vols = novels.filter((n) => n.series === openSeries).sort((x, y) => (x.volume ?? 1e9) - (y.volume ?? 1e9) || x.title.localeCompare(y.title, 'ja'))
    const others = [...new Set(novels.map((n) => n.series).filter((x): x is string => !!x && x !== openSeries))].sort((a, b) => a.localeCompare(b, 'ja'))
    return <NovelSeries name={openSeries} vols={vols} others={others} collections={collections} reload={load} rename={renameSeries} read={read} remove={remove} />
  }
  return (
    <div className="library-screen" data-library-section="novels">
      <ShelfHeader section="novels" summary={novels ? `${count(novels.length, 'novel')} · ${count(novels.reduce((sum, n) => sum + n.chapterCount, 0), 'chapter')}` : ''} query={query} onChange={setQuery} collections={collections}>
        <Button variant="ghost" onClick={() => setLinkOpen(true)}>
          <Globe size={14} /> Import from link
        </Button>
        <Button onClick={() => void pickFolder()}>
          <FolderInput size={14} /> Import folder
        </Button>
        <Button variant="primary" onClick={() => void pickFile()}>
          <FileText size={14} /> Import EPUB / PDF / TXT
        </Button>
      </ShelfHeader>
      <div ref={scroller} className="shelf-body" data-library-scroll data-vt="body" onScroll={(e) => { sectionScroll.novels = e.currentTarget.scrollTop }}>
        {novels && !novels.length ? (
          <div className={cx('shelf-message', rising && 'vt-rise')}>
            <Empty icon={<BookText size={36} />} title="No novels yet">
              Import an EPUB, a PDF with text, or a TXT file (Aozora Bunko ruby like <span className="jp">｜漢字《かんじ》</span> becomes furigana), a folder of volumes, or paste a link to a web novel such as Syosetu. You can also drag a file onto this window.
            </Empty>
          </div>
        ) : (
          <Shelf covers={covers}>
            {novels && !shown.length && <NoMatches reset={() => setQuery(initialQuery)} />}
            {entries.map((e, i) => {
              const style = { '--i': i } as React.CSSProperties
              if ('items' in e) {
                const vols = [...e.items].sort((x, y) => (x.volume ?? 1e9) - (y.volume ?? 1e9))
                const last = [...e.items].sort((x, y) => (y.lastReadAt ?? 0) - (x.lastReadAt ?? 0))[0]
                const progress = e.items.reduce((sum, n) => sum + fraction(n), 0) / e.items.length
                const cover = vols[0].seriesCover ?? vols.find((n) => n.cover)?.cover
                const open = (): void => useStore.setState({ novelSeries: e.series })
                return (
                  <div key={'s:' + e.series} className={cx('book group', rising && 'vt-rise')} style={style} data-novel-series={e.series}>
                    <button onClick={open} className="book-open" aria-label={`Open ${e.series}`} title={e.series}>
                      <BookFace book={{ title: e.series, author: vols[0].author, cover: cover ? mediaUrl(cover) : null, progress, info: count(e.items.length, 'volume'), languages: languagesOf(e.items) }} />
                    </button>
                    {covers.layout === 'detailed' && last.lastReadAt && <ReadAction title={last.title} resume onClick={() => read(last)} />}
                    <IconButton label={`Remove ${e.series}`} className="book-remove" onClick={() => void remove(e.items, e.series)}>
                      <Trash2 size={13} />
                    </IconButton>
                  </div>
                )
              }
              return <NovelCard key={e.id} n={e} style={style} rising={rising} detailed={covers.layout === 'detailed'} read={read} remove={remove} />
            })}
          </Shelf>
        )}
      </div>
      <ImportLinkDialog open={linkOpen} onClose={() => setLinkOpen(false)} />
    </div>
  )
}

function NovelCard({ n, style, rising, detailed, read, remove, label }: { n: Novel; style?: React.CSSProperties; rising?: boolean; detailed: boolean; read: (n: Novel) => void; remove: (items: Novel[], name: string) => Promise<void>; label?: string }) {
  const info = (label ? label + ' · ' : '') + (n.lastReadAt ? `Chapter ${n.chapterIdx + 1} of ${n.chapterCount}` : count(n.chapterCount, 'chapter'))
  return (
    <div className={cx('book group', rising && 'vt-rise')} style={style} data-novel-card={n.id}>
      <button onClick={() => read(n)} className="book-open" aria-label={`Read ${n.title}`} title={n.title}>
        <BookFace book={{ ...n, cover: n.cover ? mediaUrl(n.cover) : null, progress: fraction(n), info, languages: [n.language] }} />
      </button>
      {detailed && <ReadAction title={n.title} resume={!!n.lastReadAt} onClick={() => read(n)} />}
      <IconButton label={`Remove ${n.title}`} className="book-remove" onClick={() => void remove([n], n.title)}>
        <Trash2 size={13} />
      </IconButton>
    </div>
  )
}

/** A novel series: its volumes in order, like a manga series page. */
function NovelSeries({ name, vols, others, collections, reload, rename, read, remove }: { name: string; vols: Novel[]; others: string[]; collections: Collection[]; reload: () => void; rename: (from: string, to: string, message: string) => Promise<boolean>; read: (n: Novel) => void; remove: (items: Novel[], name: string) => Promise<void> }) {
  const covers = useStore((s) => s.settings.novelCovers)
  const [editing, setEditing] = useState(false)
  const back = (): void => useStore.setState({ novelSeries: null })
  const last = [...vols].sort((x, y) => (y.lastReadAt ?? 0) - (x.lastReadAt ?? 0))[0]
  useEffect(() => {
    if (!vols.length) back() // every volume was removed
  }, [vols.length])
  return (
    <div className="library-screen" data-library-section="novels" data-novel-series-page={name}>
      <div className="shelf-head flex flex-wrap items-center gap-2" data-vt="head">
        <IconButton label="Back to novels" onClick={back}>
          <ArrowLeft size={16} />
        </IconButton>
        <div className="min-w-0">
          <h1 className="jp page-title truncate">
            <span data-vt="title">{name}</span>
          </h1>
          <div className="jp text-xs text-muted">{[vols[0]?.author, count(vols.length, 'volume')].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="flex-1" />
        <IconButton label="Edit series" onClick={() => setEditing(true)}>
          <Pencil size={14} />
        </IconButton>
        {last?.lastReadAt && (
          <Button variant="primary" onClick={() => read(last)}>
            <BookOpen size={14} /> Continue {last.volume != null ? `vol. ${last.volume}` : 'reading'}
          </Button>
        )}
      </div>
      <div className="shelf-body" data-library-scroll data-vt="body">
        <Shelf covers={covers}>
          {vols.map((n) => (
            <NovelCard key={n.id} n={n} detailed={covers.layout === 'detailed'} read={read} remove={remove} label={n.volume != null ? `Vol. ${n.volume}` : undefined} />
          ))}
        </Shelf>
      </div>
      <Dialog open={editing} onClose={() => setEditing(false)} title="Edit series">
        {editing && <NovelSeriesEditor name={name} vols={vols} others={others} collections={collections} reload={reload} rename={rename} remove={remove} onDone={() => setEditing(false)} />}
      </Dialog>
    </div>
  )
}

function NovelSeriesEditor({ name, vols, others, collections, reload, rename, remove, onDone }: { name: string; vols: Novel[]; others: string[]; collections: Collection[]; reload: () => void; rename: (from: string, to: string, message: string) => Promise<boolean>; remove: (items: Novel[], name: string) => Promise<void>; onDone: () => void }) {
  const [title, setTitle] = useState(name)
  const [author, setAuthor] = useState(vols[0]?.author ?? '')
  const languages = languagesOf(vols)
  const [language, setLanguage] = useState<Language | ''>(languages.length === 1 ? languages[0] : '')
  const [saving, setSaving] = useState(false)
  const [mergeTarget, setMergeTarget] = useState('')
  const [newCol, setNewCol] = useState('')
  const [cols, setCols] = useState(collections)
  const refreshCols = async (): Promise<void> => setCols(await api('library.collections'))
  const custom = vols[0]?.seriesCover
  const changed = (): void => {
    window.dispatchEvent(new Event('junko:novels-changed'))
    reload()
  }
  const renameTo = (to: string, message: string): Promise<boolean> => rename(name, to, message)
  const save = async (): Promise<void> => {
    const to = title.trim()
    if (!to) return
    if (to !== name && !(await renameTo(to, 'Saved'))) return
    if (author.trim() !== (vols[0]?.author ?? '') && !(await attempt(() => api('novels.setSeriesAuthor', to, author.trim() || null).then(() => true), to === name ? 'Saved' : undefined))) return
    const wrong = vols.filter((n) => language && n.language !== language)
    if (wrong.length) {
      setSaving(true)
      const ok = await attempt(async () => {
        for (const n of wrong) await setNovelLanguage(n, language as Language)
        return true
      }, 'Language changed')
      setSaving(false)
      if (!ok) return changed()
    }
    changed()
    onDone()
  }
  return (
    <div className="space-y-4">
      <Field label="Title">
        <Input className="jp" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
      </Field>
      <Field label="Author">
        <Input className="jp" value={author} onChange={(e) => setAuthor(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
      </Field>
      <Field label="Language" hint="Changing it reads PDF and TXT volumes again from their files.">
        <LanguageSelect mixed={languages.length > 1} className="block w-40" value={language} onChange={setLanguage} />
      </Field>
      {!!others.length && (
        <Field label="Merge into existing series">
          <div className="flex gap-2">
            <Select aria-label="Destination series" className="jp" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
              <option value="">Choose series…</option>
              {others.map((o) => <option key={o} value={o}>{o}</option>)}
            </Select>
            <Button
              disabled={!mergeTarget}
              onClick={async () => {
                if (!confirm(`Move all volumes from “${name}” into “${mergeTarget}”?`)) return
                if (await renameTo(mergeTarget, 'Series merged')) changed(), onDone()
              }}
            >
              Merge
            </Button>
          </div>
        </Field>
      )}
      <div className="flex gap-2">
        <Button
          onClick={async () => {
            const p = await api('dialog.openFile', [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }])
            if (p && (await attempt(() => api('novels.setSeriesCover', name, p).then(() => true), 'Cover updated'))) changed()
          }}
        >
          <ImagePlus size={14} /> Custom cover…
        </Button>
        {custom && (
          <Button variant="ghost" onClick={async () => (await attempt(() => api('novels.setSeriesCover', name, null).then(() => true), 'Cover reset')) && changed()}>
            Reset cover
          </Button>
        )}
      </div>
      <Field label="Collections">
        <div className="flex flex-wrap gap-2">
          {cols.map((c) => (
            <label key={c.id} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs">
              <input
                type="checkbox"
                checked={!!c.novelSeries?.includes(name)}
                onChange={async (e) => {
                  await attempt(() => api('novels.setSeriesCollection', c.id, name, e.target.checked))
                  void refreshCols()
                  changed()
                }}
              />
              {c.name}
            </label>
          ))}
          <form
            className="flex gap-1"
            onSubmit={async (e) => {
              e.preventDefault()
              if (newCol.trim() && (await attempt(() => api('library.createCollection', newCol)))) {
                setNewCol('')
                void refreshCols()
              }
            }}
          >
            <Input className="h-7" style={{ width: 144 }} placeholder="New collection" value={newCol} onChange={(e) => setNewCol(e.target.value)} />
            <Button size="sm" type="submit">
              Add
            </Button>
          </form>
        </div>
      </Field>
      <div className="flex justify-between pt-2">
        <Button variant="danger" onClick={() => void remove(vols, name)}>
          <Trash2 size={14} /> Remove from library
        </Button>
        <Button variant="primary" disabled={!title.trim() || saving} onClick={() => void save()}>
          {saving && <Loader2 size={14} className="animate-spin" />} Save
        </Button>
      </div>
    </div>
  )
}

function ImportLinkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [language, setLanguage] = useState<Language>('ja')
  const [status, setStatus] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const go = async (): Promise<void> => {
    setErr(null)
    setStatus('Connecting…')
    try {
      await importNovelUrl(url.trim(), language, setStatus)
      setUrl('')
      onClose()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setStatus(null)
    }
  }
  const valid = /^https?:\/\/\S+$/.test(url.trim())
  return (
    <Dialog
      open={open}
      onClose={() => !status && onClose()}
      title="Import a web novel"
      footer={
        <>
          <Button variant="ghost" disabled={!!status} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid || !!status} onClick={() => void go()}>
            {status ? <Loader2 size={14} className="animate-spin" /> : <Globe size={14} />} Import
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Link to the novel" hint="A Syosetu contents page or episode, or any page with a story on it.">
          <Input autoFocus placeholder="https://ncode.syosetu.com/n2267be/" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && valid && !status && void go()} />
        </Field>
        <Field label="Language">
          <LanguageSelect className="block w-40" value={language} onChange={setLanguage} />
        </Field>
        <p className="text-xs leading-relaxed text-muted">
          Syosetu novels import their full contents list; each episode downloads the first time you open it, then stays offline. Other sites are read with a best guess at where the story is, so the text may come out oddly formatted or include extra bits of the page.
        </p>
        {status && (
          <div className="flex items-center gap-2 text-xs" role="status">
            <Loader2 size={13} className="animate-spin" /> {status}
          </div>
        )}
        {err && <div className="text-xs text-danger">{err}</div>}
      </div>
    </Dialog>
  )
}

export function Library({ onImport }: { onImport?: (p: string, series?: string) => void }) {
  const { series, reload } = useLibrary()
  const seriesId = useStore((s) => s.seriesId)
  const section = useStore((s) => s.settings.librarySection)
  const covers = useStore((s) => s.settings.mangaCovers)
  const [query, setQuery] = useState(initialQuery)
  const [novelQuery, setNovelQuery] = useState(initialQuery)
  const [collections, setCollections] = useState<Collection[]>([])
  useEffect(() => void api('library.collections').then(setCollections), [series])

  const pick = async (kind: 'folder' | 'archive', series?: string): Promise<void> => {
    const start = useStore.getState().settings.importFolder
    const p = kind === 'folder' ? await api('dialog.openFolder', 'Choose a manga folder (one volume or a parent folder of volumes)', start) : await api('dialog.openFile', [{ name: 'Comic archives', extensions: ['cbz', 'zip'] }], start)
    if (p) onImport?.(p, series)
  }

  const shown = useMemo(() => shelfItems(series, query, collections), [series, query, collections])
  const selected = collections.find((c) => query.filter === 'c:' + c.id)

  // Back from a series: return to where the grid was scrolled (runs inside the transition's update).
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (seriesId || !el || !series.length) return
    el.scrollTop = sectionScroll.manga
  }, [seriesId, series.length > 0, section])

  if (section === 'novels') return <NovelsView query={novelQuery} setQuery={setNovelQuery} />
  const rising = sectionRising()
  if (seriesId) return <SeriesDetail id={seriesId} allSeries={series} collections={collections} reload={reload} onImport={pick} />

  return (
    <div className="library-screen" data-library data-library-section="manga">
      <ShelfHeader section="manga" summary={`${series.length} series · ${count(series.reduce((sum, x) => sum + x.volumeCount, 0), 'volume')}`} query={query} onChange={setQuery} collections={collections}>
        <IconButton
          label="Relocate missing volumes"
          onClick={async () => {
            const root = await api('dialog.openFolder', 'Where did your manga move to?')
            if (root) {
              const r = await attempt(() => api('library.relocateMissing', root))
              if (r) useStore.getState().toast(r.stillMissing ? 'info' : 'ok', `Relocated ${r.fixed} volume(s). ${r.stillMissing} still missing.`)
              reload()
            }
          }}
        >
          <FolderSearch size={16} />
        </IconButton>
        <Button onClick={() => pick('archive')}>
          <FileArchive size={14} /> Import CBZ
        </Button>
        <Button variant="primary" onClick={() => pick('folder')}>
          <FolderInput size={14} /> Import folder
        </Button>
      </ShelfHeader>
      <div ref={scroller} className="shelf-body" data-library-scroll data-vt="body" onScroll={(e) => { sectionScroll.manga = e.currentTarget.scrollTop }}>
        {!series.length ? (
          <div className="shelf-message">
            <Empty icon={<BookOpen size={36} />} title="Your library is empty">
              Import a folder of manga volumes or a CBZ archive. You can also drop them here.
            </Empty>
          </div>
        ) : !shown.length ? (
          <NoMatches reset={() => setQuery(initialQuery)} />
        ) : (
          <>
            {selected && <div className="shelf-message"><CollectionStrip collection={selected} series={series} />{selected.name}</div>}
            <Shelf covers={covers}>
              {shown.map((s, i) => (
                <div key={s.id} className={cx('book', rising && 'vt-rise')} style={{ '--i': i } as React.CSSProperties} data-series-card={s.id}>
                  <button
                    onClick={(e) => void openSeries(s.id, e.currentTarget.parentElement)}
                    onPointerEnter={() => prefetchSeries(s.id)}
                    onFocus={() => prefetchSeries(s.id)}
                    className="book-open"
                    aria-label={`Open ${s.title}`}
                    title={s.title}
                  >
                    <BookFace book={{ ...s, cover: seriesCover(s), progress: fraction(s), info: `${s.volumeCount} vol · ${Math.round(fraction(s) * 100)}% read` }} />
                  </button>
                  {covers.layout !== 'wall' && s.lastVolumeId &&
                    <ReadAction title={s.title} resume onClick={() => useStore.getState().openReader(s.lastVolumeId!)} />}
                </div>
              ))}
            </Shelf>
          </>
        )}
      </div>
    </div>
  )
}

function SeriesDetail({ id, allSeries, collections, reload, onImport }: { id: number; allSeries: Series[]; collections: Collection[]; reload: () => void; onImport: (kind: 'folder' | 'archive', series: string) => void }) {
  const series = allSeries.find((s) => s.id === id)
  const [vols, setVols] = useState<Volume[]>(() => volCache.get(id) ?? []) // filled before the transition starts
  const [edit, setEdit] = useState(false)
  const [editVol, setEditVol] = useState<Volume | null>(null)
  const loadVols = useCallback(() => void api('library.volumes', id).then((v) => (volCache.set(id, v), setVols(v))), [id])
  useEffect(loadVols, [loadVols])
  useEffect(() => onAction((a) => a === 'dismiss' && !useStore.getState().dialog && !edit && !editVol && closeSeries()), [edit, editVol])
  const openReader = useStore((s) => s.openReader)
  const covers = useStore((s) => s.settings.mangaCovers)
  if (!series) return null
  const back = closeSeries
  // The volume whose cover the series card shows takes part in the cover morph; the others rise in.
  const target = vols.find((v) => v.coverPageId != null && v.coverPageId === series.coverPageId) ?? vols[0]
  let rise = 0

  return (
    <div className="library-screen" data-series-detail={id} data-library-section="manga">
      <div className="shelf-head flex flex-wrap items-center gap-2" data-vt="head">
        <IconButton label="Back to library" onClick={back}>
          <ArrowLeft size={16} />
        </IconButton>
        <div className="min-w-0">
          <h1 className="jp page-title truncate">
            <span data-vt="title">{series.title}</span>
          </h1>
          {series.author && <div className="jp text-xs text-muted">{series.author}</div>}
        </div>
        <IconButton label={series.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={async () => (await api('library.updateSeries', id, { favorite: !series.favorite }), reload())}>
          <Star size={15} className={series.favorite ? 'fill-warn text-warn' : ''} />
        </IconButton>
        <div className="flex-1" />
        <Button variant="ghost" onClick={() => setEdit(true)}>
          <Pencil size={14} /> Edit
        </Button>
        <Button variant="ghost" onClick={() => onImport('archive', series.title)}>
          <FileArchive size={14} /> Add CBZ
        </Button>
        <Button variant="ghost" onClick={() => onImport('folder', series.title)}>
          <FolderInput size={14} /> Add volumes
        </Button>
        <Button
          onClick={async () => {
            const n = await attempt(() => api('ocr.series', id))
            if (n != null) useStore.getState().toast('info', `Queued OCR for ${n} pages. Already processed pages are skipped.`)
          }}
        >
          <ScanText size={14} /> OCR whole series
        </Button>
      </div>
      <div className="shelf-body" data-vt="body">
        <div className="grid" style={gridStyle(covers)}>
          {vols.map((v) => (
            <div key={v.id} className={cx('group volume', v !== target && 'vt-rise')} style={v !== target ? ({ '--i': rise++ } as React.CSSProperties) : undefined}>
              <button disabled={v.missing} onClick={() => openReader(v.id)} className="block w-full text-left" aria-label={`Read volume ${v.number ?? v.title}`}>
                <div data-vt={v === target ? 'cover' : undefined} className={cx('relative aspect-[7/10] overflow-hidden rounded-lg bg-sunken', v.missing && 'opacity-40')}>
                  {v.coverPageId ? <img src={thumbUrl(v.coverPageId)} loading="lazy" decoding="async" alt="" className="h-full w-full object-cover" /> : <BookOpen className="m-auto" />}
                  {v.completed && (
                    <span className="absolute left-1.5 top-1.5">
                      <Badge tone="ok">Read</Badge>
                    </span>
                  )}
                </div>
              </button>
              <div className="volume-label">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium"><LanguageTag language={v.language} />Vol. {v.number ?? '—'}</span>
                <IconButton label="Edit volume" className="h-6 w-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => setEditVol(v)}>
                  <Pencil size={12} />
                </IconButton>
              </div>
              <Progress value={v.pageCount ? (v.progressIdx + (v.completed ? 1 : 0)) / v.pageCount : 0} />
              <div className="mt-1 text-[11px] text-muted">
                {v.missing ? (
                  <button
                    className="text-warn hover:underline"
                    onClick={async () => {
                      const p = await api('dialog.openFolder', 'Locate this volume folder')
                      if (p && await attempt(() => api('library.relocateVolume', v.id, p).then(() => true), 'Volume relocated')) loadVols()
                    }}
                  >
                    Missing — relocate…
                  </button>
                ) : v.lastReadAt == null ? (
                  `${v.pageCount} pages · unread`
                ) : (
                  `${v.progressIdx + 1} / ${v.pageCount} pages`
                )}
              </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <Dialog open={edit} onClose={() => setEdit(false)} title="Edit series">
        <SeriesEditor series={series} allSeries={allSeries} collections={collections} onDone={() => (setEdit(false), loadVols(), reload())} />
      </Dialog>
      <Dialog open={!!editVol} onClose={() => setEditVol(null)} title="Edit volume">
        {editVol && <VolumeEditor vol={editVol} onDone={() => (setEditVol(null), loadVols(), reload())} />}
      </Dialog>
    </div>
  )
}

function SeriesEditor({ series, allSeries, collections, onDone }: { series: Series; allSeries: Series[]; collections: Collection[]; onDone: () => void }) {
  const [mergeTarget, setMergeTarget] = useState('')
  const [title, setTitle] = useState(series.title)
  const [author, setAuthor] = useState(series.author ?? '')
  const [language, setLanguage] = useState<Language | ''>(series.languages.length === 1 ? series.languages[0] : '')
  const [newCol, setNewCol] = useState('')
  const [cols, setCols] = useState(collections)
  const refreshCols = async (): Promise<void> => setCols(await api('library.collections'))
  return (
    <div className="space-y-4">
      <Field label="Title">
        <Input className="jp" value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Author">
        <Input className="jp" value={author} onChange={(e) => setAuthor(e.target.value)} />
      </Field>
      <Field label="Language">
        <LanguageSelect mixed={series.languages.length > 1} className="block w-40" value={language} onChange={setLanguage} />
      </Field>
      {allSeries.length > 1 && (
        <Field label="Merge into existing series">
          <div className="flex gap-2">
            <Select aria-label="Destination series" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
              <option value="">Choose series…</option>
              {allSeries.filter((s) => s.id !== series.id).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </Select>
            <Button disabled={!mergeTarget} onClick={async () => {
              const target = allSeries.find((s) => s.id === Number(mergeTarget))
              if (!target || !confirm(`Move all volumes from “${series.title}” into “${target.title}” and combine their library entries?`)) return
              const moved = await attempt(() => api('library.mergeSeries', series.id, target.id), 'Series merged')
              if (moved !== undefined) {
                volCache.delete(series.id)
                volCache.delete(target.id)
                useStore.setState({ seriesId: null })
                onDone()
              }
            }}>Merge</Button>
          </div>
        </Field>
      )}
      <div className="flex gap-2">
        <Button
          onClick={async () => {
            const p = await api('dialog.openFile', [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }])
            if (p) await attempt(() => api('library.setSeriesCover', series.id, p), 'Cover updated')
          }}
        >
          <ImagePlus size={14} /> Custom cover…
        </Button>
        {series.customCover && <Button variant="ghost" onClick={() => attempt(() => api('library.setSeriesCover', series.id, null), 'Cover reset')}>Reset cover</Button>}
      </div>
      <Field label="Collections">
        <div className="flex flex-wrap gap-2">
          {cols.map((c) => (
            <label key={c.id} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs">
              <input
                type="checkbox"
                checked={c.seriesIds.includes(series.id)}
                onChange={async (e) => {
                  await api('library.setCollectionMember', c.id, series.id, e.target.checked)
                  void refreshCols()
                }}
              />
              <CollectionStrip collection={c} series={allSeries} />
              {c.name}
            </label>
          ))}
          <form
            className="flex gap-1"
            onSubmit={async (e) => {
              e.preventDefault()
              if (newCol.trim() && (await attempt(() => api('library.createCollection', newCol)))) {
                setNewCol('')
                void refreshCols()
              }
            }}
          >
            <Input className="h-7" style={{ width: 144 }} placeholder="New collection" value={newCol} onChange={(e) => setNewCol(e.target.value)} />
            <Button size="sm" type="submit">
              Add
            </Button>
          </form>
        </div>
      </Field>
      <div className="flex justify-between pt-2">
        <Button
          variant="danger"
          onClick={async () => {
            if (confirm(`Remove "${series.title}" from the library? Your manga files stay on disk; saved words and sentences are kept.`)) {
              await api('library.removeSeries', series.id)
              useStore.setState({ seriesId: null })
              onDone()
            }
          }}
        >
          <Trash2 size={14} /> Remove from library
        </Button>
        <Button variant="primary" onClick={async () => (await attempt(() => api('library.updateSeries', series.id, { title, author: author || null, ...(language && { language }) }).then(() => true), 'Saved')) && onDone()}>
          Save
        </Button>
      </div>
    </div>
  )
}

function VolumeEditor({ vol, onDone }: { vol: Volume; onDone: () => void }) {
  const [title, setTitle] = useState(vol.title)
  const [num, setNum] = useState(vol.number?.toString() ?? '')
  return (
    <div className="space-y-4">
      <Field label="Title">
        <Input className="jp" value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Volume number">
        <Input value={num} onChange={(e) => setNum(e.target.value)} />
      </Field>
      <div className="text-xs text-muted">
        Folder: <span className="jp selectable">{vol.folderPath}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={async () => (await attempt(() => api('ocr.volume', vol.id), 'Volume queued for OCR')) !== undefined && onDone()}>
          <ScanText size={14} /> OCR volume
        </Button>
        <Button onClick={async () => (await attempt(() => api('ocr.volume', vol.id, true), 'Volume queued for full re-OCR')) !== undefined && onDone()}>Re-OCR all pages</Button>
        <Button onClick={() => attempt(() => api('ocr.retryFailed', vol.id), 'Retrying failed pages')}>Retry failed OCR</Button>
      </div>
      <div className="flex justify-between pt-2">
        <Button
          variant="danger"
          onClick={async () => {
            if (confirm('Remove this volume from the library? Files on disk are not touched.')) {
              await api('library.removeVolume', vol.id)
              onDone()
            }
          }}
        >
          <Trash2 size={14} /> Remove
        </Button>
        <Button
          variant="primary"
          onClick={async () => {
            const n = num.trim() === '' ? null : Number(num)
            if (n != null && Number.isNaN(n)) return useStore.getState().toast('error', 'Volume number must be a number')
            if (await attempt(() => api('library.updateVolume', vol.id, { title, number: n }).then(() => true), 'Saved')) onDone()
          }}
        >
          Save
        </Button>
      </div>
    </div>
  )
}
