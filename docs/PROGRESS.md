# JunkoManga — progress log

Last updated: 2026-12-11.

## Status

All five phases are implemented. The end-to-end acceptance run passes on real raw manga (嘘喰い vol. 41–49, 1,996 JPEG files) with GPU OCR, the offline dictionary and a live Anki + AnkiConnect.

## Implemented

**Foundation**
- Electron 45, React 19, Vite 8 (electron-vite), Tailwind 4, Radix primitives, Lucide icons.
- SQLite (better-sqlite3, WAL) with versioned migrations, in `%APPDATA%\JunkoManga`.
- Secure IPC: `contextIsolation`, sandboxed renderer, one whitelisted `invoke` channel with a sender check, and a navigation/new-window guard.
- A custom `junko://` protocol serves page images, thumbnails and saved media, with a path-traversal guard.
- Secrets (AI key, OCR endpoint auth) are stored with Electron `safeStorage`.

**Library**
- Import a single or parent folder recursively, by button or drag-and-drop.
- JPEG/PNG/WebP/BMP, plus CBZ/ZIP archives.
- Natural sort, Unicode paths, and volume detection for 第N巻 / Vol. / bare numbers. The author is taken from `[author]`.
- Cover detection. A duplicate cover (byte-identical to a page) gets a manual skip option.
- Editable import table. Metadata editing, custom series covers, favourites, collections, search and filter.
- Missing-folder detection, and relocation per volume or by search root.
- Originals are only ever read.

**Reader**
- Single page, two-page spread (cover alone optional) and vertical scroll. RTL by default, LTR optional.
- Fit window/height/width, zoom (buttons, Ctrl ± 0, wheel), drag to pan, edge-click navigation.
- Thumbnail strip (virtualised), slider, jump to page, bookmarks.
- Progress save and restore, fullscreen, distraction-free mode, configurable shortcuts, image preloading.

**OCR**
- Local worker: comic-text-detector + manga-ocr through mokuro's pipeline, in an isolated uv-managed Python 3.11 env, running on CUDA or CPU.
- Regions are stored with a normalized box, line polygons, text, direction, reading order, model name and manual/corrected flags.
- The cache is keyed by the image's SHA-1, so unchanged pages are never re-OCR'd.
- Queue: "now", prefetch and batch (volume/series) priorities, with pause/resume/cancel, retry failed, and a persisted queue.
- Invisible overlay with hover highlight, selection and a right-click menu.
- Edit text, add a manual region (with OCR), reprocess a bubble or page, delete a region, toggle the overlay.
- Custom HTTP provider: JSON/multipart, headers, secret auth, timeout, dot-path response mapping, optional async webhook on 127.0.0.1. It refuses to send anything until the user consents for that exact URL.
- First-run setup wizard with progress.

**Dictionary**
- Offline JMdict + KANJIDIC2 (jmdict-simplified 3.6.2), downloaded and indexed in a worker thread.
- jisho.org fallback with a 14-day cache, request spacing, 429 handling and stale-cache fallback offline.
- Search by kanji, kana, romaji or English (FTS5).
- Deinflection via kuromoji base forms plus conjugation labels.
- Shows furigana, POS, common flag, JLPT, alternative spellings, kanji info, attribution and "Open on Jisho".

**Sentence analysis**
- Clickable word segments, mouse-selection lookup and hover glosses.
- Particle/conjugation breakdown. Romaji is off by default.
- Optional AI explanation (Anthropic Claude `claude-opus-5-5` with server-side refusal fallbacks, or any OpenAI-compatible/Ollama server), always labelled "AI-generated", with a spoiler-free prompt option.

**Vocabulary books**
- Multiple books, multi-membership, and search/sort (including frequency in your read manga).
- Inline edit, bulk status/book/delete, duplicate detection.
- CSV (Excel-friendly BOM) and JSON export.
- Jump to source page, context image, status New/Learning/Familiar/Mastered, saved-word highlighting in the reader.

**Saved sentences**
- All fields. Context-image editor with bubble / larger panel / custom drag-and-resize crop / full page, plus a live preview. Re-cropping works later.
- Images are saved in `media/context`. Search, tag filter, group by volume, export.
- "Open source page" reopens the page and highlights the bubble.

**Anki**
- AnkiConnect (loopback only): test connection, decks/note types, auto-create deck and the "JunkoManga Sentence Mining" note type.
- Field mapping for other note types, media upload, tags, duplicate reporting, update of already-exported notes, bulk export, push templates.
- Standalone `.apkg` (schema 11 collection + media). When Anki is running, it reuses the existing note type id so an import maps onto it.
- Customisable front/back/CSS templates (dark-mode aware), image placement front/back/both.
- Card preview, stable media file names, HTML escaping.

**Other**
- Statistics keep tracked numbers (pages, minutes, volumes, words, sentences, Anki exports, daily charts with a table view) separate from estimates (frequent words from OCR text). Anki review stats are not shown, because none are read.
- Settings for everything above, including a shortcut editor.
- Backup/restore: a single zip with a DB snapshot and media, validated by an integrity check, with a staged swap and rollback.
- Themes: dark, OLED, light. Accent colour, Japanese font choice, UI size, resizable/collapsible sidebars, custom title bar with native window controls.

