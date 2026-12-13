import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { AlertTriangle, Loader2, Plus, Send, Sparkles } from 'lucide-react'
import { api, pageUrl } from '../api'
import { attempt, regionText, useStore } from '../store'
import { Badge, Button, cx, Dialog, Field, Input, Textarea } from '../ui'
import { useAnalysis } from './TokenLine'
import type { DictEntry, OcrRegion, Rect, VocabBook, VocabEntry } from '../../../shared/types'
import { pageRectToLayout, spreadLayout, type SpreadSource } from '../../../shared/spread'

type ExportItem = { kind: 'sentence' | 'vocab'; id: number }

export function Dialogs() {
  const dialog = useStore((s) => s.dialog)
  const close = (): void => useStore.setState({ dialog: null })
  if (!dialog) return null
  if (dialog.kind === 'saveWord') return <SaveWordDialog data={dialog.data as { entry?: DictEntry; query?: string } | undefined} onClose={close} />
  if (dialog.kind === 'saveSentence') return <SaveSentenceDialog data={dialog.data as { cropFirst?: boolean } | undefined} onClose={close} />
  if (dialog.kind === 'ankiPreview') return <AnkiPreviewDialog item={(dialog.data as { item?: ExportItem } | undefined)?.item} onClose={close} />
  return null
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
function clampRect(r: Rect): Rect {
  const x = clamp01(r.x)
  const y = clamp01(r.y)
  return { x, y, w: Math.max(0.01, Math.min(1 - x, r.w)), h: Math.max(0.01, Math.min(1 - y, r.h)) }
}
/** Intersects a rect with the unit square. */
const clip01 = (r: Rect): Rect => {
  const x0 = clamp01(r.x)
  const y0 = clamp01(r.y)
  return { x: x0, y: y0, w: Math.max(0.01, clamp01(r.x + r.w) - x0), h: Math.max(0.01, clamp01(r.y + r.h) - y0) }
}
const grow = (r: Rect, px: number, py: number): Rect => ({ x: r.x - px, y: r.y - py, w: r.w + 2 * px, h: r.h + 2 * py })

export const bubbleRect = (r: OcrRegion): Rect => clip01(grow(r, 0.015, 0.012))
// shortcut: "larger panel" grows the bubble box by a fixed ratio instead of detecting real panel borders; add panel detection if crops miss art.
const panelGrow = (r: OcrRegion): Rect => grow(r, Math.max(0.12, r.w * 0.9), Math.max(0.1, r.h * 0.45))
export const panelRect = (r: OcrRegion): Rect => clip01(panelGrow(r))

/** A crop source: one page (by id), or two pages composed as a spread. */
export type CropSrc = number | SpreadSource
const layoutOf = (src: SpreadSource): ReturnType<typeof spreadLayout> => spreadLayout(src.pages.map((p) => ({ pageId: p.id, aspect: p.aspect })), src.seam)

/** Draws two pages as one spread, filling the box it is given (the caller sizes the box). */
function SpreadPicture({ src }: { src: SpreadSource }) {
  const lay = layoutOf(src)
  const p100 = (v: number): string => `${v * 100}%`
  return (
    <>
      {lay.parts.map((part) => (
        <div key={part.pageId} className="absolute overflow-hidden" style={{ left: p100(part.x / lay.width), top: p100(part.y / lay.height), width: p100(part.w / lay.width), height: p100(1 / lay.height) }}>
          <img
            src={pageUrl(part.pageId)}
            alt=""
            draggable={false}
            className="absolute top-0 h-full max-w-none"
            style={{ width: p100(1 / (part.clipX1 - part.clipX0)), left: p100(-part.clipX0 / (part.clipX1 - part.clipX0)) }}
          />
        </div>
      ))}
    </>
  )
}

function furiganaOf(dictForm: string, reading: string): string {
  return dictForm && reading && dictForm !== reading && /[一-鿿々]/.test(dictForm) ? `${dictForm}[${reading}]` : dictForm
}
const definitionsOf = (e: DictEntry | undefined): string => e?.senses.map((s, i) => `${i + 1}. ${s.glosses.join('; ')}`).join('\n') ?? ''

function BookPicker({ value, onChange }: { value: number[]; onChange: (ids: number[]) => void }) {
  const [books, setBooks] = useState<VocabBook[]>([])
  const [name, setName] = useState('')
  const load = (): Promise<void> => api('vocab.books').then(setBooks)
  useEffect(() => void load(), [])
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5">
        {books.map((b) => (
          <label key={b.id} className={cx('flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs', value.includes(b.id) ? 'border-accent bg-accent/10' : 'border-line')}>
            <input type="checkbox" checked={value.includes(b.id)} onChange={(e) => onChange(e.target.checked ? [...value, b.id] : value.filter((x) => x !== b.id))} />
            {b.name}
          </label>
        ))}
        {!books.length && <span className="text-xs text-muted">No books yet — the word goes to “All words”. Create one below.</span>}
      </div>
      <div className="flex gap-1.5">
        <Input placeholder="New book name" value={name} onChange={(e) => setName(e.target.value)} className="h-7 text-xs" />
        <Button
          size="sm"
          disabled={!name.trim()}
          onClick={async () => {
            const id = await attempt(() => api('vocab.createBook', name.trim()))
            if (id) {
              setName('')
              await load()
              onChange([...value, id])
            }
          }}
        >
          <Plus size={12} /> Add
        </Button>
      </div>
    </div>
  )
}

