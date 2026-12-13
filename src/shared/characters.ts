// Character name lookup: what is visible at a reading position, and which saved names a text contains.

export interface ReadingPos {
  volumeId: number
  pageIdx: number
}

/** One remembered detail. A null position means "from the character's first appearance". */
export interface CharacterFact {
  id: number
  characterId: number
  kind: 'name' | 'alias' | 'note' | 'portrait'
  value: string // name, spelling, note text or media path
  reading: string
  romaji: string
  volumeId: number | null
  pageIdx: number | null
}

export interface CharacterRow {
  id: number
  volumeId: number
  pageIdx: number
}

/** A character as it is known at one reading position: nothing from later pages. */
export interface CharacterView {
  id: number
  name: string
  reading: string
  romaji: string
  note: string
  portrait: string | null
  portraitId: number | null
  firstSeen: ReadingPos
  aliases: { id: number; text: string; reading: string }[]
  nameFactId: number
  noteFactId: number | null
}

type Key = [number, number]
const cmp = (a: Key, b: Key): number => a[0] - b[0] || a[1] - b[1]

/**
 * The characters and details visible at `at`. `order` ranks the series' volumes in reading order; a position in a
 * volume it doesn't rank (removed, other series) counts as unknown and stays hidden.
 */
export function visibleCharacters(chars: CharacterRow[], facts: CharacterFact[], order: Map<number, number>, at: ReadingPos): CharacterView[] {
  const key = (v: number | null, p: number | null): Key | null => (v != null && p != null && order.has(v) ? [order.get(v)!, p] : null)
  const now = key(at.volumeId, at.pageIdx)
  if (!now) return []
  const out: CharacterView[] = []
  for (const c of chars) {
    const ck = key(c.volumeId, c.pageIdx)
    if (!ck || cmp(ck, now) > 0) continue
    const seen = facts
      .filter((f) => f.characterId === c.id)
      .map((f) => ({ f, k: f.volumeId == null ? ck : key(f.volumeId, f.pageIdx) }))
      .filter((x): x is { f: CharacterFact; k: Key } => !!x.k && cmp(x.k, now) <= 0)
      .sort((a, b) => cmp(a.k, b.k) || a.f.id - b.f.id)
    const latest = (kind: CharacterFact['kind']): CharacterFact | undefined => seen.filter((x) => x.f.kind === kind).pop()?.f
    const name = latest('name')
    if (!name) continue
    const note = latest('note')
    const portrait = latest('portrait')
    out.push({
      id: c.id,
      name: name.value,
      reading: name.reading,
      romaji: name.romaji,
      note: note?.value ?? '',
      noteFactId: note?.id ?? null,
      nameFactId: name.id,
      portrait: portrait?.value ?? null,
      portraitId: portrait?.id ?? null,
      firstSeen: { volumeId: c.volumeId, pageIdx: c.pageIdx },
      aliases: seen.filter((x) => x.f.kind === 'alias').map((x) => ({ id: x.f.id, text: x.f.value, reading: x.f.reading }))
    })
  }
  return out
}

/** Width, spacing and name-separator differences don't matter when comparing names. */
export const normName = (s: string): string => s.normalize('NFKC').replace(/[\s・･=＝]/g, '')

/** Spellings to recognise: the full name and every alias, with their readings. */
export function namesOf(c: CharacterView): { text: string; reading: string }[] {
  const seen = new Set<string>()
  return [{ text: c.name, reading: c.reading }, ...c.aliases]
    .map((n) => ({ text: normName(n.text), reading: n.reading }))
    .filter((n) => n.text && !seen.has(n.text) && seen.add(n.text))
}

const HONORIFICS = ['さん', 'くん', 'ちゃん', 'さま', 'ちゃま', 'たん', '様', '君', '殿', '氏', '先輩', '先生', 'せんぱい', 'せんせい', 'センパイ']
const script = (ch: string | undefined): string =>
  !ch ? '' : /[\p{Script=Han}々]/u.test(ch) ? 'kanji' : /\p{Script=Hiragana}/u.test(ch) ? 'hira' : /[\p{Script=Katakana}ー]/u.test(ch) ? 'kata' : 'other'

export interface NameMatch {
  start: number // offsets in the original text
  end: number
  form: string
  ids: number[]
}

/**
 * Saved names in `text`, longest first, left to right. One-character and all-kana names only count when they stand
 * apart from the same script (蓮 matches in 蓮、 and 蓮くん but not in 蓮根), since they are often parts of other words.
 */
export function findNames(text: string, chars: CharacterView[]): NameMatch[] {
  const ids = new Map<string, number[]>()
  for (const c of chars) for (const n of namesOf(c)) ids.set(n.text, [...(ids.get(n.text) ?? []), c.id])
  const forms = [...ids.keys()].sort((a, b) => b.length - a.length)
  // Normalised text, with each normalised character's offset in the original.
  let norm = ''
  const at: number[] = []
  for (let i = 0; i < text.length; ) {
    const ch = String.fromCodePoint(text.codePointAt(i)!)
    for (const n of normName(ch)) (norm += n), at.push(i)
    i += ch.length
  }
  at.push(text.length)
  const out: NameMatch[] = []
  for (let i = 0; i < norm.length; ) {
    const form = forms.find((f) => norm.startsWith(f, i) && standsApart(norm, i, f))
    if (!form) {
      i++
      continue
    }
    out.push({ start: at[i], end: at[i + form.length], form, ids: ids.get(form)! })
    i += form.length
  }
  return out
}

function standsApart(s: string, i: number, form: string): boolean {
  const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(form)
  if ([...form].length > 1 && !kana) return true
  const rest = s.slice(i + form.length)
  const before = script(s[i - 1]) !== script(form[0])
  const after = script(rest[0]) !== script(form[form.length - 1]) || HONORIFICS.some((h) => rest.startsWith(h))
  return before && after
}

/**
 * The saved name a selection refers to. In a bubble, the name match under the selection wins (so 蓮 in 朝倉蓮 finds
 * the full name); an exact manual selection matches even where the automatic rules would not.
 */
export function resolveSelection(selected: string, chars: CharacterView[], context?: string, offset?: number): NameMatch | null {
  if (context != null && offset != null) {
    const end = offset + selected.length
    const hit = findNames(context, chars).find((m) => m.start < end && m.end > offset)
    if (hit) return hit
  }
  let q = normName(selected)
  const h = HONORIFICS.find((x) => q.endsWith(x) && q.length > x.length)
  const ids = (t: string): number[] => chars.filter((c) => namesOf(c).some((n) => n.text === t)).map((c) => c.id)
  if (!ids(q).length && h) q = q.slice(0, -h.length)
  const found = ids(q)
  return found.length ? { start: 0, end: selected.length, form: q, ids: found } : null
}
