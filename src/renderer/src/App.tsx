import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BarChart3, Bookmark, BookOpen, BookText, ChevronRight, Clock, Layers, Library as LibraryIcon, MessageSquareQuote, PanelLeft, PanelRight, Settings as SettingsIcon, Send } from 'lucide-react'
import { api, on, thumbUrl } from './api'
import { attempt, emitAction, keyCombo, useStore } from './store'
import { cx, IconButton, Progress } from './ui'
import { DEFAULT_SHORTCUTS, THEMES, type ShortcutAction } from '../../shared/settings'
import { LibraryBackdrop, sectionBackground } from './components/Backdrop'
import type { OcrQueueState } from '../../shared/types'
import { Library, closeSeries, switchSection } from './views/Library'
import { ContinueReading } from './views/ContinueReading'
import { Reader } from './views/Reader'
import { NovelReader } from './views/NovelReader'
import { importNovelFile, isNovelFile } from './novel/import'
import { VocabView } from './views/Vocab'
import { SentencesView } from './views/Sentences'
import { BookmarksView } from './views/Bookmarks'
import { AnkiView } from './views/Anki'
import { StatsView } from './views/Stats'
import { SettingsView } from './views/Settings'
import { RightPanel } from './components/RightPanel'
import { Dialogs } from './components/Dialogs'
import { SetupWizard } from './components/SetupWizard'
import { ImportDialog } from './components/ImportDialog'

const NAV = [
  { id: 'library', label: 'Library', icon: LibraryIcon },
  { id: 'continue', label: 'Continue Reading', icon: Clock },
  { id: 'vocab', label: 'Vocabulary Books', icon: Layers },
  { id: 'sentences', label: 'Saved Sentences', icon: MessageSquareQuote },
  { id: 'bookmarks', label: 'Bookmarks', icon: Bookmark },
  { id: 'anki', label: 'Anki Export', icon: Send },
  { id: 'stats', label: 'Statistics', icon: BarChart3 }
] as const

/** A sidebar entry in the current sidebar mode. In Icons only, the label becomes its accessible name and tooltip. */
function NavButton({ icon: Icon, label, active, nested, onClick, grow }: { icon: typeof LibraryIcon; label: string; active: boolean; nested?: boolean; onClick: () => void; grow?: boolean }) {
  const mode = useStore((s) => s.settings.sidebarMode)
  const icons = mode === 'icons'
  return (
    <button
      onClick={onClick}
      aria-current={active}
      aria-label={icons ? label : undefined}
      title={icons ? label : undefined}
      className={cx(
        'flex items-center rounded-md transition-colors',
        icons ? cx('mx-auto justify-center', nested ? 'h-8 w-8' : 'h-9 w-9') : cx('gap-2.5 px-2.5', mode === 'compact' ? 'py-1 text-[12px]' : 'py-1.5 text-[13px]'),
        !icons && (grow ? 'min-w-0 flex-1' : nested ? 'ml-7 mr-2 w-[calc(100%-2.25rem)]' : 'mx-2 w-[calc(100%-1rem)]'),
        active ? 'bg-accent/15 text-fg' : 'text-muted hover:bg-hover/60 hover:text-fg'
      )}
    >
      <Icon size={icons ? (nested ? 15 : 17) : mode === 'compact' ? 14 : 15} />
      {!icons && label}
    </button>
  )
}

/** Library with its Manga / Novels sections. The label opens the last-used section; the chevron only folds (and stays as left). */
function LibraryNav() {
  const view = useStore((s) => s.view)
  const section = useStore((s) => s.settings.librarySection)
  const open = useStore((s) => s.settings.libraryExpanded)
  const icons = useStore((s) => s.settings.sidebarMode === 'icons')
  const here = view === 'library' || view === 'novel' || view === 'reader'
  const openLibrary = (): void => (view === 'library' && section === 'manga' ? closeSeries() : view === 'library' ? undefined : useStore.getState().go('library'))
  const chevron = (
    <IconButton
      label={open ? 'Hide Manga and Novels' : 'Show Manga and Novels'}
      aria-expanded={open}
      aria-controls="library-sections"
      className={icons ? 'mx-auto h-5 w-9' : 'h-7 w-7'}
      onClick={() => void useStore.getState().updateSettings({ libraryExpanded: !open })}
    >
      <ChevronRight size={icons ? 12 : 14} className={cx('transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-90')} />
    </IconButton>
  )
  return (
    <div>
      {icons ? (
        <div className="flex flex-col">
          <NavButton icon={LibraryIcon} label="Library" active={here && !open} onClick={openLibrary} />
          {chevron}
        </div>
      ) : (
        <div className="mx-2 flex items-center">
          <NavButton icon={LibraryIcon} label="Library" active={here && !open} onClick={openLibrary} grow />
          {chevron}
        </div>
      )}
      {open && (
        <div id="library-sections" role="group" aria-label="Library sections" className={cx('mt-0.5 space-y-0.5', icons && 'mx-auto w-10 border-l-2 border-line pl-0.5')}>
          {(
            [
              ['manga', 'Manga', BookOpen],
              ['novels', 'Novels', BookText]
            ] as const
          ).map(([id, label, Icon]) => (
            <NavButton key={id} icon={Icon} label={label} nested active={here && (view === 'reader' ? id === 'manga' : view === 'novel' ? id === 'novels' : section === id)} onClick={() => switchSection(id)} />
          ))}
        </div>
      )}
    </div>
  )
}