function SaveWordDialog({ data, onClose }: { data?: { entry?: DictEntry; query?: string }; onClose: () => void }) {
  const { lookup, ctx, region, settings, toast, refreshSaved } = useStore()
  const [entry, setEntry] = useState<DictEntry | undefined>(data?.entry)
  const [loading, setLoading] = useState(!data?.entry && !!lookup)
  const query = data?.query ?? lookup?.text ?? ''
  const [f, setF] = useState({ word: query, dictForm: '', reading: '', definitions: '', pos: '', notes: '', tags: '' })
  const [books, setBooks] = useState<number[]>(settings.defaultBookId ? [settings.defaultBookId] : [])
  const [attach, setAttach] = useState(!!region)
  const [dup, setDup] = useState<VocabEntry | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (entry || !lookup) return
    api('dict.lookup', lookup.text, lookup.base)
      .then((r) => setEntry(r.entries[0]))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])
  useEffect(() => {
    if (!entry && loading) return
    setF((p) => ({
      ...p,
      dictForm: entry?.kanji[0] ?? entry?.readings[0] ?? lookup?.base ?? query,
      reading: entry?.readings[0] ?? '',
      definitions: definitionsOf(entry),
      pos: entry?.senses[0]?.pos.join(', ') ?? ''
    }))
  }, [entry, loading])
  useEffect(() => {
    if (!f.dictForm) return setDup(null)
    const t = window.setTimeout(() => void api('vocab.findDuplicate', f.dictForm, f.reading).then(setDup), 250)
    return () => window.clearTimeout(t)
  }, [f.dictForm, f.reading])

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      if (dup) {
        // Duplicate: only add it to the chosen books instead of creating a second entry.
        for (const b of books) await api('vocab.setMembership', [dup.id], b, true)
        toast('ok', books.length ? `Already saved — added “${dup.dictForm}” to the selected book(s).` : `“${dup.dictForm}” is already saved.`)
        return onClose()
      }
      const image = attach && region && ctx ? await api('media.crop', region.pageId, bubbleRect(region)) : null
      await api('vocab.add', {
        word: f.word.trim() || f.dictForm,
        dictForm: f.dictForm.trim(),
        reading: f.reading.trim(),
        furigana: furiganaOf(f.dictForm.trim(), f.reading.trim()),
        definitions: f.definitions.trim(),
        pos: f.pos.trim(),
        notes: f.notes.trim(),
        context: region ? regionText(region) : '',
        pageId: region?.pageId || ctx?.page.id || null,
        regionId: region?.id || null,
        seriesTitle: ctx?.seriesTitle ?? useStore.getState().bookTitle ?? '',
        volumeNumber: ctx?.volume.number ?? null,
        pageNumber: ctx ? ctx.page.idx + 1 : null,
        image,
        tags: f.tags.split(/[\s,]+/).filter(Boolean),
        status: 'new',
        bookIds: books
      })
      await refreshSaved()
      toast('ok', `Saved “${f.dictForm}”`)
      onClose()
    } catch (e) {
      toast('error', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Save word"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !f.dictForm.trim()} onClick={save}>
            {busy && <Loader2 size={13} className="animate-spin" />} {dup ? 'Add to books' : 'Save word'}
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 size={14} className="animate-spin" /> Looking up…
        </div>
      ) : (
        <div className="space-y-3">
          {!entry && <div className="rounded-md border border-warn/40 bg-warn/10 p-2 text-xs text-warn">No dictionary entry found — fill in the details yourself.</div>}
          {dup && (
            <div className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 p-2 text-xs">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warn" />
              <span>
                <span className="jp">{dup.dictForm}</span> ({dup.reading}) is already in your vocabulary. Saving will add the existing entry to the selected books instead of creating a duplicate.
              </span>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Field label="Word as it appeared">
              <Input className="jp" value={f.word} onChange={set('word')} />
            </Field>
            <Field label="Dictionary form">
              <Input className="jp" value={f.dictForm} onChange={set('dictForm')} />
            </Field>
            <Field label="Reading">
              <Input className="jp" value={f.reading} onChange={set('reading')} />
            </Field>
          </div>
          <Field label="Definitions">
            <Textarea rows={4} value={f.definitions} onChange={set('definitions')} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Part of speech">
              <Input value={f.pos} onChange={set('pos')} />
            </Field>
            <Field label="Tags" hint="Separate with spaces or commas">
              <Input value={f.tags} onChange={set('tags')} />
            </Field>
          </div>
          <Field label="Personal notes">
            <Textarea rows={2} value={f.notes} onChange={set('notes')} />
          </Field>
          <div>
            <div className="mb-1 text-xs font-medium text-muted">Vocabulary books</div>
            <BookPicker value={books} onChange={setBooks} />
          </div>
          {region && ctx && (
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} /> Attach the speech bubble as a context image
            </label>
          )}
          {region && <div className="jp rounded-md bg-sunken p-2 text-sm text-muted">{regionText(region)}</div>}
        </div>
      )}
    </Dialog>
  )
}

