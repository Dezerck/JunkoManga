// Novels: reading EPUB / TXT / PDF files and web pages for import, and storing chapters.
// Parsing HTML into clean chapters happens in the renderer (it has a real HTML parser); this side reads files,
// extracts EPUB images into media/, and stores what the renderer sends back.
import AdmZip from 'adm-zip'
import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, posix } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { db, mediaDir, now } from './db'
import type { Language, Novel, NovelBookmark, NovelChapterInfo, NovelFile, PdfLine } from '../shared/types'

const IMG = /\.(jpe?g|png|gif|webp|svg|bmp|avif)$/i
const attr = (tag: string, name: string): string | null => tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'))?.slice(2).find((v) => v != null) ?? null
const unxml = (s: string): string => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim()

/** Text files are UTF-8 (with or without BOM), UTF-16 with BOM, or — for older Japanese files — Shift-JIS. */
export function decodeText(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf)
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '')
  } catch {
    return new TextDecoder('shift_jis').decode(buf)
  }
}

function readEpub(file: string): NovelFile {
  const zip = new AdmZip(file)
  const read = (p: string): Buffer | null => zip.getEntry(p)?.getData() ?? null
  const container = read('META-INF/container.xml')?.toString('utf8') ?? ''
  const opfPath = attr(container.match(/<rootfile\b[^>]*>/i)?.[0] ?? '', 'full-path')
  const opf = opfPath ? read(opfPath)?.toString('utf8') : null
  if (!opfPath || !opf) throw new Error('This EPUB has no package file (META-INF/container.xml). It may be damaged.')
  const base = posix.dirname(opfPath)
  const resolve = (from: string, href: string): string => posix.normalize(posix.join(from === '.' ? '' : from, decodeURIComponent(href.split('#')[0])))
  const items = new Map<string, { href: string; type: string; props: string }>()
  for (const tag of opf.match(/<item\b[^>]*>/gi) ?? []) {
    const id = attr(tag, 'id'), href = attr(tag, 'href')
    if (id && href) items.set(id, { href: resolve(base, href), type: attr(tag, 'media-type') ?? '', props: attr(tag, 'properties') ?? '' })
  }
  if ((opf.match(/<encryption\b/i) || read('META-INF/encryption.xml')?.toString('utf8').includes('EncryptedData')) && !read('META-INF/encryption.xml')?.toString('utf8').match(/font/i)) {
    throw new Error('This EPUB is DRM-protected, so its text cannot be read.')
  }
  const title = unxml(opf.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1] ?? '') || basename(file, extname(file))
  const author = unxml(opf.match(/<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i)?.[1] ?? '') || null

  const dir = `novels/${randomUUID()}`
  const saved = new Map<string, string>()
  const saveImage = (p: string): string | null => {
    if (saved.has(p)) return saved.get(p)!
    const data = read(p)
    if (!data || !IMG.test(p)) return null
    const rel = `${dir}/${saved.size}${extname(p).toLowerCase()}`
    mkdirSync(join(mediaDir, dir), { recursive: true })
    writeFileSync(join(mediaDir, rel), data)
    saved.set(p, rel)
    return rel
  }
  const coverId = attr(opf.match(/<meta\b[^>]*name\s*=\s*["']cover["'][^>]*>/i)?.[0] ?? '', 'content')
  const coverItem = [...items.values()].find((i) => /cover-image/.test(i.props)) ?? (coverId ? items.get(coverId) : undefined)
  const cover = coverItem && IMG.test(coverItem.href) ? saveImage(coverItem.href) : null

  const chapters: { title: string; html: string }[] = []
  for (const tag of opf.match(/<itemref\b[^>]*>/gi) ?? []) {
    const item = items.get(attr(tag, 'idref') ?? '')
    if (!item || !/html/.test(item.type)) continue
    const raw = read(item.href)?.toString('utf8')
    if (!raw) continue
    const from = posix.dirname(item.href)
    // Images become junko://media/… (SVG <image> wrappers, used for covers and plates, become <img>).
    const body = (raw.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? raw)
      .replace(/<svg\b[\s\S]*?<image\b([^>]*)>[\s\S]*?<\/svg>/gi, (_m, a: string) => `<img src="${attr(`<i ${a}>`, 'xlink:href') ?? attr(`<i ${a}>`, 'href') ?? ''}">`)
      .replace(/(<img\b[^>]*?\bsrc\s*=\s*)("([^"]*)"|'([^']*)')/gi, (_m, pre: string, _q, d: string, s: string) => {
        const rel = saveImage(resolve(from, d ?? s))
        return rel ? `${pre}"junko://media/${rel.split('/').map(encodeURIComponent).join('/')}"` : `${pre}""`
      })
    chapters.push({ title: unxml(raw.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ''), html: body })
  }
  if (!chapters.length) throw new Error('No readable chapters were found in this EPUB.')
  return { kind: 'epub', title, author, cover, mediaDir: dir, chapters }
}

