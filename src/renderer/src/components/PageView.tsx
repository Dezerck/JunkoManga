import { useRef, useState } from 'react'
import * as CM from '@radix-ui/react-context-menu'
import { pageUrl } from '../api'
import { regionText, useStore } from '../store'
import { cx } from '../ui'
import type { OcrRegion, Page, Rect } from '../../../shared/types'

export type RegionAction = 'lookup' | 'copy' | 'sentence' | 'edit' | 'reprocess' | 'capture' | 'delete'

interface Props {
  page: Page
  width: number
  height: number
  regions: OcrRegion[]
  showOverlay: boolean
  drawing: boolean
  flashId?: number
  onSelect: (r: OcrRegion) => void
  onAction: (a: RegionAction, r: OcrRegion) => void
  onDraw: (rect: Rect) => void
  lazy?: boolean
}

const MENU: [RegionAction, string][] = [
  ['lookup', 'Look up text'],
  ['copy', 'Copy Japanese text'],
  ['sentence', 'Save sentence…'],
  ['capture', 'Capture context image…'],
  ['edit', 'Edit OCR text'],
  ['reprocess', 'Re-run OCR on this bubble'],
  ['delete', 'Delete region']
]

/** One manga page with its invisible OCR text layer. Region coords are normalized, so they stay aligned at any zoom. */
export function PageView({ page, width, height, regions, showOverlay, drawing, flashId, onSelect, onAction, onDraw, lazy }: Props) {
  const selected = useStore((s) => s.region)
  const isSelected = (id: number): boolean => !!selected && (selected.parts ?? [selected]).some((p) => p.id === id)
  const savedForms = useStore((s) => s.savedForms)
  const highlightSaved = useStore((s) => s.settings.highlightSavedWords)
  const ref = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<Rect | null>(null)
  const [failed, setFailed] = useState(false)
  const crop = useStore((s) => s.portraitCrop) // Characters › Change portrait: draw, then adjust a rectangle
  const drawNow = drawing || (!!crop && !crop.rect)

  // Not clamped to this page: a box may run on into the other page of a spread (the reader splits it per page).
  const norm = (e: React.PointerEvent): { x: number; y: number } => {
    const r = ref.current!.getBoundingClientRect() // includes CSS zoom/pan transforms
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }

  const hasSaved = (r: OcrRegion): boolean => {
    if (!highlightSaved || !savedForms.size) return false
    const t = regionText(r)
    for (const f of savedForms) if (f.length > 1 && t.includes(f)) return true
    return false
  }

  return (
    <div ref={ref} className="relative shrink-0 select-none" style={{ width, height }} data-page-id={page.id}>
      {failed ? (
        <div className="flex h-full w-full items-center justify-center border border-dashed border-line text-xs text-muted">Image not found — the folder may have moved.</div>
      ) : (
        <img
          src={pageUrl(page.id)}
          alt={`Page ${page.idx + 1}`}
          draggable={false}
          loading={lazy ? 'lazy' : 'eager'}
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full"
        />
      )}
      {showOverlay &&
        regions.map((r) => (
          <CM.Root key={r.id}>
            <CM.Trigger asChild>
              <div
                data-region-id={r.id}
                role="button"
                tabIndex={0}
                aria-label={`Text: ${regionText(r)}`}
                className={cx('region', isSelected(r.id) && 'selected', flashId === r.id && 'flash', hasSaved(r) && 'saved-word')}
                style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  if (e.shiftKey) useStore.getState().joinRegion(r)
                  else onSelect(r)
                }}
                onKeyDown={(e) => e.key === 'Enter' && onSelect(r)}
              />
            </CM.Trigger>
            <CM.Portal>
              <CM.Content className="z-[80] min-w-48 rounded-lg border border-line bg-raised p-1 text-[13px] shadow-xl fade-in">
                {MENU.map(([a, label]) => (
                  <CM.Item
                    key={a}
                    onSelect={() => onAction(a, r)}
                    className={cx('cursor-pointer rounded px-2.5 py-1.5 outline-none data-[highlighted]:bg-hover', a === 'delete' && 'text-danger')}
                  >
                    {label}
                  </CM.Item>
                ))}
              </CM.Content>
            </CM.Portal>
          </CM.Root>
        ))}
      {drawNow && (
        <div
          className="absolute inset-0 z-10 cursor-crosshair bg-accent/5"
          onPointerDown={(e) => {
            e.stopPropagation()
            ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
            const p = norm(e)
            setDraft({ x: p.x, y: p.y, w: 0, h: 0 })
            ;(e.currentTarget as HTMLElement).dataset.sx = String(p.x)
            ;(e.currentTarget as HTMLElement).dataset.sy = String(p.y)
          }}
          onPointerMove={(e) => {
            if (!draft) return
            const el = e.currentTarget as HTMLElement
            const sx = Number(el.dataset.sx)
            const sy = Number(el.dataset.sy)
            const p = norm(e)
            setDraft({ x: Math.min(sx, p.x), y: Math.min(sy, p.y), w: Math.abs(p.x - sx), h: Math.abs(p.y - sy) })
          }}
          onPointerUp={() => {
            if (draft && draft.w > 0.01 && draft.h > 0.01) {
              if (crop) useStore.setState({ portraitCrop: { pageId: page.id, rect: draft } })
              else onDraw(draft)
            }
            setDraft(null)
          }}
        >
          {draft && <div className="absolute border-2 border-dashed border-accent bg-accent/10" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }} />}
        </div>
      )}
      {crop?.rect && crop.pageId === page.id && <CropBox rect={crop.rect} frame={ref} />}
    </div>
  )
}

