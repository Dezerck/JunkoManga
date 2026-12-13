// Settings › Appearance: theme and accent, library and sidebar layout, library backgrounds, motion, and a live preview.
import { useEffect, useState, type ReactNode } from 'react'
import { ImagePlus, RotateCcw } from 'lucide-react'
import { api, mediaUrl, thumbUrl } from '../api'
import { attempt, useStore } from '../store'
import { Button, cx, Field, Select } from '../ui'
import { BackgroundLayer, sectionBackground } from './Backdrop'
import { gridStyle } from '../views/Library'
import { APPEARANCE_KEYS, BG_DEFAULT, COVERS_DEFAULT, DEFAULT_SETTINGS, THEMES, type Background, type CoverStyle, type Settings, type Theme } from '../../../shared/settings'

const ACCENTS = ['#8b7cf6', '#b4a7f5', '#3b82f6', '#14b8a6', '#22c55e', '#f59e0b', '#ef4444', '#ec4899']
const IMAGE_FILTERS = [{ name: 'Images (GIF, PNG, JPEG, WebP)', extensions: ['gif', 'png', 'jpg', 'jpeg', 'webp'] }]
type Slot = keyof Settings['backgrounds']

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-3 rounded-xl border border-line bg-raised p-4">
    <h3 className="text-sm font-semibold">{title}</h3>
    {children}
  </section>
)

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-line bg-sunken p-0.5">
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={value === v} onClick={() => onChange(v)} className={cx('rounded-md px-3 py-1 text-[13px] transition-colors', value === v ? 'bg-accent/20 text-fg' : 'text-muted hover:text-fg')}>
          {text}
        </button>
      ))}
    </div>
  )
}

const Slider = ({ label, value, min, max, unit = '', onChange }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void }) => (
  <Field label={`${label}: ${value}${unit}`}>
    <input type="range" aria-label={label} min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full" />
  </Field>
)

/** Removes a copied background file once no slot uses it. */
function dropFile(file: string, bgs: Settings['backgrounds']): void {
  if (file && !Object.values(bgs).some((b) => b.file === file)) void api('appearance.removeBackground', file)
}

