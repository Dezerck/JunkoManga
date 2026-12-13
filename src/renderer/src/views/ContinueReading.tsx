import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { api, thumbUrl } from '../api'
import { useStore } from '../store'
import { Empty } from '../ui'
import { BookFace, Shelf } from '../components/Shelf'
import type { Volume } from '../../../shared/types'

export function ContinueReading() {
  const [items, setItems] = useState<(Volume & { seriesTitle: string })[]>([])
  useEffect(() => void api('library.continue').then(setItems), [])
  const openReader = useStore((s) => s.openReader)
  if (!items.length) return <Empty icon={<Clock size={32} />} title="Nothing in progress">Open a volume from the Library and your place is saved automatically.</Empty>
  return (
    <div className="library-screen">
      <div className="shelf-head"><h1 className="page-title">Continue reading</h1></div>
      <div className="shelf-body">
        <Shelf covers={{ layout: 'detailed', size: 126, gap: 18 }}>
          {items.map((v) => (
            <div key={v.id} className="book">
              <button disabled={v.missing} onClick={() => openReader(v.id)} className="book-open disabled:opacity-50">
                <BookFace book={{
                  title: v.seriesTitle,
                  cover: v.coverPageId ? thumbUrl(v.coverPageId) : null,
                  info: `Vol. ${v.number ?? '—'} · page ${v.progressIdx + 1} of ${v.pageCount}${v.missing ? ' · folder missing' : ''}`,
                  progress: (v.progressIdx + 1) / Math.max(1, v.pageCount)
                }} />
                {v.lastReadAt && <span className="text-xs text-muted">{new Date(v.lastReadAt).toLocaleString()}</span>}
              </button>
            </div>
          ))}
        </Shelf>
      </div>
    </div>
  )
}