## Pending / not implemented

- **Horizontal continuous-scroll mode.** Only single, double and vertical modes exist. Path: a horizontal variant of the vertical virtualised list.
- **Example sentences in dictionary entries.** jmdict-simplified's `jmdict-eng` build has none, and Jisho's API doesn't return them. Path: import the `jmdict-examples-eng` release asset and render `senses[].examples`.
- **"Larger panel" crop** grows the bubble box by a fixed ratio rather than detecting panel borders.
- **Reading order** uses a right-to-left column-band heuristic. Unusual layouts may order bubbles oddly; the order only affects numbering.
- **OCR confidence**: comic-text-detector's block score is stored, and manga-ocr gives no text confidence. In practice the value is 1.0.
- **Code signing**: none. Installers are unsigned.

## Known issues

- manga-ocr misreads some stylised display fonts. On vol. 41 p. 6 the logo-style 賭郎 is read as 賠郎. Users can correct the text, and corrections survive re-OCR.
- A word card and a sentence card made from the same bubble share their first field (the sentence), so Anki reports the second one as a duplicate. This is reported honestly; work around it with a separate deck.
- An `.apkg` exported while Anki is **closed** uses JunkoManga's own note type id. If the note type was created earlier by AnkiConnect, importing that file creates "JunkoManga Sentence Mining+".
- The renderer is a single ~1.2 MB chunk. That's fine for a local desktop app; no code splitting.

## Test results

**Unit tests**: `npm test` — 19 passed. Covered: file naming/volume parsing, reading order, tokenizer + deinflection (勝った/負けない/騙された/食べている), furigana, `.apkg` writer, note type id reuse.

**Type check**: `npm run typecheck` — clean.

**End-to-end** (`scripts/e2e.mjs`, Playwright driving the built app; isolated data folder; real manga; RTX 4060; Anki with AnkiConnect). Run 3, 2026-12-11: **28/28 passed.**

| # | Acceptance item | Result |
|---|---|---|
| 1 | Import parent folder with 9 volume folders | pass |
| 2 | Series 嘘喰い, author 迫稔雄, volumes 41–49 recognised | pass |
| 3 | Volumes shown in numeric order | pass |
| 4 | Pages in reading order (cover, 00001…) | pass |
| 5 | Text regions detected (10 on p.6, 16 s incl. model load) | pass |
| 6 | Vertical text recognised | pass |
| 7 | Bubble selected | pass |
| 8 | Word looked up | pass |
| 9 | Dictionary form, reading, English meaning shown; 騙された → 騙す | pass |
| 10 | Word saved to a new vocabulary book (with image) | pass |
| 11 | Sentence saved | pass |
| 12 | Context image captured with a custom crop, then edited to full page | pass |
| 13 | Restart: words, sentences, books, bookmarks and resume position persist | pass |
| 14 | Sentence + image exported through AnkiConnect; note id recorded | pass |
| 15 | Standalone `.apkg` written; imports into Anki on the existing note type | pass |
| 16 | Anki media is byte-identical to the saved manga crop (AnkiConnect and `.apkg`) | pass |
| 17 | Saved sentence opens its page and highlights the bubble | pass |
| 18 | Overlay alignment at fit, zoomed and panned: max error 0.004 % of page | pass |
| 19 | 1,996 original files unchanged (size, mtime, SHA-1) | pass |
| 20 | Windows executable built and launched | see Packaging |

Run 4 (`--no-build --skip-anki`, same day) added a CBZ check: a `.cbz` built from copies of three pages, stored out of order, imports as an archive volume with sorted pages that load through `junko://page`. Result: 23 passed, AnkiConnect skipped by flag.

The Anki test used the deck "JunkoManga Test" and deleted its notes afterwards. An earlier run (before the note-type-id fix) left an empty extra note type, "JunkoManga Sentence Mining+", in Anki. It holds no notes and can be deleted in Anki under *Tools › Manage Note Types*.

## Packaging (acceptance item 20)

`npm run dist` → `dist/JunkoManga-Setup-1.0.0.exe` (NSIS, per-user, 167 MB) and `dist/JunkoManga-Portable-1.0.0.exe` (151 MB). The portable exe was launched: its window "JunkoManga" opened from its temp extraction, then it was closed. **Not code-signed** (no certificate configured; electron-builder skipped signing).

`npm run verify:packaged` (scripts/verify-packaged.mjs), 10/10 passed on both `dist/win-unpacked` and a silent install of the NSIS installer (`/S /D=…`, then uninstalled with `Uninstall JunkoManga.exe /S`). It covers:
- bundled `uv.exe`, the OCR worker script and the license files;
- the kuromoji dictionary unpacked from asar;
- the first-run setup window;
- dictionary download plus import through the worker thread inside `app.asar`;
- tokenizer and deinflection;
- OCR of a real page on CUDA through the packaged worker (8 regions);
- no renderer errors.
