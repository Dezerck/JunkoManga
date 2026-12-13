// Default user settings. Stored per-key as JSON in the settings table; unknown keys fall back to these.

export const DEFAULT_SHORTCUTS = {
  nextPage: 'ArrowLeft', // RTL: left arrow goes forward
  prevPage: 'ArrowRight',
  advance: 'Space',
  toggleOcr: 'KeyO',
  focusDictionary: 'KeyD',
  saveWord: 'KeyV',
  saveSentence: 'KeyS',
  ankiPreview: 'KeyA',
  captureContext: 'KeyC',
  bookmark: 'KeyB',
  fullscreen: 'KeyF',
  selectRegion: 'KeyR',
  focusMode: 'KeyZ',
  dismiss: 'Escape',
  search: 'Ctrl+KeyF',
  zoomIn: 'Ctrl+Equal',
  zoomOut: 'Ctrl+Minus',
  zoomReset: 'Ctrl+Digit0',
  spreadLink: 'KeyL',
  spreadLinkPrev: 'Shift+KeyL',
  spreadUnlink: 'KeyU'
}

export type ShortcutAction = keyof typeof DEFAULT_SHORTCUTS

export const THEMES = {
  dark: { label: 'Dark', bg: '#141416', light: false },
  light: { label: 'Light', bg: '#f6f6f7', light: true },
  oled: { label: 'OLED black', bg: '#000000', light: false },
  paper: { label: 'Paper', bg: '#f5f0e6', light: true },
  midnight: { label: 'Midnight', bg: '#0f1528', light: false }
}
export type Theme = keyof typeof THEMES

/** A library background. An empty file means none (for Manga / Novels: use the Library one). */
export const BG_DEFAULT = { file: '', dim: 72, blur: 0, fit: 'fill' as 'fill' | 'fit' | 'tile' }
export type Background = typeof BG_DEFAULT
export const COVERS_DEFAULT = { size: 150, gap: 20, layout: 'grid' as 'grid' | 'detailed' | 'wall' }
export type CoverStyle = typeof COVERS_DEFAULT

export const DEFAULT_SETTINGS = {
  updateFolder: '',
  importFolder: '', // where Import folder / Import CBZ start browsing
  theme: 'dark' as Theme,
  accent: '#8b7cf6',
  japaneseFont: '"Yu Gothic UI", "Yu Gothic", "Meiryo", "BIZ UDGothic", sans-serif',
  uiFontSize: 14,
  readingDirection: 'rtl' as 'rtl' | 'ltr',
  readingMode: 'single' as 'single' | 'double' | 'vertical',
  fitMode: 'window' as 'width' | 'height' | 'window',
  wheelAction: 'zoom' as 'zoom' | 'page',
  doublePageCoverAlone: true,
  autoSpreads: true, // detect split double-page spreads and show them as one image
  showOcrOverlay: true,
  highlightSavedWords: true,
  hoverDictionary: true,
  showRomaji: false,
  spoilerFree: true,
  // OCR
  ocrProvider: 'local' as 'local' | 'http',
  ocrDevice: 'auto' as 'auto' | 'cpu' | 'cuda',
  ocrEnvPath: '', // empty = <userData>/ocr-env
  ocrPrefetch: 3,
  ocrAutoOnOpen: true,
  ocrHttp: {
    url: '',
    headers: '{}', // JSON object of extra headers (secrets kept in secure storage under ocrHttpAuth)
    timeoutMs: 60000,
    sendAs: 'base64-json' as 'base64-json' | 'multipart',
    regionsPath: 'regions',
    textPath: 'text',
    boxPath: 'box', // [x1,y1,x2,y2] in pixels or normalized (auto-detected)
    verticalPath: 'vertical',
    confidencePath: 'confidence',
    orderPath: 'order',
    webhook: false,
    webhookHost: '127.0.0.1',
    webhookPort: 47321,
    consentedUrl: '' // the URL the user explicitly agreed to send images to
  },
  // Dictionary
  dictProvider: 'offline-then-jisho' as 'offline' | 'jisho' | 'offline-then-jisho',
  // AI
  aiProvider: 'none' as 'none' | 'openai-compatible' | 'anthropic',
  aiBaseUrl: 'http://localhost:11434/v1',
  aiModel: '',
  // Anki
  ankiUrl: 'http://127.0.0.1:8765',
  ankiDeck: 'JunkoManga',
  ankiNoteType: 'JunkoManga Sentence Mining',
  ankiTags: 'junkomanga',
  ankiImagePlacement: 'both' as 'front' | 'back' | 'both',
  ankiFieldMap: {} as Record<string, string>, // app field -> Anki field when using an existing note type
  ankiFront: '',
  ankiBack: '',
  ankiCss: '',
  contextImageQuality: 85,
  contextImageMaxWidth: 1200,
  defaultBookId: 0,
  shortcuts: DEFAULT_SHORTCUTS,
  sidebarLeftWidth: 232,
  librarySection: 'manga' as 'manga' | 'novels', // last-used Library section
  panelOpacity: 94,
  readerCanvas: '',
  pageGap: 8,
  ocrHighlight: '',
  ocrOpacity: 18,
  novelFont: 'default' as 'default' | 'serif' | 'sans',
  novelLineHeight: 195,
  novelMargin: 32,
  novelRuby: 50,
  novelFontSize: 18,
  mangaCovers: COVERS_DEFAULT,
  novelCovers: COVERS_DEFAULT,
  sidebarMode: 'full' as 'full' | 'compact' | 'icons',
  libraryExpanded: true, // Library › Manga / Novels submenu open
  backgrounds: { library: BG_DEFAULT, manga: BG_DEFAULT, novels: BG_DEFAULT },
  motion: 'animated' as 'instant' | 'subtle' | 'animated',
  sidebarRightWidth: 380,
  sidebarLeftOpen: true,
  sidebarRightOpen: true,
  libraryPanelOpen: false,
  settingsPanelOpen: false,
  setupDismissed: false
}

export type Settings = typeof DEFAULT_SETTINGS

/** What Settings › Appearance › Reset restores. */
export const APPEARANCE_KEYS = ['theme', 'accent', 'japaneseFont', 'uiFontSize', 'mangaCovers', 'novelCovers', 'sidebarMode', 'libraryExpanded', 'backgrounds', 'panelOpacity', 'motion',
  'readerCanvas', 'pageGap', 'ocrHighlight', 'ocrOpacity', 'novelFont', 'novelFontSize', 'novelLineHeight', 'novelMargin', 'novelRuby'] as const

export const NOTE_FIELDS = [
  'Expression',
  'TargetWord',
  'Reading',
  'Furigana',
  'Definition',
  'Translation',
  'ContextImage',
  'GrammarNotes',
  'PersonalNotes',
  'Source',
  'Volume',
  'Page'
] as const
