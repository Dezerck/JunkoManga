import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useVirtualizer } from '@tanstack/react-virtual'
import * as CM from '@radix-ui/react-context-menu'
import {
  ArrowLeft, ArrowLeftRight, Bookmark, Columns2, Expand, Eye, EyeOff, GalleryHorizontal, Link2, Maximize, Minus, Plus, RotateCcw, ScanText, SquareDashedMousePointer, Unlink, ZoomIn
} from 'lucide-react'
import { api, on, pageUrl, thumbUrl } from '../api'
import { attempt, onAction, regionText, useStore } from '../store'
import { Badge, Button, cx, IconButton, Input, Select } from '../ui'
import { PageView, type RegionAction } from '../components/PageView'
import { RegionCard } from '../components/RegionCard'
import { clearAnalysisCache } from '../components/TokenLine'
import { detectSpreads } from '../spreads'
import {
  buildUnits, isLandscape, resolveSpreads, spreadLayout, type LayoutPart, type SeamAdjust, type SpreadAction, type SpreadLink, type SpreadRow, type Unit
} from '../../../shared/spread'
import type { OcrRegion, Page, Rect, Volume } from '../../../shared/types'
import type { ShortcutAction } from '../../../shared/settings'

const MIN_Z = 0.25
const MAX_Z = 6
const aspectOf = (p: Page): number => (p.width && p.height ? p.width / p.height : 0.7)
/** Pages of a unit from left to right: right-to-left reading puts the first page on the right (unless swapped). */
const leftToRight = (u: Unit, pages: Page[], rtl: boolean): Page[] => {
  const ps = u.pages.map((i) => pages[i]).filter(Boolean)
  return rtl !== !!u.link?.swapped ? ps.reverse() : ps
}
const pct = (v: number | null | undefined): string => `${Math.round((v ?? 0) * 100)}%`

