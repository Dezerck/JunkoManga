import { net, nativeImage, protocol } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import AdmZip from 'adm-zip'
import { mediaDir, thumbDir, tmpDir } from './db'
import { pageLocation } from './library'
import type { Rect } from '../shared/types'

export const SCHEME = 'junko'

export function registerSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ])
}

// shortcut: tiny LRU of open archives (2); fine for reading one CBZ at a time.
const zips = new Map<string, AdmZip>()
function zipFor(path: string): AdmZip {
  let z = zips.get(path)
  if (!z) {
    z = new AdmZip(path)
    zips.set(path, z)
    if (zips.size > 2) zips.delete(zips.keys().next().value!)
  }
  return z
}

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif', '.avif': 'image/avif' }

export async function pageBuffer(pageId: number): Promise<Buffer> {
  const loc = pageLocation(pageId)
  if (loc.archive) {
    const e = zipFor(loc.archive).getEntry(loc.entry)
    if (!e) throw new Error('Page is missing from the archive')
    return e.getData()
  }
  const { readFile } = await import('node:fs/promises')
  return readFile(loc.path)
}

/** A real file path for the page (archive pages are extracted to the cache). Used by OCR. */
export async function pageFilePath(pageId: number): Promise<string> {
  const loc = pageLocation(pageId)
  if (!loc.archive) {
    if (!existsSync(loc.path)) throw new Error(`Image file not found: ${loc.path}. The folder may have been moved — use Relocate in the library.`)
    return loc.path
  }
  const out = join(tmpDir, `page-${pageId}${extname(loc.entry)}`)
  if (!existsSync(out)) await writeFile(out, await pageBuffer(pageId))
  return out
}

async function thumbnail(pageId: number): Promise<string> {
  const out = join(thumbDir, `${pageId}.jpg`)
  if (existsSync(out)) return out
  const loc = pageLocation(pageId)
  // Windows shell thumbnailer is async and off the main JS thread; archives fall back to decode+resize.
  const img = loc.archive
    ? nativeImage.createFromBuffer(await pageBuffer(pageId)).resize({ width: 320, quality: 'good' })
    : await nativeImage.createThumbnailFromPath(loc.path, { width: 320, height: 480 })
  await writeFile(out, img.toJPEG(80))
  return out
}

function inside(base: string, rel: string): string {
  const p = resolve(base, rel)
  if (!p.startsWith(resolve(base) + sep)) throw new Error('Invalid media path')
  return p
}

export function registerProtocol(): void {
  protocol.handle(SCHEME, async (req) => {
    try {
      const url = new URL(req.url)
      const id = decodeURIComponent(url.pathname.slice(1))
      const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=3600' }
      if (url.host === 'page') {
        const loc = pageLocation(Number(id))
        if (loc.archive) {
          return new Response(new Uint8Array(await pageBuffer(Number(id))), { headers: { ...headers, 'Content-Type': MIME[extname(loc.entry).toLowerCase()] ?? 'image/jpeg' } })
        }
        if (!existsSync(loc.path)) return new Response('missing', { status: 404 })
        const r = await net.fetch(pathToFileURL(loc.path).toString())
        return new Response(r.body, { headers: { ...headers, 'Content-Type': MIME[extname(loc.path).toLowerCase()] ?? 'image/jpeg' } })
      }
      if (url.host === 'thumb') {
        const r = await net.fetch(pathToFileURL(await thumbnail(Number(id))).toString())
        return new Response(r.body, { headers: { ...headers, 'Content-Type': 'image/jpeg' } })
      }
      if (url.host === 'media') {
        const p = inside(mediaDir, id)
        if (!existsSync(p)) return new Response('missing', { status: 404 })
        const r = await net.fetch(pathToFileURL(p).toString())
        return new Response(r.body, { headers: { ...headers, 'Content-Type': MIME[extname(p).toLowerCase()] ?? 'application/octet-stream' } })
      }
      return new Response('not found', { status: 404 })
    } catch (e) {
      return new Response(String((e as Error).message), { status: 500 })
    }
  })
}

/** Crops a normalized rect from a page and saves it as JPEG under media/context. Returns the media-relative path. */
export async function saveCrop(pageId: number, rect: Rect, quality: number, maxWidth: number): Promise<string> {
  const img = nativeImage.createFromBuffer(await pageBuffer(pageId))
  const { width: W, height: H } = img.getSize()
  if (!W || !H) throw new Error('Could not decode the page image')
  const x = Math.max(0, Math.round(rect.x * W))
  const y = Math.max(0, Math.round(rect.y * H))
  const w = Math.min(W - x, Math.round(rect.w * W))
  const h = Math.min(H - y, Math.round(rect.h * H))
  if (w < 8 || h < 8) throw new Error('The crop is too small')
  let out = img.crop({ x, y, width: w, height: h })
  if (w > maxWidth) out = out.resize({ width: maxWidth, quality: 'best' })
  const rel = `context/${randomUUID()}.jpg`
  await mkdir(join(mediaDir, 'context'), { recursive: true })
  await writeFile(join(mediaDir, rel), out.toJPEG(Math.max(30, Math.min(100, quality))))
  return rel
}

export const mediaPath = (rel: string): string => inside(mediaDir, rel)
