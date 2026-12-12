import { getSettings } from '../settings'
import { dictStatus, hasKey, kanjiInfo, lookupExact, search } from './jmdict'
import { jishoSearch } from './jisho'
import { tokenize } from './tokenize'
import type { DictEntry, LookupResult, Token } from '../../shared/types'

/** Deinflects via the tokenizer: "騙された" -> "騙す". Returns null if the text isn't one word. */
async function baseForm(text: string): Promise<string | null> {
  const toks = (await tokenize(text, hasKey)).filter((t) => t.isWord)
  return toks.length >= 1 && toks[0].base !== text ? toks[0].base : null
}

export async function lookup(query: string, base: string | null = null, mode: 'auto' | 'jisho' | 'offline' = 'auto'): Promise<LookupResult> {
  const q = query.trim()
  const st = dictStatus()
  const result: LookupResult = { query: q, base, entries: [], kanji: [], source: 'none', error: null, offlineAvailable: st.installed }
  if (!q) return result
  const provider = getSettings().dictProvider
  const useOffline = mode !== 'jisho' && provider !== 'jisho' && st.installed
  if (useOffline) {
    result.base = base ?? (await baseForm(q))
    let entries = lookupExact([result.base ?? '', q].filter(Boolean))
    if (!entries.length) entries = search(q)
    if (entries.length) {
      result.entries = entries
      result.source = 'jmdict'
    }
  }
  const allowJisho = mode === 'jisho' || provider === 'jisho' || (provider === 'offline-then-jisho' && mode !== 'offline')
  if (!result.entries.length && allowJisho) {
    try {
      result.entries = await jishoSearch(result.base ?? q)
      if (!result.entries.length && result.base) result.entries = await jishoSearch(q)
      result.source = result.entries.length ? 'jisho' : 'none'
    } catch (e) {
      result.error = (e as Error).message
    }
  }
  if (!result.entries.length && !result.error && !st.installed && provider === 'offline')
    result.error = 'The offline dictionary is not installed. Install it from Settings > Dictionary.'
  const head = result.entries[0]
  result.kanji = kanjiInfo(head?.kanji[0] ?? q)
  return result
}

export interface AnalyzedToken extends Token {
  gloss: string | null
  entryPos: string[]
  saved: boolean
}

function pickEntry(entries: DictEntry[], t: Token): DictEntry | undefined {
  if (t.pos === '助詞') return entries.find((e) => e.senses.some((s) => s.pos.some((p) => /particle/i.test(p)))) ?? entries[0]
  if (t.pos === '助動詞') return entries.find((e) => e.senses.some((s) => s.pos.some((p) => /auxiliary|copula|expression/i.test(p)))) ?? entries[0]
  return entries[0]
}

/** Tokenizes a sentence and attaches a short dictionary gloss to each word (offline only, so it's instant). */
export async function analyze(text: string, isSaved: (base: string) => boolean): Promise<AnalyzedToken[]> {
  const toks = await tokenize(text, hasKey)
  return toks.map((t) => {
    if (!t.isWord) return { ...t, gloss: null, entryPos: [], saved: false }
    const e = pickEntry(lookupExact([t.base, t.surface, t.reading], 8), t)
    const s = e?.senses[0]
    return { ...t, gloss: s ? s.glosses.slice(0, 3).join('; ') : null, entryPos: s?.pos ?? [], saved: isSaved(t.base) }
  })
}

export { search as offlineSearch, dictStatus }
