import { BookOpen, GalleryHorizontal, LayoutGrid, List, Play, Search, Star, X } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { IconButton, Input, Select } from '../ui'
import type { CoverStyle } from '../../../shared/settings'
import type { Language, Series } from '../../../shared/types'
import type { ShelfQuery, Collection } from '../shelfQuery'
import { useStore } from '../store'
import { mediaUrl, thumbUrl } from '../api'

type Section = 'manga' | 'novels'
export function ShelfHeader({ section, summary, query, onChange, collections, children }: {
  section: Section; summary: string; query: ShelfQuery; onChange: (q: ShelfQuery) => void; collections?: Collection[]; children: ReactNode
}) {
  const manga = section === 'manga'
  const key = manga ? 'mangaCovers' : 'novelCovers'
  const covers = useStore((s) => s.settings[key])
  const modes = [['grid', 'Grid', LayoutGrid], ['detailed', 'Detailed list', List], ['wall', 'Cover wall', GalleryHorizontal]] as const
  return (
    <div className="shelf-head" data-vt="head">
      <div className="shelf-line">
        <h1 className="page-title"><span data-vt="title">{manga ? 'Manga' : 'Novels'}</span></h1>
        <span className="shelf-summary">{summary}</span>
        <div className="shelf-actions">{children}</div>
      </div>
      <div className="shelf-line shelf-tools">
        <div className="shelf-search">
          <Search size={15} />
          <Input type="search" aria-label={manga ? 'Search library' : 'Search novels'} placeholder={manga ? 'Search series or author' : 'Search novels or author'}
            value={query.search} onChange={(e) => onChange({ ...query, search: e.target.value })} />
        </div>
        <Select aria-label="Filter" value={query.filter} onChange={(e) => onChange({ ...query, filter: e.target.value })}>
          <option value="all">{manga ? 'All series' : 'All novels'}</option>
          <option value="reading">Reading</option>
          <option value="unread">Unread</option>
          {manga ? <option value="fav">Favorites</option> : ['web', 'epub', 'txt', 'pdf'].map((t) => <option key={t} value={t}>{t.toUpperCase()}</option>)}
          {!!collections?.length && <optgroup label="Collections">{collections.map((c) => <option key={c.id} value={'c:' + c.id}>{c.name}</option>)}</optgroup>}
        </Select>
        <Select className="ml-auto" aria-label="Sort by" value={query.sort} onChange={(e) => onChange({ ...query, sort: e.target.value as ShelfQuery['sort'] })}>
          <option value="recent">Recently read</option>
          <option value="title">Title A–Z</option>
          <option value="progress">Most read</option>
        </Select>
        <div className="view-switch" role="group" aria-label="Library layout">
          {modes.map(([layout, label, Icon]) => (
            <IconButton key={layout} label={label} aria-pressed={covers.layout === layout}
              onClick={() => void useStore.getState().updateSettings({ [key]: { ...covers, layout } })}>
              <Icon size={16} />
            </IconButton>
          ))}
        </div>
      </div>
    </div>
  )
}

export function NoMatches({ reset }: { reset: () => void }) {
  return <div className="shelf-message">No matches <button className="inline-flex items-center gap-1 underline" onClick={reset}><X size={14} />Clear filters</button></div>
}

export function Shelf({ covers, children }: { covers: CoverStyle; children: ReactNode }) {
  return <div className="shelf" data-layout={covers.layout} style={{ '--size': covers.size + 'px', '--gap': covers.gap + 'px' } as CSSProperties}>{children}</div>
}

export function seriesCover(s: Series): string | null {
  return s.customCover ? mediaUrl(s.customCover) : s.coverPageId ? thumbUrl(s.coverPageId) : null
}

export function CollectionStrip({ collection, series }: { collection: Collection; series: Series[] }) {
  const covers = series.filter((s) => collection.seriesIds.includes(s.id)).map(seriesCover).filter(Boolean).slice(0, 3)
  return <span className="flex -space-x-2">{covers.map((src, i) => <img key={i} alt="" src={src!} className="h-8 w-6 rounded-sm object-cover ring-1 ring-raised" />)}</span>
}

// A small illustrated binding for text-only books. Use the jacket for long titles and keep the author directly below.
function Binding({ title }: { title: string }) {
  return (
    <div className="binding" style={{ '--hue': ((title.codePointAt(0) ?? 0) % 7 - 5) * 7 + 'deg' } as CSSProperties}>
      <svg viewBox="0 0 140 200" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <circle cx="94" cy="95" r="26" fill="currentColor" />
        <path fill="#797eaa" d="M0 112L49 81 100 121 140 98V200H0Z" />
        <path fill="#454c7d" d="M0 151L38 134 112 102 140 119V200H0Z" />
        <path fill="#272f56" d="M0 123L76 158 140 133V200H0Z" />
        <path fill="none" stroke="currentColor" strokeWidth="1.2" d="M42 70l6 2 5-5M56 62l5 1 4-4M61 179h26" />
      </svg>
      <span className="jp">{title}</span>
    </div>
  )
}

export function LanguageTag({ language }: { language: Language }) {
  return <span className="lang-tag" title={language === 'en' ? 'English' : 'Japanese'}>{language === 'en' ? 'EN' : 'JP'}</span>
}

export function LanguageSelect({ value, onChange, mixed, className }: { value: Language | ''; onChange: (l: Language) => void; mixed?: boolean; className?: string }) {
  return (
    <Select aria-label="Language" className={className} value={value} onChange={(e) => e.target.value && onChange(e.target.value as Language)}>
      {mixed && <option value="">Mixed</option>}
      <option value="ja">Japanese</option>
      <option value="en">English</option>
    </Select>
  )
}

export type Book = { languages?: Language[];  title: string; author?: string | null; cover: string | null; info: string; progress: number; source?: string; favorite?: boolean }
export function BookFace({ book }: { book: Book }) {
  return (
    <>
      <div className="jacket" data-vt="cover">
        {book.cover ? <img src={book.cover} alt="" loading="lazy" decoding="async" /> : <Binding title={book.title} />}
        {book.favorite && <Star size={17} className="absolute right-2 top-2 fill-warn text-white drop-shadow-md" />}
        {book.source && <span className="book-source">{book.source}</span>}
      </div>
      <div className="book-caption">
        <div className="book-title jp"><span data-vt="title">{book.title}</span></div>
        {book.author && <div className="book-author jp truncate">{book.author}</div>}
        <div className="book-meta">{book.languages?.map((l) => <LanguageTag key={l} language={l} />)}{book.info}</div>
        <div className="read-track"><div style={{ width: Math.min(100, book.progress * 100) + '%' }} /></div>
      </div>
    </>
  )
}

export function ReadAction({ resume, onClick, title }: { resume: boolean; onClick: () => void; title: string }) {
  const label = resume ? 'Resume' : 'Read'
  return <button className="read-action" onClick={onClick} aria-label={label + ' ' + title} title={label}>
    {resume ? <Play size={13} fill="currentColor" /> : <BookOpen size={15} />}<span>{label}</span>
  </button>
}