/** Page image with a movable / resizable crop rectangle. Drag on empty space to draw a new one. */
export function CropEditor({ src, value, onChange }: { src: CropSrc; value: Rect; onChange: (r: Rect) => void }) {
  const lay = typeof src === 'number' ? null : layoutOf(src)
  const ratio = lay ? lay.width / lay.height : 0
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ mode: 'move' | 'draw' | 'nw' | 'ne' | 'sw' | 'se'; sx: number; sy: number; r: Rect } | null>(null)
  const pt = (e: RPointerEvent): { x: number; y: number } => {
    const b = box.current!.getBoundingClientRect()
    return { x: clamp01((e.clientX - b.left) / b.width), y: clamp01((e.clientY - b.top) / b.height) }
  }
  const start = (mode: NonNullable<typeof drag.current>['mode']) => (e: RPointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const p = pt(e)
    drag.current = { mode, sx: p.x, sy: p.y, r: value }
    box.current!.setPointerCapture(e.pointerId)
  }
  const move = (e: RPointerEvent): void => {
    const d = drag.current
    if (!d) return
    const p = pt(e)
    const dx = p.x - d.sx
    const dy = p.y - d.sy
    const r = d.r
    let n: Rect
    if (d.mode === 'move') n = { ...r, x: Math.min(1 - r.w, Math.max(0, r.x + dx)), y: Math.min(1 - r.h, Math.max(0, r.y + dy)) }
    else if (d.mode === 'draw') n = { x: Math.min(d.sx, p.x), y: Math.min(d.sy, p.y), w: Math.abs(dx), h: Math.abs(dy) }
    else {
      let [x0, y0, x1, y1] = [r.x, r.y, r.x + r.w, r.y + r.h]
      if (d.mode.includes('w')) x0 = Math.min(p.x, x1 - 0.02)
      if (d.mode.includes('e')) x1 = Math.max(p.x, x0 + 0.02)
      if (d.mode.includes('n')) y0 = Math.min(p.y, y1 - 0.02)
      if (d.mode.includes('s')) y1 = Math.max(p.y, y0 + 0.02)
      n = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    }
    onChange(clampRect(n))
  }
  const pct = (v: number): string => `${v * 100}%`
  return (
    <div
      ref={box}
      className={cx('relative max-w-full cursor-crosshair touch-none select-none', lay ? 'mx-auto block' : 'inline-block')}
      style={lay ? { aspectRatio: String(ratio), width: `min(100%, calc(52vh * ${ratio}))` } : undefined}
      data-spread-crop={lay ? '' : undefined}
      onPointerDown={start('draw')}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
    >
      {typeof src === 'number' ? <img src={pageUrl(src)} alt="Page" draggable={false} className="block max-h-[52vh] max-w-full" /> : <SpreadPicture src={src} />}
      <div className="pointer-events-none absolute inset-0 bg-black/45" style={{ clipPath: `polygon(0 0,100% 0,100% 100%,0 100%,0 0,${pct(value.x)} ${pct(value.y)},${pct(value.x)} ${pct(value.y + value.h)},${pct(value.x + value.w)} ${pct(value.y + value.h)},${pct(value.x + value.w)} ${pct(value.y)},${pct(value.x)} ${pct(value.y)})` }} />
      <div
        className="absolute cursor-move border-2 border-accent"
        style={{ left: pct(value.x), top: pct(value.y), width: pct(value.w), height: pct(value.h) }}
        onPointerDown={start('move')}
        role="slider"
        aria-label="Crop area"
        aria-valuetext={`${Math.round(value.w * 100)}% by ${Math.round(value.h * 100)}% of the ${lay ? 'spread' : 'page'}`}
      >
        {(['nw', 'ne', 'sw', 'se'] as const).map((c) => (
          <span
            key={c}
            onPointerDown={start(c)}
            className={cx('absolute h-3 w-3 rounded-sm border border-white bg-accent', c[0] === 'n' ? '-top-1.5' : '-bottom-1.5', c[1] === 'w' ? '-left-1.5' : '-right-1.5', c === 'nw' || c === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize')}
          />
        ))}
      </div>
    </div>
  )
}

/** The cropped area rendered from the page image (what will be saved). */
export function CropPreview({ src, rect }: { src: CropSrc; rect: Rect }) {
  const lay = typeof src === 'number' ? null : layoutOf(src)
  const [aspect, setAspect] = useState(0.7) // page width / height, read from the image once loaded
  const ratio = (rect.w * (lay ? lay.width / lay.height : aspect)) / rect.h
  const place = { width: `${100 / rect.w}%`, height: `${100 / rect.h}%`, left: `${(-rect.x / rect.w) * 100}%`, top: `${(-rect.y / rect.h) * 100}%` }
  return (
    <div className="relative mx-auto overflow-hidden rounded-md border border-line bg-sunken" style={{ aspectRatio: String(ratio), width: `min(100%, calc(40vh * ${ratio}))` }}>
      {typeof src === 'number' ? (
        <img src={pageUrl(src)} alt="Context preview" onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} className="absolute max-w-none" style={place} />
      ) : (
        <div className="absolute" style={place} role="img" aria-label="Context preview">
          <SpreadPicture src={src} />
        </div>
      )}
    </div>
  )
}

