import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, BookOpen, FolderInput, FolderSearch, ImagePlus, Pencil, ScanText, Search, Star, Trash2, FileArchive } from 'lucide-react'
import { api, mediaUrl, thumbUrl } from '../api'
import { attempt, useStore } from '../store'
import { Badge, Button, cx, Dialog, Empty, Field, IconButton, Input, Progress, Select } from '../ui'
import type { Series, Volume } from '../../../shared/types'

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

const Cover = ({ pageId, custom, className }: { pageId: number | null; custom?: string | null; className?: string }) =>
  custom || pageId ? (
    <img src={custom ? mediaUrl(custom) : thumbUrl(pageId!)} loading="lazy" decoding="async" alt="" className={cx('h-full w-full object-cover', className)} />
  ) : (
    <div className="flex h-full w-full items-center justify-center bg-sunken text-muted">
      <BookOpen size={28} />
    </div>
  )

export function Library({ onImport }: { onImport?: (p: string) => void }) {
  const { series, reload } = useLibrary()
  const seriesId = useStore((s) => s.seriesId)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [collections, setCollections] = useState<{ id: number; name: string; seriesIds: number[] }[]>([])
  useEffect(() => void api('library.collections').then(setCollections), [series])

  const pick = async (kind: 'folder' | 'archive'): Promise<void> => {
    const p = kind === 'folder' ? await api('dialog.openFolder', 'Choose a manga folder (one volume or a parent folder of volumes)') : await api('dialog.openFile', [{ name: 'Comic archives', extensions: ['cbz', 'zip'] }])
    if (p) onImport?.(p)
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

  if (seriesId) return <SeriesDetail id={seriesId} series={series.find((s) => s.id === seriesId)} collections={collections} reload={reload} />

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-5 py-3">
        <h1 className="text-base font-semibold">Library</h1>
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
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            {shown.map((s) => (
              <div key={s.id} className="group">
                <button onClick={() => useStore.setState({ seriesId: s.id })} className="block w-full text-left" aria-label={`Open ${s.title}`}>
                  <div className="relative aspect-[7/10] overflow-hidden rounded-lg border border-line bg-sunken shadow-sm transition-transform group-hover:-translate-y-0.5">
                    <Cover pageId={s.coverPageId} custom={s.customCover} />
                    {s.favorite && <Star size={14} className="absolute right-2 top-2 fill-warn text-warn drop-shadow" />}
                  </div>
                  <div className="jp mt-2 truncate text-[13px] font-medium">{s.title}</div>
                  <div className="text-[11px] text-muted">
                    {s.volumeCount} vol · {s.pageCount ? Math.round((s.pagesRead / s.pageCount) * 100) : 0}% read
                  </div>
                </button>
                {s.lastVolumeId && (
                  <button className="mt-1 text-[11px] text-accent hover:underline" onClick={() => useStore.getState().openReader(s.lastVolumeId!)}>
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

function SeriesDetail({ id, series, collections, reload }: { id: number; series?: Series; collections: { id: number; name: string; seriesIds: number[] }[]; reload: () => void }) {
  const [vols, setVols] = useState<Volume[]>([])
  const [edit, setEdit] = useState(false)
  const [editVol, setEditVol] = useState<Volume | null>(null)
  const loadVols = useCallback(() => void api('library.volumes', id).then(setVols), [id])
  useEffect(loadVols, [loadVols])
  const openReader = useStore((s) => s.openReader)
  if (!series) return null
  const back = (): void => useStore.setState({ seriesId: null })

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-line px-5 py-3">
        <IconButton label="Back to library" onClick={back}>
          <ArrowLeft size={16} />
        </IconButton>
        <div className="min-w-0">
          <h1 className="jp truncate text-base font-semibold">{series.title}</h1>
          {series.author && <div className="jp text-xs text-muted">{series.author}</div>}
        </div>
        <IconButton label={series.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={async () => (await api('library.updateSeries', id, { favorite: !series.favorite }), reload())}>
          <Star size={15} className={series.favorite ? 'fill-warn text-warn' : ''} />
        </IconButton>
        <div className="flex-1" />
        <Button variant="ghost" onClick={() => setEdit(true)}>
          <Pencil size={14} /> Edit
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
      <div className="min-h-0 flex-1 overflow-auto p-5">
        <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
          {vols.map((v) => (
            <div key={v.id} className="group">
              <button disabled={v.missing} onClick={() => openReader(v.id)} className="block w-full text-left" aria-label={`Read volume ${v.number ?? v.title}`}>
                <div className={cx('relative aspect-[7/10] overflow-hidden rounded-lg border border-line bg-sunken transition-transform group-hover:-translate-y-0.5', v.missing && 'opacity-40')}>
                  <Cover pageId={v.coverPageId} />
                  {v.completed && (
                    <span className="absolute left-1.5 top-1.5">
                      <Badge tone="ok">Read</Badge>
                    </span>
                  )}
                </div>
              </button>
              <div className="mt-2 flex items-center justify-between">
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
          ))}
        </div>
      </div>
      <Dialog open={edit} onClose={() => setEdit(false)} title="Edit series">
        <SeriesEditor series={series} collections={collections} onDone={() => (setEdit(false), reload())} />
      </Dialog>
      <Dialog open={!!editVol} onClose={() => setEditVol(null)} title="Edit volume">
        {editVol && <VolumeEditor vol={editVol} onDone={() => (setEditVol(null), loadVols(), reload())} />}
      </Dialog>
    </div>
  )
}

function SeriesEditor({ series, collections, onDone }: { series: Series; collections: { id: number; name: string; seriesIds: number[] }[]; onDone: () => void }) {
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
