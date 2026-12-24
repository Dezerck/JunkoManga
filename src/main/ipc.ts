import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, rmSync, readdirSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { downloadGithubRelease, readRelease, stageRelease } from './updates'
import * as lib from './library'
import * as ocr from './ocr'
import * as vocab from './vocab'
import * as anki from './anki'
import * as stats from './stats'
import { installOcr, ocrInstalled, envPath } from './ocr/local'
import { installDictionary, dictStatus, kanjiInfo } from './dict/jmdict'
import { lookup, analyze, offlineSearch } from './dict'
import { jishoSearch } from './dict/jisho'
import { availableModels, explain } from './ai'
import { createBackup, restoreBackup } from './backup'
import { getSettings, setSettings, setSecret, hasSecret } from './settings'
import { saveCrop, saveSpreadCrop } from './images'
import * as spreads from './spreads'
import type { SpreadAction, SpreadSource } from '../shared/spread'
import { dataDir, mediaDir, thumbDir, tmpDir } from './db'
import { learnReadings } from './readings'
import * as novels from './novels'
import * as characters from './characters'
import { modelFields, ensureModel } from './anki'
import { defaultTemplates } from './anki/notes'
import type { Language, Rect, SetupStatus } from '../shared/types'
import type { Settings } from '../shared/settings'

const win = (): BrowserWindow | undefined => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

function dirSize(dir: string): number {
  let n = 0
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? dirSize(join(dir, e.name)) : statSync(join(dir, e.name)).size
  } catch {
    /* missing dir */
  }
  return n
}

let savedFormCache: Set<string> | null = null
let installingUpdate = false
const canUpdate = (): boolean => app.isPackaged && process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_FILE &&
  existsSync(join(dirname(process.execPath), 'Uninstall JunkoManga.exe'))
const savedSet = (): Set<string> => (savedFormCache ??= new Set(vocab.savedForms()))
const invalidateSaved = <T>(v: T): T => ((savedFormCache = null), v)