/** Text items to printed lines with their positions, for rebuilding paragraphs. */
function pdfLines(items: { str: string; transform: number[]; width: number; hasEOL: boolean; fontName: string }[], italic: Set<string>): PdfLine[] {
  const lines: PdfLine[] = []
  let l: PdfLine | null = null
  for (const it of items) {
    const [a, b, , , x, y] = it.transform
    const size = Math.hypot(a, b)
    if (it.str.trim()) {
      if (l && Math.abs(l.y - y) > Math.max(l.size, size) * 0.6) lines.push(l), (l = null)
      l ??= { text: '', x, right: x, y, size }
      l.text += italic.has(it.fontName) ? `\uE000${it.str}\uE001` : it.str
      l.right = Math.max(l.right, x + it.width)
      l.size = Math.max(l.size, size)
    } else if (l && it.str && !l.text.endsWith(' ')) l.text += ' '
    if (it.hasEOL && l) lines.push(l), (l = null)
  }
  if (l) lines.push(l)
  return lines.map((x) => ({ ...x, text: x.text.replace(/\s+/g, ' ').trim() }))
}

async function readPdf(file: string, language: Language): Promise<NovelFile> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pkg = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), cMapUrl: pathToFileURL(join(pkg, 'cmaps') + '/').href, cMapPacked: true, standardFontDataUrl: pathToFileURL(join(pkg, 'standard_fonts') + '/').href, isEvalSupported: false }).promise
  const pages: string[] = []
  const lines: PdfLine[][] = []
  const fonts = new Set<string>()
  const italic = new Set<string>()
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    if (language === 'en') {
      const items = content.items.filter((it) => 'str' in it)
      const unseen = [...new Set(items.map((it) => it.fontName))].filter((f) => !fonts.has(f))
      if (unseen.length) await page.getOperatorList() // loads the page's fonts, whose names say whether they are italic
      for (const f of unseen) {
        fonts.add(f)
        if (page.commonObjs.has(f) && /italic|oblique/i.test(page.commonObjs.get(f)?.name ?? '')) italic.add(f)
      }
      lines.push(pdfLines(items, italic))
    }
    pages.push(content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join(''))
  }
  const meta = (await doc.getMetadata().catch(() => null))?.info as { Title?: string; Author?: string } | undefined
  await doc.destroy()
  if (!pages.join('').replace(/\s/g, '')) throw new Error('This PDF has no text layer — its pages are scanned images. Import it as images (Manga) to use OCR instead.')
  // Metadata titles are often junk (a URL, "Microsoft Word - x.docx"); the file name is better then.
  const t = meta?.Title?.trim() ?? ''
  const good = t && t.length <= 120 && !/^(data:|https?:|[a-z]:\\|microsoft|untitled)/i.test(t)
  return { kind: 'pdf', title: good ? t : basename(file, extname(file)), author: meta?.Author?.trim() || null, pages, lines }
}

export async function readNovelFile(file: string, language: Language): Promise<NovelFile> {
  const ext = extname(file).toLowerCase()
  if (ext === '.epub') return readEpub(file)
  if (ext === '.pdf') return readPdf(file, language)
  if (ext === '.txt') return { kind: 'txt', title: basename(file, ext), text: decodeText(readFileSync(file)) }
  throw new Error('Choose an .epub, .pdf or .txt file.')
}

/** Fetches a web page for the renderer to parse. Only http(s); sends no cookies and a generic client name. */
export async function fetchPage(url: string): Promise<{ url: string; html: string }> {
  const u = new URL(url)
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http and https links can be imported.')
  const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) JunkoManga', 'Accept-Language': 'ja,en;q=0.5' }, signal: AbortSignal.timeout(30000) }).catch(() => {
    throw new Error(`Could not reach ${u.host}. Check the link and your internet connection.`)
  })
  if (!res.ok) throw new Error(`${u.host} returned HTTP ${res.status}.`)
  const buf = Buffer.from(await res.arrayBuffer())
  const charset = /charset=([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.subarray(0, 2048).toString('latin1'))?.[1] ?? 'utf-8'
  let html: string
  try {
    html = new TextDecoder(charset.toLowerCase()).decode(buf)
  } catch {
    html = decodeText(buf)
  }
  return { url: res.url || u.href, html }
}

export interface NewNovel {
  title: string
  author: string | null
  source: Novel['source']
  location: string
  cover: string | null
  mediaDir: string | null
  series?: string | null
  volume?: number | null
  language: Language
  chapters: { title: string; part?: string; url?: string | null; html: string | null }[]
}

