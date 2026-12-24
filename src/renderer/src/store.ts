import { create } from 'zustand'
import { api } from './api'
import { DEFAULT_SETTINGS, type Settings, type ShortcutAction } from '../../shared/settings'
import type { OcrQueueState, OcrRegion, Page, Rect, Volume } from '../../shared/types'
import type { SpreadSource } from '../../shared/spread'

export type View = 'library' | 'continue' | 'reader' | 'novel' | 'vocab' | 'sentences' | 'bookmarks' | 'anki' | 'stats' | 'settings'
export type RightTab = 'dict' | 'analysis' | 'characters' | 'vocab' | 'sentences'

export interface ReaderContext {
  volume: Volume
  seriesTitle: string
  page: Page
  visible: Page[] // every page on screen (two for a spread or double-page view)
  spread: SpreadSource | null // set when the visible pages are one linked double-page spread (left to right)
}

export interface Toast {
  id: number
  kind: 'ok' | 'error' | 'info'
  text: string
}

interface State {
  settings: Settings
  view: View
  seriesId: number | null
  reader: { volumeId: number; pageIdx: number | null; highlightRegionId?: number } | null
  novelId: number | null
  novelSeries: string | null // the novel series page that is open in the Library
  novelImport: { path: string; folder: boolean } | null // chosen, waiting for its language
  bookTitle: string | null // the open novel's title, used where a manga passes its series title
  ctx: ReaderContext | null
  region: OcrRegion | null // selected speech bubble
  lookup: { text: string; base: string | null; nonce: number } | null
  nameQuery: { text: string; context?: string; offset?: number; nonce: number } | null // a selection made while Characters is open
  portraitCrop: { pageId: number | null; rect: Rect | null } | null // the portrait rectangle being drawn on the page
  rightTab: RightTab
  rightOpen: boolean
  leftOpen: boolean
  focusMode: boolean
  ocr: OcrQueueState | null
  toasts: Toast[]
  savedForms: Set<string>
  dialog: { kind: 'saveWord' | 'saveSentence' | 'ankiPreview' | 'import'; data?: unknown } | null
  loadSettings: () => Promise<void>
  updateSettings: (patch: Partial<Settings>) => Promise<void>
  go: (view: View) => void
  openReader: (volumeId: number, pageIdx?: number | null, highlightRegionId?: number) => void
  selectRegion: (r: OcrRegion | null) => void
  joinRegion: (r: OcrRegion) => void
  lookUp: (text: string, base?: string | null) => void
  pickText: (text: string, base?: string | null, context?: string, offset?: number) => void
  toast: (kind: Toast['kind'], text: string) => void
  refreshSaved: () => Promise<void>
}

let toastId = 0

export const useStore = create<State>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  view: 'library',
  seriesId: null,
  reader: null,
  novelId: null,
  novelSeries: null,
  novelImport: null,
  bookTitle: null,
  ctx: null,
  region: null,
  lookup: null,
  nameQuery: null,
  portraitCrop: null,
  rightTab: 'dict',
  rightOpen: true,
  leftOpen: true,
  focusMode: false,
  ocr: null,
  toasts: [],
  savedForms: new Set(),
  dialog: null,
  loadSettings: async () => {
    const s = await api('settings.get')
    set({ settings: s, leftOpen: s.sidebarLeftOpen, rightOpen: s.sidebarRightOpen })
  },
  updateSettings: async (patch) => {
    set({ settings: { ...get().settings, ...patch } })
    try {
      set({ settings: await api('settings.set', patch) })
    } catch (e) {
      get().toast('error', (e as Error).message)
    }
  },
  go: (view) => set({ view, focusMode: false }),
  openReader: (volumeId, pageIdx = null, highlightRegionId) => set({ view: 'reader', reader: { volumeId, pageIdx, highlightRegionId }, region: null }),
  joinRegion: (r) => {
    const cur = get().region
    const parts = cur?.parts ?? (cur ? [cur] : [])
    get().selectRegion(joinParts(parts.some((p) => p.id === r.id) ? parts.filter((p) => p.id !== r.id) : [...parts, r]))
  },
  selectRegion: (region) => set({ region, ...(region ? { rightTab: get().rightTab === 'dict' ? 'analysis' : get().rightTab } : {}) }),
  lookUp: (text, base = null) => set({ lookup: { text, base, nonce: Date.now() }, rightTab: 'dict', rightOpen: true }),
  // Clicking or selecting text in a manga bubble: name lookup while the Characters tab is showing, otherwise the dictionary.
  pickText: (text, base = null, context, offset) => {
    const s = get()
    if (s.view === 'reader' && s.rightTab === 'characters' && s.rightOpen && !s.focusMode) set({ nameQuery: { text, context, offset, nonce: Date.now() } })
    else s.lookUp(text, base)
  },
  toast: (kind, text) => {
    const id = ++toastId
    set({ toasts: [...get().toasts, { id, kind, text }] })
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), kind === 'error' ? 8000 : 3500)
  },
  refreshSaved: async () => set({ savedForms: new Set(await api('dict.savedForms')) })
}))

/** Runs an async action and reports failures as a toast instead of failing silently. */
export async function attempt<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
  try {
    const r = await fn()
    if (ok) useStore.getState().toast('ok', ok)
    return r
  } catch (e) {
    useStore.getState().toast('error', (e as Error).message)
    return undefined
  }
}

// Keyboard shortcut actions are broadcast as DOM events so any view can react.
export const emitAction = (a: ShortcutAction): boolean => window.dispatchEvent(new CustomEvent('junko:action', { detail: a }))
export function onAction(cb: (a: ShortcutAction) => void): () => void {
  const h = (e: Event): void => cb((e as CustomEvent<ShortcutAction>).detail)
  window.addEventListener('junko:action', h)
  return () => window.removeEventListener('junko:action', h)
}

export const regionText = (r: OcrRegion): string => r.correctedText ?? r.text

/** Several bubbles read as one line, in the order they were clicked. The box covers the ones on the first bubble's page. */
export function joinParts(parts: OcrRegion[]): OcrRegion | null {
  if (parts.length < 2) return parts[0] ?? null
  const first = parts[0]
  const here = parts.filter((p) => p.pageId === first.pageId)
  const x = Math.min(...here.map((p) => p.x)), y = Math.min(...here.map((p) => p.y))
  const w = Math.max(...here.map((p) => p.x + p.w)) - x, h = Math.max(...here.map((p) => p.y + p.h)) - y
  return { ...first, x, y, w, h, lines: parts.flatMap((p) => p.lines), text: parts.map(regionText).join('　'), correctedText: null, parts }
}

/** Opens the reader at a saved item's source page and highlights its region. */
export async function openSource(pageId: number | null, regionId: number | null): Promise<void> {
  if (!pageId) return useStore.getState().toast('info', 'The source page of this item is no longer in the library.')
  const loc = await attempt(() => api('library.locate', pageId))
  if (loc) useStore.getState().openReader(loc.volumeId, loc.idx, regionId ?? undefined)
}

export const keyCombo = (e: KeyboardEvent): string => [e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.altKey && 'Alt', e.code].filter(Boolean).join('+')
