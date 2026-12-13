import { useEffect, useRef, useState } from 'react'
import { BookmarkPlus, Copy, Crop, ExternalLink, Globe, Loader2, MessageSquarePlus, Search, Send, Sparkles } from 'lucide-react'
import { toRomaji } from 'wanakana'
import { api, mediaUrl } from '../api'
import { openSource, regionText, useStore, type RightTab } from '../store'
import { Badge, Button, cx, Input, Tabs } from '../ui'
import { TokenLine, useAnalysis } from './TokenLine'
import { CharactersTab } from './Characters'
import type { DictEntry, LookupResult, SavedSentence, VocabEntry } from '../../../shared/types'
import type { AiExplanation } from '../../../main/ai'

export const POS_EN: Record<string, string> = {
  名詞: 'noun', 動詞: 'verb', 形容詞: 'i-adjective', 副詞: 'adverb', 助詞: 'particle', 助動詞: 'auxiliary', 連体詞: 'pre-noun adjectival',
  接続詞: 'conjunction', 感動詞: 'interjection', 記号: 'symbol', 接頭詞: 'prefix', フィラー: 'filler', その他: 'other'
}

export function RightPanel() {
  const inReader = useStore((s) => s.view === 'reader')
  const chosen = useStore((s) => s.rightTab)
  // Characters is for the manga reader; elsewhere the panel shows the dictionary.
  const tab = chosen === 'characters' && !inReader ? 'dict' : chosen
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line p-2">
        <Tabs<RightTab>
          value={tab}
          onChange={(t) => useStore.setState({ rightTab: t })}
          items={[
            { id: 'dict', label: 'Dictionary' },
            { id: 'analysis', label: 'Sentence' },
            ...(inReader ? [{ id: 'characters' as const, label: 'Characters' }] : []),
            { id: 'vocab', label: 'Vocabulary' },
            { id: 'sentences', label: 'Saved' }
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === 'dict' && <DictionaryTab />}
        {tab === 'analysis' && <AnalysisTab />}
        {tab === 'characters' && <CharactersTab />}
        {tab === 'vocab' && <RecentVocab />}
        {tab === 'sentences' && <RecentSentences />}
      </div>
    </div>
  )
}

