import { useEffect, useState } from 'react'
import { Bookmark as BookmarkIcon, BookText, Trash2 } from 'lucide-react'
import { api, mediaUrl, thumbUrl } from '../api'
import { useStore } from '../store'
import { Empty, IconButton } from '../ui'
import type { Bookmark, NovelBookmark } from '../../../shared/types'

export function BookmarksView() {
  const [items, setItems] = useState<Bookmark[]>([])
  const [novel, setNovel] = useState<NovelBookmark[]>([])
  const load = (): void => {
    void api('bookmarks.list').then(setItems)
    void api('novels.bookmarks').then(setNovel)
  }
  useEffect(load, [])
  const openReader = useStore((s) => s.openReader)
  // Open the novel where the bookmark is: its saved place becomes the bookmark's.
  const openNovel = async (b: NovelBookmark): Promise<void> => {
    await api('novels.progress', b.novelId, b.chapterIdx, b.position)
    useStore.setState({ view: 'novel', novelId: b.novelId, novelSeries: b.series, focusMode: false })
  }
  if (!items.length && !novel.length) return <Empty icon={<BookmarkIcon size={32} />} title="No bookmarks yet">Press B while reading a manga or a novel to bookmark your place.</Empty>
  return (
    <div className="h-full space-y-8 overflow-auto p-5">
      <h1 className="text-base font-semibold">Bookmarks</h1>
      {!!novel.length && (
        <section aria-label="Novel bookmarks">
          {!!items.length && <h2 className="mb-3 text-sm font-semibold text-muted">Novels</h2>}
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
            {novel.map((b) => (
              <div key={b.id} className="flex items-start gap-3 rounded-lg border border-line bg-raised p-2" data-novel-bookmark={b.id}>
                <button className="flex min-w-0 flex-1 gap-3 text-left" onClick={() => void openNovel(b)}>
                  <div className="flex h-20 w-14 shrink-0 items-center justify-center overflow-hidden rounded bg-sunken text-muted">
                    {b.cover ? <img src={mediaUrl(b.cover)} alt="" className="h-full w-full object-cover" loading="lazy" /> : <BookText size={20} />}
                  </div>
                  <div className="min-w-0">
                    <div className="jp truncate text-xs font-medium">{b.novelTitle}</div>
                    <div className="jp truncate text-[11px] text-muted">{b.chapterTitle || `Chapter ${b.chapterIdx + 1}`} · {Math.round(b.position * 100)}%</div>
                    {b.snippet && <div className="jp mt-1 line-clamp-2 text-xs">{b.snippet}</div>}
                  </div>
                </button>
                <IconButton label="Delete bookmark" className="h-6 w-6 shrink-0" onClick={async () => (await api('novels.removeBookmark', b.id), load())}>
                  <Trash2 size={12} />
                </IconButton>
              </div>
            ))}
          </div>
        </section>
      )}
      {!!items.length && (
        <section aria-label="Manga bookmarks">
          {!!novel.length && <h2 className="mb-3 text-sm font-semibold text-muted">Manga</h2>}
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
        </section>
      )}
    </div>
  )
}