function Resizer({ side, onResize }: { side: 'left' | 'right'; onResize: (w: number) => void }) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      className="relative z-10 -mx-0.5 w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-accent/40"
      onPointerDown={(e) => {
        const startX = e.clientX
        const parent = (e.currentTarget as HTMLElement)[side === 'left' ? 'previousElementSibling' : 'nextElementSibling'] as HTMLElement
        const start = parent.getBoundingClientRect().width
        const move = (ev: PointerEvent): void => onResize(Math.max(180, Math.min(640, window.innerWidth * (side === 'left' ? .26 : .38), start + (side === 'left' ? 1 : -1) * (ev.clientX - startX))))
        const up = (): void => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
    />
  )
}

function ReadingSidebarInfo() {
  const ctx = useStore((s) => s.ctx)
  if (!ctx) return null
  const pct = Math.round(((ctx.page.idx + 1) / Math.max(1, ctx.volume.pageCount)) * 100)
  return (
    <div className="mx-2 mt-3 rounded-lg border border-line bg-sunken p-2">
      <div className="flex gap-2">
        {ctx.volume.coverPageId && <img src={thumbUrl(ctx.volume.coverPageId)} className="h-16 w-11 rounded object-cover" alt="" />}
        <div className="min-w-0 text-xs">
          <div className="jp truncate font-medium">{ctx.seriesTitle}</div>
          <div className="text-muted">Vol. {ctx.volume.number ?? '—'}</div>
          <div className="text-muted">
            Page {ctx.page.idx + 1} / {ctx.volume.pageCount}
          </div>
        </div>
      </div>
      <div className="mt-2">
        <Progress value={pct / 100} />
      </div>
    </div>
  )
}

function OcrStatus({ s }: { s: OcrQueueState | null }) {
  if (!s || (!s.running && !s.queued && s.workerStatus !== 'starting')) return null
  return (
    <div className="mx-2 mb-2 rounded-lg border border-line bg-sunken p-2 text-[11px] text-muted">
      <div className="mb-1 flex justify-between">
        <span>{s.workerStatus === 'starting' ? 'Loading OCR models…' : s.paused ? 'OCR paused' : 'OCR running'}</span>
        <span>{s.queued} queued</span>
      </div>
      <div className="flex gap-1">
        {s.paused ? (
          <button className="text-accent hover:underline" onClick={() => api('ocr.resume')}>
            Resume
          </button>
        ) : (
          <button className="hover:text-fg" onClick={() => api('ocr.pause')}>
            Pause
          </button>
        )}
        <span>·</span>
        <button className="hover:text-fg" onClick={() => api('ocr.cancel')}>
          Cancel
        </button>
      </div>
    </div>
  )
}

