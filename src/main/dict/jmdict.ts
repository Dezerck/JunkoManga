import Database from 'better-sqlite3'
import { createWriteStream, existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { isRomaji, toHiragana, toKana } from 'wanakana'
import createImportWorker from './importWorker?nodeWorker'
import { DICT_SCHEMA } from './schema'
import { dataDir, tmpDir } from '../db'
import { broadcast } from '../events'
import type { DictEntry, KanjiInfo } from '../../shared/types'

const dictFile = join(dataDir, 'dictionary.db')
let ddb: Database.Database | null = null

function dict(): Database.Database | null {
  if (ddb) return ddb
  if (!existsSync(dictFile)) return null
  ddb = new Database(dictFile, { readonly: true, fileMustExist: true })
  return ddb
}

export function dictStatus(): { installed: boolean; version: string | null; kanji: boolean } {
  const d = dict()
  if (!d) return { installed: false, version: null, kanji: false }
  try {
    const v = d.prepare("SELECT value FROM meta WHERE key = 'jmdict_version'").get() as { value: string } | undefined
    const k = d.prepare("SELECT value FROM meta WHERE key = 'kanjidic_version'").get() as { value: string } | undefined
    return { installed: !!v, version: v?.value ?? null, kanji: !!k }
  } catch {
    return { installed: false, version: null, kanji: false }
  }
}

const UA = { 'User-Agent': 'JunkoManga/1.0 (desktop manga reader)' }

async function download(url: string, dest: string, label: string, base: number, span: number): Promise<void> {
  const res = await fetch(url, { headers: UA })
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}) for ${url}`)
  const total = Number(res.headers.get('content-length')) || 0
  let got = 0
  const body = Readable.fromWeb(res.body as never)
  body.on('data', (c: Buffer) => {
    got += c.length
    if (total) broadcast('setup:progress', { task: 'dict', message: `${label} ${(got / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`, fraction: base + span * (got / total) })
  })
  await pipeline(body, createWriteStream(dest))
}

function runImport(zipPath: string, kind: 'jmdict' | 'kanjidic', version: string, base: number, span: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const w = createImportWorker({ workerData: { zipPath, kind, dbPath: dictFile, version } })
    w.on('message', (m: { message?: string; fraction?: number | null; done?: boolean; error?: string }) => {
      if (m.error) reject(new Error(m.error))
      else if (m.done) resolve()
      else broadcast('setup:progress', { task: 'dict', message: m.message, fraction: m.fraction == null ? null : base + span * m.fraction })
    })
    w.on('error', reject)
    w.on('exit', (code) => code !== 0 && reject(new Error(`Dictionary import stopped (exit ${code})`)))
  })
}

/** Downloads JMdict (English) + KANJIDIC2 from jmdict-simplified's latest GitHub release and indexes them. */
export async function installDictionary(): Promise<void> {
  const report = (message: string, fraction: number | null, extra: Record<string, unknown> = {}): void =>
    broadcast('setup:progress', { task: 'dict', message, fraction, ...extra })
  try {
    report('Finding the latest JMdict release', 0)
    const rel = await fetch('https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest', { headers: UA })
    if (!rel.ok) throw new Error(`GitHub API returned HTTP ${rel.status}. Check your internet connection and try again.`)
    const json = (await rel.json()) as { tag_name: string; assets: { name: string; browser_download_url: string }[] }
    const find = (re: RegExp): string => {
      const a = json.assets.find((x) => re.test(x.name))
      if (!a) throw new Error(`Release ${json.tag_name} has no asset matching ${re}`)
      return a.browser_download_url
    }
    const jmZip = join(tmpDir, 'jmdict-eng.zip')
    const kdZip = join(tmpDir, 'kanjidic2-en.zip')
    await download(find(/^jmdict-eng-\d.*\.json\.zip$/), jmZip, 'Downloading JMdict', 0.02, 0.25)
    await download(find(/^kanjidic2-en-\d.*\.json\.zip$/), kdZip, 'Downloading KANJIDIC2', 0.27, 0.05)
    ddb?.close()
    ddb = null
    // Build into a fresh file; the old dictionary stays usable if anything fails before this point.
    if (existsSync(dictFile)) unlinkSync(dictFile)
    const init = new Database(dictFile)
    init.exec(DICT_SCHEMA)
    init.close()
    await runImport(jmZip, 'jmdict', json.tag_name, 0.32, 0.6)
    await runImport(kdZip, 'kanjidic', json.tag_name, 0.92, 0.07)
    for (const f of [jmZip, kdZip]) unlinkSync(f)
    report(`Dictionary ready (JMdict ${json.tag_name})`, 1, { done: true })
  } catch (e) {
    report('Dictionary setup failed', null, { done: true, error: (e as Error).message })
    throw e
  }
}

const toEntry = (id: number, json: string, common: number): DictEntry => ({ source: 'jmdict', id: String(id), common: !!common, jlpt: [], ...JSON.parse(json) })

/** Exact headword/reading matches for each candidate form, best first. */
export function lookupExact(forms: string[], limit = 20): DictEntry[] {
  const d = dict()
  if (!d) return []
  const out: DictEntry[] = []
  const seen = new Set<number>()
  const stmt = d.prepare(
    `SELECT e.id, e.json, e.common, max(k.is_kanji) AS kanji_hit FROM keys k JOIN entries e ON e.id = k.entry_id
     WHERE k.text = ? GROUP BY e.id ORDER BY kanji_hit DESC, e.common DESC, e.id LIMIT ?`
  )
  for (const f of forms) {
    if (!f) continue
    for (const r of stmt.all(f, limit) as { id: number; json: string; common: number }[]) {
      if (seen.has(r.id)) continue
      seen.add(r.id)
      out.push(toEntry(r.id, r.json, r.common))
    }
  }
  return out.slice(0, limit)
}

export const hasKey = (text: string): boolean => !!dict()?.prepare('SELECT 1 FROM keys WHERE text = ? LIMIT 1').get(text)

/** Free search: Japanese (kanji/kana), romaji (converted to kana) or English words. */
export function search(q: string, limit = 30): DictEntry[] {
  const d = dict()
  const query = q.trim()
  if (!d || !query) return []
  const ascii = /^[\x20-\x7e]+$/.test(query)
  const out = lookupExact([query, toHiragana(query, { passRomaji: true })], limit)
  if (ascii && isRomaji(query.replace(/\s/g, ''))) out.push(...lookupExact([toKana(query.replace(/\s/g, ''))], limit))
  // Prefix matches for Japanese input
  if (!ascii) {
    const rows = d
      .prepare(`SELECT DISTINCT e.id, e.json, e.common FROM keys k JOIN entries e ON e.id = k.entry_id WHERE k.text > ? AND k.text < ? ORDER BY e.common DESC, length(k.text) LIMIT ?`)
      .all(query, query + '￿', limit) as { id: number; json: string; common: number }[]
    for (const r of rows) out.push(toEntry(r.id, r.json, r.common))
  } else {
    const words = query.split(/\s+/).filter(Boolean).map((w) => `"${w.replace(/"/g, '')}"`).join(' ')
    const rows = d
      .prepare(`SELECT e.id, e.json, e.common FROM gloss_fts f JOIN entries e ON e.id = f.entry_id WHERE gloss_fts MATCH ? ORDER BY e.common DESC, bm25(gloss_fts) LIMIT ?`)
      .all(words, limit) as { id: number; json: string; common: number }[]
    for (const r of rows) out.push(toEntry(r.id, r.json, r.common))
  }
  const seen = new Set<string>()
  return out.filter((e) => !seen.has(e.id) && seen.add(e.id)).slice(0, limit)
}

export function kanjiInfo(text: string): KanjiInfo[] {
  const d = dict()
  if (!d) return []
  const chars = [...new Set([...text].filter((c) => /[一-鿿㐀-䶿]/.test(c)))]
  const stmt = d.prepare('SELECT json FROM kanji WHERE literal = ?')
  return chars.map((c) => (stmt.get(c) as { json: string } | undefined)?.json).filter(Boolean).map((j) => JSON.parse(j!))
}
