import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, RefreshCw, Send, XCircle } from 'lucide-react'
import { api } from '../api'
import { attempt, useStore } from '../store'
import { Badge, Button, Field, Input, Select, Tabs, Textarea } from '../ui'
import { exportItems } from './Vocab'
import { NOTE_FIELDS } from '../../../shared/settings'
import type { SavedSentence, VocabEntry } from '../../../shared/types'

type Status = Awaited<ReturnType<typeof import('../../../main/anki').ankiStatus>>
const DEFAULT_MODEL = 'JunkoManga Sentence Mining'

export function AnkiView() {
  const { settings, updateSettings } = useStore()
  const [status, setStatus] = useState<Status | null>(null)
  const [checking, setChecking] = useState(false)
  const [fields, setFields] = useState<string[]>([])
  const [sentences, setSentences] = useState<SavedSentence[]>([])
  const [vocab, setVocab] = useState<VocabEntry[]>([])
  const [tab, setTab] = useState<'sentences' | 'vocab'>('sentences')
  const [showAll, setShowAll] = useState(false)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [tpl, setTpl] = useState({ front: '', back: '', css: '' })

  const check = async (): Promise<void> => {
    setChecking(true)
    setStatus(await api('anki.status'))
    setChecking(false)
  }
  const loadItems = (): void => {
    void api('sentences.list', {}).then(setSentences)
    void api('vocab.list', {}).then(setVocab)
  }
  useEffect(() => {
    void check()
    loadItems()
  }, [])
  useEffect(() => {
    if (status?.ok && settings.ankiNoteType !== DEFAULT_MODEL && status.models?.includes(settings.ankiNoteType)) api('anki.modelFields', settings.ankiNoteType).then(setFields, () => setFields([]))
    else setFields([])
  }, [status, settings.ankiNoteType])
  useEffect(() => {
    void api('settings.defaultTemplates', settings.ankiImagePlacement).then((d) => setTpl({ front: settings.ankiFront || d.front, back: settings.ankiBack || d.back, css: settings.ankiCss || d.css }))
  }, [settings.ankiImagePlacement, settings.ankiFront, settings.ankiBack, settings.ankiCss])
  useEffect(() => setSel(new Set()), [tab, showAll])

  const list = (tab === 'sentences' ? sentences : vocab).filter((x) => showAll || x.ankiNoteId == null)
  const label = (x: SavedSentence | VocabEntry): string => ('text' in x ? x.text : `${x.dictForm} 【${x.reading}】`)
  const ids = sel.size ? [...sel] : list.map((x) => x.id)
  const kind = tab === 'sentences' ? 'sentence' : 'vocab'

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <section className="rounded-xl border border-line bg-raised p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              {status?.ok ? <CheckCircle2 size={16} className="text-ok" /> : <XCircle size={16} className="text-danger" />}
              AnkiConnect {status?.ok ? `connected (API v${status.version})` : 'not connected'}
            </h2>
            <Button size="sm" onClick={check} disabled={checking}>
              {checking ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Test connection
            </Button>
          </div>
          {status && !status.ok && (
            <div className="mt-3 space-y-2 text-[13px]">
              <div className="text-danger">{status.error}</div>
              <ol className="list-decimal space-y-1 pl-5 text-muted">
                <li>Install Anki from ankiweb.net and open it.</li>
                <li>
                  In Anki: Tools › Add-ons › Get Add-ons…, enter code <code className="rounded bg-sunken px-1">2055492159</code> (AnkiConnect), then restart Anki.
                </li>
                <li>Keep Anki open while exporting. JunkoManga only talks to it on this computer ({settings.ankiUrl}).</li>
                <li>No Anki? Use “.apkg” export below — the file imports into Anki on any device later.</li>
              </ol>
              <Button size="sm" variant="ghost" onClick={() => api('shell.openExternal', 'https://ankiweb.net/shared/info/2055492159')}>
                Open AnkiConnect page
              </Button>
            </div>
          )}
        </section>

        <section className="grid gap-4 rounded-xl border border-line bg-raised p-4 md:grid-cols-2">
          <h2 className="text-sm font-semibold md:col-span-2">Export settings</h2>
          <Field label="Deck" hint="Created automatically if it doesn't exist">
            <Input list="anki-decks" value={settings.ankiDeck} onChange={(e) => updateSettings({ ankiDeck: e.target.value })} />
            <datalist id="anki-decks">{status?.decks?.map((d) => <option key={d} value={d} />)}</datalist>
          </Field>
          <Field label="Note type" hint={settings.ankiNoteType === DEFAULT_MODEL ? 'Created in Anki on first export' : 'Map the fields below'}>
            <Select className="w-full" value={settings.ankiNoteType} onChange={(e) => updateSettings({ ankiNoteType: e.target.value })}>
              <option value={DEFAULT_MODEL}>{DEFAULT_MODEL}</option>
              {status?.models
                ?.filter((m) => m !== DEFAULT_MODEL)
                .map((m) => (
                  <option key={m}>{m}</option>
                ))}
            </Select>
          </Field>
          <Field label="Tags" hint="Space separated; each item's own tags are added too">
            <Input value={settings.ankiTags} onChange={(e) => updateSettings({ ankiTags: e.target.value })} />
          </Field>
          <Field label="Context image on">
            <Select className="w-full" value={settings.ankiImagePlacement} onChange={(e) => updateSettings({ ankiImagePlacement: e.target.value as 'front' | 'back' | 'both' })}>
              <option value="both">Front and back</option>
              <option value="front">Front only</option>
              <option value="back">Back only</option>
            </Select>
          </Field>
          {settings.ankiNoteType !== DEFAULT_MODEL && (
            <div className="space-y-2 md:col-span-2">
              <div className="text-xs font-medium text-muted">Field mapping (JunkoManga field → your note type's field)</div>
              <div className="grid gap-2 sm:grid-cols-3">
                {NOTE_FIELDS.map((f) => (
                  <label key={f} className="flex items-center gap-2 text-xs">
                    <span className="w-24 shrink-0 text-muted">{f}</span>
                    <Select className="min-w-0 flex-1" value={settings.ankiFieldMap[f] ?? ''} onChange={(e) => updateSettings({ ankiFieldMap: { ...settings.ankiFieldMap, [f]: e.target.value } })}>
                      <option value="">— skip —</option>
                      {fields.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </Select>
                  </label>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="space-y-3 rounded-xl border border-line bg-raised p-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold">Export</h2>
            <div className="w-56">
              <Tabs
                value={tab}
                onChange={setTab}
                items={[
                  { id: 'sentences', label: `Sentences (${sentences.filter((s) => s.ankiNoteId == null).length} new)` },
                  { id: 'vocab', label: `Words (${vocab.filter((s) => s.ankiNoteId == null).length} new)` }
                ]}
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Include already exported
            </label>
            <div className="ml-auto flex gap-1">
              <Button size="sm" variant="primary" disabled={!list.length || !status?.ok} onClick={async () => (await exportItems(kind, ids, 'anki'), loadItems())}>
                <Send size={12} /> Send {sel.size || list.length} to Anki
              </Button>
              <Button size="sm" disabled={!list.length} onClick={async () => (await exportItems(kind, ids, 'apkg'), loadItems())}>
                Save {sel.size || list.length} as .apkg
              </Button>
            </div>
          </div>
          <div className="max-h-80 divide-y divide-line overflow-auto rounded-lg border border-line">
            {!list.length && <div className="p-4 text-center text-xs text-muted">Nothing waiting to export.</div>}
            {list.map((x) => (
              <label key={x.id} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-hover">
                <input
                  type="checkbox"
                  checked={sel.has(x.id)}
                  onChange={() => {
                    const n = new Set(sel)
                    if (n.has(x.id)) n.delete(x.id)
                    else n.add(x.id)
                    setSel(n)
                  }}
                />
                <span className="jp min-w-0 flex-1 truncate">{label(x)}</span>
                {x.ankiNoteId != null && <Badge tone="ok">in Anki</Badge>}
                <button
                  className="text-xs text-accent hover:underline"
                  onClick={(e) => {
                    e.preventDefault()
                    useStore.setState({ dialog: { kind: 'ankiPreview', data: { item: { kind, id: x.id } } } })
                  }}
                >
                  Preview
                </button>
              </label>
            ))}
          </div>
          <p className="text-[11px] text-muted">
            Items already sent are updated in place (matched by their Anki note id). Anki's own duplicate check is respected; duplicates are reported, not overwritten.
          </p>
        </section>

        <section className="space-y-3 rounded-xl border border-line bg-raised p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Card template ({DEFAULT_MODEL})</h2>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => updateSettings({ ankiFront: '', ankiBack: '', ankiCss: '' })}>
                Reset to default
              </Button>
              <Button size="sm" onClick={() => updateSettings({ ankiFront: tpl.front, ankiBack: tpl.back, ankiCss: tpl.css })}>
                Save template
              </Button>
              <Button size="sm" variant="primary" disabled={!status?.ok || settings.ankiNoteType !== DEFAULT_MODEL} onClick={() => attempt(() => api('anki.pushTemplates'), 'Note type updated in Anki')}>
                Push to Anki
              </Button>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {(['front', 'back', 'css'] as const).map((k) => (
              <Field key={k} label={k === 'css' ? 'Styling (CSS)' : `${k[0].toUpperCase()}${k.slice(1)} template`}>
                <Textarea rows={14} className="font-mono text-[11px]" spellCheck={false} value={tpl[k]} onChange={(e) => setTpl({ ...tpl, [k]: e.target.value })} />
              </Field>
            ))}
          </div>
          <p className="text-[11px] text-muted">
            Fields: {NOTE_FIELDS.map((f) => `{{${f}}}`).join(' ')}. Templates apply to new exports and .apkg files; use “Push to Anki” to update the note type already in Anki.
          </p>
        </section>
      </div>
    </div>
  )
}
