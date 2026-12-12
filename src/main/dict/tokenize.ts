// Morphological analysis with kuromoji (IPADIC), then Yomitan-style word grouping:
// verb/adjective + auxiliaries become one segment whose dictionary form is the head's base form.
// No Electron imports here so it can be unit tested (tests/tokenize.test.ts).
import kuromoji from 'kuromoji'
import { existsSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { toHiragana } from 'wanakana'
import type { Token } from '../../shared/types'

export interface KToken {
  surface_form: string
  pos: string
  pos_detail_1: string
  conjugated_type: string
  conjugated_form: string
  basic_form: string
  reading?: string
  word_position: number
}

let builder: Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures>> | null = null

function dicPath(): string {
  const dir = join(dirname(require.resolve('kuromoji/package.json')), 'dict')
  const unpacked = dir.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`)
  return existsSync(unpacked) ? unpacked : dir
}

export function tokenizer(): Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures>> {
  builder ??= new Promise((resolve, reject) =>
    kuromoji.builder({ dicPath: dicPath() }).build((err, t) => (err ? (builder = null, reject(err)) : resolve(t)))
  )
  return builder
}

const KANJI = /[一-鿿㐀-䶿々〆ヵヶ]/

/** Aligns a reading onto a surface so only kanji runs get ruby: 食べる/たべる -> 食(た)べる. */
export function furigana(surface: string, reading: string): { text: string; ruby?: string }[] {
  if (!KANJI.test(surface) || !reading) return [{ text: surface }]
  const parts = surface.match(/[一-鿿㐀-䶿々〆ヵヶ]+|[^一-鿿㐀-䶿々〆ヵヶ]+/g) ?? [surface]
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp('^' + parts.map((p) => (KANJI.test(p) ? '(.+?)' : `(${esc(toHiragana(p, { passRomaji: true }))})`)).join('') + '$')
  const m = toHiragana(reading, { passRomaji: true }).match(re)
  if (!m) return [{ text: surface, ruby: toHiragana(reading) }]
  return parts.map((p, i) => (KANJI.test(p) ? { text: p, ruby: m[i + 1] } : { text: p }))
}

const AUX_LABELS: Record<string, string> = {
  ない: 'negative',
  ぬ: 'negative',
  ん: 'negative',
  ます: 'polite',
  です: 'polite',
  れる: 'passive / potential',
  られる: 'passive / potential',
  せる: 'causative',
  させる: 'causative',
  たい: 'want to (～たい)',
  たがる: 'wants to (～たがる)',
  う: 'volitional / presumptive (～う)',
  よう: 'volitional / presumptive (～よう)',
  まい: 'negative volitional (～まい)',
  らしい: 'seems (～らしい)',
  そうだ: 'looks like (～そうだ)'
}
const SUB_VERB_LABELS: Record<string, string> = {
  いる: 'ongoing / resulting state (～ている)',
  しまう: 'completion / regret (～てしまう)',
  ちゃう: 'completion / regret (～ちゃう)',
  おく: 'do in advance (～ておく)',
  とく: 'do in advance (～とく)',
  くる: 'change toward speaker (～てくる)',
  いく: 'continuing away (～ていく)',
  みる: 'try doing (～てみる)',
  ある: 'resulting state (～てある)',
  くれる: 'done for me (～てくれる)',
  もらう: 'receive the favour (～てもらう)',
  あげる: 'do for someone (～てあげる)',
  やる: 'do for someone (～てやる)',
  ほしい: 'want someone to (～てほしい)'
}

function label(t: KToken, isVerbChain: boolean): string | null {
  const base = t.basic_form
  if (t.pos === '助動詞') {
    if (base === 'た' || base === 'だ') {
      if (!isVerbChain) return null
      return t.conjugated_form === '仮定形' ? 'conditional (～たら)' : 'past'
    }
    return AUX_LABELS[base] ?? null
  }
  if (t.pos === '助詞') {
    if (t.surface_form === 'て' || t.surface_form === 'で') return 'te-form'
    if (t.surface_form === 'ば') return 'conditional (～ば)'
    if (t.surface_form === 'ちゃ' || t.surface_form === 'じゃ') return 'contracted ～ては'
    return null
  }
  if (t.pos === '動詞' || t.pos === '形容詞') return SUB_VERB_LABELS[base] ?? AUX_LABELS[base] ?? (base === 'ない' ? 'negative' : null)
  return null
}

const attaches = (t: KToken): boolean =>
  t.pos === '助動詞' ||
  ((t.pos === '動詞' || t.pos === '形容詞') && (t.pos_detail_1 === '非自立' || t.pos_detail_1 === '接尾')) ||
  (t.pos === '助詞' && t.pos_detail_1 === '接続助詞' && ['て', 'で', 'ば', 'ちゃ', 'じゃ'].includes(t.surface_form))

/** Groups raw kuromoji tokens into learner-meaningful words. hasKey checks the offline dictionary for compounds. */
export function groupTokens(raw: KToken[], hasKey: (s: string) => boolean = () => false): Token[] {
  const out: Token[] = []
  let i = 0
  let offset = 0
  while (i < raw.length) {
    let len = 1
    // Compound nouns etc. that kuromoji split but JMdict knows (e.g. 屋形+越え).
    for (let n = Math.min(4, raw.length - i); n >= 2; n--) {
      const seg = raw.slice(i, i + n)
      if (seg.some((t) => t.pos === '記号' || t.pos === '助詞' || t.pos === '助動詞')) continue
      if (hasKey(seg.map((t) => t.surface_form).join(''))) {
        len = n
        break
      }
    }
    const group = raw.slice(i, i + len)
    const compound = len > 1
    const head = group[0]
    const chain = !compound && (head.pos === '動詞' || head.pos === '形容詞')
    const labels: string[] = []
    let j = i + len
    if (chain || compound) {
      while (j < raw.length && attaches(raw[j])) {
        // A noun compound only takes auxiliaries if it ends in a verb form (e.g. 見逃す in a compound).
        if (compound && !['動詞', '形容詞'].includes(group[group.length - 1].pos)) break
        const l = label(raw[j], true)
        if (l && !labels.includes(l)) labels.push(l)
        group.push(raw[j])
        j++
      }
    }
    const surface = group.map((t) => t.surface_form).join('')
    const reading = toHiragana(group.map((t) => (t.reading && t.reading !== '*' ? t.reading : t.surface_form)).join(''), { passRomaji: true })
    const base = compound
      ? raw.slice(i, i + len).map((t) => t.surface_form).join('')
      : head.basic_form && head.basic_form !== '*'
        ? head.basic_form
        : head.surface_form
    const isWord = head.pos !== '記号' && /[\p{L}\p{N}]/u.test(surface)
    out.push({
      surface,
      base,
      reading,
      pos: head.pos,
      posDetail: head.pos_detail_1,
      conjugation: labels,
      isWord,
      furigana: furigana(surface, reading),
      start: offset,
      end: offset + surface.length
    })
    offset += surface.length
    i = j
  }
  return out
}

let readingOverrides: () => Map<string, string> = () => new Map()
export const setReadingOverrides = (f: () => Map<string, string>): void => void (readingOverrides = f)

/** Gives words the user taught a reading for that reading, joining the tokens they span (世 + 一 → 世一 よいち). */
export function applyReadings(toks: Token[], text: string, readings: Map<string, string>): Token[] {
  if (!readings.size) return toks
  const out: Token[] = []
  for (let i = 0; i < toks.length; i++) {
    let best: { j: number; surface: string; reading: string } | null = null
    for (const [surface, reading] of readings) {
      if (!text.startsWith(surface, toks[i].start) || (best && best.surface.length >= surface.length)) continue
      const j = toks.findIndex((t, k) => k >= i && t.end === toks[i].start + surface.length)
      if (j >= 0) best = { j, surface, reading }
    }
    if (!best) {
      out.push(toks[i])
      continue
    }
    const { j, surface, reading } = best
    out.push({ ...toks[i], surface, base: surface, reading, pos: '名詞', posDetail: '固有名詞', conjugation: [], isWord: true, furigana: furigana(surface, reading), end: toks[j].end })
    i = j
  }
  return out
}

export async function tokenize(text: string, hasKey?: (s: string) => boolean): Promise<Token[]> {
  const t = await tokenizer()
  return applyReadings(groupTokens(t.tokenize(text) as unknown as KToken[], hasKey), text, readingOverrides())
}
