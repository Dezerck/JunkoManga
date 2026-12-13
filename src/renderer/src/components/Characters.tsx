import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, Crop, ImagePlus, Link2, Lock, Pencil, Plus, Search, UserRound, X } from 'lucide-react'
import { api, mediaUrl, pageUrl } from '../api'
import { attempt, onAction, regionText, useStore } from '../store'
import { Button, cx, Input, Select } from '../ui'
import { findNames, namesOf, normName, resolveSelection, type CharacterView, type ReadingPos } from '../../../shared/characters'
import type { PortraitSource } from '../../../main/characters'
import type { Rect } from '../../../shared/types'

type Mode =
  | { kind: 'browse' }
  | { kind: 'profile'; id: number; matched?: string }
  | { kind: 'choose'; text: string; ids: number[]; prompt?: string }
  | { kind: 'unknown'; text: string }
  | { kind: 'aliasFor'; text: string }
  | { kind: 'edit' }
  | { kind: 'portrait'; id?: number } // id: change a saved character's portrait; none: pick one for the editor

interface Draft {
  id?: number
  at: ReadingPos
  firstVolumeId: number
  firstPage: string // 1-based, as typed
  name: string
  reading: string
  romaji: string
  note: string
  aliases: { id?: number; text: string; reading: string }[]
  portrait: { source: PortraitSource; preview: Preview } | null
}
type Preview = { url: string } | { pageId: number; rect: Rect; aspect: number }

const LOOKUP = new Set<Mode['kind']>(['browse', 'profile', 'choose', 'unknown', 'aliasFor'])

