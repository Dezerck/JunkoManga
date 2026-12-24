import { useEffect, useState } from 'react'
import { AlertTriangle, FolderOpen } from 'lucide-react'
import { api } from '../api'
import { attempt, useStore } from '../store'
import { Badge, Button, Dialog, Input, Progress } from '../ui'
import { LanguageSelect } from './Shelf'
import type { ImportPlan, Language } from '../../../shared/types'

export const libraryChanged = (): boolean => window.dispatchEvent(new Event('junko:library-changed'))

interface Row {
  include: boolean
  seriesTitle: string
  number: string
  language: Language
  skipDuplicateCover: boolean
}

/** `series`: import into this existing series (from its page) instead of the names guessed from the folders. */
export function ImportDialog({ path, series, onClose }: { path: string | null; series?: string | null; onClose: () => void }) {
  const [plan, setPlan] = useState<ImportPlan | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const toast = useStore((s) => s.toast)

  useEffect(() => {
    setPlan(null)
    setError(null)
    if (!path) return
    setBusy(true)
    api('library.scan', path)
      .then((p) => {
        setPlan(p)
        setRows(p.volumes.map((v) => ({ include: v.duplicateOf == null, seriesTitle: series || v.seriesTitle, number: v.number?.toString() ?? '', language: v.language ?? 'ja', skipDuplicateCover: false })))
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false))
  }, [path, series])

  const setAllSeries = (title: string): void => setRows((r) => r.map((x) => ({ ...x, seriesTitle: title })))
  const commit = async (): Promise<void> => {
    if (!plan) return
    const choices = plan.volumes
      .map((v, i) => ({ v, r: rows[i] }))
      .filter(({ r }) => r.include)
      .map(({ v, r }) => ({
        folderPath: v.folderPath,
        seriesTitle: r.seriesTitle.trim() || v.seriesTitle,
        author: v.author,
        number: r.number.trim() === '' ? null : Number(r.number),
        title: v.title,
        language: r.language,
        coverFile: v.coverFile,
        skipDuplicateCover: r.skipDuplicateCover
      }))
    if (choices.some((c) => c.number != null && Number.isNaN(c.number))) return toast('error', 'Volume numbers must be numbers.')
    setBusy(true)
    const res = await attempt(() => api('library.commit', choices))
    setBusy(false)
    if (res) {
      toast('ok', `Imported ${res.imported} volume(s)${res.updated ? `, refreshed ${res.updated}` : ''}. Original files were not modified.`)
      libraryChanged()
      onClose()
    }
  }

  const count = rows.filter((r) => r.include).length
  return (
    <Dialog
      open={!!path}
      onClose={onClose}
      title="Import manga"
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !count} onClick={commit}>
            Import {count} volume{count === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <div className="mb-3 flex items-center gap-2 text-xs text-muted">
        <FolderOpen size={14} /> <span className="truncate">{path}</span>
      </div>
      {busy && !plan && (
        <div className="space-y-2 py-6 text-center text-sm text-muted">
          Scanning folders and reading image headers…
          <Progress value={null} />
        </div>
      )}
      {error && <div className="rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger">{error}</div>}
      {plan && !plan.volumes.length && <div className="py-6 text-center text-sm text-muted">No images (.jpg .png .webp .bmp) or .cbz/.zip archives were found in this folder.</div>}
      {plan && plan.volumes.length > 0 && (
        <>
          <div className="mb-3 flex items-center gap-2">
            <span className="text-xs text-muted">Series name for all:</span>
            <Input className="jp max-w-xs" list="import-series-titles" defaultValue={rows.every((r) => r.seriesTitle === rows[0]?.seriesTitle) ? rows[0]?.seriesTitle : ''} onBlur={(e) => e.target.value.trim() && setAllSeries(e.target.value.trim())} />
            <datalist id="import-series-titles">{plan.seriesTitles.map((title) => <option key={title} value={title} />)}</datalist>
            <span className="ml-3 text-xs text-muted">Language for all:</span>
            <LanguageSelect mixed={rows.some((r) => r.language !== rows[0]?.language)} value={rows.every((r) => r.language === rows[0]?.language) ? (rows[0]?.language ?? 'ja') : ''} onChange={(language) => setRows((r) => r.map((x) => ({ ...x, language })))} />
          </div>
          <table className="w-full text-[13px]">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="w-8 py-1" />
                <th>Volume folder</th>
                <th className="w-40">Series</th>
                <th className="w-20">Vol #</th>
                <th className="w-28 pl-1">Language</th>
                <th className="w-16 text-right">Pages</th>
                <th className="w-56 pl-3">Notes</th>
              </tr>
            </thead>
            <tbody>
              {plan.volumes.map((v, i) => (
                <tr key={v.folderPath} className="border-t border-line align-top">
                  <td className="py-1.5">
                    <input type="checkbox" aria-label={`Import ${v.title}`} checked={rows[i]?.include ?? false} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))} />
                  </td>
                  <td className="jp py-1.5 pr-2">{v.title}</td>
                  <td className="py-1">
                    <Input className="jp h-7" list="import-series-titles" value={rows[i]?.seriesTitle ?? ''} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? { ...x, seriesTitle: e.target.value } : x)))} />
                  </td>
                  <td className="py-1 pl-1">
                    <Input className="h-7" value={rows[i]?.number ?? ''} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? { ...x, number: e.target.value } : x)))} />
                  </td>
                  <td className="py-1 pl-1">
                    <LanguageSelect className="h-7 w-full" value={rows[i]?.language ?? 'ja'} onChange={(language) => setRows((r) => r.map((x, j) => (j === i ? { ...x, language } : x)))} />
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{v.files.length}</td>
                  <td className="space-y-1 py-1.5 pl-3 text-xs">
                    {v.author && <div className="jp text-muted">Author: {v.author}</div>}
                    {v.existingVolumeId && <Badge>Already imported — will refresh</Badge>}
                    {v.duplicateOf && (
                      <div className="flex items-center gap-1 text-warn">
                        <AlertTriangle size={12} /> Same series & number already in library
                      </div>
                    )}
                    {v.invalidFiles.length > 0 && <div className="text-warn">{v.invalidFiles.length} unreadable image(s) skipped</div>}
                    {v.coverCandidates.length > 1 && <div className="text-muted">Cover: {v.coverFile} ({v.coverCandidates.length} candidates)</div>}
                    {v.duplicateCoverOf && (
                      <label className="flex items-center gap-1 text-warn">
                        <input type="checkbox" checked={rows[i]?.skipDuplicateCover ?? false} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? { ...x, skipDuplicateCover: e.target.checked } : x)))} />
                        Cover duplicates {v.duplicateCoverOf} — hide duplicate page
                      </label>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {plan.emptyFolders.length > 0 && <div className="mt-3 text-xs text-muted">{plan.emptyFolders.length} empty folder(s) were skipped.</div>}
          <p className="mt-3 text-xs text-muted">JunkoManga only reads these files. Nothing is copied, renamed or modified.</p>
        </>
      )}
    </Dialog>
  )
}
