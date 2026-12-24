import Database from 'better-sqlite3'
import { app } from 'electron'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'

// JUNKO_DATA_DIR lets tests and portable setups use an isolated data folder.
export const dataDir = process.env.JUNKO_DATA_DIR || app.getPath('userData')
export const mediaDir = join(dataDir, 'media')
export const thumbDir = join(dataDir, 'cache', 'thumbs')
export const tmpDir = join(dataDir, 'cache', 'tmp')
for (const d of [dataDir, mediaDir, thumbDir, tmpDir]) mkdirSync(d, { recursive: true })

const MIGRATIONS: string[] = [
  `
  CREATE TABLE series(id INTEGER PRIMARY KEY, title TEXT NOT NULL, author TEXT, custom_cover TEXT,
    favorite INTEGER NOT NULL DEFAULT 0, created_at INTEGER, updated_at INTEGER);
  CREATE TABLE volumes(id INTEGER PRIMARY KEY, series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
    title TEXT NOT NULL, number REAL, folder_path TEXT NOT NULL UNIQUE, source_type TEXT NOT NULL DEFAULT 'folder',
    cover_page_id INTEGER, page_count INTEGER NOT NULL DEFAULT 0, missing INTEGER NOT NULL DEFAULT 0, created_at INTEGER);
  CREATE TABLE pages(id INTEGER PRIMARY KEY, volume_id INTEGER NOT NULL REFERENCES volumes(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL, file_name TEXT NOT NULL, width INTEGER, height INTEGER, is_cover INTEGER NOT NULL DEFAULT 0,
    ocr_status TEXT NOT NULL DEFAULT 'none', ocr_hash TEXT, ocr_error TEXT, UNIQUE(volume_id, idx));
  CREATE INDEX ix_pages_ocr ON pages(ocr_status);
  CREATE TABLE reading_progress(volume_id INTEGER PRIMARY KEY REFERENCES volumes(id) ON DELETE CASCADE,
    page_idx INTEGER NOT NULL DEFAULT 0, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER);
  CREATE TABLE bookmarks(id INTEGER PRIMARY KEY, page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '', created_at INTEGER);
  CREATE TABLE collections(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
  CREATE TABLE collection_series(collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE, PRIMARY KEY(collection_id, series_id));
  CREATE TABLE ocr_regions(id INTEGER PRIMARY KEY, page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, lines TEXT NOT NULL DEFAULT '[]',
    text TEXT NOT NULL DEFAULT '', corrected_text TEXT, vertical INTEGER NOT NULL DEFAULT 1,
    reading_order INTEGER NOT NULL DEFAULT 0, confidence REAL, model TEXT NOT NULL DEFAULT '',
    manual INTEGER NOT NULL DEFAULT 0, created_at INTEGER);
  CREATE INDEX ix_regions_page ON ocr_regions(page_id);
  CREATE TABLE dictionary_cache(key TEXT PRIMARY KEY, json TEXT NOT NULL, fetched_at INTEGER NOT NULL);
  CREATE TABLE vocab_books(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at INTEGER);
  CREATE TABLE vocab_entries(id INTEGER PRIMARY KEY, word TEXT NOT NULL, dict_form TEXT NOT NULL, reading TEXT NOT NULL DEFAULT '',
    furigana TEXT NOT NULL DEFAULT '', definitions TEXT NOT NULL DEFAULT '', pos TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '', page_id INTEGER REFERENCES pages(id) ON DELETE SET NULL,
    region_id INTEGER, series_title TEXT NOT NULL DEFAULT '', volume_number REAL, page_number INTEGER, image TEXT,
    tags TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'new', anki_note_id INTEGER, anki_exported_at INTEGER,
    created_at INTEGER, updated_at INTEGER);
  CREATE INDEX ix_vocab_form ON vocab_entries(dict_form, reading);
  CREATE TABLE vocab_memberships(book_id INTEGER NOT NULL REFERENCES vocab_books(id) ON DELETE CASCADE,
    entry_id INTEGER NOT NULL REFERENCES vocab_entries(id) ON DELETE CASCADE, PRIMARY KEY(book_id, entry_id));
  CREATE TABLE sentences(id INTEGER PRIMARY KEY, text TEXT NOT NULL, ocr_text TEXT NOT NULL DEFAULT '',
    target_word TEXT NOT NULL DEFAULT '', dict_form TEXT NOT NULL DEFAULT '', reading TEXT NOT NULL DEFAULT '',
    furigana TEXT NOT NULL DEFAULT '', definition TEXT NOT NULL DEFAULT '', translation TEXT NOT NULL DEFAULT '',
    breakdown TEXT NOT NULL DEFAULT '', grammar_notes TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
    page_id INTEGER REFERENCES pages(id) ON DELETE SET NULL, region_id INTEGER, series_title TEXT NOT NULL DEFAULT '',
    volume_number REAL, page_number INTEGER, crop TEXT, image TEXT, tags TEXT NOT NULL DEFAULT '[]',
    anki_note_id INTEGER, anki_exported_at INTEGER, created_at INTEGER, updated_at INTEGER);
  CREATE TABLE anki_exports(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, item_id INTEGER NOT NULL, method TEXT NOT NULL,
    note_id INTEGER, deck TEXT, exported_at INTEGER NOT NULL, ok INTEGER NOT NULL, error TEXT);
  CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE reading_sessions(id INTEGER PRIMARY KEY, volume_id INTEGER, started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL, pages_turned INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE page_reads(page_id INTEGER PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE, first_read_at INTEGER NOT NULL);
  `,
  // Double-page spreads: detection results per adjacent page pair plus the user's decisions (presentation only).
  `
  CREATE TABLE page_spreads(volume_id INTEGER NOT NULL REFERENCES volumes(id) ON DELETE CASCADE,
    first_page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    second_page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    auto_confidence REAL, auto_version TEXT, manual TEXT CHECK (manual IN ('linked', 'unlinked')),
    swapped INTEGER NOT NULL DEFAULT 0, seam TEXT, updated_at INTEGER, PRIMARY KEY(first_page_id, second_page_id));
  CREATE INDEX ix_spreads_volume ON page_spreads(volume_id);
  `,
  // Readings the user corrected (character names and the like), applied wherever text is tokenized.
  `CREATE TABLE custom_readings(surface TEXT PRIMARY KEY, reading TEXT NOT NULL);`,
  // Novels: text books (EPUB, TXT, PDF text, web). A web chapter's html stays NULL until it is first opened.
  `
  CREATE TABLE novels(id INTEGER PRIMARY KEY, title TEXT NOT NULL, author TEXT, source TEXT NOT NULL, location TEXT NOT NULL,
    cover TEXT, media_dir TEXT, chapter_idx INTEGER NOT NULL DEFAULT 0, position REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, last_read_at INTEGER);
  CREATE TABLE novel_chapters(novel_id INTEGER NOT NULL REFERENCES novels(id) ON DELETE CASCADE, idx INTEGER NOT NULL,
    title TEXT NOT NULL DEFAULT '', part TEXT NOT NULL DEFAULT '', url TEXT, html TEXT, PRIMARY KEY(novel_id, idx));
  `,
  // Novel series (volumes imported from one folder) and novel bookmarks.
  `
  ALTER TABLE novels ADD COLUMN series TEXT;
  ALTER TABLE novels ADD COLUMN volume REAL;
  CREATE TABLE novel_bookmarks(id INTEGER PRIMARY KEY, novel_id INTEGER NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    chapter_idx INTEGER NOT NULL, position REAL NOT NULL, snippet TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
  `,
  // A novel series' custom cover, and novel series in collections (both keyed by the series name).
  `
  CREATE TABLE novel_series(name TEXT PRIMARY KEY, cover TEXT);
  CREATE TABLE collection_novels(collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE, series TEXT NOT NULL,
    PRIMARY KEY(collection_id, series));
  `,
  // Characters for name lookup, per series. Facts carry the reading position they become visible from
  // (null = the character's first appearance), so earlier pages never show later details.
  `
  CREATE TABLE characters(id INTEGER PRIMARY KEY, series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
    volume_id INTEGER NOT NULL, page_idx INTEGER NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX ix_characters_series ON characters(series_id);
  CREATE TABLE character_facts(id INTEGER PRIMARY KEY, character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, value TEXT NOT NULL, reading TEXT NOT NULL DEFAULT '', romaji TEXT NOT NULL DEFAULT '',
    volume_id INTEGER, page_idx INTEGER, created_at INTEGER NOT NULL);
  CREATE INDEX ix_character_facts ON character_facts(character_id);
  `,
  // Language of each volume and novel. Novels already here count as English when most of their chapters have no Japanese characters.
  `
  ALTER TABLE volumes ADD COLUMN language TEXT NOT NULL DEFAULT 'ja';
  ALTER TABLE novels ADD COLUMN language TEXT NOT NULL DEFAULT 'ja';
  UPDATE novels SET language = 'en' WHERE (SELECT avg(html GLOB '*[ぁ-鿿]*') FROM novel_chapters c WHERE c.novel_id = novels.id AND html IS NOT NULL) < 0.5;
  `
]

function open(file: string): Database.Database {
  const d = new Database(file)
  d.pragma('journal_mode = WAL') // crash-safe writes; interrupted transactions roll back
  d.pragma('foreign_keys = ON')
  d.pragma('synchronous = NORMAL')
  const version = d.pragma('user_version', { simple: true }) as number
  for (let v = version; v < MIGRATIONS.length; v++) {
    d.transaction(() => {
      d.exec(MIGRATIONS[v])
      d.pragma(`user_version = ${v + 1}`)
    })()
  }
  return d
}

export const dbFile = join(dataDir, 'junkomanga.db')
export let db = open(dbFile)

/** Used by restore: close, swap the file, reopen. */
export function reopen(): void {
  db.close()
  db = open(dbFile)
}

export const now = (): number => Date.now()
