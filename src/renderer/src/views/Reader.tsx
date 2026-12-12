import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowLeft, ArrowLeftRight, Bookmark, Expand, Eye, EyeOff, GalleryHorizontal, Maximize, Minus, Plus, ScanText, SquareDashedMousePointer, ZoomIn
} from 'lucide-react'
import { api, on, pageUrl, thumbUrl } from '../api'
import { attempt, onAction, regionText, useStore } from '../store'
import { Badge, cx, IconButton, Input, Select } from '../ui'
import { PageView, type RegionAction } from '../components/PageView'
import { RegionCard } from '../components/RegionCard'
import type { OcrRegion, Page, Rect, Volume } from '../../../shared/types'

const MIN_Z = 0.25
const MAX_Z = 6

/** Groups page indices into what is shown at once: single pages, or two-page spreads (covers/landscape alone). */
export function buildSpreads(pages: Page[], mode: 'single' | 'double' | 'vertical', coverAlone: boolean, shift: boolean): number[][] {
  if (mode !== 'double') return pages.map((_, i) => [i])
  const out: number[][] = []
  const wide = (p: Page): boolean => !!p.width && !!p.height && p.width > p.height
  let i = 0
  if (shift && pages.length) out.push([i++])
  while (i < pages.length) {
    const p = pages[i]
    const next = pages[i + 1]
    if ((coverAlone && (p.isCover || i === 0) && !shift) || wide(p) || !next || wide(next)) out.push([i++])
    else (out.push([i, i + 1]), (i += 2))
  }
  return out
}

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
  const box = useRef<HTMLDivElement>(null)
  const vscroll = useRef<HTMLDivElement>(null)
  const turned = useRef(0)
  const lastInput = useRef(Date.now())
  const mode = settings.readingMode
  const rtl = settings.readingDirection === 'rtl'

  // Load volume + pages, restore position.
  useEffect(() => {
    if (!reader) return
    let live = true
    void (async () => {
      const [v, p, st] = await Promise.all([api('library.volume', reader.volumeId), api('library.pages', reader.volumeId), api('setup.status')])
      if (!live) return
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

  const spreads = useMemo(() => buildSpreads(pages, mode, settings.doublePageCoverAlone, shift), [pages, mode, settings.doublePageCoverAlone, shift])
  const spreadIdx = Math.max(0, spreads.findIndex((s) => s.includes(idx)))
  const spread = spreads[spreadIdx] ?? []
  const visible = mode === 'vertical' ? [idx] : spread
  const page = pages[idx]

  const loadRegions = useCallback(async (pageId: number) => {
    const r = await api('ocr.regions', pageId)
    setRegions((m) => ({ ...m, [pageId]: r }))
  }, [])

  // On page change: save progress, context, regions, OCR on demand + prefetch, preload images.
  useEffect(() => {
    if (!volume || !page) return
    useStore.setState({ ctx: { volume, seriesTitle, page } })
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
  }, [idx, volume, pages.length, ocrReady, spreadIdx])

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
      if (mode === 'vertical') vscroll.current?.querySelector(`[data-idx="${n}"]`)?.scrollIntoView({ block: 'start' })
      else setPan({ x: 0, y: 0 })
    },
    [pages.length, idx, mode]
  )
  const step = useCallback(
    (d: 1 | -1) => {
      if (mode === 'vertical') return goTo(idx + d)
      const s = spreads[spreadIdx + d]
      if (s) goTo(s[0])
      else if (d === 1 && pages.length) toast('info', 'End of volume')
    },
    [mode, spreads, spreadIdx, goTo, idx, pages.length]
  )

  // Display geometry for paged modes.
  const geo = useMemo(() => {
    const ps = spread.map((i) => pages[i]).filter(Boolean)
    const asp = ps.map((p) => (p.width && p.height ? p.width / p.height : 0.7))
    const sum = asp.reduce((a, b) => a + b, 0) || 0.7
    const cw = size.w - 16
    const ch = size.h - 16
    const h = settings.fitMode === 'width' ? cw / sum : settings.fitMode === 'height' ? ch : Math.min(ch, cw / sum)
    return { h, widths: asp.map((a) => a * h), total: sum * h }
  }, [spread, pages, size, settings.fitMode])

  const clampPan = useCallback(
    (p: { x: number; y: number }, z: number) => {
      const mx = Math.max(0, (geo.total * z - size.w) / 2)
      const my = Math.max(0, (geo.h * z - size.h) / 2)
      return { x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) }
    },
    [geo, size]
  )
  // New page in fit-width: start at the top.
  useEffect(() => {
    if (mode !== 'vertical') setPan(clampPan({ x: 0, y: 1e6 }, zoom))
  }, [spreadIdx, settings.fitMode])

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
          const nr = await attempt(() => api('ocr.reprocessRegion', r.id), 'Bubble re-recognised')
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
      const r = await attempt(() => api('ocr.addRegion', pageId, rect, ocrReady ? undefined : ''))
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
            if (drawing) return setDrawing(false)
            if (editing) return setEditing(false)
            return s.selectRegion(null)
          case 'zoomIn':
            return zoomAt(1.2)
          case 'zoomOut':
            return zoomAt(1 / 1.2)
          case 'zoomReset':
            return resetView()
        }
      }),
    [step, rtl, mode, zoom, pan, size, page, drawing, editing, zoomAt, resetView, clampPan]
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
  }, [mode, pages.length])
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
  const pageProps = (p: Page, w: number, h: number, lazy = false) => (
    <PageView
      key={p.id}
      page={p}
      width={w}
      height={h}
      lazy={lazy}
      regions={regions[p.id] ?? []}
      showOverlay={showOverlay}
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

  return (
    <div className="flex h-full flex-col" style={{ background: 'var(--reader-bg)' }}>
      {!focusMode && (
        <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line bg-surface px-2">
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
          <div className="flex flex-col items-center gap-2 py-4">
            {pages.map((p, i) => {
              const h = vWidth / (p.width && p.height ? p.width / p.height : 0.7)
              return (
                <div key={p.id} data-idx={i}>
                  {pageProps(p, vWidth, h, Math.abs(i - idx) > 2)}
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div
          ref={box}
          className={cx('relative min-h-0 flex-1 overflow-hidden', zoom > 1 || geo.h > size.h ? 'cursor-grab active:cursor-grabbing' : '')}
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
          <div className="absolute left-1/2 top-1/2 flex items-center" style={{ transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, flexDirection: rtl ? 'row-reverse' : 'row' }}>
            {spread.map((i, k) => pageProps(pages[i], geo.widths[k], geo.h))}
          </div>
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
          {drawing && (
            <div className="absolute left-1/2 top-3 -translate-x-1/2">
              <Badge tone="accent">Drag a rectangle around text · Esc to cancel</Badge>
            </div>
          )}
        </div>
      )}

      {region && visible.some((i) => pages[i]?.id === region.pageId) && (
        <RegionCard
          region={region}
          layoutKey={`${zoom}:${pan.x}:${pan.y}:${size.w}:${size.h}:${idx}`}
          onAction={regionAction}
          editing={editing}
          setEditing={setEditing}
          onSaveText={async (t) => {
            const r = await attempt(() => api('ocr.updateText', region.id, t || null), 'Transcription saved')
            if (r) {
              setEditing(false)
              selectRegion(r)
              void loadRegions(r.pageId)
            }
          }}
        />
      )}

      {thumbs && <Thumbs pages={pages} current={idx} rtl={rtl} onPick={goTo} />}
      {!focusMode && (
        <div className="flex h-9 shrink-0 items-center gap-3 border-t border-line bg-surface px-4">
          <span className="w-16 text-xs tabular-nums text-muted">
            {idx + 1} / {pages.length}
          </span>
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

function Thumbs({ pages, current, rtl, onPick }: { pages: Page[]; current: number; rtl: boolean; onPick: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const n = pages.length
  const at = (k: number): number => (rtl ? n - 1 - k : k) // visual slot -> page index
  const v = useVirtualizer({ count: n, horizontal: true, getScrollElement: () => ref.current, estimateSize: () => 76, overscan: 6 })
  useEffect(() => v.scrollToIndex(at(current), { align: 'center' }), [current])
  return (
    <div ref={ref} className="h-28 shrink-0 overflow-x-auto overflow-y-hidden border-t border-line bg-surface">
      <div className="relative h-full" style={{ width: v.getTotalSize() }}>
        {v.getVirtualItems().map((it) => {
          const i = at(it.index)
          return (
            <button
              key={it.key}
              onClick={() => onPick(i)}
              className={cx('absolute top-2 flex h-24 w-[68px] flex-col items-center gap-0.5 rounded p-0.5', i === current ? 'bg-accent/25' : 'hover:bg-hover')}
              style={{ left: it.start + 4 }}
              aria-label={`Page ${i + 1}`}
            >
              <img src={thumbUrl(pages[i].id)} loading="lazy" alt="" className="h-[80px] w-full rounded-sm object-cover" />
              <span className="text-[10px] text-muted">{i + 1}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
