import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { api, thumbUrl } from '../api'
import { useStore } from '../store'
import { Empty, Progress } from '../ui'
import type { Volume } from '../../../shared/types'

export function ContinueReading() {
  const [items, setItems] = useState<(Volume & { seriesTitle: string })[]>([])
  useEffect(() => void api('library.continue').then(setItems), [])
  const openReader = useStore((s) => s.openReader)
  if (!items.length) return <Empty icon={<Clock size={32} />} title="Nothing in progress">Open a volume from the Library and your place is saved automatically.</Empty>
  return (
    <div className="h-full overflow-auto p-5">
      <h1 className="mb-4 text-base font-semibold">Continue reading</h1>
      <div className="space-y-2">
        {items.map((v) => (
          <button key={v.id} disabled={v.missing} onClick={() => openReader(v.id)} className="flex w-full items-center gap-4 rounded-lg border border-line bg-raised p-3 text-left hover:bg-hover disabled:opacity-50">
            {v.coverPageId && <img src={thumbUrl(v.coverPageId)} className="h-20 w-14 rounded object-cover" alt="" />}
            <div className="min-w-0 flex-1">
              <div className="jp truncate font-medium">{v.seriesTitle}</div>
              <div className="text-xs text-muted">Vol. {v.number ?? '—'} · page {v.progressIdx + 1} of {v.pageCount}{v.missing ? ' · folder missing' : ''}</div>
              <div className="mt-2 max-w-sm"><Progress value={(v.progressIdx + 1) / Math.max(1, v.pageCount)} /></div>
            </div>
            <div className="text-xs text-muted">{v.lastReadAt ? new Date(v.lastReadAt).toLocaleString() : ''}</div>
          </button>
        ))}
      </div>
    </div>
  )
}
