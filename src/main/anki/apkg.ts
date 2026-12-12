// Writes a self-contained .apkg (Anki collection schema 11 + media), the same layout genanki produces.
// Modern Anki imports and upgrades it. Pure Node (no Electron imports) so it's unit tested in tests/apkg.test.ts.
import Database from 'better-sqlite3'
import AdmZip from 'adm-zip'
import { createHash } from 'node:crypto'
import { readFileSync, rmSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

export interface ApkgNote {
  guidSeed: string // stable per item so re-importing updates instead of duplicating
  fields: string[]
  tags: string[]
}

export interface ApkgInput {
  modelId?: number // reuse the id of the note type already in the user's Anki so imports don't create "Name+" copies
  deckName: string
  modelName: string
  fieldNames: string[]
  front: string
  back: string
  css: string
  notes: ApkgNote[]
  media: { filename: string; path: string }[]
}

const SCHEMA = `
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null,
  dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null,
  dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null,
  tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null,
  usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null,
  reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null,
  lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
`

const sha1 = (s: string): string => createHash('sha1').update(s, 'utf8').digest('hex')
/** Stable 13-digit id derived from a name (ms-timestamp-sized, like Anki's own ids). */
export const stableId = (name: string): number => 1_500_000_000_000 + (parseInt(sha1(name).slice(0, 10), 16) % 100_000_000_000)
export const stripHtml = (s: string): string => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()
const BASE91 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~'
export function guidFor(seed: string): string {
  let n = BigInt('0x' + sha1(seed).slice(0, 16))
  let out = ''
  while (n > 0n) {
    out = BASE91[Number(n % 91n)] + out
    n /= 91n
  }
  return out
}

export function writeApkg(input: ApkgInput, outFile: string): { notes: number; media: number } {
  const dir = mkdtempSync(join(tmpdir(), 'junko-apkg-'))
  try {
    const colPath = join(dir, 'collection.anki2')
    const db = new Database(colPath)
    db.exec(SCHEMA)
    const nowMs = Date.now()
    const nowS = Math.floor(nowMs / 1000)
    const mid = input.modelId ?? stableId(`model:${input.modelName}`)
    const did = stableId(`deck:${input.deckName}`)
    const model = {
      id: String(mid),
      name: input.modelName,
      type: 0,
      mod: nowS,
      usn: -1,
      sortf: 0,
      did,
      tmpls: [{ name: 'Card 1', ord: 0, qfmt: input.front, afmt: input.back, did: null, bqfmt: '', bafmt: '', bfont: '', bsize: 0 }],
      flds: input.fieldNames.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] })),
      css: input.css,
      latexPre: '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n',
      latexPost: '\\end{document}',
      latexsvg: false,
      req: [[0, 'any', [0]]],
      tags: [],
      vers: []
    }
    const deck = (id: number, name: string): Record<string, unknown> => ({
      id, name, desc: '', collapsed: false, browserCollapsed: false, dyn: 0, conf: 1, extendNew: 0, extendRev: 50,
      newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0], usn: -1, mod: nowS
    })
    const conf = { activeDecks: [1], curDeck: 1, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true, curModel: String(mid), nextPos: input.notes.length + 1, sortType: 'noteFld', sortBackwards: false, addToCur: true }
    const dconf = {
      1: {
        id: 1, name: 'Default', mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
        new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 7], order: 1, perDay: 20, separate: true },
        lapse: { delays: [10], leechAction: 0, leechFails: 8, minInt: 1, mult: 0 },
        rev: { bury: true, ease4: 1.3, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, minSpace: 1, perDay: 100 }
      }
    }
    db.prepare('INSERT INTO col VALUES(1,?,?,?,11,0,0,0,?,?,?,?,?)').run(
      nowS,
      nowMs,
      nowMs,
      JSON.stringify(conf),
      JSON.stringify({ [mid]: model }),
      JSON.stringify({ 1: deck(1, 'Default'), [did]: deck(did, input.deckName) }),
      JSON.stringify(dconf),
      '{}'
    )
    const insN = db.prepare('INSERT INTO notes VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    const insC = db.prepare('INSERT INTO cards VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    db.transaction(() => {
      input.notes.forEach((n, i) => {
        if (n.fields.length !== input.fieldNames.length) throw new Error('Field count mismatch')
        const nid = nowMs + i
        const first = stripHtml(n.fields[0])
        const tags = n.tags.length ? ` ${n.tags.join(' ')} ` : ''
        insN.run(nid, guidFor(n.guidSeed), mid, nowS, -1, tags, n.fields.join('\x1f'), first, parseInt(sha1(first).slice(0, 8), 16), 0, '')
        insC.run(nid, nid, did, 0, nowS, -1, 0, 0, i + 1, 0, 0, 0, 0, 0, 0, 0, 0, '')
      })
    })()
    db.close()
    const zip = new AdmZip()
    zip.addLocalFile(colPath)
    const mediaMap: Record<string, string> = {}
    const unique = [...new Map(input.media.map((m) => [m.filename, m])).values()]
    unique.forEach((m, i) => {
      mediaMap[String(i)] = m.filename
      zip.addFile(String(i), readFileSync(m.path))
    })
    zip.addFile('media', Buffer.from(JSON.stringify(mediaMap), 'utf8'))
    zip.writeZip(outFile)
    return { notes: input.notes.length, media: unique.length }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
