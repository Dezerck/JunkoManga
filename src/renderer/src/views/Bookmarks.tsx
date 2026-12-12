import { useEffect, useState } from 'react'
import { Bookmark as BookmarkIcon, Trash2 } from 'lucide-react'
import { api, thumbUrl } from '../api'
import { useStore } from '../store'
import { Empty, IconButton } from '../ui'
import type { Bookmark } from '../../../shared/types'

export function BookmarksView() {
  const [items, setItems] = useState<Bookmark[]>([])
  const load = (): void => void api('bookmarks.list').then(setItems)
  useEffect(load, [])
  const openReader = useStore((s) => s.openReader)
  if (!items.length) return <Empty icon={<BookmarkIcon size={32} />} title="No bookmarks yet">Press B while reading to bookmark a page.</Empty>
  return (
    <div className="h-full overflow-auto p-5">
      <h1 className="mb-4 text-base font-semibold">Bookmarks</h1>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
        {items.map((b) => (
          <div key={b.id} className="group rounded-lg border border-line bg-raised p-2">
            <button className="block w-full text-left" onClick={() => openReader(b.volumeId, b.pageIdx)}>
              <img src={thumbUrl(b.pageId)} alt="" className="aspect-[7/10] w-full rounded object-cover" loading="lazy" />
              <div className="jp mt-2 truncate text-xs font-medium">{b.seriesTitle}</div>
              <div className="text-[11px] text-muted">{b.volumeTitle.slice(0, 40)} · p.{b.pageIdx + 1}</div>
            </button>
            <IconButton label="Delete bookmark" className="h-6 w-6" onClick={async () => (await api('bookmarks.remove', b.id), load())}><Trash2 size={12} /></IconButton>
          </div>
        ))}
      </div>
    </div>
  )
}