export function AppearanceSettings() {
  const { settings: s, updateSettings: set } = useStore()
  const covers = (k: 'mangaCovers' | 'novelCovers', patch: Partial<CoverStyle>): void => void set({ [k]: { ...s[k], ...patch } })
  const setBg = (slot: Slot, b: Background): void => {
    const bgs = { ...useStore.getState().settings.backgrounds, [slot]: b }
    const old = useStore.getState().settings.backgrounds[slot].file
    void set({ backgrounds: bgs }).then(() => old !== b.file && dropFile(old, bgs))
  }
  const resetAll = async (): Promise<void> => {
    const patch = Object.fromEntries(APPEARANCE_KEYS.map((k) => [k, structuredClone(DEFAULT_SETTINGS[k])])) as Partial<Settings>
    const old = Object.values(s.backgrounds).map((b) => b.file)
    await set(patch)
    old.forEach((f) => dropFile(f, BG_DEFAULT_ALL))
  }

  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-10 -mx-1 bg-surface px-1 pb-1">
        <Preview />
      </div>

      <Section title="Theme">
        <div role="group" aria-label="Theme" className="flex flex-wrap gap-2">
          {(Object.keys(THEMES) as Theme[]).map((t) => (
            <button key={t} data-theme={t} aria-pressed={s.theme === t} onClick={() => void set({ theme: t })} className={cx('flex items-center gap-2 rounded-lg border bg-surface px-3 py-2 text-[13px] text-fg', s.theme === t ? 'border-accent ring-1 ring-accent' : 'border-line')}>
              <span className="h-4 w-4 rounded-full border border-line" style={{ background: THEMES[t].bg }} />
              {THEMES[t].label}
            </button>
          ))}
        </div>
        <Field label="Accent colour" hint="Buttons, selected items and highlights">
          <div className="flex flex-wrap items-center gap-1.5">
            {ACCENTS.map((c) => (
              <button key={c} aria-label={`Accent ${c}`} aria-pressed={s.accent === c} onClick={() => void set({ accent: c })} className={cx('h-7 w-7 rounded-full border-2', s.accent === c ? 'border-fg' : 'border-transparent')} style={{ background: c }} />
            ))}
            <input type="color" aria-label="Custom accent colour" value={s.accent} onChange={(e) => void set({ accent: e.target.value })} className="h-7 w-10 rounded border border-line bg-transparent" />
          </div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Japanese font" hint="CSS font list; the first installed font is used">
            <Select className="w-full" value={s.japaneseFont} onChange={(e) => void set({ japaneseFont: e.target.value })}>
              <option value={DEFAULT_SETTINGS.japaneseFont}>Yu Gothic (default)</option>
              <option value={'"BIZ UDGothic", "Yu Gothic UI", sans-serif'}>BIZ UDGothic</option>
              <option value={'"Meiryo", "Yu Gothic UI", sans-serif'}>Meiryo</option>
              <option value={'"Yu Mincho", "BIZ UDMincho", serif'}>Yu Mincho (serif)</option>
              <option value={'"Noto Sans JP", "Yu Gothic UI", sans-serif'}>Noto Sans JP (if installed)</option>
            </Select>
          </Field>
          <Slider label="Interface text size" unit="px" value={s.uiFontSize} min={12} max={18} onChange={(v) => void set({ uiFontSize: v })} />
        </div>
        <Button variant="ghost" size="sm" onClick={() => confirm('Reset every appearance setting (theme, accent, fonts, layout, backgrounds and motion) to its default?') && void resetAll()}>
          <RotateCcw size={13} /> Reset appearance
        </Button>
      </Section>

      <Section title="Library and sidebar">
        {(
          [
            ['mangaCovers', 'Manga'],
            ['novelCovers', 'Novels']
          ] as const
        ).map(([k, label]) => (
          <div key={k} className="grid items-end gap-3 sm:grid-cols-4">
            <Field label={`${label} layout`}>
              <Select aria-label={`${label} layout`} className="w-full" value={s[k].layout} onChange={(e) => covers(k, { layout: e.target.value as CoverStyle['layout'] })}>
                <option value="detailed">Detailed</option>
                <option value="wall">Cover wall</option>
              </Select>
            </Field>
            <Slider label={`${label} cover size`} unit="px" value={s[k].size} min={100} max={260} onChange={(v) => covers(k, { size: v })} />
            <Slider label={`${label} spacing`} unit="px" value={s[k].gap} min={4} max={48} onChange={(v) => covers(k, { gap: v })} />
            <Button size="sm" variant="ghost" onClick={() => void set({ [k]: COVERS_DEFAULT })}>
              <RotateCcw size={13} /> Reset
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-4 pt-1">
          <Segmented
            label="Sidebar"
            value={s.sidebarMode}
            options={[
              ['full', 'Full'],
              ['compact', 'Compact'],
              ['icons', 'Icons only']
            ]}
            onChange={(v) => void set({ sidebarMode: v })}
          />
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={s.libraryExpanded} onChange={(e) => void set({ libraryExpanded: e.target.checked })} /> Keep Library › Manga / Novels expanded
          </label>
        </div>
      </Section>

      <Section title="Library backgrounds">
        <p className="text-xs text-muted">Shown behind the library only. The image is copied into JunkoManga's data, so moving or deleting the original is fine. GIFs pause when the window is hidden and show a still frame with reduced motion.</p>
        <BgSlot slot="library" label="Library (default)" empty="None" setBg={setBg} />
        <BgSlot slot="manga" label="Manga" empty="Uses the Library background" setBg={setBg} />
        <BgSlot slot="novels" label="Novels" empty="Uses the Library background" setBg={setBg} />
      </Section>

      <Section title="Motion">
        <Segmented
          label="Motion"
          value={s.motion}
          options={[
            ['instant', 'Instant'],
            ['subtle', 'Subtle'],
            ['animated', 'Animated']
          ]}
          onChange={(v) => void set({ motion: v })}
        />
        <p className="text-xs text-muted">
          {s.motion === 'instant' ? 'Screens switch immediately.' : s.motion === 'subtle' ? 'A short fade and slide between screens.' : 'Covers and headings morph between screens, and cards rise in.'} When Windows is set to reduce animations, everything switches instantly.
        </p>
      </Section>
    </div>
  )
}

const BG_DEFAULT_ALL = { library: BG_DEFAULT, manga: BG_DEFAULT, novels: BG_DEFAULT }

function BgSlot({ slot, label, empty, setBg }: { slot: Slot; label: string; empty: string; setBg: (slot: Slot, b: Background) => void }) {
  const bg = useStore((s) => s.settings.backgrounds[slot])
  const choose = async (): Promise<void> => {
    const p = await api('dialog.openFile', IMAGE_FILTERS)
    if (!p) return
    const rel = await attempt(() => api('appearance.addBackground', p))
    if (rel) setBg(slot, { ...bg, file: rel })
  }
  return (
    <div className="rounded-lg border border-line p-3" data-bg-slot={slot}>
      <div className="flex items-center gap-3">
        <div className="h-12 w-20 shrink-0 overflow-hidden rounded border border-line bg-sunken">{bg.file && <img src={mediaUrl(bg.file)} alt="" className="h-full w-full object-cover" />}</div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">{label}</div>
          <div className="text-[11px] text-muted">{bg.file ? bg.file.split('.').pop()?.toUpperCase() + ' image' : empty}</div>
        </div>
        <Button size="sm" onClick={() => void choose()} aria-label={`Choose ${label} background`}>
          <ImagePlus size={13} /> Choose image…
        </Button>
        {bg.file && (
          <Button size="sm" variant="ghost" onClick={() => setBg(slot, BG_DEFAULT)} aria-label={`Reset ${label} background`}>
            <RotateCcw size={13} /> Reset
          </Button>
        )}
      </div>
      {bg.file && (
        <div className="mt-3 grid items-end gap-3 sm:grid-cols-3">
          <Slider label={`${label} dim`} unit="%" value={bg.dim} min={0} max={90} onChange={(v) => setBg(slot, { ...bg, dim: v })} />
          <Slider label={`${label} blur`} unit="px" value={bg.blur} min={0} max={30} onChange={(v) => setBg(slot, { ...bg, blur: v })} />
          <Field label="Image size">
            <Select aria-label={`${label} image size`} className="w-full" value={bg.fit} onChange={(e) => setBg(slot, { ...bg, fit: e.target.value as Background['fit'] })}>
              <option value="fill">Fill</option>
              <option value="fit">Fit</option>
              <option value="tile">Tile</option>
            </Select>
          </Field>
        </div>
      )}
    </div>
  )
}

type Item = { title: string; cover: string | null; info: string; progress: number }
const SAMPLE: Item[] = Array.from({ length: 8 }, (_, i) => ({ title: `サンプル ${i + 1}`, cover: null, info: `${i + 1} vol · ${i * 12}% read`, progress: i * 0.12 }))

/** A small, live version of the library sections and the novel reader, drawn with the current settings. */
function Preview() {
  const s = useStore((x) => x.settings)
  const [tab, setTab] = useState<'manga' | 'novels' | 'reader'>('manga')
  const [items, setItems] = useState<Record<'manga' | 'novels', Item[]>>({ manga: [], novels: [] })
  useEffect(() => {
    void api('library.series').then((all) =>
      setItems((i) => ({ ...i, manga: all.slice(0, 12).map((x) => ({ title: x.title, cover: x.customCover ? mediaUrl(x.customCover) : x.coverPageId ? thumbUrl(x.coverPageId) : null, info: `${x.volumeCount} vol · ${x.pageCount ? Math.round((x.pagesRead / x.pageCount) * 100) : 0}% read`, progress: x.pageCount ? x.pagesRead / x.pageCount : 0 })) }))
    )
    void api('novels.list').then((all) => setItems((i) => ({ ...i, novels: all.slice(0, 12).map((n) => ({ title: n.title, cover: n.cover ? mediaUrl(n.cover) : null, info: `${n.chapterCount} chapters`, progress: n.lastReadAt ? (n.chapterIdx + n.position) / n.chapterCount : 0 })) })))
  }, [])
  const tabs: [typeof tab, string][] = [
    ['manga', 'Manga library'],
    ['novels', 'Novels library'],
    ['reader', 'Novel reader']
  ]
  return (
    <div className="rounded-xl border border-line bg-raised p-3" data-appearance-preview={tab}>
      <div role="tablist" aria-label="Preview" className="mb-2 flex gap-1">
        {tabs.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('rounded-md px-2.5 py-1 text-xs', tab === t ? 'bg-accent/20 text-fg' : 'text-muted hover:text-fg')}>
            {label}
          </button>
        ))}
        <span className="ml-auto self-center text-[11px] text-muted">Live preview</span>
      </div>
      <div className="relative h-72 overflow-hidden rounded-lg border border-line bg-surface" role="tabpanel">
        {tab === 'reader' ? <ReaderPreview size={s.novelFontSize} /> : <LibraryPreview section={tab} items={items[tab].length ? items[tab] : SAMPLE} covers={tab === 'manga' ? s.mangaCovers : s.novelCovers} bg={sectionBackground(s.backgrounds, tab)} />}
      </div>
    </div>
  )
}

