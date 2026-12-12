import { useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { BookOpen, Download, Eye, FileDown, FolderPlus, Pencil, Search, Send, Trash2 } from 'lucide-react'
import { api, mediaUrl } from '../api'
import { attempt, openSource, useStore } from '../store'
import { Badge, Button, cx, Dialog, Empty, Field, IconButton, Input, Select, Textarea } from '../ui'
import type { LearningStatus, VocabBook, VocabEntry } from '../../../shared/types'

export const STATUSES: { id: LearningStatus; label: string; tone: 'neutral' | 'accent' | 'warn' | 'ok' }[] = [
  { id: 'new', label: 'New', tone: 'neutral' },
  { id: 'learning', label: 'Learning', tone: 'warn' },
  { id: 'familiar', label: 'Familiar', tone: 'accent' },
  { id: 'mastered', label: 'Mastered', tone: 'ok' }
]

/** Shared export actions for vocab and sentence lists (file + Anki). */
export async function exportItems(kind: 'vocab' | 'sentence', ids: number[], how: 'csv' | 'json' | 'apkg' | 'anki'): Promise<void> {
  const { toast, settings } = useStore.getState()
  if (!ids.length) return toast('info', 'Select items first.')
  if (how === 'anki') {
    const res = await attempt(() => api('anki.export', ids.map((id) => ({ kind, id })), {}))
    if (!res) return
    const added = res.filter((r) => r.status === 'added').length
    const updated = res.filter((r) => r.status === 'updated').length
    const dup = res.filter((r) => r.status === 'duplicate').length
    const failed = res.filter((r) => r.status === 'error')
    toast(failed.length ? 'error' : 'ok', `Anki: ${added} added, ${updated} updated, ${dup} duplicates skipped${failed.length ? `, ${failed.length} failed (${failed[0].error})` : ''}`)
    return
  }
  const ext = how
  const file = await api('dialog.saveFile', `junkomanga-${kind === 'vocab' ? 'vocabulary' : 'sentences'}.${ext}`, [{ name: ext.toUpperCase(), extensions: [ext] }])
  if (!file) return
  if (how === 'apkg') {
    const r = await attempt(() => api('anki.apkg', ids.map((id) => ({ kind, id })), file, settings.ankiDeck))
    if (r) toast('ok', `Wrote ${r.notes} notes and ${r.media} images to ${file}${r.skipped.length ? ` (${r.skipped.length} skipped)` : ''}`)
    return
  }
  const n = await attempt(() => (kind === 'vocab' ? api('vocab.export', ids, file, how) : api('sentences.export', ids, file, how)))
  if (n != null) toast('ok', `Exported ${n} items to ${file}`)
}

export function ExportMenu({ kind, ids }: { kind: 'vocab' | 'sentence'; ids: number[] }) {
  return (
    <div className="flex gap-1">
      <Button size="sm" onClick={() => exportItems(kind, ids, 'anki')} disabled={!ids.length} title="Send to Anki via AnkiConnect">
        <Send size={12} /> Anki
      </Button>
      <Button size="sm" onClick={() => exportItems(kind, ids, 'apkg')} disabled={!ids.length} title="Write a standalone .apkg deck">
        <Download size={12} /> .apkg
      </Button>
      <Button size="sm" variant="ghost" onClick={() => exportItems(kind, ids, 'csv')} disabled={!ids.length}>
        <FileDown size={12} /> CSV
      </Button>
      <Button size="sm" variant="ghost" onClick={() => exportItems(kind, ids, 'json')} disabled={!ids.length}>
        JSON
      </Button>
    </div>
  )
}

export function VocabView() {
  const [books, setBooks] = useState<VocabBook[]>([])
  const [bookId, setBookId] = useState<number | undefined>()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<LearningStatus | ''>('')
  const [sort, setSort] = useState<'date' | 'reading' | 'status' | 'frequency'>('date')
  const [items, setItems] = useState<VocabEntry[]>([])
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [edit, setEdit] = useState<VocabEntry | null>(null)
  const [bookDlg, setBookDlg] = useState<{ id?: number; name: string } | null>(null)
  const [confirmDel, setConfirmDel] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const refreshSaved = useStore((s) => s.refreshSaved)

  const loadBooks = (): Promise<void> => api('vocab.books').then(setBooks)
  const load = (): Promise<void> => api('vocab.list', { bookId, search: search || undefined, status: status || undefined, sort }).then(setItems)
  useEffect(() => void loadBooks(), [])
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 150)
    return () => window.clearTimeout(t)
  }, [bookId, search, status, sort])
  useEffect(() => setSel(new Set()), [bookId, search, status])

  const virt = useVirtualizer({ count: items.length, getScrollElement: () => scroller.current, estimateSize: () => 64, overscan: 10 })
  const ids = sel.size ? [...sel] : []
  const after = async (): Promise<void> => {
    await Promise.all([load(), loadBooks()])
  }
  const toggle = (id: number): void => {
    const n = new Set(sel)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setSel(n)
  }

  return (
    <div className="flex h-full">
      <aside className="w-52 shrink-0 space-y-0.5 overflow-auto border-r border-line p-2">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-xs font-semibold text-muted">Vocabulary books</span>
          <IconButton label="New book" onClick={() => setBookDlg({ name: '' })}>
            <FolderPlus size={14} />
          </IconButton>
        </div>
        <button onClick={() => setBookId(undefined)} className={cx('flex w-full justify-between rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-hover', bookId === undefined && 'bg-hover text-accent')}>
          All words
        </button>
        {books.map((b) => (
          <div key={b.id} className={cx('group flex items-center rounded-md hover:bg-hover', bookId === b.id && 'bg-hover')}>
            <button onClick={() => setBookId(b.id)} className={cx('min-w-0 flex-1 truncate px-2 py-1.5 text-left text-[13px]', bookId === b.id && 'text-accent')}>
              {b.name}
            </button>
            <span className="px-1 text-[11px] text-muted group-hover:hidden">{b.count}</span>
            <button aria-label={`Rename ${b.name}`} className="hidden p-1 text-muted hover:text-fg group-hover:block" onClick={() => setBookDlg({ id: b.id, name: b.name })}>
              <Pencil size={12} />
            </button>
          </div>
        ))}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
          <div className="relative w-64">
            <Search size={14} className="absolute left-2.5 top-2 text-muted" />
            <Input className="pl-8" placeholder="Search words, readings, meanings" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select value={status} onChange={(e) => setStatus(e.target.value as LearningStatus | '')} aria-label="Status filter">
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort">
            <option value="date">Newest first</option>
            <option value="reading">By reading</option>
            <option value="status">By status</option>
            <option value="frequency">Most common in your manga</option>
          </Select>
          <span className="text-xs text-muted">{items.length} words</span>
          <div className="ml-auto">
            <ExportMenu kind="vocab" ids={ids.length ? ids : items.map((i) => i.id)} />
          </div>
        </div>
        {sel.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/5 px-3 py-1.5 text-xs">
            <span className="font-medium">{sel.size} selected</span>
            <Select
              aria-label="Set status"
              value=""
              onChange={async (e) => {
                await attempt(() => api('vocab.setStatus', ids, e.target.value as LearningStatus))
                void after()
              }}
              className="h-7 text-xs"
            >
              <option value="">Set status…</option>
              {STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Add to book"
              value=""
              onChange={async (e) => {
                await attempt(() => api('vocab.setMembership', ids, Number(e.target.value), true), 'Added to book')
                void after()
              }}
              className="h-7 text-xs"
            >
              <option value="">Add to book…</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            {bookId !== undefined && (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  await attempt(() => api('vocab.setMembership', ids, bookId, false))
                  void after()
                }}
              >
                Remove from this book
              </Button>
            )}
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirmDel(true)}>
              <Trash2 size={12} /> Delete
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSel(new Set(items.map((i) => i.id)))}>
              Select all
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>
              Clear
            </Button>
          </div>
        )}
        <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
          {!items.length ? (
            <Empty icon={<BookOpen size={28} />} title="No words here yet">
              While reading, click a word and press <b>V</b> (or “Save”) to add it.
            </Empty>
          ) : (
            <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
              {virt.getVirtualItems().map((r) => {
                const v = items[r.index]
                const st = STATUSES.find((s) => s.id === v.status)!
                return (
                  <div
                    key={v.id}
                    data-index={r.index}
                    ref={virt.measureElement}
                    className={cx('absolute inset-x-0 flex items-start gap-3 border-b border-line px-3 py-2 hover:bg-hover/50', sel.has(v.id) && 'bg-accent/5')}
                    style={{ transform: `translateY(${r.start}px)` }}
                  >
                    <input type="checkbox" className="mt-2" checked={sel.has(v.id)} onChange={() => toggle(v.id)} aria-label={`Select ${v.dictForm}`} />
                    {v.image ? <img src={mediaUrl(v.image)} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded object-cover" /> : <div className="h-12 w-12 shrink-0" />}
                    <div className="w-40 shrink-0">
                      <div className="jp text-lg leading-tight">{v.dictForm}</div>
                      <div className="jp text-xs text-muted">{v.reading}</div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 text-[13px]">{v.definitions.replace(/\n/g, ' ')}</div>
                      <div className="mt-0.5 truncate text-[11px] text-muted">
                        {v.context && <span className="jp">{v.context} · </span>}
                        {v.seriesTitle}
                        {v.volumeNumber != null && ` 第${v.volumeNumber}巻`}
                        {v.pageNumber != null && ` p.${v.pageNumber}`}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {v.ankiNoteId != null && <Badge tone="ok">Anki</Badge>}
                      <IconButton label="Open source page" disabled={!v.pageId} onClick={() => openSource(v.pageId, v.regionId)}>
                        <BookOpen size={14} />
                      </IconButton>
                      <IconButton label="Preview Anki card" onClick={() => useStore.setState({ dialog: { kind: 'ankiPreview', data: { item: { kind: 'vocab', id: v.id } } } })}>
                        <Eye size={14} />
                      </IconButton>
                      <IconButton label="Edit" onClick={() => setEdit(v)}>
                        <Pencil size={14} />
                      </IconButton>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {edit && <VocabEditor entry={edit} books={books} onClose={() => setEdit(null)} onSaved={after} />}
      {bookDlg && (
        <Dialog
          open
          onClose={() => setBookDlg(null)}
          title={bookDlg.id ? 'Rename book' : 'New vocabulary book'}
          footer={
            <>
              {bookDlg.id && (
                <Button
                  variant="danger"
                  className="mr-auto"
                  onClick={async () => {
                    await attempt(() => api('vocab.deleteBook', bookDlg.id!), 'Book deleted (its words are kept in All words)')
                    if (bookId === bookDlg.id) setBookId(undefined)
                    setBookDlg(null)
                    void after()
                  }}
                >
                  Delete book
                </Button>
              )}
              <Button
                variant="primary"
                disabled={!bookDlg.name.trim()}
                onClick={async () => {
                  const ok = await attempt(() => (bookDlg.id ? api('vocab.renameBook', bookDlg.id, bookDlg.name.trim()) : api('vocab.createBook', bookDlg.name.trim()).then(() => undefined)))
                  if (ok !== undefined || !bookDlg.id) setBookDlg(null)
                  void loadBooks()
                }}
              >
                Save
              </Button>
            </>
          }
        >
          <Field label="Name">
            <Input autoFocus value={bookDlg.name} onChange={(e) => setBookDlg({ ...bookDlg, name: e.target.value })} />
          </Field>
        </Dialog>
      )}
      {confirmDel && (
        <Dialog
          open
          onClose={() => setConfirmDel(false)}
          title={`Delete ${sel.size} word${sel.size === 1 ? '' : 's'}?`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDel(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await attempt(() => api('vocab.delete', ids), `Deleted ${ids.length} words`)
                  setConfirmDel(false)
                  setSel(new Set())
                  await refreshSaved()
                  void after()
                }}
              >
                Delete
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">This removes them from every book and deletes their context images. Notes already in Anki are not touched.</p>
        </Dialog>
      )}
    </div>
  )
}

function VocabEditor({ entry, books, onClose, onSaved }: { entry: VocabEntry; books: VocabBook[]; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ ...entry, tagsText: entry.tags.join(' ') })
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value })
  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit word"
      footer={
        <Button
          variant="primary"
          onClick={async () => {
            // updateVocab ignores keys it doesn't store (id, tagsText, …).
            const r = await attempt(() => api('vocab.update', entry.id, { ...v, tags: v.tagsText.split(/[\s,]+/).filter(Boolean) }), 'Saved')
            if (r) {
              await useStore.getState().refreshSaved()
              onSaved()
              onClose()
            }
          }}
        >
          Save
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          <Field label="Word">
            <Input className="jp" value={v.word} onChange={set('word')} />
          </Field>
          <Field label="Dictionary form">
            <Input className="jp" value={v.dictForm} onChange={set('dictForm')} />
          </Field>
          <Field label="Reading">
            <Input className="jp" value={v.reading} onChange={set('reading')} />
          </Field>
        </div>
        <Field label="Furigana" hint="Anki format, e.g. 漢字[かんじ]">
          <Input className="jp" value={v.furigana} onChange={set('furigana')} />
        </Field>
        <Field label="Definitions">
          <Textarea rows={4} value={v.definitions} onChange={set('definitions')} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Part of speech">
            <Input value={v.pos} onChange={set('pos')} />
          </Field>
          <Field label="Status">
            <Select className="w-full" value={v.status} onChange={set('status')}>
              {STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Context sentence">
          <Textarea className="jp" rows={2} value={v.context} onChange={set('context')} />
        </Field>
        <Field label="Notes">
          <Textarea rows={2} value={v.notes} onChange={set('notes')} />
        </Field>
        <Field label="Tags">
          <Input value={v.tagsText} onChange={set('tagsText')} />
        </Field>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">Books</div>
          <div className="flex flex-wrap gap-1.5">
            {books.map((b) => (
              <label key={b.id} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs">
                <input type="checkbox" checked={v.bookIds.includes(b.id)} onChange={(e) => setV({ ...v, bookIds: e.target.checked ? [...v.bookIds, b.id] : v.bookIds.filter((x) => x !== b.id) })} />
                {b.name}
              </label>
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