export function createNovel(n: NewNovel): number {
  if (!n.chapters.length) throw new Error('Nothing to import: no chapters were found.')
  return db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO novels(title, author, source, location, cover, media_dir, series, volume, language, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(n.title.trim() || 'Untitled', n.author, n.source, n.location, n.cover, n.mediaDir, n.series?.trim() || null, n.volume ?? null, n.language, now()).lastInsertRowid)
    putChapters(id, n.chapters)
    return id
  })()
}

function putChapters(id: number, chapters: NewNovel['chapters']): void {
  const put = db.prepare('INSERT INTO novel_chapters(novel_id, idx, title, part, url, html) VALUES(?,?,?,?,?,?)')
  chapters.forEach((c, i) => put.run(id, i, c.title, c.part ?? '', c.url ?? null, c.html))
}

/** Sets a novel's language. `chapters`: its text read again for that language; the reading place and bookmarks move to about the same point. */
export function setNovelLanguage(id: number, language: Language, chapters: NewNovel['chapters'] | null): void {
  if (chapters && !chapters.length) throw new Error('No chapters were found in the file.')
  db.transaction(() => {
    db.prepare('UPDATE novels SET language = ? WHERE id = ?').run(language, id)
    if (!chapters) return
    const old = db.prepare('SELECT count(*) FROM novel_chapters WHERE novel_id = ?').pluck().get(id) as number
    db.prepare('DELETE FROM novel_chapters WHERE novel_id = ?').run(id)
    putChapters(id, chapters)
    if (!old || old === chapters.length) return
    const move = (idx: number, position: number): [number, number] => {
      const at = Math.min(chapters.length - 1e-6, ((idx + position) / old) * chapters.length)
      return [Math.floor(at), at % 1]
    }
    const n = db.prepare('SELECT chapter_idx, position FROM novels WHERE id = ?').get(id) as { chapter_idx: number; position: number }
    db.prepare('UPDATE novels SET chapter_idx = ?, position = ? WHERE id = ?').run(...move(n.chapter_idx, n.position), id)
    for (const b of db.prepare('SELECT id, chapter_idx, position FROM novel_bookmarks WHERE novel_id = ?').all(id) as { id: number; chapter_idx: number; position: number }[]) {
      db.prepare('UPDATE novel_bookmarks SET chapter_idx = ?, position = ? WHERE id = ?').run(...move(b.chapter_idx, b.position), b.id)
    }
  })()
}

type NovelRow = { id: number; title: string; author: string | null; source: Novel['source']; location: string; cover: string | null; chapter_idx: number; position: number; last_read_at: number | null; series: string | null; volume: number | null; series_cover: string | null; language: Language; n: number }
const toNovel = (r: NovelRow): Novel => ({ id: r.id, title: r.title, author: r.author, source: r.source, location: r.location, cover: r.cover, chapterCount: r.n, chapterIdx: r.chapter_idx, position: r.position, lastReadAt: r.last_read_at, series: r.series, volume: r.volume, seriesCover: r.series_cover, language: r.language })

export function listNovels(): Novel[] {
  return (db.prepare('SELECT n.*, s.cover AS series_cover, (SELECT count(*) FROM novel_chapters c WHERE c.novel_id = n.id) AS n FROM novels n LEFT JOIN novel_series s ON s.name = n.series ORDER BY coalesce(n.last_read_at, n.created_at) DESC').all() as NovelRow[]).map(toNovel)
}

export function novelChapters(id: number): NovelChapterInfo[] {
  return (db.prepare('SELECT idx, title, part, url, html IS NOT NULL AS d FROM novel_chapters WHERE novel_id = ? ORDER BY idx').all(id) as { idx: number; title: string; part: string; url: string | null; d: number }[]).map((c) => ({ idx: c.idx, title: c.title, part: c.part, url: c.url, downloaded: !!c.d }))
}

export function chapterHtml(id: number, idx: number): string | null {
  return (db.prepare('SELECT html FROM novel_chapters WHERE novel_id = ? AND idx = ?').get(id, idx) as { html: string | null } | undefined)?.html ?? null
}

export function saveChapter(id: number, idx: number, html: string, title?: string): void {
  db.prepare('UPDATE novel_chapters SET html = ?, title = coalesce(?, title) WHERE novel_id = ? AND idx = ?').run(html, title || null, id, idx)
}

export function saveNovelProgress(id: number, chapterIdx: number, position: number): void {
  db.prepare('UPDATE novels SET chapter_idx = ?, position = ?, last_read_at = ? WHERE id = ?').run(chapterIdx, Math.min(1, Math.max(0, position)), now(), id)
}

/** Novel files in a folder and its subfolders (a few levels deep), in name order. */
export function novelFilesIn(dir: string, depth = 3): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory() && depth > 0) out.push(...novelFilesIn(p, depth - 1))
    else if (e.isFile() && /\.(epub|pdf|txt)$/i.test(e.name)) out.push(p)
  }
  return out.sort((a, b) => a.localeCompare(b, 'ja', { numeric: true }))
}

