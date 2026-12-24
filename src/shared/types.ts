import type { SpreadSource } from './spread'
// Types shared by main, preload and renderer. Keep plain JSON-serializable shapes (they cross IPC).

export type Language = 'ja' | 'en'

export interface Series {
  id: number
  title: string
  author: string | null
  coverPageId: number | null
  customCover: string | null
  favorite: boolean
  volumeCount: number
  pagesRead: number
  pageCount: number
  lastReadAt: number | null
  lastVolumeId: number | null
  languages: Language[] // of its volumes
}

export interface Novel {
  id: number
  title: string
  author: string | null
  source: 'epub' | 'txt' | 'pdf' | 'web'
  location: string // file path or URL
  cover: string | null // media-relative path
  chapterCount: number
  chapterIdx: number
  position: number // 0..1 through the chapter
  lastReadAt: number | null
  series: string | null // set for volumes imported together from a folder
  volume: number | null
  seriesCover: string | null // the series' custom cover, media-relative
  language: Language
}

export interface NovelBookmark {
  id: number
  novelId: number
  novelTitle: string
  series: string | null
  cover: string | null
  chapterIdx: number
  chapterTitle: string
  position: number
  snippet: string
  createdAt: number
}

export interface NovelChapterInfo {
  idx: number
  title: string
  part: string // arc / volume heading the chapter sits under
  url: string | null
  downloaded: boolean
}

/** What a file importer hands the renderer, which parses and cleans it into chapters. */
export type NovelFile =
  | { kind: 'epub'; title: string; author: string | null; cover: string | null; mediaDir: string; chapters: { title: string; html: string }[] }
  | { kind: 'txt'; title: string; text: string }
  | { kind: 'pdf'; title: string; author: string | null; pages: string[]; lines: PdfLine[][] }

/** A printed line and its place on the page, in points from the bottom left. Italics sit between U+E000 and U+E001. */
export interface PdfLine {
  text: string
  x: number
  right: number
  y: number
  size: number
}

export interface Volume {
  id: number
  seriesId: number
  title: string
  number: number | null
  folderPath: string
  sourceType: 'folder' | 'archive'
  coverPageId: number | null
  pageCount: number
  missing: boolean
  progressIdx: number
  completed: boolean
  lastReadAt: number | null
  language: Language
}

export interface Page {
  id: number
  volumeId: number
  idx: number
  fileName: string
  width: number | null
  height: number | null
  isCover: boolean
  ocrStatus: 'none' | 'queued' | 'running' | 'done' | 'error'
  ocrError: string | null
}

export interface OcrLine {
  text: string
  coords: number[][] // normalized polygon points [x, y]
}

export interface OcrRegion {
  id: number
  pageId: number
  x: number // normalized 0..1
  y: number
  w: number
  h: number
  lines: OcrLine[]
  text: string // raw OCR text
  correctedText: string | null // user correction, preferred when present
  vertical: boolean
  readingOrder: number
  confidence: number | null
  model: string
  manual: boolean
  parts?: OcrRegion[] // renderer only: bubbles Shift-clicked together, in click order; the region then reads as one line
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface ImportVolumePlan {
  folderPath: string
  sourceType: 'folder' | 'archive'
  title: string
  number: number | null
  author: string | null
  seriesTitle: string
  files: string[]
  coverFile: string | null
  coverCandidates: string[]
  duplicateCoverOf: string | null // cover file whose bytes equal another page
  invalidFiles: string[]
  existingVolumeId: number | null // same folder already imported
  duplicateOf: number | null // another volume with same series + number
  language: Language | null // already known for this volume or its series
}

export interface ImportPlan {
  root: string
  seriesTitles: string[]
  volumes: ImportVolumePlan[]
  emptyFolders: string[]
}

export interface DictSense {
  pos: string[]
  glosses: string[]
  misc: string[]
  info: string[]
}

export interface DictEntry {
  source: 'jmdict' | 'jisho'
  id: string
  kanji: string[]
  readings: string[]
  common: boolean
  jlpt: string[]
  senses: DictSense[]
}

export interface KanjiInfo {
  literal: string
  meanings: string[]
  on: string[]
  kun: string[]
  strokes: number | null
  grade: number | null
  jlpt: number | null
  freq: number | null
}

export interface Token {
  surface: string
  base: string
  reading: string // hiragana
  pos: string // coarse part of speech, e.g. 動詞
  posDetail: string
  conjugation: string[] // human-readable conjugation labels
  isWord: boolean // false for punctuation / symbols
  furigana: { text: string; ruby?: string }[]
  start: number
  end: number
}

export interface LookupResult {
  query: string
  base: string | null
  entries: DictEntry[]
  kanji: KanjiInfo[]
  source: 'jmdict' | 'jisho' | 'none'
  error: string | null
  offlineAvailable: boolean
}

export interface VocabBook {
  id: number
  name: string
  count: number
}

export type LearningStatus = 'new' | 'learning' | 'familiar' | 'mastered'

export interface VocabEntry {
  id: number
  word: string
  dictForm: string
  reading: string
  furigana: string
  definitions: string
  pos: string
  notes: string
  context: string
  pageId: number | null
  regionId: number | null
  seriesTitle: string
  volumeNumber: number | null
  pageNumber: number | null
  image: string | null
  tags: string[]
  status: LearningStatus
  ankiNoteId: number | null
  ankiExportedAt: number | null
  createdAt: number
  bookIds: number[]
}

export interface SavedSentence {
  id: number
  text: string
  ocrText: string
  targetWord: string
  dictForm: string
  reading: string
  furigana: string
  definition: string
  translation: string
  breakdown: string
  grammarNotes: string
  notes: string
  pageId: number | null
  regionId: number | null
  seriesTitle: string
  volumeNumber: number | null
  pageNumber: number | null
  crop: (Rect & { spread?: SpreadSource }) | null // spread: the crop spans a two-page spread (pages left to right)
  image: string | null
  tags: string[]
  ankiNoteId: number | null
  ankiExportedAt: number | null
  createdAt: number
}

export interface Bookmark {
  id: number
  pageId: number
  volumeId: number
  pageIdx: number
  volumeTitle: string
  seriesTitle: string
  note: string
  createdAt: number
}

export interface OcrQueueState {
  running: boolean
  paused: boolean
  queued: number
  current: number | null
  done: number
  failed: number
  workerStatus: 'stopped' | 'starting' | 'ready' | 'error' | 'not-installed'
  workerError: string | null
  device: string | null
}

export interface SetupStatus {
  ocrInstalled: boolean
  ocrEnvPath: string
  dictInstalled: boolean
  dictVersion: string | null
  kanjiInstalled: boolean
}

export interface ProgressEvent {
  task: string
  message: string
  fraction: number | null // null = indeterminate
  done?: boolean
  error?: string
}

export interface AnkiFieldMap {
  [ankiField: string]: string // app field name -> Anki field name
}

export interface StatsSummary {
  pagesRead: number
  volumesCompleted: number
  readingMinutes: number
  wordsSaved: number
  sentencesMined: number
  ankiExported: number
  daily: { day: string; pages: number; minutes: number; words: number; sentences: number }[]
  seriesProgress: { title: string; read: number; total: number }[]
  topWords: { word: string; count: number }[]
}
