import { db, now } from '../db'
import type { DictEntry } from '../../shared/types'

// Jisho's unofficial JSON API (verified working 2026-12-11). Results are cached for 14 days;
// requests are spaced out so a fast reader never hammers the service.
const API = 'https://jisho.org/api/v1/search/words?keyword='
const TTL = 14 * 24 * 3600 * 1000
const MIN_GAP = 600
let last = 0
let chain: Promise<unknown> = Promise.resolve()

interface JishoItem {
  slug: string
  is_common?: boolean
  jlpt?: string[]
  japanese: { word?: string; reading?: string }[]
  senses: { english_definitions: string[]; parts_of_speech: string[]; tags: string[]; info: string[] }[]
}

function convert(d: JishoItem): DictEntry {
  return {
    source: 'jisho',
    id: d.slug,
    kanji: [...new Set(d.japanese.map((j) => j.word).filter(Boolean) as string[])],
    readings: [...new Set(d.japanese.map((j) => j.reading).filter(Boolean) as string[])],
    common: !!d.is_common,
    jlpt: (d.jlpt ?? []).map((j) => j.replace('jlpt-', '').toUpperCase()),
    senses: d.senses
      .filter((s) => !s.parts_of_speech.includes('Wikipedia definition'))
      .map((s) => ({ pos: s.parts_of_speech, glosses: s.english_definitions, misc: s.tags, info: s.info }))
  }
}

export async function jishoSearch(keyword: string): Promise<DictEntry[]> {
  const key = `jisho:${keyword}`
  const cached = db.prepare('SELECT json, fetched_at FROM dictionary_cache WHERE key = ?').get(key) as { json: string; fetched_at: number } | undefined
  if (cached && now() - cached.fetched_at < TTL) return JSON.parse(cached.json)
  const run = async (): Promise<DictEntry[]> => {
    const wait = last + MIN_GAP - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    last = Date.now()
    let res: Response
    try {
      res = await fetch(API + encodeURIComponent(keyword), { headers: { 'User-Agent': 'JunkoManga/1.0 (desktop manga reader)' }, signal: AbortSignal.timeout(10000) })
    } catch {
      if (cached) return JSON.parse(cached.json) // stale beats nothing when offline
      throw new Error('Could not reach jisho.org (offline or blocked). Offline JMdict results are still available.')
    }
    if (res.status === 429) throw new Error('jisho.org is rate-limiting requests. Wait a few seconds and try again.')
    if (!res.ok) throw new Error(`jisho.org returned HTTP ${res.status}`)
    const json = (await res.json()) as { data: JishoItem[] }
    const entries = json.data.map(convert)
    db.prepare('INSERT OR REPLACE INTO dictionary_cache(key, json, fetched_at) VALUES(?,?,?)').run(key, JSON.stringify(entries), now())
    return entries
  }
  const p = chain.then(run, run)
  chain = p.catch(() => undefined)
  return p
}