/** Put a novel into a series (null takes it out), optionally with its volume number. */
export function setNovelSeries(id: number, series: string | null, volume?: number | null): void {
  db.prepare('UPDATE novels SET series = ?, volume = coalesce(?, volume) WHERE id = ?').run(series?.trim() || null, volume ?? null, id)
}

/** Rename a series; naming it after another series merges the two (that series keeps its cover). */
export function renameNovelSeries(from: string, to: string): void {
  to = to.trim()
  if (!to) throw new Error('A series needs a name.')
  if (to === from) return
  db.transaction(() => {
    db.prepare('UPDATE novels SET series = ? WHERE series = ?').run(to, from)
    if (db.prepare('SELECT 1 FROM novel_series WHERE name = ?').get(to)) db.prepare('DELETE FROM novel_series WHERE name = ?').run(from)
    else db.prepare('UPDATE novel_series SET name = ? WHERE name = ?').run(to, from)
    db.prepare('INSERT OR IGNORE INTO collection_novels SELECT collection_id, ? FROM collection_novels WHERE series = ?').run(to, from)
    db.prepare('DELETE FROM collection_novels WHERE series = ?').run(from)
  })()
}

export function setNovelSeriesAuthor(series: string, author: string | null): void {
  db.prepare('UPDATE novels SET author = ? WHERE series = ?').run(author?.trim() || null, series)
}

/** A custom cover for a series (copied into JunkoManga), or null to go back to the first volume's cover. */
export function setNovelSeriesCover(series: string, imagePath: string | null): void {
  let rel: string | null = null
  if (imagePath) {
    if (!/\.(jpe?g|png|webp)$/i.test(imagePath)) throw new Error('Choose a JPG, PNG or WebP image.')
    rel = `covers/${randomUUID()}${extname(imagePath).toLowerCase()}`
    mkdirSync(join(mediaDir, 'covers'), { recursive: true })
    copyFileSync(imagePath, join(mediaDir, rel))
  }
  db.prepare('INSERT INTO novel_series(name, cover) VALUES(?, ?) ON CONFLICT(name) DO UPDATE SET cover = excluded.cover').run(series, rel)
}

export function setNovelSeriesCollection(collectionId: number, series: string, member: boolean): void {
  if (member) db.prepare('INSERT OR IGNORE INTO collection_novels VALUES(?, ?)').run(collectionId, series)
  else db.prepare('DELETE FROM collection_novels WHERE collection_id = ? AND series = ?').run(collectionId, series)
}

export function listNovelBookmarks(): NovelBookmark[] {
  const rows = db.prepare(
    `SELECT b.*, n.title, n.series, n.cover, c.title AS ctitle FROM novel_bookmarks b JOIN novels n ON n.id = b.novel_id
     LEFT JOIN novel_chapters c ON c.novel_id = b.novel_id AND c.idx = b.chapter_idx ORDER BY b.created_at DESC`
  ).all() as { id: number; novel_id: number; chapter_idx: number; position: number; snippet: string; created_at: number; title: string; series: string | null; cover: string | null; ctitle: string | null }[]
  return rows.map((r) => ({ id: r.id, novelId: r.novel_id, novelTitle: r.title, series: r.series, cover: r.cover, chapterIdx: r.chapter_idx, chapterTitle: r.ctitle ?? '', position: r.position, snippet: r.snippet, createdAt: r.created_at }))
}

export function addNovelBookmark(id: number, chapterIdx: number, position: number, snippet: string): number {
  return Number(db.prepare('INSERT INTO novel_bookmarks(novel_id, chapter_idx, position, snippet, created_at) VALUES(?,?,?,?,?)').run(id, chapterIdx, Math.min(1, Math.max(0, position)), snippet.slice(0, 200), now()).lastInsertRowid)
}

export function removeNovelBookmark(id: number): void {
  db.prepare('DELETE FROM novel_bookmarks WHERE id = ?').run(id)
}

export function deleteNovel(id: number): void {
  const dir = (db.prepare('SELECT media_dir FROM novels WHERE id = ?').get(id) as { media_dir: string | null } | undefined)?.media_dir
  db.prepare('DELETE FROM novels WHERE id = ?').run(id)
  // A series with no volumes left takes its cover setting and collection places with it.
  db.prepare('DELETE FROM novel_series WHERE name NOT IN (SELECT series FROM novels WHERE series IS NOT NULL)').run()
  db.prepare('DELETE FROM collection_novels WHERE series NOT IN (SELECT series FROM novels WHERE series IS NOT NULL)').run()
  if (dir && /^novels\/[\w-]+$/.test(dir)) rmSync(join(mediaDir, dir), { recursive: true, force: true })
}