// Every function the renderer may call. Arguments are plain JSON from our own UI; ids are coerced to numbers.
export const handlers = {
  'updates.info': () => ({ version: app.getVersion(), supported: canUpdate() }),
  // A chosen release folder wins; otherwise updates come from the project's GitHub Releases.
  'updates.check': async () => {
    const folder = getSettings().updateFolder
    if (folder) return (await readRelease(folder, app.getVersion()))?.version ?? null
    const dir = await downloadGithubRelease(join(tmpDir, 'updates'), false)
    try {
      return (await readRelease(dir, app.getVersion()))?.version ?? null
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  'updates.install': async (version: string) => {
    if (!canUpdate()) throw new Error('In-app installation requires the installed Windows edition.')
    if (installingUpdate) throw new Error('An update is already being prepared.')
    installingUpdate = true
    try {
      const folder = getSettings().updateFolder || (await downloadGithubRelease(join(tmpDir, 'updates'), true))
      const release = await readRelease(folder, app.getVersion())
      if (!release || release.version !== version) throw new Error('The available release changed. Check for updates again.')
      const installer = await stageRelease(folder, release, join(tmpDir, 'updates'))
      if (!getSettings().updateFolder) rmSync(folder, { recursive: true, force: true })
      // NSIS reuses its registered installation directory, preserves app data, and relaunches the reader.
      const child = spawn(installer, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true })
      await new Promise<void>((resolve, reject) => {
        child.once('error', reject)
        child.once('spawn', resolve)
      })
      child.unref()
      app.quit()
    } catch (e) {
      installingUpdate = false
      throw e
    }
  },
  // dialogs & shell
  'dialog.openFolder': async (title = 'Choose a folder', defaultPath?: string) => (await dialog.showOpenDialog(win()!, { title, defaultPath: defaultPath || undefined, properties: ['openDirectory'] })).filePaths[0] ?? null,
  'dialog.openFile': async (filters: Electron.FileFilter[] = [], defaultPath?: string) => (await dialog.showOpenDialog(win()!, { defaultPath: defaultPath || undefined, properties: ['openFile'], filters })).filePaths[0] ?? null,
  'dialog.saveFile': async (defaultPath: string, filters: Electron.FileFilter[] = []) => (await dialog.showSaveDialog(win()!, { defaultPath, filters })).filePath ?? null,
  'shell.openExternal': (url: string) => {
    if (!/^https:\/\/(jisho\.org|ankiweb\.net|github\.com|foosoft\.net)\//.test(url)) throw new Error('Blocked URL')
    return shell.openExternal(url)
  },
  'shell.showItem': (path: string) => shell.showItemInFolder(path),
  'clipboard.write': (text: string) => clipboard.writeText(String(text)),
  'window.fullscreen': (on?: boolean) => {
    const w = win()
    if (!w) return false
    w.setFullScreen(on ?? !w.isFullScreen())
    return w.isFullScreen()
  },
  'window.titleBar': (color: string, symbolColor: string) => win()?.setTitleBarOverlay?.({ color, symbolColor }),

  // settings
  'settings.get': () => getSettings(),
  'settings.set': (patch: Partial<Settings>) => setSettings(patch),
  'settings.setSecret': (name: 'aiKey' | 'ocrHttpAuth', value: string) => setSecret(name, value),
  'settings.hasSecret': (name: string) => hasSecret(name),
  'settings.paths': () => ({ dataDir, ocrEnv: envPath(), cacheBytes: dirSize(join(dataDir, 'cache')) }),
  'settings.clearCache': () => {
    for (const d of [thumbDir, tmpDir]) for (const f of readdirSync(d)) rmSync(join(d, f), { recursive: true, force: true })
  },
  'settings.defaultTemplates': (placement: 'front' | 'back' | 'both') => defaultTemplates(placement),
  'setup.status': (): SetupStatus => {
    const d = dictStatus()
    return { ocrInstalled: ocrInstalled(), ocrEnvPath: envPath(), dictInstalled: d.installed, dictVersion: d.version, kanjiInstalled: d.kanji }
  },
  'setup.installOcr': (device: 'gpu' | 'cpu') => installOcr(device, ocr.worker),
  'setup.installDictionary': () => installDictionary(),

  // library
  'library.scan': (path: string) => lib.scan(path),
  'library.commit': (choices: lib.ImportChoice[]) => lib.commitImport(choices),
  'library.series': () => lib.listSeries(),
  // Library backgrounds are copied into app data, so they keep working if the original moves.
  'appearance.addBackground': (file: string) => {
    const ext = /\.(gif|png|jpe?g|webp)$/i.exec(file)?.[0].toLowerCase()
    if (!ext) throw new Error('Choose a GIF, PNG, JPEG or WebP image.')
    if (statSync(file).size > 64 * 1024 * 1024) throw new Error('That image is over 64 MB; choose a smaller one.')
    const rel = `backgrounds/${randomUUID()}${ext}`
    mkdirSync(join(mediaDir, 'backgrounds'), { recursive: true })
    copyFileSync(file, join(mediaDir, rel))
    return rel
  },
  'appearance.removeBackground': (rel: string) => {
    if (/^backgrounds\/[\w-]+\.(gif|png|jpe?g|webp)$/.test(rel)) rmSync(join(mediaDir, rel), { force: true })
  },
  'novels.read': (file: string, language: Language) => novels.readNovelFile(file, language),
  'novels.fetch': (url: string) => novels.fetchPage(url),
  'novels.create': (n: novels.NewNovel) => novels.createNovel(n),
  'novels.list': () => novels.listNovels(),
  'novels.chapters': (id: number) => novels.novelChapters(id),
  'novels.chapter': (id: number, idx: number) => novels.chapterHtml(id, idx),
  'novels.saveChapter': (id: number, idx: number, html: string, title?: string) => novels.saveChapter(id, idx, html, title),
  'novels.progress': (id: number, chapterIdx: number, position: number) => novels.saveNovelProgress(id, chapterIdx, position),
  'novels.delete': (id: number) => novels.deleteNovel(id),
  'novels.filesIn': (dir: string) => novels.novelFilesIn(String(dir)),
  'novels.setLanguage': (id: number, language: Language, chapters: novels.NewNovel['chapters'] | null) => novels.setNovelLanguage(Number(id), language, chapters),
  'novels.setSeries': (id: number, series: string | null, volume?: number | null) => novels.setNovelSeries(Number(id), series, volume),
  'novels.renameSeries': (from: string, to: string) => novels.renameNovelSeries(String(from), String(to)),
  'novels.setSeriesAuthor': (series: string, author: string | null) => novels.setNovelSeriesAuthor(String(series), author),
  'novels.setSeriesCover': (series: string, path: string | null) => novels.setNovelSeriesCover(String(series), path),
  'novels.setSeriesCollection': (collectionId: number, series: string, member: boolean) => novels.setNovelSeriesCollection(Number(collectionId), String(series), !!member),
  'novels.bookmarks': () => novels.listNovelBookmarks(),
  'novels.addBookmark': (id: number, chapterIdx: number, position: number, snippet: string) => novels.addNovelBookmark(Number(id), Number(chapterIdx), Number(position), String(snippet ?? '')),
  'novels.removeBookmark': (id: number) => novels.removeNovelBookmark(Number(id)),
  'library.volumes': (seriesId: number) => lib.listVolumes(Number(seriesId)),
  'library.volume': (id: number) => lib.getVolume(Number(id)),
  'library.pages': (volumeId: number) => lib.listPages(Number(volumeId)),
  'library.continue': () => lib.continueReading(),
  'library.locate': (pageId: number) => {
    const l = lib.pageLocation(Number(pageId))
    return { volumeId: l.volumeId, idx: l.idx }
  },
  'library.progress': (volumeId: number, idx: number, pageId: number | null) => lib.saveProgress(Number(volumeId), Number(idx), pageId),
  'library.updateSeries': (id: number, patch: { title?: string; author?: string | null; favorite?: boolean; language?: Language }) => lib.updateSeries(Number(id), patch),
  'library.setSeriesCover': (id: number, path: string | null) => lib.setSeriesCover(Number(id), path),
  'library.updateVolume': (id: number, patch: { title?: string; number?: number | null; seriesId?: number; coverPageId?: number }) => lib.updateVolume(Number(id), patch),
  'library.removeVolume': (id: number) => lib.removeVolume(Number(id)),
  'library.removeSeries': (id: number) => lib.removeSeries(Number(id)),
  'library.mergeSeries': (sourceId: number, targetId: number) => lib.mergeSeries(Number(sourceId), Number(targetId)),
  'library.relocateVolume': (id: number, path: string) => lib.relocateVolume(Number(id), path),
  'library.relocateMissing': (root: string) => lib.relocateMissing(root),
  'library.collections': () => lib.listCollections(),
  'library.createCollection': (name: string) => lib.createCollection(name),
  'library.deleteCollection': (id: number) => lib.deleteCollection(Number(id)),
  'library.setCollectionMember': (cid: number, sid: number, member: boolean) => lib.setCollectionMember(Number(cid), Number(sid), !!member),
  'bookmarks.list': (volumeId?: number) => lib.listBookmarks(volumeId ? Number(volumeId) : undefined),
  'bookmarks.add': (pageId: number, note?: string) => lib.addBookmark(Number(pageId), note),
  'bookmarks.remove': (id: number) => lib.removeBookmark(Number(id)),

  // OCR
  'ocr.regions': (pageId: number) => ocr.getRegions(Number(pageId)),
  'ocr.enqueue': (pageIds: number[], priority: 'now' | 'prefetch' | 'batch', force = false) => ocr.enqueue(pageIds.map(Number), priority, force),
  'ocr.volume': (volumeId: number, force = false) => ocr.enqueueVolume(Number(volumeId), force),
  'ocr.series': (seriesId: number) => ocr.enqueueSeries(Number(seriesId)),
  'ocr.state': () => ocr.queueState(),
  'ocr.pause': () => ocr.pause(),
  'ocr.resume': () => ocr.resume(),
  'ocr.cancel': () => ocr.cancel(),
  'ocr.retryFailed': (volumeId: number) => ocr.retryFailed(Number(volumeId)),
  'ocr.startWorker': () => ocr.worker.start(),
  'ocr.restartWorker': () => (ocr.worker.stop(), ocr.worker.start()),
  'ocr.updateText': (id: number, text: string | null) => ocr.updateRegionText(Number(id), text == null ? null : learnReadings(String(text))),
  'ocr.updateBox': (id: number, box: Rect) => ocr.updateRegionBox(Number(id), box),
  'ocr.delete': (id: number) => ocr.deleteRegion(Number(id)),
  'ocr.addRegion': (pageId: number, box: Rect, text?: string, spread?: SpreadSource | null) => ocr.addManualRegion(Number(pageId), box, text, spread),
  'ocr.reprocessRegion': (id: number, spread?: SpreadSource | null) => ocr.reprocessRegion(Number(id), spread),
  'ocr.reprocessPage': (pageId: number) => ocr.reprocessPage(Number(pageId)),
  'ocr.consent': (url: string) => setSettings({ ocrHttp: { ...getSettings().ocrHttp, consentedUrl: url } }),

  // dictionary
  'dict.lookup': (q: string, base: string | null = null, mode: 'auto' | 'jisho' | 'offline' = 'auto') => lookup(String(q).slice(0, 200), base, mode),
  'dict.search': (q: string) => offlineSearch(String(q).slice(0, 200)),
  'dict.jisho': (q: string) => jishoSearch(String(q).slice(0, 200)),
  'dict.kanji': (text: string) => kanjiInfo(String(text)),
  'dict.analyze': (text: string) => analyze(String(text).slice(0, 2000), (b) => savedSet().has(b)),
  'dict.savedForms': () => [...savedSet()],
  'ai.explain': (sentence: string, context: string[] = [], series = '') => explain(String(sentence), context.map(String), String(series).slice(0, 200)),
  'ai.models': () => availableModels(),

  // vocabulary & sentences
  'vocab.books': () => vocab.listBooks(),
  'vocab.createBook': (name: string) => vocab.createBook(name),
  'vocab.renameBook': (id: number, name: string) => vocab.renameBook(Number(id), name),
  'vocab.deleteBook': (id: number) => vocab.deleteBook(Number(id)),
  'vocab.list': (q: vocab.VocabQuery) => vocab.listVocab(q),
  'vocab.get': (id: number) => vocab.getVocab(Number(id)),
  'vocab.findDuplicate': (dictForm: string, reading: string) => vocab.findDuplicateVocab(dictForm, reading),
  'vocab.add': (v: vocab.VocabInput) => invalidateSaved(vocab.addVocab(v)),
  'vocab.update': (id: number, patch: Partial<vocab.VocabInput>) => invalidateSaved(vocab.updateVocab(Number(id), patch)),
  'vocab.delete': (ids: number[]) => invalidateSaved(vocab.deleteVocab(ids.map(Number))),
  'vocab.setMembership': (ids: number[], bookId: number, member: boolean) => vocab.setMembership(ids.map(Number), Number(bookId), !!member),
  'vocab.setStatus': (ids: number[], status: 'new' | 'learning' | 'familiar' | 'mastered') => vocab.setStatus(ids.map(Number), status),
  'vocab.export': (ids: number[], file: string, format: 'csv' | 'json') => vocab.exportVocab(ids.map(Number), file, format),
  'sentences.list': (q: { search?: string; tag?: string; series?: string }) => vocab.listSentences(q),
  'sentences.get': (id: number) => vocab.getSentence(Number(id)),
  'sentences.add': (s: vocab.SentenceInput) => vocab.addSentence(s),
  'sentences.update': (id: number, patch: Partial<vocab.SentenceInput>) => vocab.updateSentence(Number(id), patch),
  'sentences.delete': (ids: number[]) => vocab.deleteSentences(ids.map(Number)),
  'sentences.export': (ids: number[], file: string, format: 'csv' | 'json') => vocab.exportSentences(ids.map(Number), file, format),
  'media.crop': (pageId: number, rect: Rect, spread?: SpreadSource | null) => {
    const s = getSettings()
    return spread?.pages?.length === 2
      ? saveSpreadCrop(spread, rect, s.contextImageQuality, s.contextImageMaxWidth)
      : saveCrop(Number(pageId), rect, s.contextImageQuality, s.contextImageMaxWidth)
  },

  // characters (name lookup in the manga reader)
  'characters.at': (at: { volumeId: number; pageIdx: number }) => characters.charactersAt(at),
  'characters.save': (input: characters.CharacterInput) => characters.saveCharacter(input),
  'characters.addPortrait': (id: number, at: { volumeId: number; pageIdx: number }, src: characters.PortraitSource) => characters.addPortrait(Number(id), at, src),
  'characters.previewImage': (file: string) => characters.previewImage(String(file)),

  // double-page spreads
  'spreads.list': (volumeId: number) => spreads.listSpreads(Number(volumeId)),
  'spreads.pending': (volumeId: number, version: string) => spreads.pendingPairs(Number(volumeId), String(version)),
  'spreads.saveAuto': (volumeId: number, version: string, results: { first: number; second: number; confidence: number }[]) =>
    spreads.saveAuto(Number(volumeId), String(version), results.map((r) => ({ first: Number(r.first), second: Number(r.second), confidence: Number(r.confidence) }))),
  'spreads.set': (volumeId: number, first: number, second: number, action: SpreadAction) => spreads.setSpread(Number(volumeId), Number(first), Number(second), action),

  // Anki
  'anki.status': () => anki.ankiStatus(),
  'anki.modelFields': (model: string) => modelFields(model),
  'anki.pushTemplates': () => ensureModel(true),
  'anki.export': (items: { kind: 'sentence' | 'vocab'; id: number }[], opts: { deck?: string; allowDuplicates?: boolean }) => anki.exportAnkiConnect(items, opts),
  'anki.apkg': (items: { kind: 'sentence' | 'vocab'; id: number }[], file: string, deck?: string) => anki.exportApkg(items, file, deck),
  'anki.preview': (item: { kind: 'sentence' | 'vocab'; id: number }) => anki.preview(item),

  // stats & data
  'stats.summary': () => stats.summary(),
  'stats.start': (volumeId: number) => stats.startSession(Number(volumeId)),
  'stats.beat': (sessionId: number, pages: number) => stats.beat(Number(sessionId), Number(pages)),
  'backup.create': (file: string) => createBackup(file),
  'backup.restore': (file: string) => invalidateSaved(restoreBackup(file))
}

export type Api = typeof handlers
export type ApiMethod = keyof Api

export function registerIpc(): void {
  ipcMain.handle('api', async (event, method: string, args: unknown[]) => {
    // Only our own UI (dev server or packaged file) may call the API.
    const url = event.senderFrame?.url ?? ''
    if (!url.startsWith('file://') && !url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '\0')) throw new Error('Untrusted sender')
    if (!Object.prototype.hasOwnProperty.call(handlers, method)) throw new Error(`Unknown API method: ${method}`)
    const fn = handlers[method as ApiMethod] as (...a: unknown[]) => unknown
    return fn(...(Array.isArray(args) ? args : []))
  })
}
