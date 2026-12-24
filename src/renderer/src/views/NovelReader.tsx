// Reading a novel: one chapter at a time as clean text. Clicking a word looks it up and selects its sentence, which the
// right panel then treats like a speech bubble (breakdown, AI explain, save sentence, Anki).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Bookmark, ChevronLeft, ChevronRight, Loader2, Minus, Plus } from 'lucide-react'
import { api } from '../api'
import { attempt, onAction, useStore } from '../store'
import { Button, IconButton, Select } from '../ui'
import { webChapter } from '../novel/html'
import { sentenceAround, tokenAt } from '../novel/text'
import type { Settings } from '../../../shared/settings'
import type { Novel, NovelChapterInfo, OcrRegion } from '../../../shared/types'

/** A clicked sentence as a bubble-like selection; id and pageId 0 mean "no page" and are saved as empty. */
const sentenceRegion = (text: string): OcrRegion => ({ id: 0, pageId: 0, x: 0, y: 0, w: 0, h: 0, lines: [], text, correctedText: null, vertical: false, readingOrder: 0, confidence: null, model: 'novel', manual: true })

export function novelStyle(settings: Settings): React.CSSProperties {
  return {
    fontSize: settings.novelFontSize,
    fontFamily: settings.novelFont === 'serif' ? '"Yu Mincho", "BIZ UDMincho", serif'
      : settings.novelFont === 'sans' ? '"Yu Gothic UI", Meiryo, sans-serif' : 'var(--jp-font)',
    '--leading': settings.novelLineHeight / 100,
    '--ruby': settings.novelRuby / 100 + 'em'
  } as React.CSSProperties
}