function LibraryPreview({ section, items, covers, bg }: { section: 'manga' | 'novels'; items: Item[]; covers: CoverStyle; bg: Background | null }) {
  return (
    <div className="absolute inset-0" data-has-bg={bg ? '' : undefined}>
      {bg && <BackgroundLayer bg={bg} />}
      <div className="relative flex h-full flex-col">
        <div className="border-b border-line bg-surface px-4 py-2 text-sm font-semibold">{section === 'manga' ? 'Manga' : 'Novels'}</div>
        <div className="min-h-0 flex-1 overflow-hidden p-4">
          <div className="grid" style={gridStyle(covers)}>
            {items.map((it, i) => (
              <div key={i} title={covers.layout === 'wall' ? it.title : undefined}>
                <div className="aspect-[7/10] overflow-hidden rounded-lg border border-line bg-sunken">{it.cover ? <img src={it.cover} alt="" className="h-full w-full object-cover" /> : <div className="jp p-2 text-xs font-semibold">{it.title}</div>}</div>
                {covers.layout === 'detailed' && (
                  <div className="card-label mt-2">
                    <div className="jp truncate text-[13px] font-medium">{it.title}</div>
                    <div className="mb-1 text-[11px] text-muted">{it.info}</div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-hover">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(it.progress * 100)}%` }} />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function ReaderPreview({ size }: { size: number }) {
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2 text-sm font-semibold">
        <span className="jp">吾輩は猫である</span>
        <span className="ml-auto rounded-md bg-accent px-2 py-0.5 text-xs font-normal text-white">Next chapter</span>
      </div>
      <div className="novel-text jp mx-auto max-w-[40em] overflow-hidden px-6 py-5" style={{ fontSize: size }}>
        <p>
          　<ruby>
            吾輩<rt>わがはい</rt>
          </ruby>
          は猫である。名前はまだ無い。
        </p>
        <p>
          　<span style={{ background: 'color-mix(in srgb, var(--accent) 24%, transparent)' }}>どこで生れたかとんと見当がつかぬ。</span>何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。
        </p>
      </div>
    </div>
  )
}
