import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, FolderOpen, KeyRound, Loader2, RotateCcw } from 'lucide-react'
import { api } from '../api'
import { attempt, keyCombo, useStore } from '../store'
import { Button, cx, Dialog, Field, Input, Kbd, Select } from '../ui'
import { DictInstaller, OcrInstaller } from '../components/SetupWizard'
import { DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, type Settings, type ShortcutAction } from '../../../shared/settings'
import type { SetupStatus, VocabBook } from '../../../shared/types'

type Section = 'appearance' | 'reading' | 'ocr' | 'dictionary' | 'ai' | 'anki' | 'shortcuts' | 'data' | 'updates'
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'reading', label: 'Reading' },
  { id: 'ocr', label: 'OCR' },
  { id: 'dictionary', label: 'Dictionary' },
  { id: 'ai', label: 'AI translation' },
  { id: 'anki', label: 'Anki & images' },
  { id: 'shortcuts', label: 'Keyboard shortcuts' },
  { id: 'data', label: 'Data & backup' },
  { id: 'updates', label: 'Updates' }
]

const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  nextPage: 'Next page',
  prevPage: 'Previous page',
  advance: 'Advance (next page / scroll)',
  toggleOcr: 'Toggle OCR overlay',
  focusDictionary: 'Focus dictionary',
  saveWord: 'Save word',
  saveSentence: 'Save sentence',
  ankiPreview: 'Anki card preview',
  captureContext: 'Capture context image',
  bookmark: 'Bookmark page',
  fullscreen: 'Fullscreen',
  selectRegion: 'Draw OCR region',
  focusMode: 'Distraction-free mode',
  dismiss: 'Close / deselect',
  search: 'Dictionary search',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomReset: 'Reset zoom'
}
const prettyKey = (c: string): string => c.replace(/Key([A-Z])/g, '$1').replace(/Digit(\d)/g, '$1').replace('Equal', '+').replace('Minus', '−').replace('Arrow', '')

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="text-[13px]">{label}</span>
        {hint && <span className="block text-[11px] text-muted">{hint}</span>}
      </span>
    </label>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-line bg-raised p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  )
}

function SecretField({ name, label, hint }: { name: 'aiKey' | 'ocrHttpAuth'; label: string; hint?: string }) {
  const [has, setHas] = useState(false)
  const [v, setV] = useState('')
  const refresh = (): Promise<void> => api('settings.hasSecret', name).then(setHas)
  useEffect(() => void refresh(), [])
  return (
    <Field label={label} hint={hint}>
      <div className="flex gap-1.5">
        <Input type="password" autoComplete="off" placeholder={has ? '•••••••• (stored securely)' : 'Not set'} value={v} onChange={(e) => setV(e.target.value)} />
        <Button
          size="sm"
          disabled={!v}
          onClick={async () => {
            await attempt(() => api('settings.setSecret', name, v), 'Saved to Windows secure storage')
            setV('')
            void refresh()
          }}
        >
          <KeyRound size={12} /> Save
        </Button>
        {has && (
          <Button size="sm" variant="ghost" onClick={async () => (await attempt(() => api('settings.setSecret', name, ''), 'Removed'), refresh())}>
            Clear
          </Button>
        )}
      </div>
    </Field>
  )
}