export function NovelReader() {
  const id = useStore((s) => s.novelId)!
  const settings = useStore((s) => s.settings)
  const fontSize = settings.novelFontSize
  const [novel, setNovel] = useState<Novel | null>(null)
  const [chapters, setChapters] = useState<NovelChapterInfo[]>([])
  const [idx, setIdx] = useState<number | null>(null)
  const [html, setHtml] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const restore = useRef(0)

  useEffect(() => {
    let live = true
    void Promise.all([api('novels.list'), api('novels.chapters', id)]).then(([all, chs]) => {
      const n = all.find((x) => x.id === id)
      if (!live || !n) return
      setNovel(n)
      setChapters(chs)
      restore.current = n.position
      setIdx(Math.min(n.chapterIdx, chs.length - 1))
      useStore.setState({ bookTitle: n.title })
    })
    useStore.setState({ ctx: null, region: null })
    return () => {
      live = false
      CSS.highlights?.delete('novel-sentence')
      useStore.setState({ bookTitle: null, region: null })
    }
  }, [id])

  // Load the chapter; a web episode not downloaded yet is fetched once and kept.
  useEffect(() => {
    if (idx === null || !chapters.length) return
    let live = true
    setHtml(null)
    setErr(null)
    CSS.highlights?.delete('novel-sentence')
    ;(async () => {
      let h = await api('novels.chapter', id, idx)
      if (h === null) {
        const url = chapters[idx]?.url
        if (!url) throw new Error('This chapter has no text.')
        const page = await api('novels.fetch', url)
        const ch = webChapter(page.url, page.html)
        if (!ch.html) throw new Error('No story text was found on that page.')
        await api('novels.saveChapter', id, idx, ch.html, ch.title)
        h = ch.html
        if (live) setChapters((cs) => cs.map((c) => (c.idx === idx ? { ...c, downloaded: true, title: ch.title || c.title } : c)))
      }
      if (live) setHtml(h)
    })().catch((e) => live && setErr((e as Error).message))
    return () => {
      live = false
    }
  }, [id, idx, chapters.length > 0, retry])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || html === null) return
    el.scrollTop = restore.current * (el.scrollHeight - el.clientHeight)
    restore.current = 0
  }, [html])

  // Progress: which chapter, and how far down it.
  const saveTimer = useRef<number | undefined>(undefined)
  const pending = useRef<[number, number] | null>(null)
  const flush = (): Promise<void> | undefined => {
    window.clearTimeout(saveTimer.current)
    const p = pending.current
    pending.current = null
    return p ? api('novels.progress', id, ...p) : undefined
  }
  const save = (): void => {
    const el = scroller.current
    if (!el || idx === null || html === null) return
    pending.current = [idx, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)]
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(flush, 400)
  }
  useEffect(() => save(), [idx, html])
  // Leaving right after a change still saves it, and the shelf then shows it.
  useEffect(() => () => void flush()?.then(() => window.dispatchEvent(new Event('junko:novels-changed'))), [])

  const go = (i: number): void => {
    if (i < 0 || i >= chapters.length) return
    restore.current = 0
    setIdx(i)
  }

  // One screen forward or back; past the end or start of a chapter, into the next or previous one (at its end).
  const page = (dir: 1 | -1): void => {
    const el = scroller.current
    if (!el || idx === null || html === null) return
    if (dir > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) return go(idx + 1)
    if (dir < 0 && el.scrollTop <= 2) {
      if (idx > 0) (restore.current = 1), setIdx(idx - 1)
      return
    }
    const smooth = useStore.getState().settings.motion !== 'instant' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollBy({ top: dir * el.clientHeight * 0.85, behavior: smooth ? 'smooth' : 'auto' })
  }

  const bookmark = async (): Promise<void> => {
    const el = scroller.current
    if (!el || idx === null || html === null) return
    // The first line still on screen, without its furigana, so the bookmark says where it is.
    const top = el.getBoundingClientRect().top + 8
    const block = [...(body.current?.querySelectorAll('p, h1, h2, h3, h4, h5, h6, blockquote') ?? [])].find((b) => b.getBoundingClientRect().bottom > top && b.textContent?.trim())
    const copy = block?.cloneNode(true) as HTMLElement | undefined
    copy?.querySelectorAll('rt, rp').forEach((r) => r.remove())
    const snippet = copy?.textContent?.trim().slice(0, 120) ?? ''
    const position = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)
    if (await attempt(() => api('novels.addBookmark', id, idx, position, snippet))) useStore.getState().toast('ok', 'Bookmarked')
  }

  useEffect(
    () =>
      onAction((a) => {
        if (a === 'advance' || a === 'nextPage') page(1)
        if (a === 'prevPage') page(-1)
        if (a === 'bookmark') void bookmark()
        if (a === 'dismiss') CSS.highlights?.delete('novel-sentence'), useStore.getState().selectRegion(null)
      }),
    [idx, chapters.length, html]
  )

  // A and D (and Page Up / Page Down) turn pages here, ahead of their app-wide shortcuts.
  const pageRef = useRef(page)
  pageRef.current = page
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      const dir = e.code === 'KeyD' || e.code === 'PageDown' ? 1 : e.code === 'KeyA' || e.code === 'PageUp' ? -1 : 0
      if (!dir) return
      e.preventDefault()
      e.stopImmediatePropagation()
      pageRef.current(dir)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Click a word: select its sentence (highlighted without touching the text) and look the word up.
  const onClick = async (e: React.MouseEvent): Promise<void> => {
    if (window.getSelection()?.toString()) return
    const hit = document.caretRangeFromPoint(e.clientX, e.clientY)
    const node = hit?.startContainer
    if (!hit || !node || node.nodeType !== Node.TEXT_NODE || node.parentElement?.closest('rt')) return
    // The character actually under the pointer (the caret can sit after it).
    const len = (node as Text).length
    const off = [hit.startOffset, hit.startOffset - 1].find((o) => {
      if (o < 0 || o >= len) return false
      const r = document.createRange()
      r.setStart(node, o)
      r.setEnd(node, o + 1)
      const b = r.getBoundingClientRect()
      return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom
    })
    const block = node.parentElement?.closest('p, h1, h2, h3, h4, h5, h6, blockquote')
    if (off === undefined || !block || !body.current?.contains(block)) return
    const nodes: { node: Text; start: number }[] = []
    let text = ''
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest('rt') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) })
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push({ node: n as Text, start: text.length }), (text += n.textContent ?? '')
    const at = (nodes.find((x) => x.node === node)?.start ?? 0) + off
    const [s, end] = sentenceAround(text, at)
    const sentence = text.slice(s, end)
    if (!sentence.trim()) return
    const point = (i: number): [Text, number] => {
      const n = [...nodes].reverse().find((x) => x.start <= i) ?? nodes[0]
      return [n.node, Math.min(i - n.start, n.node.length)]
    }
    const range = document.createRange()
    range.setStart(...point(s))
    range.setEnd(...point(end))
    if (CSS.highlights) CSS.highlights.set('novel-sentence', new Highlight(range))
    useStore.getState().selectRegion(sentenceRegion(sentence))
    const tokens = await api('dict.analyze', sentence).catch(() => null)
    const t = tokens?.[tokenAt(sentence, tokens, at - s)]
    if (t?.isWord) useStore.getState().lookUp(t.surface, t.base)
  }

  const setFont = (d: number): void => void useStore.getState().updateSettings({ novelFontSize: Math.min(32, Math.max(12, fontSize + d)) })
  const ch = idx !== null ? chapters[idx] : undefined
  const parts = [...new Set(chapters.map((c) => c.part))]

  return (
    <div className="flex h-full flex-col" data-novel-reader={id}>
      <div className="flex items-center gap-2 border-b border-line bg-surface px-3 py-2">
        <IconButton
          label="Back to novels"
          onClick={() => {
            const st = useStore.getState()
            if (st.settings.librarySection !== 'novels') void st.updateSettings({ librarySection: 'novels' })
            st.go('library')
          }}
        >
          <ArrowLeft size={16} />
        </IconButton>
        <div className="jp min-w-0 truncate text-sm font-semibold">{novel?.title}</div>
        <div className="flex-1" />
        <IconButton label="Previous chapter" disabled={!idx} onClick={() => go((idx ?? 0) - 1)}>
          <ChevronLeft size={16} />
        </IconButton>
        <Select aria-label="Chapter" className="jp h-8 min-w-0 max-w-[18rem]" value={idx ?? 0} onChange={(e) => go(Number(e.target.value))}>
          {parts.map((p) => {
            const opts = chapters.filter((c) => c.part === p).map((c) => (
              <option key={c.idx} value={c.idx}>
                {c.title || `Chapter ${c.idx + 1}`}
              </option>
            ))
            return p ? (
              <optgroup key={p} label={p}>
                {opts}
              </optgroup>
            ) : (
              opts
            )
          })}
        </Select>
        <IconButton label="Next chapter" disabled={idx === null || idx >= chapters.length - 1} onClick={() => go((idx ?? 0) + 1)}>
          <ChevronRight size={16} />
        </IconButton>
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton label="Bookmark this place (B)" onClick={() => void bookmark()}>
          <Bookmark size={15} />
        </IconButton>
        <IconButton label="Smaller text" onClick={() => setFont(-1)}>
          <Minus size={14} />
        </IconButton>
        <IconButton label="Larger text" onClick={() => setFont(1)}>
          <Plus size={14} />
        </IconButton>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto" onScroll={save}>
        <div className="mx-auto max-w-[44em] py-10" style={{ paddingInline: settings.novelMargin }}>
          {ch?.part && <div className="jp mb-1 text-xs text-muted">{ch.part}</div>}
          {err ? (
            <div className="rounded-lg border border-line p-4 text-sm">
              <div className="text-danger">{err}</div>
              <Button size="sm" className="mt-3" onClick={() => setRetry((r) => r + 1)}>
                Try again
              </Button>
            </div>
          ) : html === null ? (
            <div className="flex items-center gap-2 text-sm text-muted" role="status">
              <Loader2 size={14} className="animate-spin" /> {ch?.url && !ch.downloaded ? 'Downloading this chapter…' : 'Loading…'}
            </div>
          ) : (
            <>
              {/* Cleaned on import: only text, headings, ruby and local images remain. */}
              <div ref={body} lang={novel?.language} className="novel-text jp selectable" style={novelStyle(settings)} onClick={(e) => void onClick(e)} dangerouslySetInnerHTML={{ __html: html }} />
              {idx !== null && idx < chapters.length - 1 && (
                <div className="mt-12 flex justify-center">
                  <Button variant="primary" onClick={() => go(idx + 1)}>
                    Next: <span className="jp">{chapters[idx + 1].title || `Chapter ${idx + 2}`}</span> <ChevronRight size={14} />
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
