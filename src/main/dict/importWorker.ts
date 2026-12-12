// Worker thread: parses jmdict-simplified / kanjidic2 JSON (inside a .zip) into the dictionary SQLite DB.
import { parentPort, workerData } from 'node:worker_threads'
import Database from 'better-sqlite3'
import AdmZip from 'adm-zip'
import { toHiragana } from 'wanakana'
import { DICT_SCHEMA } from './schema'

interface Job {
  zipPath: string
  kind: 'jmdict' | 'kanjidic'
  dbPath: string
  version: string
}

const { zipPath, kind, dbPath, version } = workerData as Job
const post = (message: string, fraction: number | null): void => parentPort!.postMessage({ message, fraction })

function main(): void {
  post('Reading archive', null)
  const zip = new AdmZip(zipPath)
  const entry = zip.getEntries().find((e) => e.entryName.endsWith('.json'))
  if (!entry) throw new Error('Dictionary archive does not contain a JSON file')
  post('Parsing JSON', null)
  const data = JSON.parse(entry.getData().toString('utf8'))
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.exec(DICT_SCHEMA)

  if (kind === 'jmdict') {
    const tags: Record<string, string> = data.tags ?? {}
    const words: any[] = data.words
    db.exec('DELETE FROM entries; DELETE FROM keys; DELETE FROM gloss_fts;')
    const insE = db.prepare('INSERT INTO entries(id, json, common) VALUES(?,?,?)')
    const insK = db.prepare('INSERT INTO keys(text, entry_id, is_kanji) VALUES(?,?,?)')
    const insG = db.prepare('INSERT INTO gloss_fts(gloss, entry_id) VALUES(?,?)')
    const batch = db.transaction((chunk: any[]) => {
      for (const w of chunk) {
        const id = Number(w.id)
        const kanji = (w.kanji ?? []).map((k: any) => k.text)
        const readings = (w.kana ?? []).map((k: any) => k.text)
        const common = [...(w.kanji ?? []), ...(w.kana ?? [])].some((k: any) => k.common)
        const senses = (w.sense ?? []).map((s: any) => ({
          pos: (s.partOfSpeech ?? []).map((p: string) => tags[p] ?? p),
          glosses: (s.gloss ?? []).map((g: any) => g.text),
          misc: [...(s.misc ?? []), ...(s.field ?? []), ...(s.dialect ?? [])].map((p: string) => tags[p] ?? p),
          info: s.info ?? []
        }))
        insE.run(id, JSON.stringify({ kanji, readings, senses }), common ? 1 : 0)
        const seen = new Set<string>()
        for (const k of kanji) if (!seen.has(k)) (seen.add(k), insK.run(k, id, 1))
        for (const r of readings) {
          for (const v of [r, toHiragana(r, { passRomaji: true })]) if (!seen.has(v)) (seen.add(v), insK.run(v, id, 0))
        }
        insG.run(senses.map((s: any) => s.glosses.join('; ')).join(' | '), id)
      }
    })
    const size = 5000
    for (let i = 0; i < words.length; i += size) {
      batch(words.slice(i, i + size))
      post(`Indexing words ${Math.min(i + size, words.length).toLocaleString()} / ${words.length.toLocaleString()}`, Math.min(1, (i + size) / words.length))
    }
    db.exec('CREATE INDEX IF NOT EXISTS ix_keys_text ON keys(text)')
    db.prepare("INSERT OR REPLACE INTO meta VALUES('jmdict_version', ?)").run(version)
  } else {
    const chars: any[] = data.characters
    db.exec('DELETE FROM kanji')
    const ins = db.prepare('INSERT OR REPLACE INTO kanji(literal, json) VALUES(?,?)')
    db.transaction(() => {
      for (const c of chars) {
        const groups = c.readingMeaning?.groups ?? []
        const readings = groups.flatMap((g: any) => g.readings ?? [])
        ins.run(
          c.literal,
          JSON.stringify({
            literal: c.literal,
            meanings: groups.flatMap((g: any) => (g.meanings ?? []).filter((m: any) => m.lang === 'en').map((m: any) => m.value)),
            on: readings.filter((r: any) => r.type === 'ja_on').map((r: any) => r.value),
            kun: readings.filter((r: any) => r.type === 'ja_kun').map((r: any) => r.value),
            strokes: c.misc?.strokeCounts?.[0] ?? null,
            grade: c.misc?.grade ?? null,
            jlpt: c.misc?.jlptLevel ?? null,
            freq: c.misc?.frequency ?? null
          })
        )
      }
    })()
    db.prepare("INSERT OR REPLACE INTO meta VALUES('kanjidic_version', ?)").run(version)
  }
  db.close()
  post('Done', 1)
}

try {
  main()
  parentPort!.postMessage({ done: true })
} catch (e) {
  parentPort!.postMessage({ error: (e as Error).message })
}
