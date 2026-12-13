import type { Novel, Series } from '../../shared/types'

export type Collection = { id: number; name: string; seriesIds: number[]; novelSeries?: string[] }
export type ShelfQuery = { search: string; filter: string; sort: 'recent' | 'title' | 'progress' }
export const initialQuery: ShelfQuery = { search: '', filter: 'all', sort: 'recent' }

export function fraction(item: Series | Novel): number {
  return 'pageCount' in item ? item.pagesRead / Math.max(1, item.pageCount)
    : item.lastReadAt ? (item.chapterIdx + item.position) / Math.max(1, item.chapterCount) : 0
}

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' })
export function shelfItems<T extends Series | Novel>(items: T[], { search, filter, sort }: ShelfQuery, collections: Collection[] = []): T[] {
  const q = search.trim().normalize('NFKC').toLowerCase()
  const col = collections.find((c) => filter === 'c:' + c.id)
  const ids = new Set(col?.seriesIds)
  const names = new Set(col?.novelSeries)
  return items.filter((item) => {
    if (q && ![item.title, item.author].some((s) => s?.normalize('NFKC').toLowerCase().includes(q))) return false
    if (filter === 'reading') return item.lastReadAt != null && fraction(item) < 1
    if (filter === 'unread') return item.lastReadAt == null
    if (filter === 'fav') return 'favorite' in item && item.favorite
    if (filter.startsWith('c:')) return 'pageCount' in item ? ids.has(item.id) : !!item.series && names.has(item.series)
    return filter === 'all' || ('source' in item && item.source === filter)
  }).sort((a, b) => {
    const diff = sort === 'recent' ? (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0) : sort === 'progress' ? fraction(b) - fraction(a) : 0
    return diff || collator.compare(a.title, b.title)
  })
}