export function App() {
  const st = useStore()
  const { settings, view, leftOpen, focusMode } = st
  const panelKey = view === 'library' || view === 'continue' ? 'libraryPanelOpen' : view === 'settings' ? 'settingsPanelOpen' : 'sidebarRightOpen'
  const rightOpen = panelKey === 'sidebarRightOpen' ? st.rightOpen : settings[panelKey]
  const setRight = (open: boolean): void => {
    if (panelKey === 'sidebarRightOpen') useStore.setState({ rightOpen: open })
    void st.updateSettings({ [panelKey]: open })
  }
  const [dragging, setDragging] = useState(false)
  // dragover repeats every ~50 ms while a file is over the window; dragleave is unreliable (it fires per child element, and not at all
  // when the drag leaves over the title bar or is cancelled with Esc), so the overlay hides itself once dragover stops.
  const dragTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [importPath, setImportPath] = useState<string | null>(null)
  const [importSeries, setImportSeries] = useState<string | null>(null)
  const loaded = useRef(false)

  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    void st.loadSettings()
    void st.refreshSaved()
    void api('ocr.state').then((s) => useStore.setState({ ocr: s }))
    const offs = [
      on<OcrQueueState>('ocr:state', (s) => useStore.setState({ ocr: s })),
      on<{ url: string }>('ocr:consent', () => {
        useStore.setState({ view: 'settings' })
        st.toast('info', 'Confirm sending images to your custom OCR endpoint in Settings > OCR.')
      })
    ]
    return () => offs.forEach((o) => o())
  }, [])

  // Theme, accent, fonts, title bar colours.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = settings.theme
    root.dataset.motion = settings.motion
    root.style.setProperty('--accent', settings.accent)
    root.style.setProperty('--jp-font', settings.japaneseFont)
    root.style.setProperty('--ui-size', `${settings.uiFontSize}px`)
    const cs = getComputedStyle(root)
    void api('window.titleBar', cs.getPropertyValue('--bg').trim() || '#141416', THEMES[settings.theme]?.light ? '#333333' : '#cccccc').catch(() => {})
  }, [settings.theme, settings.accent, settings.japaneseFont, settings.uiFontSize, settings.motion])

  // Pick the higher contrast foreground for custom accent colours.
  useEffect(() => {
    const rgb = settings.accent.match(/[0-9a-f]{2}/gi)?.map((c) => parseInt(c, 16) / 255)
    if (!rgb || rgb.length !== 3) return
    const [r, g, b] = rgb.map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    document.documentElement.style.setProperty('--on-accent', .2126 * r + .7152 * g + .0722 * b > .179 ? '#080811' : '#fff')
  }, [settings.accent])

  // Global keyboard shortcuts (ignored while typing in a field).
  useEffect(() => {
    const map = { ...DEFAULT_SHORTCUTS, ...settings.shortcuts }
    const handler = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      if (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) {
        if (e.key === 'Escape') t.blur()
        return
      }
      if (useStore.getState().dialog && e.key !== 'Escape') return
      // A control reached with the keyboard keeps Space/Enter; after a mouse click (no focus ring) they stay shortcuts.
      if ((e.key === ' ' || e.key === 'Enter') && t.matches(':focus-visible') && t.closest('button, [role="button"], a[href]')) return
      const combo = keyCombo(e)
      const action = (Object.keys(map) as ShortcutAction[]).find((k) => map[k] === combo)
      if (!action) return
      e.preventDefault()
      if (action === 'fullscreen') void api('window.fullscreen')
      else if (action === 'focusMode') useStore.setState((s) => ({ focusMode: !s.focusMode }))
      else if (action === 'search' || action === 'focusDictionary') {
        if (!rightOpen) setRight(true)
        useStore.setState({ rightTab: 'dict', focusMode: false })
        setTimeout(() => document.getElementById(action === 'search' ? 'dict-search' : 'dict-results')?.focus(), 30)
      } else emitAction(action)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [settings.shortcuts, panelKey, rightOpen])

  const showLeft = leftOpen && !focusMode
  const showRight = rightOpen && !focusMode
  const setLeft = (o: boolean): void => {
    useStore.setState({ leftOpen: o })
    void api('settings.set', { sidebarLeftOpen: o })
  }

  let main: ReactNode
  switch (view) {
    case 'reader':
      main = st.reader ? <Reader key={st.reader.volumeId} /> : <Library />
      break
    case 'novel':
      main = st.novelId ? <NovelReader key={st.novelId} /> : <Library />
      break
    case 'continue':
      main = <ContinueReading />
      break
    case 'vocab':
      main = <VocabView />
      break
    case 'sentences':
      main = <SentencesView />
      break
    case 'bookmarks':
      main = <BookmarksView />
      break
    case 'anki':
      main = <AnkiView />
      break
    case 'stats':
      main = <StatsView />
      break
    case 'settings':
      main = <SettingsView />
      break
    default:
      main = <Library onImport={(p, series) => (setImportSeries(series ?? null), setImportPath(p))} />
  }

  return (
    <div
      className="flex h-full flex-col"
      style={{ '--panel-opacity': settings.panelOpacity + '%' } as React.CSSProperties}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragging(true)
          clearTimeout(dragTimer.current)
          dragTimer.current = setTimeout(() => setDragging(false), 300)
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        clearTimeout(dragTimer.current)
        setDragging(false)
        const f = e.dataTransfer.files[0]
        const p = f && window.junko.pathForFile(f)
        if (p && isNovelFile(p)) void attempt(() => importNovelFile(p)).then((id) => id && useStore.setState({ view: 'library', novelId: null, settings: { ...useStore.getState().settings, librarySection: 'novels' } }))
        else if (p) (setImportSeries(null), setImportPath(p))
      }}
    >
      {!focusMode && (
        <header className="drag app-bar flex h-9 shrink-0 items-center gap-1 border-b border-line pl-2 pr-[140px]">
          <IconButton className="no-drag" label="Toggle navigation" onClick={() => setLeft(!leftOpen)} aria-pressed={leftOpen}>
            <PanelLeft size={15} />
          </IconButton>
          <div className="flex items-center gap-1.5 px-1 text-[13px] font-semibold tracking-tight">
            <span className="brand-mark" aria-hidden>純</span> JunkoManga
          </div>
          <div className="flex-1" />
          <IconButton className="no-drag" label="Toggle learning panel" onClick={() => setRight(!rightOpen)} active={rightOpen} aria-pressed={rightOpen}>
            <PanelRight size={15} />
          </IconButton>
        </header>
      )}
      <div className="flex min-h-0 flex-1">
        {showLeft && (
          <>
            <nav className="flex shrink-0 flex-col border-r border-line bg-raised" data-mode={settings.sidebarMode} style={{ width: settings.sidebarMode === 'icons' ? 56 : `min(${settings.sidebarLeftWidth}px, 26vw)` }} aria-label="Main">
              <div className={cx('nav-items flex-1 overflow-auto py-3', settings.sidebarMode !== 'full' && 'space-y-px')}>
                {NAV.map((n) =>
                  n.id === 'library' ? (
                    <LibraryNav key={n.id} />
                  ) : (
                    <NavButton key={n.id} icon={n.icon} label={n.label} active={view === n.id} onClick={() => st.go(n.id)} />
                  )
                )}
                {view === 'reader' && settings.sidebarMode !== 'icons' && <ReadingSidebarInfo />}
              </div>
              {settings.sidebarMode !== 'icons' && <OcrStatus s={st.ocr} />}
              <div className="border-t border-line py-3">
                <NavButton icon={SettingsIcon} label="Settings" active={view === 'settings'} onClick={() => st.go('settings')} />
              </div>
            </nav>
            {settings.sidebarMode !== 'icons' && <Resizer side="left" onResize={(w) => useStore.setState((s) => ({ settings: { ...s.settings, sidebarLeftWidth: w } }))} />}
          </>
        )}
        <main className="main-content relative min-w-0 flex-1" onPointerUp={() => void api('settings.set', { sidebarLeftWidth: useStore.getState().settings.sidebarLeftWidth, sidebarRightWidth: useStore.getState().settings.sidebarRightWidth })}>
          {view === 'library' && <LibraryBackdrop />}
          <div className="relative h-full" data-has-bg={view === 'library' && sectionBackground(settings.backgrounds, settings.librarySection) ? '' : undefined}>
            {main}
          </div>
        </main>
        {showRight && (
          <>
            <Resizer side="right" onResize={(w) => useStore.setState((s) => ({ settings: { ...s.settings, sidebarRightWidth: w } }))} />
            <aside className="flex shrink-0 flex-col border-l border-line bg-raised/40" style={{ width: `min(${settings.sidebarRightWidth}px, 38vw)` }} aria-label="Learning panel">
              <RightPanel />
            </aside>
          </>
        )}
      </div>
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-accent/10 ring-4 ring-inset ring-accent/60">
          <div className="rounded-xl bg-raised px-6 py-4 text-sm shadow-xl">Drop a manga folder or .cbz to import</div>
        </div>
      )}
      <ImportDialog path={importPath} series={importSeries} onClose={() => setImportPath(null)} />
      <Dialogs />
      <SetupWizard />
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2" role="status" aria-live="polite">
        {st.toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              'pointer-events-auto max-w-lg rounded-lg border px-3 py-2 text-[13px] shadow-lg fade-in',
              t.kind === 'error' ? 'border-danger/40 bg-raised text-danger' : t.kind === 'ok' ? 'border-ok/40 bg-raised text-fg' : 'border-line bg-raised'
            )}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  )
}
