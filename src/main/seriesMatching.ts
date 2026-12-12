import { basename, dirname } from 'node:path'
import { parseVolumeName } from './naming'

export const seriesKey = (title: string): string => title.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

// A numbered enclosing folder can identify a release in a different language
// from its volume folders, e.g. "Blue Lock v03-12/ブルーロック 第03巻".
function numberedTitle(name: string): string | null {
  const parsed = parseVolumeName(name)
  return parsed.number === null ? null : parsed.series
}

export class SeriesMatcher {
  private readonly titles = new Map<string, Set<string>>()
  private readonly aliases = new Map<string, Set<string>>()
  private readonly byPath = new Map<string, string>()

  remember(title: string, path?: string): void {
    this.add(this.titles, title, title)
    if (!path) return
    this.byPath.set(path, title)
    for (const name of [basename(path), basename(dirname(path))]) {
      const alias = numberedTitle(name)
      if (alias) this.add(this.aliases, alias, title)
    }
  }

  private add(index: Map<string, Set<string>>, name: string, title: string): void {
    const key = seriesKey(name)
    const matches = index.get(key) ?? new Set<string>()
    matches.add(title)
    index.set(key, matches)
  }

  match(path: string, inferred: string): string {
    const assigned = this.byPath.get(path)
    if (assigned) return assigned
    for (const name of [inferred, numberedTitle(basename(dirname(path)))]) {
      if (!name) continue
      const key = seriesKey(name)
      const matches = this.titles.get(key) ?? this.aliases.get(key)
      if (matches?.has(name)) return name
      if (matches?.size === 1) return [...matches][0]
      if (matches?.size) break
    }
    return inferred
  }
}