export function Reader() {
  const { reader, settings, updateSettings, toast, selectRegion } = useStore()
  const region = useStore((s) => s.region)
  const focusMode = useStore((s) => s.focusMode)
  const [volume, setVolume] = useState<Volume | null>(null)
  const [seriesTitle, setSeriesTitle] = useState('')
  const [pages, setPages] = useState<Page[]>([])
  const [idx, setIdx] = useState(0)
  const [regions, setRegions] = useState<Record<number, OcrRegion[]>>({})
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [size, setSize] = useState({ w: 800, h: 600 })
  const [drawing, setDrawing] = useState(false)
  const [editing, setEditing] = useState(false)
  const [thumbs, setThumbs] = useState(false)
  const [shift, setShift] = useState(false)
  const [ocrReady, setOcrReady] = useState(false)
  const [flashId, setFlashId] = useState<number | undefined>(reader?.highlightRegionId)
  const [jump, setJump] = useState('')
  const [spreadRows, setSpreadRows] = useState<SpreadRow[]>([])
  const [detecting, setDetecting] = useState<{ done: number; total: number } | null>(null)
  const [spreadPanel, setSpreadPanel] = useState(false)
  const spreadBtn = useRef<HTMLDivElement>(null)
  const portraitCrop = useStore((s) => s.portraitCrop)
  const spreadKey = useRef<(a: ShortcutAction) => unknown>(() => undefined)
  const box = useRef<HTMLDivElement>(null)
  const vscroll = useRef<HTMLDivElement>(null)
  const turned = useRef(0)
  const lastInput = useRef(Date.now())
  const seamTimer = useRef(0)
  const mode = settings.readingMode
  const rtl = settings.readingDirection === 'rtl'

  // Load volume + pages, restore position.
  useEffect(() => {
    if (!reader) return
    let live = true
    void (async () => {
      const [v, p, st, sr] = await Promise.all([api('library.volume', reader.volumeId), api('library.pages', reader.volumeId), api('setup.status'), api('spreads.list', reader.volumeId)])
      if (!live) return
      setSpreadRows(sr)
      const s = (await api('library.series')).find((x) => x.id === v.seriesId)
      setVolume(v)
      setPages(p)
      setSeriesTitle(s?.title ?? '')
      setOcrReady(st.ocrInstalled || useStore.getState().settings.ocrProvider === 'http')
      setIdx(Math.min(p.length - 1, Math.max(0, reader.pageIdx ?? v.progressIdx)))
    })()
    return () => {
      live = false
      useStore.setState({ ctx: null, region: null })
    }
  }, [reader?.volumeId])

  // Reading session time tracking (only while the user is active).
  useEffect(() => {
    if (!reader) return
    let sid = 0
    void api('stats.start', reader.volumeId).then((id) => (sid = id))
    const bump = (): void => void (lastInput.current = Date.now())
    window.addEventListener('pointermove', bump)
    window.addEventListener('keydown', bump)
    const t = window.setInterval(() => sid && Date.now() - lastInput.current < 120_000 && api('stats.beat', sid, turned.current), 30_000)
    return () => {
      window.clearInterval(t)
      window.removeEventListener('pointermove', bump)
      window.removeEventListener('keydown', bump)
      if (sid && Date.now() - lastInput.current < 120_000) void api('stats.beat', sid, turned.current)
    }
  }, [reader?.volumeId])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [mode])

  // Spread links: manual decisions first, then confident detections; uncertain ones become suggestions.
  const { links, suggestions } = useMemo(() => resolveSpreads(spreadRows, settings.autoSpreads), [spreadRows, settings.autoSpreads])
  const units = useMemo(() => buildUnits(pages, mode, settings.doublePageCoverAlone, shift, links), [pages, mode, settings.doublePageCoverAlone, shift, links])
  const unitIdx = Math.max(0, units.findIndex((u) => u.pages.includes(idx)))
  const unit: Unit = units[unitIdx] ?? { pages: [] }
  const visible = unit.pages
  const visibleKey = visible.join(',')
  const unitKey = `${visibleKey}:${unit.link ? `${unit.link.swapped}:${unit.link.seam?.trim ?? 0}:${unit.link.seam?.offsetY ?? 0}` : ''}`
  const page = pages[idx]
  const ordered = useMemo(() => leftToRight(unit, pages, rtl), [unitKey, pages, rtl])
  const lay = useMemo(() => spreadLayout(ordered.map((p) => ({ pageId: p.id, aspect: aspectOf(p) })), unit.link?.seam), [ordered, unitKey])

  // Detect split spreads in the background (cached per page pair in the database).
  useEffect(() => {
    if (!volume || volume.missing || pages.length < 2 || !settings.autoSpreads) return
    const signal = { cancelled: false }
    detectSpreads(pages, rtl, idx, signal, (rows, done, total) => {
      setSpreadRows(rows)
      setDetecting(total && done < total ? { done, total } : null)
    }).catch(() => setDetecting(null)) // unreadable pages simply stay unpaired
    return () => {
      signal.cancelled = true
      setDetecting(null)
    }
  }, [volume?.id, pages.length, settings.autoSpreads, rtl])

  // What the dialogs crop from: the visible pages, and the composed spread when they are one.
  useEffect(() => {
    if (!volume || !page) return
    useStore.setState({
      ctx: { volume, seriesTitle, page, visible: visible.map((i) => pages[i]).filter(Boolean), spread: unit.link && ordered.length === 2 ? { pages: ordered.map((p) => ({ id: p.id, aspect: aspectOf(p) })), seam: unit.link.seam } : null }
    })
  }, [volume, seriesTitle, page, unitKey, ordered])

  const loadRegions = useCallback(async (pageId: number) => {
    const r = await api('ocr.regions', pageId)
    setRegions((m) => ({ ...m, [pageId]: r }))
  }, [])

  // On page change: save progress, context, regions, OCR on demand + prefetch, preload images.
  useEffect(() => {
    if (!volume || !page) return
    const t = window.setTimeout(() => void api('library.progress', volume.id, idx, page.id), 400)
    const ids = visible.map((i) => pages[i]?.id).filter(Boolean) as number[]
    ids.forEach((id) => void loadRegions(id))
    if (ocrReady && settings.ocrAutoOnOpen) {
      const need = visible.map((i) => pages[i]).filter((p) => p && p.ocrStatus !== 'done')
      if (need.length) void api('ocr.enqueue', need.map((p) => p.id), 'now')
      const last = Math.max(...visible)
      const ahead = pages.slice(last + 1, last + 1 + settings.ocrPrefetch).filter((p) => p.ocrStatus !== 'done')
      if (ahead.length) void api('ocr.enqueue', ahead.map((p) => p.id), 'prefetch')
    }
    for (const i of [Math.max(...visible) + 1, Math.max(...visible) + 2, Math.max(...visible) + 3, Math.min(...visible) - 1]) {
      if (pages[i]) new Image().src = pageUrl(pages[i].id)
    }
    return () => window.clearTimeout(t)
  }, [idx, volume, pages.length, ocrReady, visibleKey])

  // Live OCR results.
  useEffect(
    () =>
      on<{ pageId: number; status: Page['ocrStatus']; error: string | null }>('ocr:page', (e) => {
        setPages((ps) => ps.map((p) => (p.id === e.pageId ? { ...p, ocrStatus: e.status, ocrError: e.error } : p)))
        if (e.status === 'done') void loadRegions(e.pageId)
      }),
    [loadRegions]
  )

  // Highlight a region when opened from a saved sentence.
  useEffect(() => {
    if (!flashId) return
    const all = Object.values(regions).flat()
    const r = all.find((x) => x.id === flashId)
    if (r) {
      selectRegion(r)
      const t = window.setTimeout(() => setFlashId(undefined), 3500)
      return () => window.clearTimeout(t)
    }
  }, [regions, flashId])

  const resetView = useCallback(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [])

  const goTo = useCallback(
    (i: number) => {
      if (!pages.length) return
      const n = Math.max(0, Math.min(pages.length - 1, i))
      if (n !== idx) turned.current++
      setIdx(n)
      setEditing(false)
      selectRegion(null)
      const row = units.find((u) => u.pages.includes(n))?.pages[0] ?? n
      if (mode === 'vertical') vscroll.current?.querySelector(`[data-idx="${row}"]`)?.scrollIntoView({ block: 'start' })
      else setPan({ x: 0, y: 0 })
    },
    [pages.length, idx, mode, units]
  )
  // One step moves past a whole unit, so neither half of a spread is shown twice.
  const step = useCallback(
    (d: 1 | -1) => {
      const s = units[unitIdx + d]
      if (s) goTo(s.pages[0])
      else if (d === 1 && pages.length) toast('info', 'End of volume')
    },
    [units, unitIdx, goTo, pages.length]
  )

  // Display geometry for paged modes: h is the pixel height of one page; the unit (spread) is lay.width × lay.height pages.
  const geo = useMemo(() => {
    const lw = lay.width || 0.7
    const lh = lay.height || 1
    const cw = size.w - 16
    const ch = size.h - 16
    const h = settings.fitMode === 'width' ? cw / lw : settings.fitMode === 'height' ? ch / lh : Math.min(ch / lh, cw / lw)
    return { h, total: lw * h, height: lh * h }
  }, [lay, size, settings.fitMode])

  const clampPan = useCallback(
    (p: { x: number; y: number }, z: number) => {
      const mx = Math.max(0, (geo.total * z - size.w) / 2)
      const my = Math.max(0, (geo.height * z - size.h) / 2)
      return { x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) }
    },
    [geo, size]
  )
  // New page in fit-width: start at the top.
  useEffect(() => {
    if (mode !== 'vertical') setPan(clampPan({ x: 0, y: 1e6 }, zoom))
  }, [visibleKey, settings.fitMode])

  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number) => {
      if (mode === 'vertical') return setZoom((z) => Math.max(MIN_Z, Math.min(MAX_Z, z * factor)))
      const rect = box.current?.getBoundingClientRect()
      const c = rect && cx != null && cy != null ? { x: cx - rect.left - rect.width / 2, y: cy - rect.top - rect.height / 2 } : { x: 0, y: 0 }
      setZoom((z) => {
        const nz = Math.max(MIN_Z, Math.min(MAX_Z, z * factor))
        setPan((p) => clampPan({ x: c.x - (nz / z) * (c.x - p.x), y: c.y - (nz / z) * (c.y - p.y) }, nz))
        return nz
      })
    },
    [mode, clampPan]
  )

  const regionAction = useCallback(
    async (a: RegionAction | 'word', r: OcrRegion) => {
      const text = regionText(r)
      const s = useStore.getState()
      // A joined selection isn't one bubble: editing, re-OCR or deleting it would hit only the first part.
      if (r.parts && (a === 'edit' || a === 'reprocess' || a === 'delete')) return toast('info', 'Click a single bubble to edit, re-run OCR or delete it.')
      switch (a) {
        case 'lookup':
          s.lookUp(text)
          break
        case 'copy':
          await api('clipboard.write', text)
          toast('ok', 'Copied')
          break
        case 'word':
          s.selectRegion(r)
          useStore.setState({ dialog: { kind: 'saveWord' } })
          break
        case 'sentence':
          s.selectRegion(r)
          useStore.setState({ dialog: { kind: 'saveSentence' } })
          break
        case 'capture':
          s.selectRegion(r)
          useStore.setState({ dialog: { kind: 'saveSentence', data: { cropFirst: true } } })
          break
        case 'edit':
          s.selectRegion(r)
          setEditing(true)
          break
        case 'reprocess': {
          const nr = await attempt(() => api('ocr.reprocessRegion', r.id, useStore.getState().ctx?.spread ?? null), 'Bubble re-recognised')
          if (nr) (await loadRegions(r.pageId), s.selectRegion(nr))
          break
        }
        case 'delete':
          await api('ocr.delete', r.id)
          s.selectRegion(null)
          await loadRegions(r.pageId)
          break
      }
    },
    [loadRegions]
  )

  const onDraw = useCallback(
    async (pageId: number, rect: Rect) => {
      setDrawing(false)
      toast('info', ocrReady ? 'Recognising selected region…' : 'Region added — type its text.')
      // The box may run on into the other page of a spread; the main process reads it as one stitched image.
      const r = await attempt(() => api('ocr.addRegion', pageId, rect, ocrReady ? undefined : '', useStore.getState().ctx?.spread ?? null))
      if (!r) return
      await loadRegions(pageId)
      selectRegion(r)
      if (!ocrReady || !r.text) setEditing(true)
    },
    [ocrReady, loadRegions]
  )

  // Shortcut actions.
  useEffect(
    () =>
      onAction(async (a) => {
        const s = useStore.getState()
        switch (a) {
          case 'nextPage':
            return step(rtl ? 1 : -1)
          case 'prevPage':
            return step(rtl ? -1 : 1)
          case 'advance':
            if (mode === 'vertical') vscroll.current?.scrollBy({ top: (vscroll.current.clientHeight ?? 600) * 0.85, behavior: 'smooth' })
            else if (zoom > 1 && clampPan({ x: pan.x, y: pan.y - 200 }, zoom).y !== pan.y) setPan((p) => clampPan({ x: p.x, y: p.y - size.h * 0.8 }, zoom))
            else step(1)
            return
          case 'toggleOcr':
            return updateSettings({ showOcrOverlay: !s.settings.showOcrOverlay })
          case 'saveWord':
            return s.lookup ? useStore.setState({ dialog: { kind: 'saveWord' } }) : toast('info', 'Look up a word first (click a word in a bubble).')
          case 'saveSentence':
            return s.region ? useStore.setState({ dialog: { kind: 'saveSentence' } }) : toast('info', 'Select a speech bubble first.')
          case 'captureContext':
            return s.region || page ? useStore.setState({ dialog: { kind: 'saveSentence', data: { cropFirst: true } } }) : undefined
          case 'ankiPreview':
            return useStore.setState({ dialog: { kind: 'ankiPreview' } })
          case 'bookmark':
            if (page) await attempt(() => api('bookmarks.add', page.id), `Bookmarked page ${page.idx + 1}`)
            return
          case 'selectRegion':
            return setDrawing((d) => !d)
          case 'dismiss':
            if (s.portraitCrop) return useStore.setState({ portraitCrop: null })
            if (spreadPanel) return setSpreadPanel(false)
            if (drawing) return setDrawing(false)
            if (editing) return setEditing(false)
            return s.selectRegion(null)
          case 'zoomIn':
            return zoomAt(1.2)
          case 'zoomOut':
            return zoomAt(1 / 1.2)
          case 'zoomReset':
            return resetView()
          case 'spreadLink':
          case 'spreadLinkPrev':
          case 'spreadUnlink':
            return spreadKey.current(a)
        }
      }),
    [step, rtl, mode, zoom, pan, size, page, drawing, editing, zoomAt, resetView, clampPan, spreadPanel]
  )

  // Vertical mode: track the page in view.
  useEffect(() => {
    if (mode !== 'vertical' || !vscroll.current) return
    const io = new IntersectionObserver(
      (entries) => {
        const best = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        if (best) setIdx(Number((best.target as HTMLElement).dataset.idx))
      },
      { root: vscroll.current, threshold: [0.3, 0.6] }
    )
    vscroll.current.querySelectorAll('[data-idx]').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [mode, pages.length, units])
  useEffect(() => {
    if (mode === 'vertical' && pages.length) vscroll.current?.querySelector(`[data-idx="${idx}"]`)?.scrollIntoView({ block: 'start' })
  }, [mode, pages.length > 0])

  if (!volume || !page) return <div className="flex h-full items-center justify-center text-sm text-muted">Loading…</div>
  if (volume.missing)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted">
        This volume's folder is missing. Relocate it from the series page in the Library.
      </div>
    )

  const showOverlay = settings.showOcrOverlay
  const status = page.ocrStatus
  const pageProps = (p: Page, w: number, h: number, lazy = false, spill: OcrRegion[] = []) => (
    <PageView
      key={p.id}
      page={p}
      width={w}
      height={h}
      lazy={lazy}
      regions={spill.length ? [...(regions[p.id] ?? []), ...spill] : regions[p.id] ?? []}
      showOverlay={showOverlay && !portraitCrop}
      drawing={drawing}
      flashId={flashId}
      onSelect={(r) => {
        setEditing(false)
        selectRegion(r)
      }}
      onAction={regionAction}
      onDraw={(rect) => onDraw(p.id, rect)}
    />
  )
  const vWidth = Math.min(size.w - 32, settings.fitMode === 'width' ? size.w - 32 : 900) * zoom
  /** One page of a unit, clipped to its visible slice (seam trim). The page and its OCR layer keep their full size. */
  const renderPart = (p: Page, part: LayoutPart, h: number, joined: boolean, k: number, lazy = false, parts: LayoutPart[] = [], pages: Page[] = []) => (
    <div key={p.id} className="absolute overflow-hidden" style={{ left: part.x * h - (joined && k > 0 ? 0.5 : 0), top: part.y * h, width: part.w * h + (joined && k > 0 ? 0.5 : 0), height: h }}>
      <div style={{ marginLeft: -part.clipX0 * part.aspect * h }}>{pageProps(p, part.aspect * h, h, lazy, joined ? spillFrom(part, parts, pages) : [])}</div>
    </div>
  )
  /** Boxes drawn across the gutter belong to one page; the part past its edge is shown on the other page too (same id). */
  const spillFrom = (part: LayoutPart, parts: LayoutPart[], pages: Page[]): OcrRegion[] =>
    parts.flatMap((q, j) =>
      q === part || !pages[j]
        ? []
        : (regions[pages[j].id] ?? [])
            .filter((r) => r.x < -0.001 || r.x + r.w > 1.001)
            .map((r) => ({ ...r, x: (q.x - q.clipX0 * q.aspect + r.x * q.aspect - (part.x - part.clipX0 * part.aspect)) / part.aspect, y: r.y + q.y - part.y, w: (r.w * q.aspect) / part.aspect }))
    )

  // Spread controls act on concrete page pairs.
  const pairRow = (a: Page, b: Page): SpreadRow | undefined => spreadRows.find((r) => r.firstPageId === a.id && r.secondPageId === b.id)
  const spreadDo = async (a: Page | undefined, b: Page | undefined, action: SpreadAction, done?: string): Promise<void> => {
    if (!a || !b) return
    const rows = await attempt(() => api('spreads.set', volume.id, a.id, b.id, action), done)
    if (rows) setSpreadRows(rows)
  }
  const setSeam = (l: SpreadLink, seam: SeamAdjust): void => {
    setSpreadRows((rows) => rows.map((r) => (r.firstPageId === l.firstPageId && r.secondPageId === l.secondPageId ? { ...r, seam } : r)))
    window.clearTimeout(seamTimer.current)
    seamTimer.current = window.setTimeout(() => void api('spreads.set', volume.id, l.firstPageId, l.secondPageId, { kind: 'seam', seam }), 250)
  }
  const first = pages[visible[0]]
  const last = pages[visible[visible.length - 1]]
  // Spread shortcuts act on the pages on screen, so they are set up after those are known.
  spreadKey.current = (key) => {
    switch (key) {
      case 'spreadLink': {
        const pair = unit.pages.length === 2 && !unit.link
        const [a, b] = pair ? [pages[unit.pages[0]], pages[unit.pages[1]]] : [last, last && pages[last.idx + 1]]
        if (!a || !b) return toast('info', 'There is no next page to join.')
        return spreadDo(a, b, { kind: 'link' }, `Joined pages ${a.idx + 1}–${b.idx + 1}`)
      }
      case 'spreadLinkPrev': {
        const a = first && pages[first.idx - 1]
        if (!a) return toast('info', 'There is no previous page to join.')
        return spreadDo(a, first, { kind: 'link' }, `Joined pages ${a.idx + 1}–${first.idx + 1}`)
      }
      case 'spreadUnlink': {
        const l = unit.link
        if (!l) return toast('info', 'These pages are not joined as a spread.')
        return spreadDo(pages.find((p) => p.id === l.firstPageId), pages.find((p) => p.id === l.secondPageId), { kind: 'unlink' }, 'Spread unlinked')
      }
    }
  }
  const linkOf = (i: number): SpreadLink | undefined => units.find((u) => u.pages.includes(i))?.link
  const suggestion = visible
    .flatMap((i) => [pages[i - 1], pages[i]])
    .map((p) => p && suggestions.get(p.id))
    .find((r) => r && visible.some((i) => pages[i].id === r.firstPageId || pages[i].id === r.secondPageId))
  const pageNo = (id: number): number => (pages.find((p) => p.id === id)?.idx ?? 0) + 1

  return (
    <div className="flex h-full flex-col" style={{
      background: settings.readerCanvas || 'var(--reader-bg)',
      '--ocr-color': settings.ocrHighlight || 'var(--accent)',
      '--ocr-alpha': settings.ocrOpacity + '%',
      '--ocr-hover': settings.ocrOpacity * .78 + '%'
    } as React.CSSProperties}>
      {!focusMode && (
        <div className="flex h-11 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-2">
          <IconButton label="Back to library" onClick={() => useStore.setState({ view: 'library', seriesId: volume.seriesId })}>
            <ArrowLeft size={16} />
          </IconButton>
          <div className="jp min-w-0 max-w-64 truncate px-1 text-[13px] font-medium">
            {seriesTitle} <span className="text-muted">· {volume.number != null ? `Vol. ${volume.number}` : volume.title}</span>
          </div>
          <form
            className="ml-2 flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-muted"
            onSubmit={(e) => {
              e.preventDefault()
              const n = Number(jump)
              if (n >= 1) goTo(n - 1)
              setJump('')
              ;(document.activeElement as HTMLElement | null)?.blur() // so arrow keys turn pages again
            }}
          >
            <Input aria-label="Jump to page" className="h-7 text-center" style={{ width: 56 }} placeholder={String(idx + 1)} value={jump} onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))} />/ {pages.length}
          </form>
          <div className="flex-1" />
          <Select aria-label="Reading mode" value={mode} onChange={(e) => updateSettings({ readingMode: e.target.value as typeof mode })} className="h-7 text-xs">
            <option value="single">Single page</option>
            <option value="double">Double page</option>
            <option value="vertical">Vertical scroll</option>
          </Select>
          <Select aria-label="Fit" value={settings.fitMode} onChange={(e) => (updateSettings({ fitMode: e.target.value as typeof settings.fitMode }), resetView())} className="h-7 text-xs">
            <option value="window">Fit window</option>
            <option value="width">Fit width</option>
            <option value="height">Fit height</option>
          </Select>
          <IconButton label={`Reading direction: ${rtl ? 'right-to-left' : 'left-to-right'}`} onClick={() => updateSettings({ readingDirection: rtl ? 'ltr' : 'rtl' })}>
            <ArrowLeftRight size={15} />
          </IconButton>
          {mode === 'double' && (
            <IconButton label="Shift spread pairing by one page" active={shift} onClick={() => setShift((s) => !s)}>
              <Expand size={15} />
            </IconButton>
          )}
          <div ref={spreadBtn}>
            <IconButton label="Double-page spread (L join, U unlink)" active={spreadPanel || !!unit.link} aria-expanded={spreadPanel} onClick={() => setSpreadPanel((o) => !o)}>
              <Columns2 size={15} />
            </IconButton>
            {spreadPanel && createPortal(
              <SpreadPanel
                anchor={spreadBtn.current?.getBoundingClientRect()}
                pages={pages}
                unit={unit}
                first={first}
                last={last}
                pairRow={pairRow}
                detecting={detecting}
                autoSpreads={settings.autoSpreads}
                onAuto={(v) => updateSettings({ autoSpreads: v })}
                onAct={spreadDo}
                onSeam={setSeam}
                onClose={() => setSpreadPanel(false)}
              />,
              document.body
            )}
          </div>
          <span className="mx-1 h-5 w-px bg-line" />
          <IconButton label="Zoom out (Ctrl -)" onClick={() => zoomAt(1 / 1.2)}>
            <Minus size={15} />
          </IconButton>
          <button className="w-11 text-center text-xs tabular-nums text-muted hover:text-fg" onClick={resetView} title="Reset zoom (Ctrl 0)">
            {Math.round(zoom * 100)}%
          </button>
          <IconButton label="Zoom in (Ctrl +)" onClick={() => zoomAt(1.2)}>
            <Plus size={15} />
          </IconButton>
          <span className="mx-1 h-5 w-px bg-line" />
          <IconButton label="Toggle OCR overlay (O)" active={showOverlay} onClick={() => updateSettings({ showOcrOverlay: !showOverlay })}>
            {showOverlay ? <Eye size={15} /> : <EyeOff size={15} />}
          </IconButton>
          <IconButton label="Select a region to OCR or add manually (R)" active={drawing} onClick={() => setDrawing((d) => !d)}>
            <SquareDashedMousePointer size={15} />
          </IconButton>
          <IconButton
            label={status === 'done' ? 'Re-run OCR on this page' : 'Run OCR on this page'}
            onClick={() => (ocrReady ? attempt(() => api('ocr.enqueue', visible.map((i) => pages[i].id), 'now', status === 'done')) : toast('error', 'Local OCR is not installed. Open Settings > OCR to set it up.'))}
          >
            <ScanText size={15} />
          </IconButton>
          <IconButton label="Bookmark page (B)" onClick={() => attempt(() => api('bookmarks.add', page.id), `Bookmarked page ${page.idx + 1}`)}>
            <Bookmark size={15} />
          </IconButton>
          <IconButton label="Page thumbnails" active={thumbs} onClick={() => setThumbs((t) => !t)}>
            <GalleryHorizontal size={15} />
          </IconButton>
          <IconButton label="Distraction-free mode (Z)" onClick={() => useStore.setState({ focusMode: true })}>
            <ZoomIn size={15} />
          </IconButton>
          <IconButton label="Fullscreen (F)" onClick={() => api('window.fullscreen')}>
            <Maximize size={15} />
          </IconButton>
        </div>
      )}

      {mode === 'vertical' ? (
        <div
          ref={(el) => {
            vscroll.current = el
            ;(box as React.MutableRefObject<HTMLDivElement | null>).current = el
          }}
          className="min-h-0 flex-1 overflow-auto"
          onWheel={(e) => e.ctrlKey && zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1)}
        >
          <div className="flex flex-col items-center py-4" style={{ gap: settings.pageGap }}>
            {units.map((u) => {
              const ord = leftToRight(u, pages, rtl)
              const l = spreadLayout(ord.map((p) => ({ pageId: p.id, aspect: aspectOf(p) })), u.link?.seam)
              // A spread keeps the page height of single pages when it fits, otherwise it shrinks to the window width.
              const h = Math.min(vWidth / aspectOf(ord[0]), Math.max(vWidth, (size.w - 32) * zoom) / l.width)
              return (
                <div key={ord[0].id} data-idx={u.pages[0]} className="relative shrink-0" style={{ width: l.width * h, height: l.height * h }}>
                  {l.parts.map((part, k) => renderPart(ord[k], part, h, !!u.link, k, Math.abs(u.pages[0] - idx) > 2, l.parts, ord))}
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div
          ref={box}
          className={cx('relative min-h-0 flex-1 overflow-hidden', zoom > 1 || geo.height > size.h ? 'cursor-grab active:cursor-grabbing' : '')}
          onWheel={(e) => {
            if (useStore.getState().settings.wheelAction === 'page' && !e.ctrlKey) {
              if (Math.abs(e.deltaY) > 20) step(e.deltaY > 0 ? 1 : -1)
            } else zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY)
          }}
          onPointerDown={(e) => {
            if (e.button !== 0 || drawing) return
            const start = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }
            let moved = false
            const move = (ev: PointerEvent): void => {
              if (Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) > 4) moved = true
              setPan(clampPan({ x: start.px + ev.clientX - start.x, y: start.py + ev.clientY - start.y }, zoom))
            }
            const up = (ev: PointerEvent): void => {
              window.removeEventListener('pointermove', move)
              window.removeEventListener('pointerup', up)
              if (moved) return
              // Click (no drag): edges turn pages, the middle clears the selection.
              const r = box.current!.getBoundingClientRect()
              const fx = (ev.clientX - r.left) / r.width
              if (fx < 0.12) step(rtl ? 1 : -1)
              else if (fx > 0.88) step(rtl ? -1 : 1)
              else selectRegion(null)
            }
            window.addEventListener('pointermove', move)
            window.addEventListener('pointerup', up)
          }}
        >
          <div
            className="absolute left-1/2 top-1/2"
            data-unit={visibleKey}
            data-spread={unit.link ? unit.link.source : undefined}
            style={{ width: geo.total, height: geo.height, transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          >
            {lay.parts.map((part, k) => renderPart(ordered[k], part, geo.h, !!unit.link, k, false, lay.parts, ordered))}
          </div>
          {suggestion && (
            <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-line bg-raised/95 px-3 py-1.5 text-xs shadow-lg" onPointerDown={(e) => e.stopPropagation()} role="status">
              <Columns2 size={14} className="text-accent" />
              <span>
                Pages {pageNo(suggestion.firstPageId)}–{pageNo(suggestion.secondPageId)} look like one double-page spread ({pct(suggestion.autoConfidence)} match)
              </span>
              <Button size="sm" variant="primary" onClick={() => spreadDo(pages.find((p) => p.id === suggestion.firstPageId), pages.find((p) => p.id === suggestion.secondPageId), { kind: 'link' }, 'Shown as one spread')}>
                Show as spread
              </Button>
              <Button size="sm" variant="ghost" onClick={() => spreadDo(pages.find((p) => p.id === suggestion.firstPageId), pages.find((p) => p.id === suggestion.secondPageId), { kind: 'unlink' })}>
                Not a spread
              </Button>
            </div>
          )}
          {status !== 'done' && status !== 'none' && (
            <div className="absolute bottom-3 left-3">
              <Badge tone={status === 'error' ? 'danger' : 'accent'}>{status === 'error' ? `OCR failed: ${page.ocrError?.slice(0, 80)}` : status === 'running' ? 'Recognising text…' : 'Queued for OCR'}</Badge>
            </div>
          )}
          {!ocrReady && status === 'none' && settings.showOcrOverlay && (
            <div className="absolute bottom-3 left-3">
              <Badge tone="warn">OCR not set up — Settings › OCR</Badge>
            </div>
          )}
          {(drawing || portraitCrop) && (
            <div className="absolute left-1/2 top-3 -translate-x-1/2">
              <Badge tone="accent">{drawing ? 'Drag a rectangle around text' : 'Drag a rectangle around the face, then adjust its corners'} · Esc to cancel</Badge>
            </div>
          )}
        </div>
      )}

      {region && !portraitCrop && visible.some((i) => pages[i]?.id === region.pageId) && (
        <RegionCard
          region={region}
          layoutKey={`${zoom}:${pan.x}:${pan.y}:${size.w}:${size.h}:${idx}:${unitKey}`}
          onAction={regionAction}
          editing={editing}
          setEditing={setEditing}
          onSaveText={async (t) => {
            const r = await attempt(() => api('ocr.updateText', region.id, t || null), 'Transcription saved')
            if (r) {
              clearAnalysisCache()
              setEditing(false)
              selectRegion(r)
              void loadRegions(r.pageId)
            }
          }}
        />
      )}

      {thumbs && <Thumbs pages={pages} current={idx} rtl={rtl} onPick={goTo} linkOf={linkOf} pairRow={pairRow} onAct={spreadDo} />}
      {!focusMode && (
        <div className="flex h-9 shrink-0 items-center gap-3 border-t border-line bg-surface px-4">
          <span className="w-20 text-xs tabular-nums text-muted" aria-label="Current page">
            {visible.length > 1 ? `${visible[0] + 1}–${visible[visible.length - 1] + 1}` : idx + 1} / {pages.length}
          </span>
          {detecting && <span className="text-[11px] text-muted">Checking for double-page spreads… {Math.round((detecting.done / detecting.total) * 100)}%</span>}
          <input aria-label="Page slider" type="range" min={0} max={pages.length - 1} value={idx} onChange={(e) => goTo(Number(e.target.value))} className="flex-1 accent-[var(--accent)]" style={{ direction: rtl ? 'rtl' : 'ltr' }} />
        </div>
      )}
      {focusMode && (
        <button className="absolute right-3 top-3 z-20 rounded-md bg-black/50 px-2 py-1 text-xs text-white/80 opacity-0 transition-opacity hover:opacity-100" onClick={() => useStore.setState({ focusMode: false })}>
          Exit focus mode (Z)
        </button>
      )}
    </div>
  )
}