export function EntryCard({ e, onSave }: { e: DictEntry; onSave?: (e: DictEntry) => void }) {
  const head = e.kanji[0] ?? e.readings[0]
  return (
    <article className="border-b border-line px-3 py-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="jp selectable text-2xl leading-tight">
            {e.kanji[0] ? (
              <ruby>
                {e.kanji[0]}
                <rt className="text-[11px]">{e.readings[0]}</rt>
              </ruby>
            ) : (
              e.readings[0]
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            {e.common && <Badge tone="ok">common</Badge>}
            {e.jlpt.map((j) => (
              <Badge key={j} tone="accent">
                JLPT {j}
              </Badge>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          {onSave && (
            <Button size="sm" variant="ghost" onClick={() => onSave(e)} title="Save word (V)">
              <BookmarkPlus size={13} /> Save
            </Button>
          )}
          <a
            href={`https://jisho.org/search/${encodeURIComponent(head)}`}
            onClick={(ev) => (ev.preventDefault(), void api('shell.openExternal', `https://jisho.org/search/${encodeURIComponent(head)}`))}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted hover:bg-hover hover:text-fg"
            title="Open on Jisho.org"
          >
            <ExternalLink size={12} /> Jisho
          </a>
        </div>
      </div>
      <ol className="mt-2 space-y-1.5 text-[13px]">
        {e.senses.map((s, i) => (
          <li key={i} className="selectable">
            {s.pos.length > 0 && <div className="text-[11px] italic text-muted">{s.pos.join(', ')}</div>}
            <span className="mr-1 text-muted">{i + 1}.</span>
            {s.glosses.join('; ')}
            {(s.misc.length > 0 || s.info.length > 0) && <span className="ml-1 text-[11px] text-muted">({[...s.misc, ...s.info].join('; ')})</span>}
          </li>
        ))}
      </ol>
      {(e.kanji.length > 1 || e.readings.length > 1) && (
        <div className="jp mt-2 text-xs text-muted">
          Also: {[...e.kanji.slice(1), ...e.readings.slice(1)].join('、')}
        </div>
      )}
    </article>
  )
}

function DictionaryTab() {
  const lookup = useStore((s) => s.lookup)
  const [q, setQ] = useState('')
  const [res, setRes] = useState<LookupResult | null>(null)
  const [busy, setBusy] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const seq = useRef(0)

  const run = async (text: string, base: string | null = null, mode: 'auto' | 'jisho' = 'auto'): Promise<void> => {
    if (!text.trim()) return setRes(null)
    const my = ++seq.current
    setBusy(true)
    try {
      const r = await api('dict.lookup', text, base, mode)
      if (my === seq.current) setRes(r)
    } catch (e) {
      if (my === seq.current) setRes({ query: text, base, entries: [], kanji: [], source: 'none', error: (e as Error).message, offlineAvailable: false })
    } finally {
      if (my === seq.current) setBusy(false)
    }
  }

  useEffect(() => {
    if (!lookup) return
    setQ(lookup.text)
    void run(lookup.text, lookup.base)
  }, [lookup?.nonce])

  const save = (e: DictEntry): void => useStore.setState({ dialog: { kind: 'saveWord', data: { entry: e, query: res?.query } } })

  return (
    <div>
      <div className="sticky top-0 z-10 border-b border-line bg-raised/95 p-2 backdrop-blur">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-2 text-muted" />
          <Input
            id="dict-search"
            aria-label="Dictionary search"
            className="jp pl-8"
            placeholder="Search Japanese, romaji or English…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              window.clearTimeout(timer.current)
              const v = e.target.value
              timer.current = window.setTimeout(() => void run(v), 300)
            }}
          />
        </div>
        {res && res.base && res.base !== res.query && (
          <div className="jp mt-1.5 text-xs text-muted">
            Deinflected: {res.query} → <span className="text-fg">{res.base}</span>
          </div>
        )}
      </div>
      <div id="dict-results" tabIndex={-1} className="outline-none">
        {busy && (
          <div className="flex items-center gap-2 p-3 text-xs text-muted">
            <Loader2 size={13} className="animate-spin" /> Looking up…
          </div>
        )}
        {!busy && res?.error && <div className="m-3 rounded-md border border-warn/40 bg-warn/10 p-2 text-xs text-warn">{res.error}</div>}
        {!busy && res && !res.entries.length && !res.error && <div className="p-4 text-center text-xs text-muted">No dictionary entries for “{res.query}”.</div>}
        {!res && !busy && (
          <div className="p-4 text-xs leading-relaxed text-muted">
            Click any word in a speech bubble to look it up, or select part of the text. Conjugated forms are converted to their dictionary form automatically.
          </div>
        )}
        {res?.entries.map((e) => <EntryCard key={e.source + e.id} e={e} onSave={save} />)}
        {res && res.kanji.length > 0 && (
          <section className="px-3 py-3">
            <h3 className="mb-2 text-xs font-semibold text-muted">Kanji</h3>
            <div className="space-y-2">
              {res.kanji.map((k) => (
                <div key={k.literal} className="flex gap-3 rounded-lg border border-line bg-sunken p-2">
                  <div className="jp text-3xl leading-none">{k.literal}</div>
                  <div className="min-w-0 text-xs">
                    <div className="text-fg">{k.meanings.slice(0, 5).join(', ')}</div>
                    <div className="jp text-muted">音 {k.on.join('、') || '—'}</div>
                    <div className="jp text-muted">訓 {k.kun.join('、') || '—'}</div>
                    <div className="text-muted">
                      {k.strokes ? `${k.strokes} strokes` : ''}
                      {k.grade ? ` · grade ${k.grade}` : ''}
                      {k.jlpt ? ` · old JLPT ${k.jlpt}` : ''}
                      {k.freq ? ` · freq #${k.freq}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
        {res && (
          <div className="flex items-center justify-between px-3 py-3 text-[11px] text-muted">
            <span>{res.source === 'jmdict' ? 'Source: JMdict/KANJIDIC2 © EDRDG, CC BY-SA 4.0' : res.source === 'jisho' ? 'Source: jisho.org (JMdict data)' : ''}</span>
            <Button size="sm" variant="ghost" onClick={() => run(res.base ?? res.query, null, 'jisho')}>
              <Globe size={12} /> Search Jisho
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

function AnalysisTab() {
  const region = useStore((s) => s.region)
  const settings = useStore((s) => s.settings)
  const text = region ? regionText(region) : null
  const { tokens, error } = useAnalysis(text)
  const [ai, setAi] = useState<AiExplanation | null>(null)
  const [aiErr, setAiErr] = useState<string | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  useEffect(() => (setAi(null), setAiErr(null)), [text])

  if (!region || !text) return <div className="p-4 text-xs leading-relaxed text-muted">Select a speech bubble (or click a sentence in a novel) to see its sentence breakdown.</div>
  const reading = tokens?.map((t) => (t.isWord ? t.reading : t.surface)).join('') ?? ''
  const words = tokens?.filter((t) => t.isWord) ?? []

  return (
    <div className="space-y-4 p-3">
      <section>
        <TokenLine text={text} tokens={tokens} large />
        <div className="jp selectable mt-1 text-sm text-muted">{reading}</div>
        {settings.showRomaji && <div className="selectable mt-1 text-xs text-muted">{toRomaji(reading)}</div>}
        {error && <div className="mt-2 text-xs text-danger">{error}</div>}
      </section>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="primary" onClick={() => useStore.setState({ dialog: { kind: 'saveSentence' } })}>
          <MessageSquarePlus size={13} /> Save sentence
        </Button>
        <Button size="sm" onClick={() => (useStore.getState().lookup ? useStore.setState({ dialog: { kind: 'saveWord' } }) : useStore.getState().toast('info', 'Click a word first.'))}>
          <BookmarkPlus size={13} /> Save word
        </Button>
        <Button size="sm" variant="ghost" onClick={async () => (await api('clipboard.write', text), useStore.getState().toast('ok', 'Copied'))}>
          <Copy size={13} /> Copy
        </Button>
        <Button size="sm" variant="ghost" onClick={() => useStore.setState({ dialog: { kind: 'saveSentence', data: { cropFirst: true } } })}>
          <Crop size={13} /> Capture context
        </Button>
        <Button size="sm" variant="ghost" onClick={() => useStore.setState({ dialog: { kind: 'ankiPreview' } })}>
          <Send size={13} /> Anki
        </Button>
      </div>
      <section>
        <h3 className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-muted">
          Vocabulary <Badge>dictionary + tokenizer</Badge>
        </h3>
        <div className="divide-y divide-line rounded-lg border border-line">
          {words.map((t, i) => (
            <button key={i} className="flex w-full gap-3 px-2.5 py-2 text-left hover:bg-hover" onClick={() => useStore.getState().lookUp(t.surface, t.base)}>
              <div className="jp w-24 shrink-0">
                <div className={cx('text-base', t.saved && 'text-accent')}>{t.surface}</div>
                {t.base !== t.surface && <div className="text-[11px] text-muted">→ {t.base}</div>}
              </div>
              <div className="min-w-0 text-xs">
                <div className="text-muted">
                  <span className="jp">{t.reading}</span> · {POS_EN[t.pos] ?? t.pos}
                  {t.conjugation.length > 0 && <span className="text-accent"> · {t.conjugation.join(', ')}</span>}
                </div>
                <div className="truncate text-fg">{t.gloss ?? '—'}</div>
              </div>
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3 className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-muted">
          Translation & grammar <Badge tone="warn">AI-generated</Badge>
        </h3>
        {settings.aiProvider === 'none' ? (
          <div className="rounded-lg border border-dashed border-line p-2.5 text-xs text-muted">
            No translation provider is configured, so no translation is shown. Add an AI provider (Anthropic API key or a local Ollama model) in{' '}
            <button className="text-accent hover:underline" onClick={() => useStore.getState().go('settings')}>
              Settings › AI
            </button>
            .
          </div>
        ) : ai ? (
          <div className="selectable space-y-2 rounded-lg border border-line bg-sunken p-2.5 text-[13px]">
            <div>
              <div className="text-[11px] text-muted">Natural</div>
              {ai.natural}
            </div>
            <div>
              <div className="text-[11px] text-muted">Literal</div>
              {ai.literal}
            </div>
            <div className="whitespace-pre-wrap">
              <div className="text-[11px] text-muted">Grammar notes</div>
              {ai.grammar}
            </div>
            <div className="text-[10px] text-muted">Generated by {ai.model}. AI output can be wrong — verify with the dictionary.</div>
          </div>
        ) : (
          <>
            <Button
              size="sm"
              disabled={aiBusy}
              onClick={async () => {
                setAiBusy(true)
                setAiErr(null)
                try {
                  setAi(await api('ai.explain', text, [], useStore.getState().ctx?.seriesTitle ?? useStore.getState().bookTitle ?? ''))
                } catch (e) {
                  setAiErr((e as Error).message)
                } finally {
                  setAiBusy(false)
                }
              }}
            >
              {aiBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Explain with AI
            </Button>
            {aiErr && <div className="mt-2 text-xs text-danger">{aiErr}</div>}
          </>
        )}
      </section>
    </div>
  )
}

function RecentVocab() {
  const [items, setItems] = useState<VocabEntry[]>([])
  const saved = useStore((s) => s.savedForms)
  useEffect(() => void api('vocab.list', { sort: 'date' }).then((v) => setItems(v.slice(0, 60))), [saved])
  if (!items.length) return <div className="p-4 text-xs text-muted">Saved words appear here.</div>
  return (
    <div className="divide-y divide-line">
      {items.map((v) => (
        <button key={v.id} className="flex w-full items-baseline gap-2 px-3 py-2 text-left hover:bg-hover" onClick={() => useStore.getState().lookUp(v.dictForm, v.dictForm)}>
          <span className="jp text-base">{v.dictForm}</span>
          <span className="jp text-xs text-muted">{v.reading}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted">{v.definitions}</span>
        </button>
      ))}
    </div>
  )
}

function RecentSentences() {
  const [items, setItems] = useState<SavedSentence[]>([])
  const dialog = useStore((s) => s.dialog)
  useEffect(() => void api('sentences.list', {}).then((v) => setItems(v.slice(0, 40))), [dialog])
  const ctx = useStore((s) => s.ctx)
  if (!items.length) return <div className="p-4 text-xs text-muted">Mined sentences appear here.</div>
  return (
    <div className="space-y-2 p-2">
      {items.map((s) => (
        <button
          key={s.id}
          className={cx('w-full rounded-lg border border-line p-2 text-left hover:bg-hover', ctx?.page.id === s.pageId && 'border-accent/50')}
          onClick={() => openSource(s.pageId, s.regionId)}
        >
          {s.image && <img src={mediaUrl(s.image)} alt="" className="mb-1.5 max-h-24 rounded object-cover" loading="lazy" />}
          <div className="jp text-sm">{s.text}</div>
          <div className="text-[11px] text-muted">
            {s.targetWord && <span className="jp">{s.targetWord} · </span>}p.{s.pageNumber}
          </div>
        </button>
      ))}
    </div>
  )
}
