import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { getSettings } from '../settings'
import { mediaPath } from '../images'
import { tokenize } from '../dict/tokenize'
import { getSentence, getVocab } from '../vocab'
import { NOTE_FIELDS } from '../../shared/settings'

export type NoteFields = Record<(typeof NOTE_FIELDS)[number], string>
export interface ExportItem {
  kind: 'sentence' | 'vocab'
  id: number
}
export interface BuiltNote {
  item: ExportItem
  fields: NoteFields
  media: { filename: string; path: string } | null
  tags: string[]
  existingNoteId: number | null
}

export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const escBr = (s: string): string => esc(s).replace(/\r?\n/g, '<br>')

/** Escapes the sentence and wraps the first occurrence of the target word. */
export function highlight(sentence: string, target: string): string {
  const i = target ? sentence.indexOf(target) : -1
  if (i < 0) return esc(sentence)
  return esc(sentence.slice(0, i)) + `<span class="jm-target">${esc(target)}</span>` + esc(sentence.slice(i + target.length))
}

export async function rubyHtml(text: string): Promise<string> {
  const toks = await tokenize(text)
  return toks.map((t) => t.furigana.map((f) => (f.ruby ? `<ruby>${esc(f.text)}<rt>${esc(f.ruby)}</rt></ruby>` : esc(f.text))).join('')).join('')
}

/** Content-hash name: identical images share one file in Anki, different ones never collide. */
export function mediaName(rel: string): { filename: string; path: string } | null {
  const p = mediaPath(rel)
  if (!existsSync(p)) return null
  const h = createHash('sha1').update(readFileSync(p)).digest('hex').slice(0, 16)
  return { filename: `junkomanga_${h}.jpg`, path: p }
}

export async function buildNote(item: ExportItem, imageSrc: (m: { filename: string; path: string }, rel: string) => string): Promise<BuiltNote> {
  const s = getSettings()
  const baseTags = s.ankiTags.split(/[\s,]+/).filter(Boolean)
  if (item.kind === 'sentence') {
    const x = getSentence(item.id)
    const media = x.image ? mediaName(x.image) : null
    return {
      item,
      media,
      existingNoteId: x.ankiNoteId,
      tags: [...baseTags, ...x.tags.map((t) => t.replace(/\s+/g, '_'))],
      fields: {
        Expression: highlight(x.text, x.targetWord),
        TargetWord: esc(x.dictForm || x.targetWord),
        Reading: esc(x.reading),
        Furigana: await rubyHtml(x.text),
        Definition: escBr(x.definition),
        Translation: escBr(x.translation),
        ContextImage: media ? `<img src="${esc(imageSrc(media, x.image!))}">` : '',
        GrammarNotes: escBr(x.grammarNotes),
        PersonalNotes: escBr(x.notes),
        Source: esc(x.seriesTitle),
        Volume: x.volumeNumber != null ? String(x.volumeNumber) : '',
        Page: x.pageNumber != null ? String(x.pageNumber) : ''
      }
    }
  }
  const v = getVocab(item.id)
  const media = v.image ? mediaName(v.image) : null
  return {
    item,
    media,
    existingNoteId: v.ankiNoteId,
    tags: [...baseTags, ...v.tags.map((t) => t.replace(/\s+/g, '_'))],
    fields: {
      Expression: v.context ? highlight(v.context, v.word) : `<span class="jm-target">${esc(v.word)}</span>`,
      TargetWord: esc(v.dictForm),
      Reading: esc(v.reading),
      Furigana: v.context ? await rubyHtml(v.context) : await rubyHtml(v.dictForm),
      Definition: escBr(v.definitions),
      Translation: '',
      ContextImage: media ? `<img src="${esc(imageSrc(media, v.image!))}">` : '',
      GrammarNotes: '',
      PersonalNotes: escBr(v.notes),
      Source: esc(v.seriesTitle),
      Volume: v.volumeNumber != null ? String(v.volumeNumber) : '',
      Page: v.pageNumber != null ? String(v.pageNumber) : ''
    }
  }
}

