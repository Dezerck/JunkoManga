import { api, pageUrl } from './api'
import { EDGE_HEIGHT, SPREAD_ALGO, seamConfidence, type PageEdges, type SpreadRow } from '../../shared/spread'
import type { Page } from '../../shared/types'

/** Edge luminance profiles of one page. Decoding and resizing happen off the main thread (createImageBitmap). */
async function pageEdges(p: Page): Promise<PageEdges> {
  const blob = await (await fetch(pageUrl(p.id))).blob()
  const w = Math.max(16, Math.round(((p.width ?? 700) / (p.height ?? 1000)) * EDGE_HEIGHT))
  const bmp = await createImageBitmap(blob, { resizeWidth: w, resizeHeight: EDGE_HEIGHT, resizeQuality: 'high' })
  const c = new OffscreenCanvas(w, EDGE_HEIGHT)
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(bmp, 0, 0)
  bmp.close()
  // Columns 1–3 from each edge: column 0 often carries scan or resampling artefacts.
  const profile = (x: number): number[] => {
    const d = g.getImageData(x, 0, 3, EDGE_HEIGHT).data
    const out: number[] = []
    for (let y = 0; y < EDGE_HEIGHT; y++) {
      let s = 0
      for (let k = 0; k < 3; k++) {
        const o = (y * 3 + k) * 4
        s += 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]
      }
      out.push(s / 3)
    }
    return out
  }
  return { left: profile(1), right: profile(w - 4) }
}

/**
 * Analyses the volume's not-yet-analysed page pairs, nearest to `aroundIdx` first, saving results in batches.
 * Results are cached in the database per algorithm version and reading direction.
 */
export async function detectSpreads(pages: Page[], rtl: boolean, aroundIdx: number, signal: { cancelled: boolean }, onRows: (rows: SpreadRow[], done: number, total: number) => void): Promise<void> {
  if (pages.length < 2) return
  const volumeId = pages[0].volumeId
  const version = `${SPREAD_ALGO}${rtl ? 'r' : 'l'}`
  const todo = await api('spreads.pending', volumeId, version)
  if (signal.cancelled) return
  const index = new Map(pages.map((p, i) => [p.id, i]))
  const pairs = todo.map(([first, second]) => ({ first, second, i: index.get(first)! })).filter((x) => x.i != null)
  pairs.sort((a, b) => Math.abs(a.i - aroundIdx) - Math.abs(b.i - aroundIdx))
  if (!pairs.length) return onRows(await api('spreads.list', volumeId), 0, 0)
  const edges: (PageEdges | undefined)[] = []
  const loading = new Map<number, Promise<PageEdges | undefined>>()
  const load = (i: number): Promise<PageEdges | undefined> => {
    if (!pages[i]) return Promise.resolve(undefined)
    let pr = loading.get(i)
    if (!pr) {
      pr = pageEdges(pages[i]).then(
        (e) => (edges[i] = e),
        () => undefined // unreadable page: scored as "no evidence"
      )
      loading.set(i, pr)
    }
    return pr
  }
  let batch: { first: number; second: number; confidence: number }[] = []
  let done = 0
  for (const pr of pairs) {
    if (signal.cancelled) return
    // The repeated-frame check looks two pages either side.
    await Promise.all([pr.i - 2, pr.i - 1, pr.i, pr.i + 1, pr.i + 2, pr.i + 3].map(load))
    batch.push({ first: pr.first, second: pr.second, confidence: seamConfidence(edges, pr.i, rtl) })
    done++
    if (batch.length >= 12 || done === pairs.length) {
      const rows = await api('spreads.saveAuto', volumeId, version, batch)
      batch = []
      if (signal.cancelled) return
      onRows(rows, done, pairs.length)
      await new Promise((r) => setTimeout(r, 0)) // let the reader paint between batches
    }
  }
}
