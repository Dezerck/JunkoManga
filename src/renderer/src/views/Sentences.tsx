import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Eye, MessageSquareQuote, Pencil, Search, Trash2 } from 'lucide-react'
import { api, mediaUrl } from '../api'
import { attempt, openSource, useStore } from '../store'
import { Badge, Button, cx, Dialog, Empty, Field, IconButton, Input, Select, Textarea } from '../ui'
import { CropEditor, CropPreview } from '../components/Dialogs'
import { ExportMenu } from './Vocab'
import type { Rect, SavedSentence } from '../../../shared/types'

export function SentencesView() {
  const [items, setItems] = useState<SavedSentence[]>([])
  const [search, setSearch] = useState('')
  const [series, setSeries] = useState('')
  const [tag, setTag] = useState('')
  const [group, setGroup] = useState(true)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [edit, setEdit] = useState<SavedSentence | null>(null)
  const [confirmDel, setConfirmDel] = useState(false)
  const [all, setAll] = useState<SavedSentence[]>([])

  const load = (): Promise<void> => api('sentences.list', { search: search || undefined, series: series || undefined, tag: tag || undefined }).then(setItems)
  useEffect(() => void api('sentences.list', {}).then(setAll), [items])
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 150)
    return () => window.clearTimeout(t)
  }, [search, series, tag])

  const seriesList = useMemo(() => [...new Set(all.map((s) => s.seriesTitle).filter(Boolean))], [all])
  const tags = useMemo(() => [...new Set(all.flatMap((s) => s.tags))].sort(), [all])
  const groups = useMemo(() => {
    if (!group) return [{ key: '', items }]
    const m = new Map<string, SavedSentence[]>()
    for (const s of items) {
      const k = `${s.seriesTitle || 'Unknown'}${s.volumeNumber != null ? ` 第${s.volumeNumber}巻` : ''}`
      m.set(k, [...(m.get(k) ?? []), s])
    }
    return [...m].map(([key, items]) => ({ key, items }))
  }, [items, group])
  const ids = [...sel]
  const toggle = (id: number): void => {
    const n = new Set(sel)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setSel(n)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
        <div className="relative w-64">
          <Search size={14} className="absolute left-2.5 top-2 text-muted" />
          <Input className="pl-8" placeholder="Search sentences, words, notes" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={series} onChange={(e) => setSeries(e.target.value)} aria-label="Series filter">
          <option value="">All series</option>
          {seriesList.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </Select>
        <Select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag filter">
          <option value="">All tags</option>
          {tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Select>
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} /> Group by volume
        </label>
        <span className="text-xs text-muted">{items.length} sentences</span>
        <div className="ml-auto flex items-center gap-2">
          {sel.size > 0 && (
            <>
              <span className="text-xs">{sel.size} selected</span>
              <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirmDel(true)}>
                <Trash2 size={12} /> Delete
              </Button>
            </>
          )}
          <ExportMenu kind="sentence" ids={ids.length ? ids : items.map((i) => i.id)} />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {!items.length ? (
          <Empty icon={<MessageSquareQuote size={28} />} title="No saved sentences">
            Select a speech bubble while reading and press <b>S</b> to mine it with a context image.
          </Empty>
        ) : (
          groups.map((g) => (
            <section key={g.key} className="mb-5">
              {g.key && <h3 className="jp mb-2 text-xs font-semibold text-muted">{g.key}</h3>}
              <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">
                {g.items.map((s) => (
                  <article key={s.id} className={cx('flex gap-3 rounded-lg border border-line bg-raised p-2.5', sel.has(s.id) && 'border-accent')}>
                    <input type="checkbox" className="mt-1 self-start" checked={sel.has(s.id)} onChange={() => toggle(s.id)} aria-label="Select sentence" />
                    {s.image && <img src={mediaUrl(s.image)} alt="" loading="lazy" className="h-24 w-20 shrink-0 cursor-pointer rounded object-cover" onClick={() => openSource(s.pageId, s.regionId)} />}
                    <div className="min-w-0 flex-1">
                      <div className="jp selectable text-[15px] leading-relaxed">{s.text}</div>
                      {s.targetWord && (
                        <div className="mt-1 text-xs">
                          <span className="jp text-accent">{s.targetWord}</span>
                          {s.reading && <span className="jp text-muted"> 【{s.reading}】</span>}
                          <span className="text-muted"> {s.definition.split('\n')[0]}</span>
                        </div>
                      )}
                      {s.translation && <div className="mt-1 text-xs text-muted">{s.translation}</div>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {s.pageNumber != null && <Badge>p.{s.pageNumber}</Badge>}
                        {s.tags.map((t) => (
                          <Badge key={t} tone="accent">
                            {t}
                          </Badge>
                        ))}
                        {s.ankiNoteId != null && <Badge tone="ok">Anki</Badge>}
                        <span className="ml-auto flex">
                          <IconButton label="Open source page" disabled={!s.pageId} onClick={() => openSource(s.pageId, s.regionId)}>
                            <BookOpen size={14} />
                          </IconButton>
                          <IconButton label="Preview Anki card" onClick={() => useStore.setState({ dialog: { kind: 'ankiPreview', data: { item: { kind: 'sentence', id: s.id } } } })}>
                            <Eye size={14} />
                          </IconButton>
                          <IconButton label="Edit" onClick={() => setEdit(s)}>
                            <Pencil size={14} />
                          </IconButton>
                        </span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
      {edit && <SentenceEditor s={edit} onClose={() => setEdit(null)} onSaved={load} />}
      {confirmDel && (
        <Dialog
          open
          onClose={() => setConfirmDel(false)}
          title={`Delete ${sel.size} sentence${sel.size === 1 ? '' : 's'}?`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDel(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await attempt(() => api('sentences.delete', ids), `Deleted ${ids.length} sentences`)
                  setConfirmDel(false)
                  setSel(new Set())
                  void load()
                }}
              >
                Delete
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">Their context images are deleted too. Notes already in Anki are not touched.</p>
        </Dialog>
      )}
    </div>
  )
}

function SentenceEditor({ s, onClose, onSaved }: { s: SavedSentence; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ ...s, tagsText: s.tags.join(' ') })
  // A crop taken from a double-page spread is re-edited on the same spread.
  const spread = s.crop?.spread ?? null
  const saved = s.crop ? { x: s.crop.x, y: s.crop.y, w: s.crop.w, h: s.crop.h } : null
  const [rect, setRect] = useState<Rect | null>(saved)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value })
  const cropChanged = rect && JSON.stringify(rect) !== JSON.stringify(saved)
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Edit sentence"
      footer={
        <Button
          variant="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const image = cropChanged && s.pageId ? await api('media.crop', s.pageId, rect!, spread) : undefined
              // updateSentence ignores keys it doesn't store (id, tagsText, …).
              await api('sentences.update', s.id, { ...v, tags: v.tagsText.split(/[\s,]+/).filter(Boolean), ...(image ? { image, crop: { ...rect!, ...(spread ? { spread } : {}) } } : {}) })
              useStore.getState().toast('ok', 'Saved')
              onSaved()
              onClose()
            } catch (e) {
              useStore.getState().toast('error', (e as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          Save
        </Button>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <Field label="Sentence" hint={s.ocrText && s.ocrText !== v.text ? `OCR: ${s.ocrText}` : undefined}>
            <Textarea className="jp text-base" rows={3} value={v.text} onChange={set('text')} />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Target word">
              <Input className="jp" value={v.targetWord} onChange={set('targetWord')} />
            </Field>
            <Field label="Dictionary form">
              <Input className="jp" value={v.dictForm} onChange={set('dictForm')} />
            </Field>
            <Field label="Reading">
              <Input className="jp" value={v.reading} onChange={set('reading')} />
            </Field>
          </div>
          <Field label="Definition">
            <Textarea rows={3} value={v.definition} onChange={set('definition')} />
          </Field>
          <Field label="Translation">
            <Textarea rows={2} value={v.translation} onChange={set('translation')} />
          </Field>
          <Field label="Grammar notes">
            <Textarea rows={3} value={v.grammarNotes} onChange={set('grammarNotes')} />
          </Field>
          <Field label="Personal notes">
            <Textarea rows={2} value={v.notes} onChange={set('notes')} />
          </Field>
          <Field label="Tags">
            <Input value={v.tagsText} onChange={set('tagsText')} />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted">Context image</div>
          {s.pageId ? (
            <>
              <div className="flex gap-1">
                <Button size="sm" onClick={() => setRect({ x: 0, y: 0, w: 1, h: 1 })}>
                  {spread ? 'Full spread' : 'Full page'}
                </Button>
                {saved && (
                  <Button size="sm" variant="ghost" onClick={() => setRect(saved)}>
                    Revert
                  </Button>
                )}
              </div>
              <div className="text-center">
                <CropEditor src={spread ?? s.pageId} value={rect ?? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }} onChange={setRect} />
              </div>
              {rect && <CropPreview src={spread ?? s.pageId} rect={rect} />}
            </>
          ) : s.image ? (
            <img src={mediaUrl(s.image)} alt="Context" className="max-h-80 rounded" />
          ) : (
            <div className="text-xs text-muted">The source page is no longer in the library.</div>
          )}
        </div>
      </div>
    </Dialog>
  )
}
