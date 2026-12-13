import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useStore } from '../store'
import { cx, Ruby } from '../ui'
import type { AnalyzedToken } from '../../../main/dict'

const cache = new Map<string, AnalyzedToken[]>()
export const clearAnalysisCache = (): void => cache.clear() // after a reading is corrected

export function useAnalysis(text: string | null): { tokens: AnalyzedToken[] | null; error: string | null } {
  const [tokens, setTokens] = useState<AnalyzedToken[] | null>(text ? cache.get(text) ?? null : null)
  const [error, setError] = useState<string | null>(null)
  const savedForms = useStore((s) => s.savedForms)
  useEffect(() => {
    setError(null)
    if (!text) return setTokens(null)
    const hit = cache.get(text)
    if (hit) return setTokens(hit.map((t) => ({ ...t, saved: savedForms.has(t.base) })))
    let live = true
    api('dict.analyze', text)
      .then((t) => {
        cache.set(text, t)
        if (live) setTokens(t)
      })
      .catch((e) => live && setError((e as Error).message))
    return () => {
      live = false
    }
  }, [text, savedForms])
  return { tokens, error }
}

/**
 * Selectable Japanese line split into clickable word segments. Clicking a segment looks it up; selecting any
 * span of characters with the mouse looks up the selection; hovering shows the top gloss (Yomitan-style).
 */
export function TokenLine({ text, tokens, large, activeBase }: { text: string; tokens: AnalyzedToken[] | null; large?: boolean; activeBase?: string | null }) {
  const { pickText, settings } = useStore()
  const [hover, setHover] = useState<{ t: AnalyzedToken; x: number; y: number } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const ref = useRef<HTMLDivElement>(null)

  const onMouseUp = (): void => {
    const sel = window.getSelection()
    const s = sel?.toString().trim()
    if (s && ref.current?.contains(sel!.anchorNode)) pickText(s)
  }

  return (
    <div ref={ref} className={cx('jp selectable leading-[2.1] tracking-wide', large ? 'text-xl' : 'text-[17px]')} onMouseUp={onMouseUp} lang="ja">
      {!tokens
        ? text
        : tokens.map((t, i) =>
            t.isWord ? (
              <span
                key={i}
                data-base={t.base}
                onClick={() => !window.getSelection()?.toString() && pickText(t.surface, t.base, text, tokens.slice(0, i).reduce((n, x) => n + x.surface.length, 0))}
                onMouseEnter={(e) => {
                  if (!settings.hoverDictionary || !t.gloss) return
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                  window.clearTimeout(timer.current)
                  timer.current = window.setTimeout(() => setHover({ t, x: r.left, y: r.bottom }), 350)
                }}
                onMouseLeave={() => (window.clearTimeout(timer.current), setHover(null))}
                className={cx(
                  'cursor-pointer rounded-sm px-px transition-colors hover:bg-accent/20',
                  t.saved && settings.highlightSavedWords && 'underline decoration-accent decoration-2 underline-offset-4',
                  activeBase === t.base && 'bg-accent/25',
                  t.pos === '助詞' && 'text-muted'
                )}
              >
                <Ruby parts={t.furigana} />
              </span>
            ) : (
              <span key={i}>{t.surface}</span>
            )
          )}
      {hover && (
        <div className="pointer-events-none fixed z-[70] max-w-xs rounded-md border border-line bg-raised px-2.5 py-1.5 text-xs shadow-xl fade-in" style={{ left: hover.x, top: hover.y + 6 }}>
          <div className="jp text-sm font-medium">
            {hover.t.base} <span className="text-muted">【{hover.t.reading}】</span>
          </div>
          <div className="mt-0.5 font-sans text-muted">{hover.t.gloss}</div>
          {hover.t.conjugation.length > 0 && <div className="mt-0.5 font-sans text-accent">{hover.t.conjugation.join(' · ')}</div>}
        </div>
      )}
    </div>
  )
}
