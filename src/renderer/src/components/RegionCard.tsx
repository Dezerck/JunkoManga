import { useLayoutEffect, useRef, useState } from 'react'
import { BookmarkPlus, Copy, Crop, MessageSquarePlus, Pencil, RefreshCw, Search, X } from 'lucide-react'
import { regionText, useStore } from '../store'
import { Button, IconButton, Textarea } from '../ui'
import { TokenLine, useAnalysis } from './TokenLine'
import type { OcrRegion } from '../../../shared/types'
import type { RegionAction } from './PageView'

/** Floating card next to the selected speech bubble: selectable transcription + quick actions. */
export function RegionCard({ region, layoutKey, onAction, onSaveText, editing, setEditing }: {
  region: OcrRegion
  layoutKey: string
  onAction: (a: RegionAction | 'word', r: OcrRegion) => void
  onSaveText: (text: string) => void
  editing: boolean
  setEditing: (e: boolean) => void
}) {
  const text = regionText(region)
  const { tokens } = useAnalysis(text)
  const lookup = useStore((s) => s.lookup)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [draft, setDraft] = useState(text)

  useLayoutEffect(() => setDraft(text), [text])
  useLayoutEffect(() => {
    const el = document.querySelector(`[data-region-id="${region.id}"]`)
    const card = ref.current
    if (!el || !card) return setPos(null)
    const r = el.getBoundingClientRect()
    const cw = card.offsetWidth
    const ch = card.offsetHeight
    const main = (document.querySelector('main') as HTMLElement).getBoundingClientRect()
    let left = r.left + r.width / 2 > main.left + main.width / 2 ? r.left - cw - 12 : r.right + 12
    left = Math.max(main.left + 8, Math.min(main.right - cw - 8, left))
    const top = Math.max(main.top + 8, Math.min(main.bottom - ch - 8, r.top))
    setPos({ left, top })
  }, [region.id, layoutKey, editing, tokens])

  return (
    <div
      ref={ref}
      className="fixed z-30 w-[340px] rounded-xl border border-line bg-raised/95 p-3 shadow-2xl backdrop-blur fade-in"
      style={pos ?? { left: -9999, top: 0 }}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
        <span>
          {region.parts ? `${region.parts.length} bubbles joined · Shift-click to add or remove` : `${region.vertical ? 'Vertical' : 'Horizontal'} · ${region.manual ? 'manual region' : 'detected'}`}
          {region.correctedText != null && ' · corrected'}
        </span>
        <IconButton label="Close (Esc)" className="h-6 w-6" onClick={() => useStore.getState().selectRegion(null)}>
          <X size={13} />
        </IconButton>
      </div>
      {editing ? (
        <div className="space-y-2">
          <Textarea className="jp text-base" rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus aria-label="Corrected transcription" />
          <div className="text-[11px] text-muted">Wrong furigana? Add the reading in brackets, e.g. <span className="jp">潔[いさぎ]</span>. It's remembered everywhere.</div>
          <div className="flex justify-between gap-2">
            {region.correctedText != null && (
              <Button size="sm" variant="ghost" onClick={() => onSaveText('')}>
                Revert to OCR
              </Button>
            )}
            <div className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={() => onSaveText(draft)}>
              Save text
            </Button>
          </div>
        </div>
      ) : (
        <>
          {text ? <TokenLine text={text} tokens={tokens} activeBase={lookup?.base} /> : <div className="py-2 text-sm text-muted">No text yet — click Edit to type it.</div>}
          <div className="mt-2 flex flex-wrap gap-1 border-t border-line pt-2">
            <Button size="sm" variant="ghost" onClick={() => onAction('lookup', region)} title="Look up whole bubble">
              <Search size={13} /> Look up
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onAction('word', region)} disabled={!lookup} title="Save the looked-up word (V)">
              <BookmarkPlus size={13} /> Word
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onAction('sentence', region)} title="Save sentence (S)">
              <MessageSquarePlus size={13} /> Sentence
            </Button>
            <IconButton label="Copy text" className="h-7 w-7" onClick={() => onAction('copy', region)}>
              <Copy size={13} />
            </IconButton>
            {!region.parts && (
              <>
                <IconButton label="Edit OCR text" className="h-7 w-7" onClick={() => setEditing(true)}>
                  <Pencil size={13} />
                </IconButton>
                <IconButton label="Re-run OCR on this bubble" className="h-7 w-7" onClick={() => onAction('reprocess', region)}>
                  <RefreshCw size={13} />
                </IconButton>
              </>
            )}
            <IconButton label="Capture context image (C)" className="h-7 w-7" onClick={() => onAction('capture', region)}>
              <Crop size={13} />
            </IconButton>
          </div>
        </>
      )}
    </div>
  )
}
