// Readings the user taught the app (e.g. character names: 潔 → いさぎ), typed as 潔[いさぎ] when correcting a bubble.
import { db } from './db'
import { setReadingOverrides } from './dict/tokenize'

let cache: Map<string, string> | null = null
setReadingOverrides(() => (cache ??= new Map(db.prepare('SELECT surface, reading FROM custom_readings').all().map((r) => [(r as { surface: string }).surface, (r as { reading: string }).reading]))))

/** Saves every 漢字[よみ] pair in the text and returns the text without the brackets. */
export function learnReadings(text: string): string {
  const pairs = [...text.matchAll(/(\p{Script=Han}+)\[([\p{Script=Hiragana}ー]+)\]/gu)]
  if (!pairs.length) return text
  const put = db.prepare('INSERT INTO custom_readings(surface, reading) VALUES(?, ?) ON CONFLICT(surface) DO UPDATE SET reading = excluded.reading')
  db.transaction(() => pairs.forEach(([, s, r]) => put.run(s, r)))()
  cache = null
  return text.replace(/(\p{Script=Han}+)\[([\p{Script=Hiragana}ー]+)\]/gu, '$1')
}
