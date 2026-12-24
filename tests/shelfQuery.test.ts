import { describe, expect, it } from 'vitest'
import type { Novel, Series } from '../src/shared/types'
import { fraction, initialQuery, shelfItems } from '../src/renderer/src/shelfQuery'

const first: Series = {
  id: 1, title: 'Book 10', favorite: true, author: null, volumeCount: 1, pageCount: 50, pagesRead: 25,
  lastReadAt: 12, lastVolumeId: 1, coverPageId: null, customCover: null, languages: ['ja']
}
const other = { ...first, id: 2, title: 'Book 2', favorite: false, pagesRead: 5, lastReadAt: 34 }
const novel: Novel = {
  id: 1, title: 'Ｒｅ：ゼロ', author: '長月', source: 'web', cover: null, location: '',
  chapterCount: 20, chapterIdx: 4, position: .5, lastReadAt: 14, series: null, volume: null, seriesCover: null, language: 'ja'
}

describe('Library queries', () => {
  it('matches authors and normalized Japanese titles', () => {
    for (const search of ['re:', ' ｾﾞﾛ ', '長月']) expect(shelfItems([novel], { ...initialQuery, search })).toEqual([novel])
  })
  it('orders without changing the underlying library', () => {
    const items = [first, other]
    expect(shelfItems(items, initialQuery)).toEqual([other, first])
    expect(shelfItems(items, { ...initialQuery, sort: 'title' })).toEqual([other, first])
    expect(shelfItems(items, { ...initialQuery, sort: 'progress' })).toEqual([first, other])
    expect(items).toEqual([first, other])
  })
  it('combines collection membership and search and supports favorites', () => {
    const items = [first, other]
    const collections = [{ id: 3, name: 'Study', seriesIds: [2] }]
    expect(shelfItems(items, { ...initialQuery, filter: 'c:3' }, collections)).toEqual([other])
    expect(shelfItems(items, { ...initialQuery, filter: 'c:3', search: '10' }, collections)).toEqual([])
    expect(shelfItems(items, { ...initialQuery, filter: 'fav' })).toEqual([first])
  })
  it('uses chapter position for novels and distinguishes unread, reading and completed', () => {
    const unread = { ...novel, lastReadAt: null, source: 'txt' as const }
    const complete = { ...novel, chapterIdx: 19, position: 1 }
    const matching = (filter: string) => shelfItems([novel, unread, complete], { ...initialQuery, filter })
    expect(matching('reading')).toEqual([novel])
    expect(matching('unread')).toEqual([unread])
    expect(matching('txt')).toEqual([unread])
    expect(fraction(novel)).toBe(.225)
    expect(fraction(unread)).toBe(0)
    expect(fraction({ ...first, pageCount: 0, pagesRead: 0 })).toBe(0)
  })
  it('filters novel series by collection, by name, without mixing up manga ids', () => {
    const inSeries = { ...novel, id: 2, series: '戯言シリーズ' }
    const collections = [{ id: 3, name: 'Study', seriesIds: [1], novelSeries: ['戯言シリーズ'] }]
    expect(shelfItems([novel, inSeries], { ...initialQuery, filter: 'c:3' }, collections)).toEqual([inSeries])
  })
})
