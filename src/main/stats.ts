import { db, now } from './db'
import { tokenize } from './dict/tokenize'
import type { StatsSummary } from '../shared/types'

export function startSession(volumeId: number): number {
  const t = now()
  return Number(db.prepare('INSERT INTO reading_sessions(volume_id, started_at, ended_at, pages_turned) VALUES(?,?,?,0)').run(volumeId, t, t).lastInsertRowid)
}

/** Heartbeat from the reader while the user is active; extends the session. */
export function beat(sessionId: number, pagesTurned: number): void {
  db.prepare('UPDATE reading_sessions SET ended_at = ?, pages_turned = ? WHERE id = ?').run(now(), pagesTurned, sessionId)
}

let topCache: { at: number; words: { word: string; count: number }[] } | null = null

async function topWords(): Promise<{ word: string; count: number }[]> {
  if (topCache && now() - topCache.at < 10 * 60_000) return topCache.words
  const texts = db
    .prepare(
      `SELECT coalesce(r.corrected_text, r.text) AS t FROM ocr_regions r JOIN page_reads pr ON pr.page_id = r.page_id
       ORDER BY pr.first_read_at DESC LIMIT 3000`
    )
    .all() as { t: string }[]
  const counts = new Map<string, number>()
  for (const { t } of texts) {
    for (const tok of await tokenize(t)) {
      if (!tok.isWord || !['名詞', '動詞', '形容詞', '副詞'].includes(tok.pos) || tok.base.length < 2 && !/[一-鿿]/.test(tok.base)) continue
      counts.set(tok.base, (counts.get(tok.base) ?? 0) + 1)
    }
  }
  const words = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([word, count]) => ({ word, count }))
  topCache = { at: now(), words }
  return words
}

export async function summary(): Promise<StatsSummary> {
  const one = <T>(sql: string): T => Object.values(db.prepare(sql).get() as Record<string, T>)[0]
  const since = now() - 60 * 86400_000
  const day = (col: string, table: string, extra = ''): Map<string, number> =>
    new Map(
      (db.prepare(`SELECT date(${col}/1000, 'unixepoch', 'localtime') AS d, ${extra || 'count(*)'} AS n FROM ${table} WHERE ${col} >= ? GROUP BY d`).all(since) as { d: string; n: number }[]).map(
        (r) => [r.d, r.n]
      )
    )
  const pages = day('first_read_at', 'page_reads')
  const minutes = day('started_at', 'reading_sessions', 'sum(ended_at - started_at) / 60000.0')
  const words = day('created_at', 'vocab_entries')
  const sents = day('created_at', 'sentences')
  const daily: StatsSummary['daily'] = []
  for (let i = 59; i >= 0; i--) {
    const d = new Date(now() - i * 86400_000)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    daily.push({ day: key, pages: pages.get(key) ?? 0, minutes: Math.round(minutes.get(key) ?? 0), words: words.get(key) ?? 0, sentences: sents.get(key) ?? 0 })
  }
  return {
    pagesRead: one<number>('SELECT count(*) FROM page_reads'),
    volumesCompleted: one<number>('SELECT count(*) FROM reading_progress WHERE completed = 1'),
    readingMinutes: Math.round(one<number>('SELECT coalesce(sum(ended_at - started_at), 0) / 60000.0 FROM reading_sessions')),
    wordsSaved: one<number>('SELECT count(*) FROM vocab_entries'),
    sentencesMined: one<number>('SELECT count(*) FROM sentences'),
    ankiExported: one<number>("SELECT count(DISTINCT kind || ':' || item_id) FROM anki_exports WHERE ok = 1"),
    daily,
    seriesProgress: db
      .prepare(
        `SELECT s.title, (SELECT count(*) FROM page_reads pr JOIN pages p ON p.id = pr.page_id JOIN volumes v ON v.id = p.volume_id WHERE v.series_id = s.id) AS read,
          (SELECT coalesce(sum(page_count), 0) FROM volumes v WHERE v.series_id = s.id) AS total FROM series s ORDER BY s.title`
      )
      .all() as StatsSummary['seriesProgress'],
    topWords: await topWords()
  }
}
