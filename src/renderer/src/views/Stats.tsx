import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { api } from '../api'
import { useStore } from '../store'
import type { StatsSummary } from '../../../shared/types'

/** Rounds up to 1 / 2 / 5 × 10^n so axis ticks are clean numbers. */
export function niceMax(v: number): number {
  if (v <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  return ([1, 2, 5, 10].find((m) => m * p >= v) ?? 10) * p
}

const fmt = (n: number): string => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}K` : n.toLocaleString())
const dayLabel = (d: string): string => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-raised p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-muted">{hint}</div>}
    </div>
  )
}

/** Single-series daily column chart: accent bars from one baseline, hover/focus tooltip, recessive grid. */
function DailyBars({ title, unit, data }: { title: string; unit: string; data: { day: string; value: number }[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const max = niceMax(Math.max(...data.map((d) => d.value)))
  const total = data.reduce((a, d) => a + d.value, 0)
  const h = hover == null ? null : data[hover]
  return (
    <figure className="rounded-xl border border-line bg-raised p-4">
      <figcaption className="mb-3 flex items-baseline justify-between">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted">
          {fmt(total)} {unit} in 60 days
        </span>
      </figcaption>
      <div className="flex gap-2">
        <div className="flex h-36 flex-col justify-between text-right text-[10px] tabular-nums text-muted" aria-hidden>
          <span>{fmt(max)}</span>
          <span>{fmt(max / 2)}</span>
          <span>0</span>
        </div>
        <div className="relative h-36 flex-1" onPointerLeave={() => setHover(null)}>
          {[0, 0.5, 1].map((f) => (
            <div key={f} className="absolute inset-x-0 border-t border-line" style={{ top: `${f * 100}%` }} />
          ))}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {data.map((d, i) => (
              <button
                key={d.day}
                className="group flex h-full min-w-0 flex-1 items-end justify-center outline-none"
                aria-label={`${dayLabel(d.day)}: ${d.value} ${unit}`}
                onPointerEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <span
                  className="block w-full max-w-6 rounded-t bg-accent transition-[filter] group-hover:brightness-125 group-focus-visible:brightness-125"
                  style={{ height: `${(d.value / max) * 100}%` }}
                />
              </button>
            ))}
          </div>
          {h && (
            <div
              className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-md border border-line bg-surface px-2 py-1 text-xs shadow-lg"
              style={{ left: `${((hover! + 0.5) / data.length) * 100}%` }}
            >
              <div className="font-semibold">
                {h.value} {unit}
              </div>
              <div className="text-muted">{dayLabel(h.day)}</div>
            </div>
          )}
        </div>
      </div>
      <div className="mt-1 flex justify-between pl-8 text-[10px] text-muted" aria-hidden>
        <span>{dayLabel(data[0].day)}</span>
        <span>{dayLabel(data[data.length - 1].day)}</span>
      </div>
    </figure>
  )
}

export function StatsView() {
  const [s, setS] = useState<StatsSummary | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => void api('stats.summary').then(setS, (e) => setErr((e as Error).message)), [])
  if (err) return <div className="p-6 text-sm text-danger">{err}</div>
  if (!s)
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted">
        <Loader2 size={14} className="animate-spin" /> Loading statistics…
      </div>
    )
  const hours = Math.floor(s.readingMinutes / 60)
  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Tracked activity</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Tile label="Pages read" value={fmt(s.pagesRead)} hint="Distinct pages opened" />
            <Tile label="Reading time" value={hours ? `${hours} h ${s.readingMinutes % 60} min` : `${s.readingMinutes} min`} hint="Time with the reader open and active" />
            <Tile label="Volumes completed" value={fmt(s.volumesCompleted)} />
            <Tile label="Words saved" value={fmt(s.wordsSaved)} />
            <Tile label="Sentences mined" value={fmt(s.sentencesMined)} />
            <Tile label="Items sent to Anki" value={fmt(s.ankiExported)} hint="From JunkoManga's own export log" />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <DailyBars title="Pages read per day" unit="pages" data={s.daily.map((d) => ({ day: d.day, value: d.pages }))} />
            <DailyBars title="Reading minutes per day" unit="min" data={s.daily.map((d) => ({ day: d.day, value: d.minutes }))} />
            <DailyBars title="Words saved per day" unit="words" data={s.daily.map((d) => ({ day: d.day, value: d.words }))} />
            <DailyBars title="Sentences mined per day" unit="sentences" data={s.daily.map((d) => ({ day: d.day, value: d.sentences }))} />
          </div>
          <details className="rounded-xl border border-line bg-raised p-3 text-xs">
            <summary className="cursor-pointer text-muted">Show daily numbers as a table</summary>
            <table className="mt-2 w-full tabular-nums">
              <thead className="text-muted">
                <tr>
                  <th className="text-left font-medium">Day</th>
                  <th className="text-right font-medium">Pages</th>
                  <th className="text-right font-medium">Minutes</th>
                  <th className="text-right font-medium">Words</th>
                  <th className="text-right font-medium">Sentences</th>
                </tr>
              </thead>
              <tbody>
                {s.daily
                  .filter((d) => d.pages || d.minutes || d.words || d.sentences)
                  .reverse()
                  .map((d) => (
                    <tr key={d.day} className="border-t border-line">
                      <td>{d.day}</td>
                      <td className="text-right">{d.pages}</td>
                      <td className="text-right">{d.minutes}</td>
                      <td className="text-right">{d.words}</td>
                      <td className="text-right">{d.sentences}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </details>
          <div className="rounded-xl border border-line bg-raised p-4">
            <h3 className="mb-3 text-sm font-medium">Series progress</h3>
            {!s.seriesProgress.length && <div className="text-xs text-muted">Import a series to track progress.</div>}
            <div className="space-y-3">
              {s.seriesProgress.map((p) => {
                const pct = p.total ? Math.round((p.read / p.total) * 100) : 0
                return (
                  <div key={p.title}>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="jp">{p.title}</span>
                      <span className="tabular-nums text-muted">
                        {p.read} / {p.total} pages · {pct}%
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-accent/20" role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.title} progress`}>
                      <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Estimated</h2>
          <div className="rounded-xl border border-line bg-raised p-4">
            <h3 className="text-sm font-medium">Most frequent words in what you've read</h3>
            <p className="mb-3 text-[11px] text-muted">Estimated from OCR text of pages you opened, tokenized automatically. OCR and word splitting can be wrong; counts are approximate.</p>
            {!s.topWords.length ? (
              <div className="text-xs text-muted">No OCR text on read pages yet.</div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {s.topWords.map((w) => (
                  <button
                    key={w.word}
                    className="jp rounded-md border border-line px-2 py-1 text-sm hover:border-accent"
                    title="Look up in the dictionary panel"
                    onClick={() => useStore.getState().lookUp(w.word, w.word)}
                  >
                    {w.word} <span className="text-[11px] tabular-nums text-muted">{w.count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="text-[11px] text-muted">Anki review statistics are not shown: JunkoManga does not read your Anki review history.</p>
        </section>
      </div>
    </div>
  )
}
