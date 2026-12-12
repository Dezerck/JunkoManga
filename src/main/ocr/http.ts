import { createServer, type Server } from 'node:http'
import { randomUUID } from 'node:crypto'
import { imageSize } from 'image-size'
import { getSecret, getSettings } from '../settings'
import { getPath } from './order'
import type { OcrLine } from '../../shared/types'

export interface RawBlock {
  box: [number, number, number, number] // normalized x, y, w, h
  vertical: boolean
  confidence: number | null
  lines: OcrLine[]
  order?: number
}

let server: Server | null = null
let serverKey = ''
const waiting = new Map<string, { resolve: (body: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>()

function ensureWebhookServer(host: string, port: number): void {
  const key = `${host}:${port}`
  if (server && serverKey === key) return
  server?.close()
  serverKey = key
  server = createServer((req, res) => {
    const m = req.url?.match(/^\/ocr-callback\/([0-9a-f-]{36})$/)
    const job = m && waiting.get(m[1])
    if (req.method !== 'POST' || !job) {
      res.writeHead(404).end()
      return
    }
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (c) => {
      body += c
      if (body.length > 20_000_000) req.destroy()
    })
    req.on('end', () => {
      try {
        job.resolve(JSON.parse(body))
        res.writeHead(200).end('ok')
      } catch {
        res.writeHead(400).end('invalid json')
      }
      clearTimeout(job.timer)
      waiting.delete(m![1])
    })
  })
  server.listen(port, host)
}

/** Maps an arbitrary JSON response onto OCR blocks using the user's configured paths. */
export function mapResponse(json: unknown, width: number, height: number): RawBlock[] {
  const c = getSettings().ocrHttp
  const regions = getPath(json, c.regionsPath)
  if (!Array.isArray(regions)) throw new Error(`Custom OCR response has no array at "${c.regionsPath}"`)
  return regions.map((r, i) => {
    const box = getPath(r, c.boxPath) as number[]
    if (!Array.isArray(box) || box.length < 4) throw new Error(`Region ${i} has no [x1,y1,x2,y2] box at "${c.boxPath}"`)
    const normalized = box.every((v) => v <= 1.0001)
    const [x1, y1, x2, y2] = normalized ? box : [box[0] / width, box[1] / height, box[2] / width, box[3] / height]
    const text = String(getPath(r, c.textPath) ?? '')
    const conf = getPath(r, c.confidencePath)
    const order = getPath(r, c.orderPath)
    const b: [number, number, number, number] = [x1, y1, x2 - x1, y2 - y1]
    return {
      box: b,
      vertical: Boolean(getPath(r, c.verticalPath) ?? b[3] * height > b[2] * width),
      confidence: typeof conf === 'number' ? conf : null,
      order: typeof order === 'number' ? order : undefined,
      lines: [{ text, coords: [] }]
    }
  })
}

/** Sends one page image to the user's endpoint. Only called after the user consented to that exact URL. */
export async function httpOcr(image: Buffer, mime: string, pageId: number): Promise<RawBlock[]> {
  const c = getSettings().ocrHttp
  if (!c.url) throw new Error('No custom OCR endpoint URL is configured (Settings > OCR).')
  if (c.consentedUrl !== c.url) throw new Error('CONSENT_REQUIRED')
  const size = imageSize(image)
  let headers: Record<string, string> = {}
  try {
    headers = JSON.parse(c.headers || '{}')
  } catch {
    throw new Error('Custom OCR headers must be a JSON object')
  }
  const auth = getSecret('ocrHttpAuth')
  if (auth) headers.Authorization = auth
  const jobId = randomUUID()
  let callback: Promise<unknown> | null = null
  const extra: Record<string, string> = {}
  if (c.webhook) {
    ensureWebhookServer(c.webhookHost, c.webhookPort)
    extra.callback_url = `http://${c.webhookHost}:${c.webhookPort}/ocr-callback/${jobId}`
    extra.job_id = jobId
    callback = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(jobId)
        reject(new Error('Webhook callback timed out'))
      }, c.timeoutMs)
      waiting.set(jobId, { resolve, reject, timer })
    })
  }
  let body: BodyInit
  if (c.sendAs === 'multipart') {
    const form = new FormData()
    form.append('image', new Blob([new Uint8Array(image)], { type: mime }), `page-${pageId}`)
    for (const [k, v] of Object.entries(extra)) form.append(k, v)
    body = form
  } else {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify({ image: image.toString('base64'), mime, width: size.width, height: size.height, ...extra })
  }
  const res = await fetch(c.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(c.timeoutMs) })
  if (!res.ok) throw new Error(`Custom OCR endpoint returned HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = callback ? await callback : await res.json()
  return mapResponse(json, size.width, size.height)
}

export function stopWebhookServer(): void {
  server?.close()
  server = null
}