/** The portrait rectangle: drag to move, drag a corner to resize; arrow keys move it, Shift+arrows resize. */
function CropBox({ rect, frame }: { rect: Rect; frame: React.RefObject<HTMLDivElement | null> }) {
  const set = (r: Rect): void => {
    if (r.w >= 0.02 && r.h >= 0.02) useStore.setState({ portraitCrop: { pageId: useStore.getState().portraitCrop?.pageId ?? null, rect: r } })
  }
  const drag = (mode: string) => (e: React.PointerEvent): void => {
    e.stopPropagation()
    e.preventDefault()
    const box = frame.current!.getBoundingClientRect()
    const start = { x: e.clientX, y: e.clientY }
    const move = (ev: PointerEvent): void => {
      const dx = (ev.clientX - start.x) / box.width
      const dy = (ev.clientY - start.y) / box.height
      let { x, y, w, h } = rect
      if (mode === 'move') (x += dx), (y += dy)
      if (mode.includes('w')) (x += dx), (w -= dx)
      if (mode.includes('e')) w += dx
      if (mode.includes('n')) (y += dy), (h -= dy)
      if (mode.includes('s')) h += dy
      set({ x, y, w, h })
    }
    const up = (): void => (window.removeEventListener('pointermove', move), window.removeEventListener('pointerup', up))
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const pct = (v: number): string => `${v * 100}%`
  return (
    <div
      role="group"
      tabIndex={0}
      aria-label="Portrait crop. Arrow keys move it, Shift and arrow keys resize it."
      data-portrait-crop
      className="absolute z-20 cursor-move border-2 border-accent bg-accent/10 outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}
      onPointerDown={drag('move')}
      onKeyDown={(e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
        if (!d) return
        e.preventDefault()
        e.stopPropagation()
        const [dx, dy] = d.map((v) => v * 0.01)
        set(e.shiftKey ? { ...rect, w: rect.w + dx, h: rect.h + dy } : { ...rect, x: rect.x + dx, y: rect.y + dy })
      }}
    >
      {['nw', 'ne', 'sw', 'se'].map((c) => (
        <span
          key={c}
          onPointerDown={drag(c)}
          className="absolute h-3 w-3 rounded-sm border-2 border-accent bg-raised"
          style={{ [c[0] === 'n' ? 'top' : 'bottom']: -7, [c[1] === 'w' ? 'left' : 'right']: -7, cursor: c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize' }}
        />
      ))}
    </div>
  )
}