export function SettingsView() {
  const { settings: s, updateSettings: set } = useStore()
  const [section, setSection] = useState<Section>('appearance')
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const refreshStatus = (): Promise<void> => api('setup.status').then(setStatus)
  useEffect(() => void refreshStatus(), [])

  return (
    <div className="flex h-full">
      <nav className="w-48 shrink-0 space-y-0.5 border-r border-line p-2" aria-label="Settings sections">
        {SECTIONS.map((x) => (
          <button key={x.id} onClick={() => setSection(x.id)} className={cx('w-full rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-hover', section === x.id && 'bg-hover text-accent')}>
            {x.label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-3xl space-y-4 p-6">
          {section === 'appearance' && (
            <Card title="Appearance">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Theme">
                  <Select className="w-full" value={s.theme} onChange={(e) => set({ theme: e.target.value as Settings['theme'] })}>
                    <option value="dark">Dark</option>
                    <option value="oled">OLED black</option>
                    <option value="light">Light</option>
                  </Select>
                </Field>
                <Field label="Accent colour">
                  <div className="flex gap-2">
                    <input type="color" aria-label="Accent colour" value={s.accent} onChange={(e) => set({ accent: e.target.value })} className="h-8 w-12 rounded border border-line bg-transparent" />
                    <Button size="sm" variant="ghost" onClick={() => set({ accent: DEFAULT_SETTINGS.accent })}>
                      Default
                    </Button>
                  </div>
                </Field>
                <Field label="Japanese font" hint="CSS font list; the first installed font is used">
                  <Select className="w-full" value={s.japaneseFont} onChange={(e) => set({ japaneseFont: e.target.value })}>
                    <option value={DEFAULT_SETTINGS.japaneseFont}>Yu Gothic (default)</option>
                    <option value={'"BIZ UDGothic", "Yu Gothic UI", sans-serif'}>BIZ UDGothic</option>
                    <option value={'"Meiryo", "Yu Gothic UI", sans-serif'}>Meiryo</option>
                    <option value={'"Yu Mincho", "BIZ UDMincho", serif'}>Yu Mincho (serif)</option>
                    <option value={'"Noto Sans JP", "Yu Gothic UI", sans-serif'}>Noto Sans JP (if installed)</option>
                  </Select>
                </Field>
                <Field label={`Interface text size: ${s.uiFontSize}px`}>
                  <input type="range" min={12} max={18} value={s.uiFontSize} onChange={(e) => set({ uiFontSize: Number(e.target.value) })} className="w-full" />
                </Field>
              </div>
              <div className="jp rounded-md bg-sunken p-3 text-lg" style={{ fontFamily: s.japaneseFont }}>
                嘘喰い — 賭けに勝つのは誰だ。ひらがな・カタカナ・漢字
              </div>
            </Card>
          )}

          {section === 'reading' && (
            <Card title="Reading">
              <Field label="Import start folder" hint="Import folder and Import CBZ open here, e.g. the folder that holds your manga.">
                <div className="flex items-center gap-2">
                  <Button onClick={async () => {
                    const folder = await api('dialog.openFolder', 'Choose where imports should start', s.importFolder)
                    if (folder) set({ importFolder: folder })
                  }}>Choose folder…</Button>
                  {s.importFolder && <><span className="break-all text-xs text-muted">{s.importFolder}</span><Button variant="ghost" size="sm" onClick={() => set({ importFolder: '' })}>Clear</Button></>}
                </div>
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Reading direction">
                  <Select className="w-full" value={s.readingDirection} onChange={(e) => set({ readingDirection: e.target.value as Settings['readingDirection'] })}>
                    <option value="rtl">Right to left (Japanese)</option>
                    <option value="ltr">Left to right</option>
                  </Select>
                </Field>
                <Field label="Default page mode">
                  <Select className="w-full" value={s.readingMode} onChange={(e) => set({ readingMode: e.target.value as Settings['readingMode'] })}>
                    <option value="single">Single page</option>
                    <option value="double">Two-page spread</option>
                    <option value="vertical">Vertical scroll</option>
                  </Select>
                </Field>
                <Field label="Fit">
                  <Select className="w-full" value={s.fitMode} onChange={(e) => set({ fitMode: e.target.value as Settings['fitMode'] })}>
                    <option value="window">Fit window</option>
                    <option value="height">Fit height</option>
                    <option value="width">Fit width</option>
                  </Select>
                </Field>
                <Field label="Mouse wheel">
                  <Select className="w-full" value={s.wheelAction} onChange={(e) => set({ wheelAction: e.target.value as Settings['wheelAction'] })}>
                    <option value="zoom">Zoom</option>
                    <option value="page">Turn pages</option>
                  </Select>
                </Field>
              </div>
              <Toggle label="Show the first page alone in two-page mode" checked={s.doublePageCoverAlone} onChange={(v) => set({ doublePageCoverAlone: v })} />
              <Toggle
                label="Detect split double-page spreads"
                hint="Joins two pages whose artwork continues across the seam. Uncertain matches are only suggested; your own links and unlinks always win. Display only — files are never changed."
                checked={s.autoSpreads}
                onChange={(v) => set({ autoSpreads: v })}
              />
              <Toggle label="Show OCR text regions on hover" hint="Regions stay invisible until you point at them" checked={s.showOcrOverlay} onChange={(v) => set({ showOcrOverlay: v })} />
              <Toggle label="Underline words already in your vocabulary" checked={s.highlightSavedWords} onChange={(v) => set({ highlightSavedWords: v })} />
              <Toggle label="Hover dictionary" hint="Show a short meaning when the pointer rests on a word" checked={s.hoverDictionary} onChange={(v) => set({ hoverDictionary: v })} />
              <Toggle label="Show romaji" hint="Off by default — reading kana builds the habit faster" checked={s.showRomaji} onChange={(v) => set({ showRomaji: v })} />
              <Toggle label="Spoiler-free AI explanations" hint="Tell the AI to explain only the selected line, without discussing plot" checked={s.spoilerFree} onChange={(v) => set({ spoilerFree: v })} />
            </Card>
          )}

          {section === 'ocr' && <OcrSettings status={status} refresh={refreshStatus} />}

          {section === 'dictionary' && (
            <Card title="Dictionary">
              <Field label="Lookup source">
                <Select className="w-full" value={s.dictProvider} onChange={(e) => set({ dictProvider: e.target.value as Settings['dictProvider'] })}>
                  <option value="offline-then-jisho">Offline JMdict, then jisho.org if nothing found</option>
                  <option value="offline">Offline JMdict only</option>
                  <option value="jisho">jisho.org only (online)</option>
                </Select>
              </Field>
              <DictInstaller status={status} onDone={refreshStatus} />
              <p className="text-[11px] text-muted">
                Offline data: JMdict and KANJIDIC2 by the Electronic Dictionary Research and Development Group (EDRDG), used under CC BY-SA 4.0, packaged by jmdict-simplified. Online lookups use jisho.org's public API, cached for 14 days and rate-limited.
                Word splitting uses kuromoji with IPADIC.
              </p>
            </Card>
          )}

          {section === 'ai' && (
            <Card title="AI translation & grammar (optional)">
              <p className="text-[12px] text-muted">
                Off by default. When enabled, only the selected line of text (never page images) is sent to the provider you choose. AI output is always labelled “AI-generated” and kept apart from dictionary data.
              </p>
              <Field label="Provider">
                <Select className="w-full" value={s.aiProvider} onChange={(e) => set({ aiProvider: e.target.value as Settings['aiProvider'] })}>
                  <option value="none">None</option>
                  <option value="anthropic">Anthropic Claude (API key)</option>
                  <option value="openai-compatible">Local / OpenAI-compatible server (Ollama, LM Studio…)</option>
                </Select>
              </Field>
              {s.aiProvider === 'openai-compatible' && (
                <Field label="Server URL" hint="Ollama: http://localhost:11434/v1">
                  <Input value={s.aiBaseUrl} onChange={(e) => set({ aiBaseUrl: e.target.value })} />
                </Field>
              )}
              {s.aiProvider !== 'none' && (
                <>
                  <Field label="Model" hint={s.aiProvider === 'anthropic' ? 'Empty = claude-opus-5-5' : 'For Ollama, the model name from `ollama list`, e.g. qwen2.5:7b'}>
                    <Input value={s.aiModel} onChange={(e) => set({ aiModel: e.target.value })} />
                    {s.aiProvider === 'openai-compatible' && <ServerModels key={s.aiBaseUrl} />}
                  </Field>
                  <SecretField
                    name="aiKey"
                    label="API key"
                    hint={s.aiProvider === 'anthropic' ? 'From console.anthropic.com. Stored encrypted with Windows secure storage. If empty, ANTHROPIC_API_KEY or `ant auth login` credentials are used.' : 'Usually not needed for local servers.'}
                  />
                  {s.aiProvider === 'anthropic' && (
                    <p className="text-[11px] text-muted">
                      Refusal fallbacks are enabled: if Claude declines a line, the API retries it on a fallback model within the same request (you are billed for what runs). Requests use medium effort.
                    </p>
                  )}
                </>
              )}
            </Card>
          )}

          {section === 'anki' && <AnkiImageSettings />}
          {section === 'shortcuts' && <ShortcutSettings />}
          {section === 'data' && <DataSettings />}
          {section === 'updates' && <UpdateSettings />}
        </div>
      </div>
    </div>
  )
}

function OcrSettings({ status, refresh }: { status: SetupStatus | null; refresh: () => Promise<void> }) {
  const { settings: s, updateSettings: set, ocr } = useStore()
  const h = s.ocrHttp
  const setH = (p: Partial<typeof h>): Promise<void> => set({ ocrHttp: { ...h, ...p } })
  const consented = !!h.url && h.consentedUrl === h.url
  return (
    <>
      <Card title="Text recognition">
        <Field label="OCR engine">
          <Select className="w-full" value={s.ocrProvider} onChange={(e) => set({ ocrProvider: e.target.value as Settings['ocrProvider'] })}>
            <option value="local">Local: comic-text-detector + manga-ocr (on this PC)</option>
            <option value="http">Custom HTTP endpoint (sends page images to a server you configure)</option>
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Pages to OCR ahead while reading">
            <Input type="number" min={0} max={20} value={s.ocrPrefetch} onChange={(e) => set({ ocrPrefetch: Math.max(0, Math.min(20, Number(e.target.value) || 0)) })} />
          </Field>
          <div className="pt-5">
            <Toggle label="OCR pages automatically when opened" checked={s.ocrAutoOnOpen} onChange={(v) => set({ ocrAutoOnOpen: v })} />
          </div>
        </div>
        <p className="text-[11px] text-muted">Results are cached per image; unchanged pages are never processed twice.</p>
      </Card>
      {s.ocrProvider === 'local' && (
        <Card title="Local OCR models">
          <div className="text-[12px] text-muted">
            Worker: <span className="text-fg">{ocr?.workerStatus ?? 'unknown'}</span>
            {ocr?.device && ` on ${ocr.device}`}
            {ocr?.workerError && <div className="mt-1 text-danger">{ocr.workerError}</div>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Device">
              <Select className="w-full" value={s.ocrDevice} onChange={(e) => set({ ocrDevice: e.target.value as Settings['ocrDevice'] })}>
                <option value="auto">Automatic (GPU if available)</option>
                <option value="cuda">NVIDIA GPU (CUDA)</option>
                <option value="cpu">CPU</option>
              </Select>
            </Field>
            <Field label="Python environment folder" hint={s.ocrEnvPath ? undefined : `Default: ${status?.ocrEnvPath ?? ''}`}>
              <div className="flex gap-1.5">
                <Input value={s.ocrEnvPath} placeholder="Default" onChange={(e) => set({ ocrEnvPath: e.target.value })} />
                <Button
                  size="sm"
                  onClick={async () => {
                    const p = await api('dialog.openFolder', 'Choose the OCR environment folder')
                    if (p) await set({ ocrEnvPath: p })
                    void refresh()
                  }}
                >
                  <FolderOpen size={12} />
                </Button>
              </div>
            </Field>
          </div>
          <Button size="sm" onClick={() => attempt(() => api('ocr.restartWorker'), 'OCR worker restarted')}>
            <RotateCcw size={12} /> Restart worker (apply device change)
          </Button>
          <OcrInstaller status={status} onDone={refresh} />
        </Card>
      )}
      {s.ocrProvider === 'http' && (
        <Card title="Custom OCR endpoint">
          <div className="flex gap-2 rounded-md border border-warn/40 bg-warn/10 p-2.5 text-[12px]">
            <AlertTriangle size={15} className="shrink-0 text-warn" />
            <span>Page images will be uploaded to this URL. Only use a server you trust. Nothing is sent until you tick the consent box below for this exact URL.</span>
          </div>
          <Field label="Endpoint URL">
            <Input placeholder="https://ocr.example.com/v1/page" value={h.url} onChange={(e) => setH({ url: e.target.value.trim() })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Send image as">
              <Select className="w-full" value={h.sendAs} onChange={(e) => setH({ sendAs: e.target.value as typeof h.sendAs })}>
                <option value="base64-json">JSON {'{ image: base64, mime }'}</option>
                <option value="multipart">multipart/form-data (field “image”)</option>
              </Select>
            </Field>
            <Field label="Timeout (ms)">
              <Input type="number" min={1000} value={h.timeoutMs} onChange={(e) => setH({ timeoutMs: Number(e.target.value) || 60000 })} />
            </Field>
          </div>
          <Field label="Extra headers (JSON object)">
            <Input className="font-mono text-xs" value={h.headers} onChange={(e) => setH({ headers: e.target.value })} />
          </Field>
          <SecretField name="ocrHttpAuth" label="Authorization header value" hint="Sent as the Authorization header, e.g. “Bearer …”. Stored encrypted." />
          <div className="text-xs font-medium text-muted">Response mapping (dot paths into the JSON response)</div>
          <div className="grid gap-2 sm:grid-cols-3">
            {(['regionsPath', 'textPath', 'boxPath', 'verticalPath', 'confidencePath', 'orderPath'] as const).map((k) => (
              <Field key={k} label={k.replace('Path', '')}>
                <Input className="font-mono text-xs" value={h[k]} onChange={(e) => setH({ [k]: e.target.value })} />
              </Field>
            ))}
          </div>
          <p className="text-[11px] text-muted">Boxes may be [x1, y1, x2, y2] in pixels or 0–1 fractions; both are detected.</p>
          <Toggle label="Asynchronous: wait for a webhook callback" hint={`The request includes callback_url http://${h.webhookHost}:${h.webhookPort}/ocr-callback/<id>; the server must POST the result there.`} checked={h.webhook} onChange={(v) => setH({ webhook: v })} />
          {h.webhook && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Listen address" hint="127.0.0.1 keeps it private to this PC">
                <Input value={h.webhookHost} onChange={(e) => setH({ webhookHost: e.target.value })} />
              </Field>
              <Field label="Port">
                <Input type="number" value={h.webhookPort} onChange={(e) => setH({ webhookPort: Number(e.target.value) || 47321 })} />
              </Field>
            </div>
          )}
          <label className={cx('flex items-start gap-2 rounded-md border p-2.5 text-[13px]', consented ? 'border-ok/50' : 'border-line')}>
            <input type="checkbox" className="mt-0.5" disabled={!h.url} checked={consented} onChange={(e) => (e.target.checked ? api('ocr.consent', h.url).then(() => useStore.getState().loadSettings()) : setH({ consentedUrl: '' }))} />
            <span>I agree to send my manga page images to {h.url ? <code className="break-all">{h.url}</code> : 'this endpoint'}.</span>
          </label>
        </Card>
      )}
    </>
  )
}

function AnkiImageSettings() {
  const { settings: s, updateSettings: set, go } = useStore()
  const [books, setBooks] = useState<VocabBook[]>([])
  useEffect(() => void api('vocab.books').then(setBooks), [])
  return (
    <Card title="Anki & context images">
      <p className="text-[12px] text-muted">
        Deck, note type, field mapping and card templates are on the{' '}
        <button className="text-accent hover:underline" onClick={() => go('anki')}>
          Anki Export
        </button>{' '}
        page.
      </p>
      <Field label="AnkiConnect address" hint="Must be on this computer (127.0.0.1 or localhost). Default port 8765.">
        <Input value={s.ankiUrl} onChange={(e) => set({ ankiUrl: e.target.value })} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Context image JPEG quality: ${s.contextImageQuality}`}>
          <input type="range" min={50} max={100} value={s.contextImageQuality} onChange={(e) => set({ contextImageQuality: Number(e.target.value) })} className="w-full" />
        </Field>
        <Field label="Maximum context image width (px)">
          <Input type="number" min={300} max={4000} value={s.contextImageMaxWidth} onChange={(e) => set({ contextImageMaxWidth: Math.max(300, Math.min(4000, Number(e.target.value) || 1200)) })} />
        </Field>
      </div>
      <Field label="Default vocabulary book for new words">
        <Select className="w-full" value={s.defaultBookId} onChange={(e) => set({ defaultBookId: Number(e.target.value) })}>
          <option value={0}>None (All words)</option>
          {books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
    </Card>
  )
}

function ShortcutSettings() {
  const { settings: s, updateSettings: set } = useStore()
  const [recording, setRecording] = useState<ShortcutAction | null>(null)
  const map = { ...DEFAULT_SHORTCUTS, ...s.shortcuts }
  useEffect(() => {
    if (!recording) return
    const h = (e: KeyboardEvent): void => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      void set({ shortcuts: { ...map, [recording]: keyCombo(e) } })
      setRecording(null)
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [recording])
  const clashes = (a: ShortcutAction): boolean => Object.entries(map).some(([k, v]) => k !== a && v === map[a])
  return (
    <Card title="Keyboard shortcuts">
      <p className="text-[12px] text-muted">Shortcuts are ignored while you type in a text field. Click a shortcut, then press the new key combination.</p>
      <div className="divide-y divide-line rounded-lg border border-line">
        {(Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]).map((a) => (
          <div key={a} className="flex items-center justify-between px-3 py-1.5 text-[13px]">
            <span>{SHORTCUT_LABELS[a]}</span>
            <span className="flex items-center gap-2">
              {clashes(a) && <span className="text-[11px] text-warn">conflict</span>}
              <button className={cx('rounded border px-2 py-0.5', recording === a ? 'border-accent text-accent' : 'border-line hover:bg-hover')} onClick={() => setRecording(recording === a ? null : a)}>
                {recording === a ? 'Press keys…' : <Kbd>{prettyKey(map[a])}</Kbd>}
              </button>
            </span>
          </div>
        ))}
      </div>
      <Button size="sm" variant="ghost" onClick={() => set({ shortcuts: DEFAULT_SHORTCUTS })}>
        Reset all to defaults
      </Button>
    </Card>
  )
}

function ServerModels() {
  const { settings, updateSettings } = useStore()
  const [models, setModels] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  return <div className="mt-2 space-y-2">
    <Button size="sm" disabled={busy} onClick={async () => {
      setBusy(true)
      setModels((await attempt(() => api('ai.models'))) ?? null)
      setBusy(false)
    }}>{busy ? 'Checking…' : 'List server models'}</Button>
    {models && (models.length ? (
      <Select aria-label="Available models" value={models.includes(settings.aiModel) ? settings.aiModel : ''} onChange={(e) => updateSettings({ aiModel: e.target.value })}>
        <option value="" disabled>Choose an available model…</option>
        {models.map((id) => <option key={id} value={id}>{id}</option>)}
      </Select>
    ) : <p className="text-xs text-muted">The server reports no models. Install or load a model on the server, then check again.</p>)}
  </div>
}

function UpdateSettings() {
  const { settings, updateSettings } = useStore()
  const [info, setInfo] = useState<{ version: string; supported: boolean } | null>(null)
  const [release, setRelease] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void attempt(() => api('updates.info')).then((result) => setInfo(result ?? null)) }, [])
  return <Card title="App updates">
    {info && <p>Installed version {info.version}</p>}
    {info?.supported === false ? <p className="text-sm text-muted">Use the Windows installer edition for in-app updates.</p> : <>
      <p className="text-sm text-muted">{settings.updateFolder ? 'Updates come from the release folder below.' : 'Updates come from JunkoManga’s GitHub Releases.'}</p>
      <Field label="Release folder (optional)" hint="Only if you build releases yourself or share them through a folder. Leave empty to use GitHub.">
        <div className="flex items-center gap-2">
          <Button disabled={busy} onClick={async () => {
            const folder = await api('dialog.openFolder', 'Choose your JunkoManga release folder')
            if (folder) {
              await updateSettings({ updateFolder: folder })
              setRelease(null)
              setChecked(false)
            }
          }}>Choose folder…</Button>
          {settings.updateFolder && <><span className="break-all text-xs text-muted">{settings.updateFolder}</span><Button variant="ghost" size="sm" disabled={busy} onClick={async () => {
            await updateSettings({ updateFolder: '' })
            setRelease(null)
            setChecked(false)
          }}>Use GitHub</Button></>}
        </div>
      </Field>
      <Button disabled={busy || !info} onClick={async () => {
        setBusy(true)
        setRelease(null)
        const version = await attempt(() => api('updates.check'))
        setRelease(version ?? null)
        setChecked(version !== undefined)
        setBusy(false)
      }}>Check for updates</Button>
      {checked && !release && <p role="status" className="text-sm">You have the latest version.</p>}
      {release && <div className="flex items-center gap-3">
        <span>Version {release} is available.</span>
        <Button variant="primary" disabled={busy} onClick={async () => {
          setBusy(true)
          await attempt(() => api('updates.install', release))
          setBusy(false)
        }}>{busy ? 'Preparing update…' : 'Update and restart'}</Button>
      </div>}
    </>}
  </Card>
}

function DataSettings() {
  const toast = useStore((s) => s.toast)
  const [paths, setPaths] = useState<{ dataDir: string; ocrEnv: string; cacheBytes: number } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [restoreFile, setRestoreFile] = useState<string | null>(null)
  const load = (): Promise<void> => api('settings.paths').then(setPaths)
  useEffect(() => void load(), [])
  return (
    <>
      <Card title="Backup & restore">
        <p className="text-[12px] text-muted">A backup is one .zip with your library records, reading progress, vocabulary, sentences, settings and context images. Manga image files are not included — they stay where they are.</p>
        <div className="flex gap-2">
          <Button
            disabled={!!busy}
            onClick={async () => {
              const f = await api('dialog.saveFile', `junkomanga-backup-${new Date().toISOString().slice(0, 10)}.zip`, [{ name: 'Backup', extensions: ['zip'] }])
              if (!f) return
              setBusy('backup')
              await attempt(() => api('backup.create', f), `Backup written to ${f}`)
              setBusy(null)
            }}
          >
            {busy === 'backup' && <Loader2 size={13} className="animate-spin" />} Create backup…
          </Button>
          <Button disabled={!!busy} onClick={async () => setRestoreFile(await api('dialog.openFile', [{ name: 'Backup', extensions: ['zip'] }]))}>
            Restore from backup…
          </Button>
        </div>
      </Card>
      <Card title="Storage">
        {paths && (
          <div className="space-y-1.5 text-[12px]">
            <div>
              App data: <code className="break-all">{paths.dataDir}</code>{' '}
              <button className="text-accent hover:underline" onClick={() => api('shell.showItem', paths.dataDir)}>
                Show
              </button>
            </div>
            <div>
              OCR environment: <code className="break-all">{paths.ocrEnv}</code>
            </div>
            <div>Thumbnail & temp cache: {(paths.cacheBytes / 1e6).toFixed(1)} MB</div>
          </div>
        )}
        <Button size="sm" onClick={async () => (await attempt(() => api('settings.clearCache'), 'Cache cleared'), load())}>
          Clear cache
        </Button>
      </Card>
      <Card title="About">
        <p className="text-[12px] text-muted">
          See Updates for the installed version. This build is not code-signed, so Windows SmartScreen may warn on first launch. Third-party notices are in the app’s resources/licenses folder.
        </p>
      </Card>
      {restoreFile && (
        <Dialog
          open
          onClose={() => setRestoreFile(null)}
          title="Restore backup?"
          footer={
            <>
              <Button variant="ghost" onClick={() => setRestoreFile(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  const f = restoreFile
                  setRestoreFile(null)
                  setBusy('restore')
                  try {
                    await api('backup.restore', f)
                    toast('ok', 'Backup restored. Reloading…')
                    setTimeout(() => location.reload(), 800)
                  } catch (e) {
                    toast('error', `Restore failed, your current data was kept: ${(e as Error).message}`)
                  } finally {
                    setBusy(null)
                  }
                }}
              >
                Replace current data
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            This replaces the current library records, vocabulary, sentences and settings with the backup in <code className="break-all">{restoreFile}</code>. The current database is kept as junkomanga.db.before-restore in the app data folder; context images from the backup are added alongside existing ones.
          </p>
        </Dialog>
      )}
    </>
  )
}