type SpreadDo = (a: Page | undefined, b: Page | undefined, action: SpreadAction, done?: string) => Promise<void>

/** Spread controls for the pages on screen: link, unlink, swap, reset, seam correction and the auto-detect switch. */
function SpreadPanel(props: {
  anchor?: DOMRect
  pages: Page[]
  unit: Unit
  first?: Page
  last?: Page
  pairRow: (a: Page, b: Page) => SpreadRow | undefined
  detecting: { done: number; total: number } | null
  autoSpreads: boolean
  onAuto: (v: boolean) => void
  onAct: SpreadDo
  onSeam: (l: SpreadLink, s: SeamAdjust) => void
  onClose: () => void
}) {
  const { pages, unit, first, last, pairRow, onAct } = props
  if (!first || !last) return null
  const link = unit.link
  const a = link ? pages.find((p) => p.id === link.firstPageId) : undefined
  const b = link ? pages.find((p) => p.id === link.secondPageId) : undefined
  const prev = pages[first.idx - 1]
  const next = pages[last.idx + 1]
  const pair = unit.pages.length === 2 && !link ? ([pages[unit.pages[0]], pages[unit.pages[1]]] as const) : null
  // Reset applies to every manual decision touching the pages on screen.
  const manual = [[prev, first], ...(pair ? [pair] : []), [last, next], ...(a && b ? [[a, b]] : [])]
    .filter((x): x is [Page, Page] => !!x[0] && !!x[1])
    .filter(([x, y]) => {
      const r = pairRow(x, y)
      return !!r && (r.manual != null || r.swapped || !!r.seam)
    })
  const seam = link?.seam ?? { trim: 0, offsetY: 0 }
  const status = link
    ? `Pages ${a!.idx + 1}–${b!.idx + 1} are shown as one spread (${link.source === 'manual' ? 'linked by you' : `detected, ${pct(link.autoConfidence)} match`}).`
    : isLandscape(first) && unit.pages.length === 1
      ? `Page ${first.idx + 1} is already a two-page image, so it is shown on its own.`
      : unit.pages.length === 2
        ? `Pages ${first.idx + 1} and ${last.idx + 1} are shown side by side, not joined.`
        : `Page ${first.idx + 1} is shown on its own.`
  return (
    <>
      <div className="fixed inset-0 z-30" onClick={props.onClose} />
      <div role="dialog" aria-label="Double-page spread" onKeyDown={(e) => e.key === 'Escape' && props.onClose()} style={{ top: (props.anchor?.bottom ?? 48) + 4, right: Math.max(8, window.innerWidth - (props.anchor?.right ?? window.innerWidth - 8)) }} className="fixed z-40 w-80 space-y-3 rounded-lg border border-line bg-raised p-3 text-xs shadow-xl fade-in">
        <div className="text-[13px] font-semibold">Double-page spread</div>
        <p className="text-muted">{status}</p>
        <div className="grid grid-cols-2 gap-1.5">
          {pair && (
            <Button size="sm" variant="primary" className="col-span-2" onClick={() => onAct(pair[0], pair[1], { kind: 'link' }, 'Joined into one spread')}>
              <Link2 size={13} /> Join pages {pair[0].idx + 1}–{pair[1].idx + 1}
            </Button>
          )}
          <Button size="sm" disabled={!next} onClick={() => onAct(last, next, { kind: 'link' }, `Linked pages ${last.idx + 1}–${last.idx + 2}`)}>
            <Link2 size={13} /> Link with next page
          </Button>
          <Button size="sm" disabled={!prev} onClick={() => onAct(prev, first, { kind: 'link' }, `Linked pages ${first.idx}–${first.idx + 1}`)}>
            <Link2 size={13} /> Link with previous
          </Button>
          <Button size="sm" disabled={!link} onClick={() => onAct(a, b, { kind: 'unlink' }, 'Spread unlinked')}>
            <Unlink size={13} /> Unlink spread
          </Button>
          <Button size="sm" disabled={!link} onClick={() => onAct(a, b, { kind: 'swap' })}>
            <ArrowLeftRight size={13} /> Swap sides
          </Button>
          <Button size="sm" className="col-span-2" disabled={!manual.length} onClick={async () => {
            for (const [x, y] of manual) await onAct(x, y, { kind: 'reset' })
            useStore.getState().toast('ok', 'Back to automatic detection')
          }}>
            <RotateCcw size={13} /> Reset to automatic detection
          </Button>
        </div>
        {link && (
          <div className="space-y-2 border-t border-line pt-2">
            <div className="font-medium">Seam adjustment <span className="font-normal text-muted">(display only — files are not changed)</span></div>
            <label className="flex items-center gap-2">
              <span className="w-24 shrink-0">Trim inner edges</span>
              <input type="range" aria-label="Trim inner edges" min={0} max={0.08} step={0.001} value={seam.trim} onChange={(e) => props.onSeam(link, { ...seam, trim: Number(e.target.value) })} className="flex-1 accent-[var(--accent)]" />
              <span className="w-10 text-right tabular-nums">{(seam.trim * 100).toFixed(1)}%</span>
            </label>
            <label className="flex items-center gap-2">
              <span className="w-24 shrink-0">Vertical align</span>
              <input type="range" aria-label="Vertical alignment" min={-0.05} max={0.05} step={0.001} value={seam.offsetY} onChange={(e) => props.onSeam(link, { ...seam, offsetY: Number(e.target.value) })} className="flex-1 accent-[var(--accent)]" />
              <span className="w-10 text-right tabular-nums">{(seam.offsetY * 100).toFixed(1)}%</span>
            </label>
            {(seam.trim !== 0 || seam.offsetY !== 0) && (
              <Button size="sm" variant="ghost" onClick={() => props.onSeam(link, { trim: 0, offsetY: 0 })}>
                Reset seam
              </Button>
            )}
          </div>
        )}
        <label className="flex items-center gap-2 border-t border-line pt-2">
          <input type="checkbox" checked={props.autoSpreads} onChange={(e) => props.onAuto(e.target.checked)} />
          Detect split spreads automatically
          {props.detecting && <span className="ml-auto text-muted">{Math.round((props.detecting.done / props.detecting.total) * 100)}%</span>}
        </label>
      </div>
    </>
  )
}