/** Name lookup for the open manga page. Only what has appeared by this page is ever loaded. */
export function CharactersTab() {
  const ctx = useStore((s) => s.ctx)
  const region = useStore((s) => s.region)
  const nameQuery = useStore((s) => s.nameQuery)
  // The furthest page on screen counts as read (both pages of a spread are visible).
  const at: ReadingPos | null = ctx ? { volumeId: ctx.volume.id, pageIdx: Math.max(...ctx.visible.map((p) => p.idx), ctx.page.idx) } : null
  const posKey = at ? `${at.volumeId}:${at.pageIdx}` : ''
  const visibleIds = ctx?.visible.map((p) => p.id).join(',') ?? ''
  const [data, setData] = useState<{ key: string; characters: CharacterView[]; volumes: { id: number; label: string }[] } | null>(null)
  const [texts, setTexts] = useState<{ key: string; list: string[] }>({ key: '', list: [] })
  const [mode, setMode] = useState<Mode>({ kind: 'browse' })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [reload, setReload] = useState(0)
  const handled = useRef({ nonce: 0, region: -1 })

  // Load for this exact position; an answer for an earlier page is dropped, so no old profile flashes.
  useEffect(() => {
    if (!at) return setData(null)
    let live = true
    api('characters.at', at).then((r) => live && setData({ key: posKey, ...r }), () => live && setData({ key: posKey, characters: [], volumes: [] }))
    return () => void (live = false)
  }, [posKey, reload])
  // OCR text of the pages on screen (corrected first), for "On page" and the page's names. Refreshed when a bubble changes.
  useEffect(() => {
    if (!ctx) return
    let live = true
    Promise.all(ctx.visible.map((p) => api('ocr.regions', p.id))).then((rs) => live && setTexts({ key: visibleIds, list: rs.flat().map(regionText) }), () => undefined)
    return () => void (live = false)
  }, [visibleIds, region])

  const current = data?.key === posKey ? data : null
  const chars = current?.characters ?? []
  const byId = (id: number): CharacterView | undefined => chars.find((c) => c.id === id)
  const onPage = useMemo(() => (texts.key === visibleIds ? texts.list.flatMap((t) => findNames(t, chars)) : []), [texts, chars, visibleIds])
  const pageForms = new Set(onPage.map((m) => m.form))
  const label = (p: ReadingPos): string => `${current?.volumes.find((v) => v.id === p.volumeId)?.label ?? 'Vol. ?'} · p. ${p.pageIdx + 1}`

  // A new page clears lookup results; an open editor or portrait choice stays.
  useEffect(() => setMode((m) => (LOOKUP.has(m.kind) ? { kind: 'browse' } : m)), [posKey, visibleIds])
  // Leaving the tab ends any portrait crop and gives the page its normal controls back.
  useEffect(() => () => useStore.setState({ portraitCrop: null }), [])

  const show = (text: string, m: { form: string; ids: number[] } | null): void =>
    setMode(!m ? { kind: 'unknown', text } : m.ids.length === 1 ? { kind: 'profile', id: m.ids[0], matched: m.form } : { kind: 'choose', text: m.form, ids: m.ids })

  // A word clicked or selected in a bubble while this tab is open.
  useEffect(() => {
    if (!current || !nameQuery || handled.current.nonce === nameQuery.nonce) return
    handled.current.nonce = nameQuery.nonce
    show(nameQuery.text, resolveSelection(nameQuery.text, chars, nameQuery.context, nameQuery.offset))
  }, [nameQuery?.nonce, current])
  // Otherwise start from the selected bubble: the names it contains.
  useEffect(() => {
    if (!current || !region || handled.current.region === region.id || !ctx?.visible.some((p) => p.id === region.pageId)) return
    handled.current.region = region.id
    const found = findNames(regionText(region), chars)
    const ids = [...new Set(found.flatMap((m) => m.ids))]
    if (found.length === 1) show(found[0].form, found[0])
    else if (ids.length) setMode({ kind: 'choose', text: found.map((m) => m.form).join('、'), ids, prompt: 'Names in this bubble' })
  }, [region?.id, current])

  if (!ctx || !at) return <div className="p-4 text-xs text-muted">Open a manga to look up character names.</div>

  const newDraft = (patch: Partial<Draft> = {}): Draft => ({
    at, firstVolumeId: at.volumeId, firstPage: String(at.pageIdx + 1), name: '', reading: '', romaji: '', note: '', aliases: [], portrait: null, ...patch
  })
  const editDraft = (c: CharacterView, extraAlias?: string): Draft =>
    newDraft({
      id: c.id, firstVolumeId: c.firstSeen.volumeId, firstPage: String(c.firstSeen.pageIdx + 1), name: c.name, reading: c.reading, romaji: c.romaji, note: c.note,
      aliases: [...c.aliases, ...(extraAlias ? [{ text: extraAlias, reading: '' }] : [])]
    })
  const startEdit = (d: Draft): void => (setDraft(d), setMode({ kind: 'edit' }))
  const saved = (id: number): void => (setReload((n) => n + 1), setDraft(null), setMode({ kind: 'profile', id }))

  const header = (title: string) => (
    <div className="flex items-baseline justify-between gap-2">
      <h2 className="text-[17px] font-semibold">{title}</h2>
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted" title="Only names that have appeared by this page are shown">
        <Lock size={12} aria-hidden /> {label(at)}
      </span>
    </div>
  )

  if (mode.kind === 'edit' && draft)
    return <Editor draft={draft} setDraft={setDraft} header={header} volumes={current?.volumes ?? []} onCancel={() => (setDraft(null), setMode(draft.id ? { kind: 'profile', id: draft.id } : { kind: 'browse' }))} onPortrait={() => setMode({ kind: 'portrait' })} onSaved={saved} />
  if (mode.kind === 'portrait') {
    const c = mode.id ? byId(mode.id) : undefined
    return (
      <PortraitScreen
        header={header}
        name={c?.name ?? draft?.name ?? ''}
        current={c ? c.portrait : draft?.portrait?.preview ?? null}
        from={label(at)}
        onCancel={() => setMode(c ? { kind: 'profile', id: c.id } : { kind: 'edit' })}
        onUse={async (source, preview) => {
          if (c) {
            if ((await attempt(() => api('characters.addPortrait', c.id, at, source).then(() => true), 'Portrait updated')) !== true) return
            setReload((n) => n + 1)
            return setMode({ kind: 'profile', id: c.id })
          }
          setDraft((d) => d && { ...d, portrait: { source, preview } })
          setMode({ kind: 'edit' })
        }}
      />
    )
  }

  const pad = 'space-y-4 p-[18px]'
  if (!current) return <div className={pad}>{header('Name lookup')}</div>

  if (mode.kind === 'profile' && byId(mode.id)) {
    const c = byId(mode.id)!
    const names = namesOf(c)
    return (
      <div className={pad}>
        {header('Name lookup')}
        <div className="flex gap-4">
          <Portrait src={c.portrait} w={112} h={126} />
          <div className="min-w-0 flex-1 pt-1">
            <div className="jp break-words text-[27px] font-bold leading-tight" lang="ja">{c.name}</div>
            {c.reading && <div className="jp mt-1 text-[14.5px] text-accent" lang="ja">{c.reading}</div>}
            {c.romaji && <div className="mt-1 text-sm">{c.romaji}</div>}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="jp text-[13px] font-semibold text-accent">{mode.matched ? `Matched ${mode.matched}` : ''}</span>
          <button className="flex items-center gap-1.5 text-[13px] font-semibold text-accent hover:underline" onClick={() => setMode({ kind: 'portrait', id: c.id })}>
            <Crop size={14} /> Change portrait
          </button>
        </div>
        <div className="space-y-1">
          {c.note && <p className="jp selectable whitespace-pre-wrap break-words text-sm">{c.note}</p>}
          <p className="text-xs text-muted">First seen · {label(c.firstSeen)}</p>
        </div>
        <div className="space-y-2 border-t border-line pt-4">
          <div className="text-xs text-muted">Recognized names</div>
          <ul className="space-y-2">
            {names.map((n) => (
              <li key={n.text} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="jp break-all" lang="ja">
                  {n.text}
                  {pageForms.has(n.text) && <span className="ml-2 font-sans text-xs font-semibold text-accent">On page</span>}
                </span>
                <span className="jp shrink-0 text-muted" lang="ja">{n.reading}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-center justify-between border-t border-line pt-4">
          <Button onClick={() => startEdit(editDraft(c))}>
            <Pencil size={14} /> Edit character
          </Button>
          <Button variant="ghost" className="text-accent" onClick={() => startEdit(newDraft())}>
            <Plus size={14} /> Add character
          </Button>
        </div>
        <BackLink onClick={() => setMode({ kind: 'browse' })} />
      </div>
    )
  }

  if (mode.kind === 'choose')
    return (
      <div className={pad}>
        {header('Name lookup')}
        <Selected text={mode.text} />
        <p className="jp text-sm">{mode.prompt ?? `Which ${mode.text} do you mean?`}</p>
        <div className="space-y-2">
          {mode.ids.map((id) => byId(id)).filter((c): c is CharacterView => !!c).map((c) => (
            <PersonRow key={c.id} c={c} onClick={() => setMode({ kind: 'profile', id: c.id, matched: mode.text })} />
          ))}
        </div>
        <Button variant="ghost" className="text-accent" onClick={() => startEdit(newDraft({ name: mode.text }))}>
          <Plus size={14} /> Add character
        </Button>
        <BackLink onClick={() => setMode({ kind: 'browse' })} />
      </div>
    )

  if (mode.kind === 'unknown' || mode.kind === 'aliasFor')
    return (
      <div className={pad}>
        {header('Name lookup')}
        <Selected text={mode.text} />
        {mode.kind === 'unknown' ? (
          <>
            <p className="text-sm">No saved match for this name.</p>
            <div className="flex items-center justify-between gap-2">
              <Button variant="primary" onClick={() => startEdit(newDraft({ name: mode.text }))}>
                <Plus size={14} /> Add character
              </Button>
              <button className="flex items-center gap-1.5 text-[13px] font-semibold text-accent hover:underline disabled:opacity-50" disabled={!chars.length} onClick={() => setMode({ kind: 'aliasFor', text: mode.text })}>
                <Link2 size={14} /> Add as alias
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="jp text-sm">Add {mode.text} as another spelling of…</p>
            <div className="space-y-2">
              {chars.map((c) => (
                <PersonRow key={c.id} c={c} onClick={() => startEdit(editDraft(c, mode.text))} />
              ))}
            </div>
          </>
        )}
        <BackLink onClick={() => setMode({ kind: 'browse' })} />
      </div>
    )

  return <Browse header={header('Name lookup')} chars={chars} onPage={onPage} onPick={show} onOpen={(id) => setMode({ kind: 'profile', id })} onAdd={(name) => startEdit(newDraft({ name }))} />
}

function Browse({ header, chars, onPage, onPick, onOpen, onAdd }: {
  header: React.ReactNode
  chars: CharacterView[]
  onPage: { form: string; ids: number[] }[]
  onPick: (text: string, m: { form: string; ids: number[] } | null) => void
  onOpen: (id: number) => void
  onAdd: (name: string) => void
}) {
  const [q, setQ] = useState('')
  const chips = [...new Map(onPage.map((m) => [m.form, m])).values()]
  const nq = normName(q).toLowerCase()
  const list = nq ? chars.filter((c) => [c.name, c.reading, c.romaji, ...c.aliases.flatMap((a) => [a.text, a.reading])].some((t) => normName(t).toLowerCase().includes(nq))) : chars
  return (
    <div className="space-y-4 p-[18px]">
      {header}
      {chips.length > 0 ? (
        <section className="space-y-2">
          <div className="text-xs text-muted">Names on this page</div>
          <div className="flex flex-wrap gap-1.5">
            {chips.map((m) => (
              <button key={m.form} className="jp rounded-md border border-line bg-raised px-2.5 py-1 text-sm hover:bg-hover" lang="ja" onClick={() => onPick(m.form, m)}>
                {m.form}
              </button>
            ))}
          </div>
        </section>
      ) : (
        <p className="text-xs leading-relaxed text-muted">No saved names on this page. Click a name in a speech bubble, or find one below.</p>
      )}
      <form
        className="relative"
        onSubmit={(e) => {
          e.preventDefault()
          if (q.trim()) onPick(q.trim(), resolveSelection(q.trim(), chars))
        }}
      >
        <Search size={14} className="absolute left-2.5 top-2 text-muted" />
        <Input aria-label="Find a character" className="jp pl-8" placeholder="Find a name, reading or romaji…" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      {chars.length > 0 && (
        <section className="space-y-1">
          <div className="text-xs text-muted">{nq ? `${list.length} found` : `Characters so far (${chars.length})`}</div>
          <div className="divide-y divide-line">
            {list.map((c) => (
              <button key={c.id} className="flex w-full items-center gap-3 py-1.5 text-left hover:bg-hover" onClick={() => onOpen(c.id)}>
                <Portrait src={c.portrait} w={32} h={36} />
                <span className="jp min-w-0 flex-1 truncate text-sm" lang="ja">{c.name}</span>
                <span className="jp shrink-0 text-xs text-muted" lang="ja">{c.reading}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <Button variant="ghost" className="text-accent" onClick={() => onAdd(q.trim())}>
        <Plus size={14} /> Add character
      </Button>
    </div>
  )
}

function Editor({ draft, setDraft, header, volumes, onCancel, onPortrait, onSaved }: {
  draft: Draft
  setDraft: (f: (d: Draft | null) => Draft | null) => void
  header: (t: string) => React.ReactNode
  volumes: { id: number; label: string }[]
  onCancel: () => void
  onPortrait: () => void
  onSaved: (id: number) => void
}) {
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<Draft>): void => setDraft((d) => d && { ...d, ...p })
  const setAlias = (i: number, p: Partial<Draft['aliases'][number]>): void => set({ aliases: draft.aliases.map((a, k) => (k === i ? { ...a, ...p } : a)) })
  const field = (label: string, el: React.ReactNode) => (
    <label className="block space-y-1">
      <span className="text-xs text-muted">{label}</span>
      {el}
    </label>
  )
  const save = async (): Promise<void> => {
    setBusy(true)
    const { firstVolumeId, firstPage, portrait, ...rest } = draft
    const id = await attempt(() => api('characters.save', { ...rest, firstSeen: { volumeId: firstVolumeId, pageIdx: Number(firstPage) - 1 }, portrait: portrait?.source ?? null }), 'Character saved')
    setBusy(false)
    if (id) onSaved(id)
  }
  return (
    <div className="space-y-4 p-[18px]" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onCancel())}>
      {header(draft.id ? 'Edit character' : 'Add character')}
      <div className="flex items-center gap-4">
        {draft.portrait ? <PreviewBox p={draft.portrait.preview} w={92} h={104} /> : <Portrait src={null} w={92} h={104} />}
        <div className="space-y-2">
          <Button onClick={onPortrait}>
            <Crop size={14} /> {draft.portrait ? 'Change portrait…' : 'Crop from page or choose image…'}
          </Button>
          {draft.portrait && (
            <Button variant="ghost" onClick={() => set({ portrait: null })}>
              <X size={14} /> Remove new portrait
            </Button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {field('Full name', <Input className="jp" lang="ja" value={draft.name} onChange={(e) => set({ name: e.target.value })} autoFocus />)}
        {field('Reading (kana)', <Input className="jp" lang="ja" value={draft.reading} onChange={(e) => set({ reading: e.target.value })} />)}
        {field('Romanized name · optional', <Input value={draft.romaji} onChange={(e) => set({ romaji: e.target.value })} />)}
        <div className="space-y-1">
          <span className="text-xs text-muted">First seen</span>
          <div className="flex gap-1">
            <Select aria-label="First seen volume" className="min-w-0 flex-1" value={draft.firstVolumeId} onChange={(e) => set({ firstVolumeId: Number(e.target.value) })}>
              {volumes.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </Select>
            <Input aria-label="First seen page" className="w-14 text-center" inputMode="numeric" value={draft.firstPage} onChange={(e) => set({ firstPage: e.target.value.replace(/\D/g, '') })} />
          </div>
        </div>
      </div>
      <div className="space-y-2 border-t border-line pt-4">
        <div className="text-xs text-muted">Recognized names <span className="text-[11px]">(surnames, given names, nicknames, kana spellings)</span></div>
        {draft.aliases.map((a, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input aria-label={`Spelling ${i + 1}`} className="jp flex-1" lang="ja" value={a.text} onChange={(e) => setAlias(i, { text: e.target.value })} />
            <Input aria-label={`Reading of spelling ${i + 1}`} className="jp flex-1" lang="ja" placeholder="reading" value={a.reading} onChange={(e) => setAlias(i, { reading: e.target.value })} />
            <button aria-label={`Remove spelling ${i + 1}`} className="rounded p-1 text-muted hover:bg-hover hover:text-fg" onClick={() => set({ aliases: draft.aliases.filter((_, k) => k !== i) })}>
              <X size={15} />
            </button>
          </div>
        ))}
        <button className="flex items-center gap-1.5 text-[13px] font-semibold text-accent hover:underline" onClick={() => set({ aliases: [...draft.aliases, { text: '', reading: '' }] })}>
          <Plus size={14} /> Add alias
        </button>
      </div>
      {field('Note · optional', <Input className="jp" value={draft.note} onChange={(e) => set({ note: e.target.value })} />)}
      <div className="flex items-center justify-between border-t border-line pt-4">
        <Button variant="ghost" onClick={onCancel}>
          <X size={14} /> Cancel
        </Button>
        <Button variant="primary" disabled={busy || !draft.name.trim()} onClick={save}>
          <Check size={14} /> Save character
        </Button>
      </div>
    </div>
  )
}

/** Choose a face: a rectangle drawn on the page, or a local image. Nothing is stored until "Use crop" / "Use image". */
function PortraitScreen({ header, name, current, from, onCancel, onUse }: {
  header: (t: string) => React.ReactNode
  name: string
  current: string | Preview | null
  from: string
  onCancel: () => void
  onUse: (source: PortraitSource, preview: Preview) => void | Promise<void>
}) {
  const ctx = useStore((s) => s.ctx)
  const crop = useStore((s) => s.portraitCrop)
  const [file, setFile] = useState<{ path: string; url: string } | null>(null)
  const page = ctx?.visible.find((p) => p.id === crop?.pageId)
  // Start drawing straight away; leaving this screen always ends the crop.
  useEffect(() => {
    useStore.setState({ portraitCrop: { pageId: null, rect: null } })
    return () => useStore.setState({ portraitCrop: null })
  }, [])
  // Esc cancels the whole portrait change, not just the rectangle.
  const cancel = useRef(onCancel)
  cancel.current = onCancel
  useEffect(() => onAction((a) => a === 'dismiss' && cancel.current()), [])
  // A rectangle on a page that is no longer on screen is dropped; draw again on this one.
  useEffect(() => {
    const c = useStore.getState().portraitCrop
    if (c?.rect && !ctx?.visible.some((p) => p.id === c.pageId)) useStore.setState({ portraitCrop: { pageId: null, rect: null } })
  }, [ctx?.visible.map((p) => p.id).join(',')])
  const choose = async (): Promise<void> => {
    const path = await api('dialog.openFile', [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }])
    if (!path) return
    const url = await attempt(() => api('characters.previewImage', path))
    if (url) (setFile({ path, url }), useStore.setState({ portraitCrop: null }))
  }
  const preview: Preview | null = file ? { url: file.url } : crop?.rect && page ? { pageId: page.id, rect: crop.rect, aspect: (page.width ?? 1) / (page.height ?? 1) } : null
  return (
    <div className="space-y-4 p-[18px]" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onCancel())}>
      {header('Change portrait')}
      <div className="flex items-center gap-3 border-b border-line pb-4">
        {current && typeof current !== 'string' ? <PreviewBox p={current} w={44} h={50} /> : <Portrait src={current} w={44} h={50} />}
        <div className="min-w-0">
          <div className="jp truncate text-base font-semibold" lang="ja">{name || 'New character'}</div>
          <div className="text-xs text-muted">Current portrait</div>
        </div>
      </div>
      <div className="space-y-2">
        <div className="text-xs text-muted">{file ? 'Image preview' : 'Crop preview'}</div>
        <div className="flex justify-center">{preview ? <PreviewBox p={preview} w={200} h={225} /> : <Portrait src={null} w={200} h={225} />}</div>
      </div>
      <p className="flex items-center gap-2 text-xs text-muted">
        <Crop size={13} /> {file ? 'Using the chosen image.' : crop?.rect ? 'Drag the box or its corners to adjust the crop.' : 'Drag a rectangle around the face on the page.'}
      </p>
      <div className="flex items-center justify-between gap-2">
        <Button onClick={choose}>
          <ImagePlus size={14} /> Choose image…
        </Button>
        <Button
          variant="primary"
          disabled={!preview}
          onClick={() => {
            if (file) return onUse({ file: file.path }, { url: file.url })
            if (crop?.rect && page && preview) return onUse({ pageId: page.id, rect: crop.rect, spread: ctx?.spread ?? null }, preview)
          }}
        >
          <Check size={14} /> {file ? 'Use image' : 'Use crop'}
        </Button>
      </div>
      <p className="text-xs text-muted">Visible from {from}</p>
      <Button variant="ghost" onClick={onCancel}>
        <X size={14} /> Cancel
      </Button>
    </div>
  )
}

function Portrait({ src, w, h }: { src: string | null; w: number; h: number }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  return src && !broken ? (
    <img src={mediaUrl(src)} alt="" className="shrink-0 rounded-lg object-cover" style={{ width: w, height: h }} onError={() => setBroken(true)} />
  ) : (
    <div className="flex shrink-0 items-center justify-center rounded-lg border border-line bg-sunken text-muted" style={{ width: w, height: h }} aria-hidden>
      <UserRound size={Math.min(w, h) * 0.45} strokeWidth={1.5} />
    </div>
  )
}

/** A crop shown straight from the page image (no file is written until it is confirmed). */
function PreviewBox({ p, w, h }: { p: Preview; w: number; h: number }) {
  if ('url' in p) return <img src={p.url} alt="" className="shrink-0 rounded-lg object-cover" style={{ width: w, height: h }} />
  const a = (p.rect.w * p.aspect) / p.rect.h
  const [bw, bh] = a > w / h ? [w, w / a] : [h * a, h]
  return (
    <div
      role="img"
      aria-label="Crop preview"
      className="shrink-0 rounded-lg bg-white bg-no-repeat"
      style={{ width: bw, height: bh, backgroundImage: `url("${pageUrl(p.pageId)}")`, backgroundSize: `${bw / p.rect.w}px ${bh / p.rect.h}px`, backgroundPosition: `${(-p.rect.x * bw) / p.rect.w}px ${(-p.rect.y * bh) / p.rect.h}px` }}
    />
  )
}

function PersonRow({ c, onClick }: { c: CharacterView; onClick: () => void }) {
  return (
    <button className="flex w-full items-center gap-3 rounded-xl border border-line bg-sunken p-3 text-left hover:bg-hover" onClick={onClick}>
      <Portrait src={c.portrait} w={58} h={64} />
      <span className="min-w-0 flex-1">
        <span className="jp block break-words text-base font-semibold" lang="ja">{c.name}</span>
        <span className="jp block text-xs text-muted" lang="ja">{c.reading}</span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-muted" />
    </button>
  )
}

const Selected = ({ text }: { text: string }) => (
  <div className="space-y-1 border-t border-line pt-4">
    <div className="text-xs text-muted">Selected text</div>
    <div className="jp break-all text-[28px] font-bold leading-tight" lang="ja">{text}</div>
  </div>
)

const BackLink = ({ onClick }: { onClick: () => void }) => (
  <button className={cx('flex items-center gap-1.5 text-xs text-muted hover:text-fg')} onClick={onClick}>
    <ArrowLeft size={12} /> All names
  </button>
)