type CropPreset = 'bubble' | 'panel' | 'page' | 'custom' | 'none'

function SaveSentenceDialog({ data, onClose }: { data?: { cropFirst?: boolean }; onClose: () => void }) {
  const { ctx, region, lookup, settings, toast } = useStore()
  // The bubble's own page (it may be the second page on screen); crops span both pages when they form one spread.
  const page = (region && ctx?.visible.find((p) => p.id === region.pageId)) || ctx?.page
  const spread = ctx?.spread && (!region || ctx.spread.pages.some((p) => p.id === region.pageId)) ? ctx.spread : null
  const lay = spread ? layoutOf(spread) : null
  const regionRect = (r: Rect): Rect => (lay && region ? clip01(pageRectToLayout(lay, region.pageId, r) ?? r) : clip01(r))
  const src: CropSrc | null = spread ?? page?.id ?? null
  const [text, setText] = useState(region ? regionText(region) : '')
  const target = lookup && text.includes(lookup.text) ? lookup : null
  const [f, setF] = useState({ targetWord: target?.text ?? '', dictForm: target?.base ?? '', reading: '', definition: '', translation: '', grammarNotes: '', notes: '', tags: '' })
  const [aiFilled, setAiFilled] = useState(false)
  const [preset, setPreset] = useState<CropPreset>(region ? (data?.cropFirst ? 'panel' : 'bubble') : 'page')
  const [rect, setRect] = useState<Rect>(region ? regionRect(data?.cropFirst ? panelGrow(region) : grow(region, 0.015, 0.012)) : { x: 0, y: 0, w: 1, h: 1 })
  const [busy, setBusy] = useState<'save' | 'anki' | 'ai' | null>(null)
  const { tokens } = useAnalysis(text.trim() || null)

  useEffect(() => {
    if (!target) return
    api('dict.lookup', target.text, target.base)
      .then((r) => {
        const e = r.entries[0]
        if (!e) return
        setF((p) => ({ ...p, dictForm: e.kanji[0] ?? e.readings[0], reading: e.readings[0] ?? '', definition: definitionsOf(e) }))
      })
      .catch(() => {})
  }, [])

  const breakdown = useMemo(
    () =>
      tokens
        ?.filter((t) => t.isWord)
        .map((t) => `${t.surface}${t.base !== t.surface ? ` → ${t.base}` : ''} (${t.reading})${t.conjugation.length ? ` [${t.conjugation.join(', ')}]` : ''}${t.gloss ? `: ${t.gloss}` : ''}`)
        .join('\n') ?? '',
    [tokens]
  )
  const furigana = useMemo(() => tokens?.map((t) => t.furigana.map((p) => (p.ruby ? ` ${p.text}[${p.ruby}]` : p.text)).join('')).join('').trim() ?? '', [tokens])

  const choose = (p: CropPreset): void => {
    setPreset(p)
    if (p === 'bubble' && region) setRect(regionRect(grow(region, 0.015, 0.012)))
    if (p === 'panel' && region) setRect(regionRect(panelGrow(region)))
    if (p === 'page') setRect({ x: 0, y: 0, w: 1, h: 1 })
  }

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  const save = async (toAnki: boolean): Promise<void> => {
    if (!text.trim()) return toast('error', 'The sentence is empty.')
    setBusy(toAnki ? 'anki' : 'save')
    try {
      const image = preset !== 'none' && page ? await api('media.crop', page.id, rect, spread) : null
      const id = await api('sentences.add', {
        text: text.trim(),
        ocrText: region?.text ?? '',
        targetWord: f.targetWord.trim(),
        dictForm: f.dictForm.trim(),
        reading: f.reading.trim(),
        furigana,
        definition: f.definition.trim(),
        translation: f.translation.trim(),
        breakdown,
        grammarNotes: f.grammarNotes.trim(),
        notes: f.notes.trim(),
        pageId: page?.id ?? null,
        regionId: region?.id || null,
        seriesTitle: ctx?.seriesTitle ?? useStore.getState().bookTitle ?? '',
        volumeNumber: ctx?.volume.number ?? null,
        pageNumber: page ? page.idx + 1 : null,
        crop: preset !== 'none' && page ? { ...rect, ...(spread ? { spread } : {}) } : null,
        image,
        tags: f.tags.split(/[\s,]+/).filter(Boolean)
      })
      if (toAnki) {
        const [r] = await api('anki.export', [{ kind: 'sentence', id }], {})
        if (r.status === 'added' || r.status === 'updated') toast('ok', `Saved and ${r.status === 'added' ? 'added to' : 'updated in'} Anki`)
        else toast('error', `Saved in JunkoManga, but Anki export failed: ${r.error ?? r.status}`)
      } else toast('ok', 'Sentence saved')
      onClose()
    } catch (e) {
      toast('error', (e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const explain = async (): Promise<void> => {
    setBusy('ai')
    try {
      const r = await api('ai.explain', text, [], ctx?.seriesTitle ?? useStore.getState().bookTitle ?? '')
      setF((p) => ({ ...p, translation: r.natural, grammarNotes: r.grammar }))
      setAiFilled(true)
    } catch (e) {
      toast('error', (e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Save sentence"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!!busy} onClick={() => save(true)}>
            {busy === 'anki' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Save & send to Anki
          </Button>
          <Button variant="primary" disabled={!!busy} onClick={() => save(false)}>
            {busy === 'save' && <Loader2 size={13} className="animate-spin" />} Save sentence
          </Button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
        <div className="space-y-3">
          <Field label="Sentence" hint={region && text !== region.text ? 'Edited from the OCR text' : undefined}>
            <Textarea className="jp text-base" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Target word">
              <Input className="jp" value={f.targetWord} onChange={set('targetWord')} />
            </Field>
            <Field label="Dictionary form">
              <Input className="jp" value={f.dictForm} onChange={set('dictForm')} />
            </Field>
            <Field label="Reading">
              <Input className="jp" value={f.reading} onChange={set('reading')} />
            </Field>
          </div>
          <Field label="Definition">
            <Textarea rows={3} value={f.definition} onChange={set('definition')} />
          </Field>
          <div>
            <div className="mb-1 flex items-center gap-2">
              <span className="text-xs font-medium text-muted">Translation & grammar</span>
              {aiFilled && <Badge tone="warn">AI-generated</Badge>}
              {settings.aiProvider !== 'none' && (
                <Button size="sm" variant="ghost" disabled={!!busy || !text.trim()} onClick={explain}>
                  {busy === 'ai' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Fill with AI
                </Button>
              )}
            </div>
            <Textarea rows={2} placeholder="Your translation (optional)" value={f.translation} onChange={set('translation')} />
            <Textarea rows={3} className="mt-2" placeholder="Grammar notes (optional)" value={f.grammarNotes} onChange={set('grammarNotes')} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Personal notes">
              <Input value={f.notes} onChange={set('notes')} />
            </Field>
            <Field label="Tags">
              <Input value={f.tags} onChange={set('tags')} />
            </Field>
          </div>
          {breakdown && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted">Word breakdown (saved with the sentence)</summary>
              <pre className="jp mt-1 whitespace-pre-wrap rounded-md bg-sunken p-2 font-sans">{breakdown}</pre>
            </details>
          )}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted">Context image</div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                ['bubble', 'Bubble'],
                ['panel', 'Larger panel'],
                ['custom', 'Custom crop'],
                ['page', spread ? 'Full spread' : 'Full page'],
                ['none', 'No image']
              ] as [CropPreset, string][]
            ).map(([p, label]) => (
              <Button key={p} size="sm" variant={preset === p ? 'primary' : 'subtle'} disabled={!page || ((p === 'bubble' || p === 'panel') && !region)} onClick={() => choose(p)}>
                {label}
              </Button>
            ))}
          </div>
          {page && preset !== 'none' && (
            <>
              <div className="text-center">
                <CropEditor
                  src={src!}
                  value={rect}
                  onChange={(r) => {
                    setRect(r)
                    setPreset('custom')
                  }}
                />
              </div>
              <div className="text-[11px] text-muted">Drag the box to move it, the corners to resize, or drag anywhere else to draw a new area. Preview:</div>
              <CropPreview src={src!} rect={rect} />
            </>
          )}
          {!page && <div className="text-xs text-muted">Open a page in the reader to attach a context image.</div>}
        </div>
      </div>
    </Dialog>
  )
}

function AnkiPreviewDialog({ item: given, onClose }: { item?: ExportItem; onClose: () => void }) {
  const { ctx, settings, toast } = useStore()
  const [item, setItem] = useState<ExportItem | null | undefined>(given)
  const [card, setCard] = useState<{ front: string; back: string; css: string } | null>(null)
  const [side, setSide] = useState<'front' | 'back'>('front')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (given) return
    // No explicit item: preview the newest sentence mined on this page, else the newest overall.
    void api('sentences.list', {}).then((all) => {
      const s = all.find((x) => x.pageId === ctx?.page.id) ?? all[0]
      setItem(s ? { kind: 'sentence', id: s.id } : null)
    })
  }, [])
  useEffect(() => {
    if (item) api('anki.preview', item).then(setCard, (e) => setErr((e as Error).message))
  }, [item])

  const dark = settings.theme !== 'light'
  const doc = card ? `<!doctype html><html><head><meta charset="utf-8"><style>${card.css}</style></head><body class="card${dark ? ' nightMode night_mode' : ''}" style="margin:0;padding:16px;min-height:100vh;box-sizing:border-box">${side === 'front' ? card.front : card.back}</body></html>` : ''

  return (
    <Dialog
      open
      onClose={onClose}
      title="Anki card preview"
      footer={
        item && (
          <>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const [r] = await api('anki.export', [item], {})
                  if (r.status === 'added' || r.status === 'updated') toast('ok', r.status === 'added' ? 'Added to Anki' : 'Updated the existing Anki note')
                  else toast('error', r.error ?? (r.status === 'duplicate' ? 'Anki already has this note (duplicate).' : 'Export failed'))
                } catch (e) {
                  toast('error', (e as Error).message)
                } finally {
                  setBusy(false)
                }
              }}
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send to Anki
            </Button>
          </>
        )
      }
    >
      {item === null && <div className="text-sm text-muted">Save a sentence or word first, then preview its card here.</div>}
      {err && <div className="text-sm text-danger">{err}</div>}
      {card && (
        <div className="space-y-2">
          <div className="flex gap-1">
            <Button size="sm" variant={side === 'front' ? 'primary' : 'subtle'} onClick={() => setSide('front')}>
              Front
            </Button>
            <Button size="sm" variant={side === 'back' ? 'primary' : 'subtle'} onClick={() => setSide('back')}>
              Back
            </Button>
            <span className="ml-auto self-center text-[11px] text-muted">
              Note type: {settings.ankiNoteType} · deck: {settings.ankiDeck}
            </span>
          </div>
          <iframe title="Card preview" sandbox="" srcDoc={doc} className="h-[60vh] w-full rounded-lg border border-line" />
        </div>
      )}
    </Dialog>
  )
}