function Thumbs({ pages, current, rtl, onPick, linkOf, pairRow, onAct }: {
  pages: Page[]
  current: number
  rtl: boolean
  onPick: (i: number) => void
  linkOf: (i: number) => SpreadLink | undefined
  pairRow: (a: Page, b: Page) => SpreadRow | undefined
  onAct: SpreadDo
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [sel, setSel] = useState<number[]>([])
  const n = pages.length
  const at = (k: number): number => (rtl ? n - 1 - k : k) // visual slot -> page index
  const v = useVirtualizer({ count: n, horizontal: true, getScrollElement: () => ref.current, estimateSize: () => 76, overscan: 6 })
  useEffect(() => v.scrollToIndex(at(current), { align: 'center' }), [current])
  const pairSel = sel.length === 2 && Math.abs(sel[0] - sel[1]) === 1 ? ([Math.min(...sel), Math.max(...sel)] as const) : null
  return (
    <div className="relative shrink-0 border-t border-line bg-surface">
      <div ref={ref} className="h-28 overflow-x-auto overflow-y-hidden">
        <div className="relative h-full" style={{ width: v.getTotalSize() }}>
          {v.getVirtualItems().map((it) => {
            const i = at(it.index)
            const p = pages[i]
            const link = linkOf(i)
            // The partner page sits in the neighbouring slot: extend the bar across the gap towards it.
            const partnerRight = link && (pages[i].id === link.firstPageId) !== rtl
            const manualHere = [[pages[i - 1], p], [p, pages[i + 1]]].some(([x, y]) => x && y && pairRow(x, y)?.manual != null)
            return (
              <CM.Root key={it.key}>
                <CM.Trigger asChild>
                  <button
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey || e.shiftKey) return setSel((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i].slice(-2)))
                      setSel([])
                      onPick(i)
                    }}
                    className={cx('absolute top-2 flex h-24 w-[68px] flex-col items-center gap-0.5 rounded p-0.5', i === current ? 'bg-accent/25' : 'hover:bg-hover', sel.includes(i) && 'ring-2 ring-accent')}
                    style={{ left: it.start + 4 }}
                    aria-label={`Page ${i + 1}${link ? ', part of a double-page spread' : ''}`}
                    aria-pressed={sel.includes(i) || undefined}
                    data-thumb={i}
                  >
                    <img src={thumbUrl(p.id)} loading="lazy" alt="" className="h-[80px] w-full rounded-sm object-cover" />
                    <span className="text-[10px] text-muted">{i + 1}</span>
                    {link && <span className={cx('absolute bottom-0 h-[3px] rounded-full', link.source === 'manual' ? 'bg-accent' : 'bg-accent/60')} style={partnerRight ? { left: 2, right: -6 } : { left: -6, right: 2 }} />}
                  </button>
                </CM.Trigger>
                <CM.Portal>
                  <CM.Content className="z-[80] min-w-52 rounded-lg border border-line bg-raised p-1 text-[13px] shadow-xl fade-in">
                    {(
                      [
                        ['Link with next page', !!pages[i + 1], () => onAct(p, pages[i + 1], { kind: 'link' }, `Linked pages ${i + 1}–${i + 2}`)],
                        ['Link with previous page', !!pages[i - 1], () => onAct(pages[i - 1], p, { kind: 'link' }, `Linked pages ${i}–${i + 1}`)],
                        ['Unlink spread', !!link, () => link && onAct(pages.find((x) => x.id === link.firstPageId), pages.find((x) => x.id === link.secondPageId), { kind: 'unlink' }, 'Spread unlinked')],
                        ['Swap spread sides', !!link, () => link && onAct(pages.find((x) => x.id === link.firstPageId), pages.find((x) => x.id === link.secondPageId), { kind: 'swap' })],
                        ['Reset to automatic detection', manualHere, async () => {
                          for (const [x, y] of [[pages[i - 1], p], [p, pages[i + 1]]]) if (x && y && pairRow(x, y)?.manual != null) await onAct(x, y, { kind: 'reset' })
                        }]
                      ] as [string, boolean, () => void][]
                    ).map(([label, enabled, run]) => (
                      <CM.Item key={label} disabled={!enabled} onSelect={run} className="cursor-pointer rounded px-2.5 py-1.5 outline-none data-[disabled]:cursor-default data-[disabled]:opacity-40 data-[highlighted]:bg-hover">
                        {label}
                      </CM.Item>
                    ))}
                  </CM.Content>
                </CM.Portal>
              </CM.Root>
            )
          })}
        </div>
      </div>
      {sel.length > 0 && (
        <div className="absolute right-2 top-2 flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1 text-xs shadow-lg">
          {pairSel ? (
            <Button size="sm" variant="primary" onClick={async () => (await onAct(pages[pairSel[0]], pages[pairSel[1]], { kind: 'link' }, `Combined pages ${pairSel[0] + 1}–${pairSel[1] + 1}`), setSel([]))}>
              <Link2 size={13} /> Combine pages {pairSel[0] + 1}–{pairSel[1] + 1}
            </Button>
          ) : (
            <span className="text-muted">Ctrl-click two neighbouring pages to combine them</span>
          )}
          <IconButton label="Clear selection" className="h-6 w-6" onClick={() => setSel([])}>
            ×
          </IconButton>
        </div>
      )}
    </div>
  )
}