// Templates -----------------------------------------------------------------------------------

export function defaultTemplates(placement: 'front' | 'back' | 'both'): { front: string; back: string; css: string } {
  const img = '{{#ContextImage}}<div class="jm-image">{{ContextImage}}</div>{{/ContextImage}}'
  const front = `<div class="jm-card">
  <div class="jm-expression">{{Expression}}</div>
  ${placement !== 'back' ? img : ''}
</div>`
  const back = `<div class="jm-card">
  <div class="jm-expression">{{Furigana}}</div>
  <hr id="answer">
  <div class="jm-word">{{TargetWord}}{{#Reading}} <span class="jm-reading">【{{Reading}}】</span>{{/Reading}}</div>
  <div class="jm-def">{{Definition}}</div>
  {{#Translation}}<div class="jm-translation">{{Translation}}</div>{{/Translation}}
  {{#GrammarNotes}}<div class="jm-notes"><b>Grammar</b><br>{{GrammarNotes}}</div>{{/GrammarNotes}}
  {{#PersonalNotes}}<div class="jm-notes"><b>Notes</b><br>{{PersonalNotes}}</div>{{/PersonalNotes}}
  ${placement !== 'front' ? img : ''}
  <div class="jm-source">{{Source}}{{#Volume}} · Vol. {{Volume}}{{/Volume}}{{#Page}} · p. {{Page}}{{/Page}}</div>
</div>`
  const css = `.card { font-family: "Yu Gothic UI", "Hiragino Sans", "Noto Sans JP", "Meiryo", sans-serif; font-size: 20px; text-align: center;
  color: #1f1f24; background: #fafafa; }
.card.nightMode, .nightMode .card, .night_mode .card { color: #e6e6eb; background: #1c1c21; }
.jm-card { max-width: 720px; margin: 0 auto; padding: 12px; }
.jm-expression { font-size: 30px; line-height: 1.7; margin: 8px 0 14px; }
.jm-expression rt { font-size: 0.45em; opacity: 0.75; }
.jm-target { color: #7c6cf0; font-weight: 600; border-bottom: 2px solid currentColor; }
.jm-word { font-size: 26px; font-weight: 600; margin-top: 10px; }
.jm-reading { font-size: 18px; opacity: 0.75; font-weight: 400; }
.jm-def { font-size: 18px; margin: 8px 0; }
.jm-translation { font-size: 18px; font-style: italic; opacity: 0.9; margin: 10px 0; }
.jm-notes { font-size: 15px; text-align: left; margin: 10px auto; max-width: 560px; opacity: 0.85; }
.jm-image img { max-width: 100%; max-height: 420px; border-radius: 8px; margin-top: 12px; }
.jm-source { font-size: 13px; opacity: 0.55; margin-top: 12px; }
hr#answer { border: none; border-top: 1px solid rgba(127,127,127,0.35); margin: 14px 0; }`
  return { front, back, css }
}

export function templates(): { front: string; back: string; css: string } {
  const s = getSettings()
  const d = defaultTemplates(s.ankiImagePlacement)
  return { front: s.ankiFront || d.front, back: s.ankiBack || d.back, css: s.ankiCss || d.css }
}

/** Minimal Anki template renderer for the in-app preview ({{Field}}, {{#F}}..{{/F}}, {{^F}}..{{/F}}, {{FrontSide}}). */
export function renderTemplate(tpl: string, fields: Record<string, string>, frontSide = ''): string {
  let out = tpl
  for (let i = 0; i < 5; i++) {
    out = out.replace(/\{\{([#^])([^}]+)\}\}([\s\S]*?)\{\{\/\2\}\}/g, (_m, kind: string, name: string, inner: string) => {
      const has = !!(fields[name.trim()] ?? '').trim()
      return (kind === '#') === has ? inner : ''
    })
  }
  return out.replace(/\{\{([^}#^/]+)\}\}/g, (_m, name: string) => {
    const n = name.trim()
    if (n === 'FrontSide') return frontSide
    return fields[n.replace(/^(furigana|kana|kanji|text):/, '')] ?? ''
  })
}
