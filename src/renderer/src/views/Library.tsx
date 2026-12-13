import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ArrowLeft, BookOpen, BookText, FileText, Globe, Loader2, FolderInput, FolderSearch, ImagePlus, Pencil, ScanText, Search, Star, Trash2, FileArchive } from 'lucide-react'
import { api, mediaUrl, thumbUrl } from '../api'
import { attempt, onAction, useStore } from '../store'
import { Badge, Button, cx, Dialog, Empty, Field, IconButton, Input, Progress, Select } from '../ui'
import type { Novel, Series, Volume } from '../../../shared/types'
import type { CoverStyle } from '../../../shared/settings'
import { importNovelFile, importNovelUrl, NOVEL_FILTERS } from '../novel/import'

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
let libraryScroll = 0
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
  const gen = ++vtGen
  clearNames() // an interrupted transition may have left names behind
  tag(from(), motion === 'subtle')
  document.documentElement.dataset.vt = dir
  document.documentElement.dataset.vtKind = kind
  document.documentElement.dataset.vtMotion = motion
  const t = document.startViewTransition(() => {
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
  t.finished.then(done, done)
}

export async function openSeries(id: number, card?: HTMLElement | null): Promise<void> {
  const seq = ++navSeq
  libraryScroll = document.querySelector('[data-library-scroll]')?.scrollTop ?? 0
  const vols = await loadVolumes(id).catch(() => [] as Volume[])
  await preloadCovers(vols, 180)
  if (seq !== navSeq || useStore.getState().view !== 'library') return // the user already went elsewhere
  const detail = (): Ends => ({ card: document.querySelector('[data-series-detail]'), screen: document.querySelector('[data-series-detail]') })
  navigate('forward', () => useStore.setState({ seriesId: id }), () => ({ card: card ?? null, screen: card?.closest('[data-library]') ?? null }), detail)
}

export const gridStyle = (c: CoverStyle): React.CSSProperties => ({ gridTemplateColumns: `repeat(auto-fill, minmax(${c.size}px, 1fr))`, gap: c.gap })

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
  if (from === to) return // the active section: leave the view as it is
  ++navSeq // a series still loading must not open over the other section
  const screen = (): Ends => {
    const el = document.querySelector('[data-library-section]')
    return { card: el?.querySelector('[data-vt="head"]') ?? null, screen: el } // only the heading is shared, not a cover
  }
  const scroller = document.querySelector('[data-library-section] [data-library-scroll]')
  if (scroller && !st.seriesId) sectionScroll[from] = scroller.scrollTop
  if (from === 'manga' && !st.seriesId) libraryScroll = sectionScroll.manga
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

function NovelsView() {
  const scroller = useRef<HTMLDivElement>(null)
  const [novels, setNovels] = useState<Novel[] | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const importFolder = useStore((s) => s.settings.importFolder)
  const covers = useStore((s) => s.settings.novelCovers)
  const load = useCallback(() => void api('novels.list').then(setNovels), [])
  useEffect(() => {
    load()
    window.addEventListener('junko:novels-changed', load)
    return () => window.removeEventListener('junko:novels-changed', load)
  }, [load])
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = sectionScroll.novels
  }, [novels !== null])
  const rising = sectionRising()
  const pickFile = async (): Promise<void> => {
    const p = await api('dialog.openFile', NOVEL_FILTERS, importFolder)
    if (!p) return
    setBusy('Importing…')
    await attempt(() => importNovelFile(p))
    setBusy(null)
  }
  return (
    <div className="flex h-full flex-col" data-library-section="novels">
      <div className="flex items-center gap-2 border-b border-line bg-surface px-5 py-3" data-vt="head">
        <h1 className="text-base font-semibold">
          <span data-vt="title">Novels</span>
        </h1>
        <div className="flex-1" />
        {busy && (
          <span className="flex items-center gap-1.5 text-xs text-muted" role="status">
            <Loader2 size={13} className="animate-spin" /> {busy}
          </span>
        )}
        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setLinkOpen(true)}>
          <Globe size={14} /> Import from link
        </Button>
        <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void pickFile()}>
          <FileText size={14} /> Import EPUB / PDF / TXT
        </Button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto p-5" data-library-scroll data-vt="body">
        {novels && !novels.length ? (
          <div className={cx(rising && 'vt-rise')}>
            <Empty icon={<BookText size={36} />} title="No novels yet">
              Import an EPUB, a PDF with text, or a TXT file (Aozora Bunko ruby like <span className="jp">｜漢字《かんじ》</span> becomes furigana), or paste a link to a web novel such as Syosetu. You can also drag a file onto this window.
            </Empty>
          </div>
        ) : (
          <div className="grid" style={gridStyle(covers)}>
            {novels?.map((n, i) => (
              <div key={n.id} className={cx('group relative', rising && 'vt-rise')} style={rising ? ({ '--i': i } as React.CSSProperties) : undefined} data-novel-card={n.id}>
                <button onClick={() => useStore.setState({ view: 'novel', novelId: n.id, focusMode: false })} className="block w-full text-left" aria-label={`Read ${n.title}`} title={covers.layout === 'wall' ? n.title : undefined}>
                  <div className="relative aspect-[7/10] overflow-hidden rounded-lg border border-line bg-sunken shadow-sm transition-transform group-hover:-translate-y-0.5">
                    {n.cover ? (
                      <img src={mediaUrl(n.cover)} loading="lazy" alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="jp flex h-full flex-col justify-between p-3 pt-9">
                        <div className="line-clamp-5 text-sm font-semibold leading-snug">{n.title}</div>
                        <div className="text-[11px] text-muted">{n.author}</div>
                      </div>
                    )}
                    <span className="absolute left-2 top-2 uppercase">
                      <Badge>{n.source}</Badge>
                    </span>
                  </div>
                  {covers.layout === 'detailed' && (
                    <div className="card-label mt-2">
                      <div className="jp truncate text-[13px] font-medium">{n.title}</div>
                      <div className="mb-1 text-[11px] text-muted">
                        {n.lastReadAt ? `Chapter ${n.chapterIdx + 1} of ${n.chapterCount}` : `${n.chapterCount} chapter${n.chapterCount === 1 ? '' : 's'}`}
                      </div>
                      <Progress value={n.lastReadAt ? (n.chapterIdx + n.position) / n.chapterCount : 0} />
                    </div>
                  )}
                </button>
                <IconButton
                  label={`Remove ${n.title}`}
                  className="absolute right-1.5 top-1.5 h-7 w-7 bg-surface/80 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={async () => {
                    if (!confirm(`Remove "${n.title}" from the library? The file on disk is not touched; saved words and sentences are kept.`)) return
                    await attempt(() => api('novels.delete', n.id))
                    load()
                  }}
                >
                  <Trash2 size={13} />
                </IconButton>
              </div>
            ))}
          </div>
        )}
      </div>
      <ImportLinkDialog open={linkOpen} onClose={() => setLinkOpen(false)} />
    </div>
  )
}

function ImportLinkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const go = async (): Promise<void> => {
    setErr(null)
    setStatus('Connecting…')
    try {
      await importNovelUrl(url.trim(), setStatus)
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

const Cover = ({ pageId, custom, className }: { pageId: number | null; custom?: string | null; className?: string }) =>
  custom || pageId ? (
    <img src={custom ? mediaUrl(custom) : thumbUrl(pageId!)} loading="lazy" decoding="async" alt="" className={cx('h-full w-full object-cover', className)} />
  ) : (
    <div className="flex h-full w-full items-center justify-center bg-sunken text-muted">
      <BookOpen size={28} />
    </div>
  )

export function Library({ onImport }: { onImport?: (p: string, series?: string) => void }) {
  const { series, reload } = useLibrary()
  const seriesId = useStore((s) => s.seriesId)
  const section = useStore((s) => s.settings.librarySection)
  const covers = useStore((s) => s.settings.mangaCovers)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [collections, setCollections] = useState<{ id: number; name: string; seriesIds: number[] }[]>([])
  useEffect(() => void api('library.collections').then(setCollections), [series])

  const pick = async (kind: 'folder' | 'archive', series?: string): Promise<void> => {
    const start = useStore.getState().settings.importFolder
    const p = kind === 'folder' ? await api('dialog.openFolder', 'Choose a manga folder (one volume or a parent folder of volumes)', start) : await api('dialog.openFile', [{ name: 'Comic archives', extensions: ['cbz', 'zip'] }], start)
    if (p) onImport?.(p, series)
  }

  const shown = useMemo(() => {
    let s = series
    if (q) s = s.filter((x) => (x.title + ' ' + (x.author ?? '')).toLowerCase().includes(q.toLowerCase()))
    if (filter === 'fav') s = s.filter((x) => x.favorite)
    else if (filter.startsWith('c:')) {
      const c = collections.find((c) => c.id === Number(filter.slice(2)))
      s = s.filter((x) => c?.seriesIds.includes(x.id))
    }
    return s
  }, [series, q, filter, collections])

  // Back from a series: return to where the grid was scrolled (runs inside the transition's update).
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!seriesId && scroller.current) scroller.current.scrollTop = libraryScroll
  }, [seriesId, series.length > 0, section])

  if (section === 'novels') return <NovelsView />
  const rising = sectionRising()
  if (seriesId) return <SeriesDetail id={seriesId} allSeries={series} collections={collections} reload={reload} onImport={pick} />

  return (
    <div className="flex h-full flex-col" data-library data-library-section="manga">
      <div className="flex items-center gap-2 border-b border-line bg-surface px-5 py-3" data-vt="head">
        <h1 className="text-base font-semibold">
          <span data-vt="title">Manga</span>
        </h1>
        <div className="relative ml-4 w-64">
          <Search size={14} className="absolute left-2.5 top-2 text-muted" />
          <Input aria-label="Search library" placeholder="Search series…" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All series</option>
          <option value="fav">Favorites</option>
          {collections.map((c) => (
            <option key={c.id} value={`c:${c.id}`}>
              {c.name}
            </option>
          ))}
        </Select>
        <div className="flex-1" />
        <Button
          variant="ghost"
          onClick={async () => {
            const root = await api('dialog.openFolder', 'Where did your manga move to?')
            if (root) {
              const r = await attempt(() => api('library.relocateMissing', root))
              if (r) useStore.getState().toast(r.stillMissing ? 'info' : 'ok', `Relocated ${r.fixed} volume(s). ${r.stillMissing} still missing.`)
              reload()
            }
          }}
        >
          <FolderSearch size={14} /> Relocate missing
        </Button>
        <Button onClick={() => pick('archive')}>
          <FileArchive size={14} /> Import CBZ
        </Button>
        <Button variant="primary" onClick={() => pick('folder')}>
          <FolderInput size={14} /> Import folder
        </Button>
      </div>
      {!series.length ? (
        <Empty icon={<BookOpen size={36} />} title="Your library is empty">
          Import a manga folder — either a single volume of images or a parent folder like <span className="jp">Usogui/</span> containing volume folders. You can also drag a folder onto this window.
        </Empty>
      ) : (
        <div ref={scroller} className="min-h-0 flex-1 overflow-auto p-5" data-library-scroll data-vt="body">
          <div className="grid" style={gridStyle(covers)}>
            {shown.map((s, i) => (
              <div key={s.id} className={cx('group', rising && 'vt-rise')} style={rising ? ({ '--i': i } as React.CSSProperties) : undefined} data-series-card={s.id}>
                <button
                  onClick={(e) => void openSeries(s.id, e.currentTarget.parentElement)}
                  onPointerEnter={() => prefetchSeries(s.id)}
                  onFocus={() => prefetchSeries(s.id)}
                  className="block w-full text-left"
                  aria-label={`Open ${s.title}`}
                  title={covers.layout === 'wall' ? s.title : undefined}
                >
                  <div data-vt="cover" className="relative aspect-[7/10] overflow-hidden rounded-lg border border-line bg-sunken shadow-sm transition-transform group-hover:-translate-y-0.5">
                    <Cover pageId={s.coverPageId} custom={s.customCover} />
                    {s.favorite && <Star size={14} className="absolute right-2 top-2 fill-warn text-warn drop-shadow" />}
                  </div>
                  {covers.layout === 'detailed' && (
                    <div className="card-label mt-2">
                      <div className="jp truncate text-[13px] font-medium">
                        <span data-vt="title">{s.title}</span>
                      </div>
                      <div className="mb-1 text-[11px] text-muted">
                        {s.volumeCount} vol · {s.pageCount ? Math.round((s.pagesRead / s.pageCount) * 100) : 0}% read
                      </div>
                      <Progress value={s.pageCount ? s.pagesRead / s.pageCount : 0} />
                    </div>
                  )}
                </button>
                {covers.layout === 'detailed' && s.lastVolumeId && (
                  <button className="card-label mt-1 text-[11px] text-accent hover:underline" onClick={() => useStore.getState().openReader(s.lastVolumeId!)}>
                    Continue reading
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function SeriesDetail({ id, allSeries, collections, reload, onImport }: { id: number; allSeries: Series[]; collections: { id: number; name: string; seriesIds: number[] }[]; reload: () => void; onImport: (kind: 'folder' | 'archive', series: string) => void }) {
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
    <div className="flex h-full flex-col" data-series-detail={id} data-library-section="manga">
      <div className="flex items-center gap-3 border-b border-line bg-surface px-5 py-3" data-vt="head">
        <IconButton label="Back to library" onClick={back}>
          <ArrowLeft size={16} />
        </IconButton>
        <div className="min-w-0">
          <h1 className="jp truncate text-base font-semibold">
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
      <div className="min-h-0 flex-1 overflow-auto p-5" data-vt="body">
        <div className="grid" style={gridStyle(covers)}>
          {vols.map((v) => (
            <div key={v.id} className={cx('group', v !== target && 'vt-rise')} style={v !== target ? ({ '--i': rise++ } as React.CSSProperties) : undefined}>
              <button disabled={v.missing} onClick={() => openReader(v.id)} className="block w-full text-left" aria-label={`Read volume ${v.number ?? v.title}`}>
                <div data-vt={v === target ? 'cover' : undefined} className={cx('relative aspect-[7/10] overflow-hidden rounded-lg border border-line bg-sunken transition-transform group-hover:-translate-y-0.5', v.missing && 'opacity-40')}>
                  <Cover pageId={v.coverPageId} />
                  {v.completed && (
                    <span className="absolute left-1.5 top-1.5">
                      <Badge tone="ok">Read</Badge>
                    </span>
                  )}
                </div>
              </button>
              <div className="card-label mt-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium">Vol. {v.number ?? '—'}</span>
                <IconButton label="Edit volume" className="h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => setEditVol(v)}>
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
                      if (p && (await attempt(() => api('library.relocateVolume', v.id, p), 'Volume relocated')) !== undefined) loadVols()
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
        <SeriesEditor series={series} allSeries={allSeries} collections={collections} onDone={() => (setEdit(false), reload())} />
      </Dialog>
      <Dialog open={!!editVol} onClose={() => setEditVol(null)} title="Edit volume">
        {editVol && <VolumeEditor vol={editVol} onDone={() => (setEditVol(null), loadVols(), reload())} />}
      </Dialog>
    </div>
  )
}

function SeriesEditor({ series, allSeries, collections, onDone }: { series: Series; allSeries: Series[]; collections: { id: number; name: string; seriesIds: number[] }[]; onDone: () => void }) {
  const [mergeTarget, setMergeTarget] = useState('')
  const [title, setTitle] = useState(series.title)
  const [author, setAuthor] = useState(series.author ?? '')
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
        <Button variant="primary" onClick={async () => (await attempt(() => api('library.updateSeries', series.id, { title, author: author || null }), 'Saved')) !== undefined && onDone()}>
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
            if ((await attempt(() => api('library.updateVolume', vol.id, { title, number: n }), 'Saved')) !== undefined) onDone()
          }}
        >
          Save
        </Button>
      </div>
    </div>
  )
}
