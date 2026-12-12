# JunkoManga — progress log

Last updated: 2026-12-11 (navigation animations and double-page spreads).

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

**Navigation animations and double-page spreads (2026-12-11)**
- Library → series → back uses the View Transition API: the clicked cover and title morph into the series screen, headers slide and fade, and the volume covers rise in with a short stagger. The volume list and the first 18 cover thumbnails load and decode before the first frame (180 ms cap; prefetched on hover). Library scroll position comes back on return. Clicks during a transition reach the new screen; a newer navigation cancels a pending one. Reduced motion means an instant switch.
- Spread detection (`src/shared/spread.ts`) compares luminance profiles along the shared edge: best normalised cross-correlation within ±10 px of vertical shift, mean absolute difference, and contrast balance. Blank margins score 0, and a frame that repeats every other page is capped at 0.25. Page numbers being odd or even play no part. Pages need matching size; landscape pages are never paired. Auto-link at ≥ 0.55, suggest from 0.30. Tuned on 1,987 real seams of 嘘喰い 41–49: 102 of 103 labelled spreads found, 1 labelled false positive, which is dropped because it overlaps a stronger pair.
- Detection runs in the renderer: off-thread `createImageBitmap` decode at height 480 reads only the edge columns, nearest pages first. Results are cached per page pair and algorithm version in the `page_spreads` table (migration 2).
- Manual control: toolbar spread panel (link with next/previous, unlink, swap sides, reset, seam trim 0–8 % and vertical offset ±5 %, detection switch), thumbnail context menu, Ctrl-click two thumbnails → *Combine pages*, and a suggestion bar. Manual links and unlinks beat detection and persist. Nothing touches the image files.
- Spreads render as one seamless unit. Each half is a full `PageView` inside a clipping box, so OCR overlays stay aligned. One page turn passes the whole spread, in every reading mode.
- Sentence capture on a spread composes both pages in the main process (`saveSpreadCrop`). The crop JSON carries the spread, so re-editing in Saved Sentences reuses it. The sentence's page is the page the bubble is on (previously the first visible page, which was wrong for the second page of a two-page view).
- Fixed in passing: after a restart with a persisted OCR queue (restored paused), the page on screen was never OCR'd. The pause now holds background work only. After *Jump to page*, arrow keys turn pages again. Escape closes the spread panel.

## Pending / not implemented

- **Horizontal continuous-scroll mode.** Only single, double and vertical modes exist. Path: a horizontal variant of the vertical virtualised list.
- **Example sentences in dictionary entries.** jmdict-simplified's `jmdict-eng` build has none, and Jisho's API doesn't return them. Path: import the `jmdict-examples-eng` release asset and render `senses[].examples`.
- **"Larger panel" crop** grows the bubble box by a fixed ratio rather than detecting panel borders.
- **Reading order** uses a right-to-left column-band heuristic. Unusual layouts may order bubbles oddly; the order only affects numbering.
- **OCR confidence**: comic-text-detector's block score is stored, and manga-ocr gives no text confidence. In practice the value is 1.0.
- **Code signing**: none. Installers are unsigned.

## Known issues

- Spread detection needs artwork that crosses the seam. Spreads split along a white gutter or a panel border score low, and are linked by hand. On vol. 41–49, one labelled spread (49 p. 86–87, score 0.28) is missed.
- While the OCR queue is paused, pages you open are still OCR'd; only background prefetch and batches wait.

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

**Spread / animation run (2026-12-11)**, `node scripts/e2e.mjs --skip-anki`: 39 passed, 0 failed, AnkiConnect skipped by flag (the `.apkg` path is checked). New checks:

| ID | Check | Result |
|---|---|---|
| nav1 | Series opens with cover/title morph; cover decoded before first frame | 429 ms, ~190 fps |
| nav2 | Back reverses; library scroll restored | 415 ms; scrollTop 484 → 484 |
| nav3 | Rapid open/back, interrupted transitions | 12 transitions, nothing left behind |
| nav4 | Reduced motion | no transition |
| sp1 | Auto-detect vol. 41 | 219 seams; linked 5–6, 47–48, 89–90, 105–106, 111–112, 117–118, 133–134, 169–170; suggested 31–32, 175–176, 203–204, 211–212 |
| sp2 | RTL placement, no gap | first page right; seam −0.5 px (deliberate overlap) |
| sp3 | OCR + lookup on both halves | pass |
| sp4 | Zoom/pan together, overlays aligned | max error 0.004 % |
| sp5–6 | Capture across both pages; source page kept; in `.apkg` | 1200×853 image |
| sp7 | One turn per spread, no page twice | pass |
| sp8–10 | Link, swap, trim, thumbnail menu, Ctrl-select, reset, unlink; OCR not rerun | pass |
| sp11 | Landscape page alone (single and two-page) | pass |
| sp12 | Decisions persist after restart | pass |
| 19 | Originals unchanged | 1,996 files |

Upgrade check: a copy of a database written by the previous build (schema v1: 1 sentence, 1 word, 1 bookmark, resume at p. 6) opened with the new build, migrated to v2, kept all data, and scored all 219 seams within ~3 s of opening the volume.

**Unit tests**: `npm test` — 31 passed (adds `tests/spread.test.ts`: scoring, repeated frames, LTR/RTL edges, manual-over-auto resolution, grouping with spreads and landscape pages, seam layout and coordinate mapping).

## Packaging (acceptance item 20)

### Original 1.0.0 build

`npm run dist` → `dist/JunkoManga-Setup-1.0.0.exe` (NSIS, per-user, 167 MB) and `dist/JunkoManga-Portable-1.0.0.exe` (151 MB). The portable exe was launched: its window "JunkoManga" opened from its temp extraction, then it was closed. **Not code-signed** (no certificate configured; electron-builder skipped signing).

`npm run verify:packaged` (scripts/verify-packaged.mjs), 10/10 passed on both `dist/win-unpacked` and a silent install of the NSIS installer (`/S /D=…`, then uninstalled with `Uninstall JunkoManga.exe /S`). It covers:
- bundled `uv.exe`, the OCR worker script and the license files;
- the kuromoji dictionary unpacked from asar;
- the first-run setup window;
- dictionary download plus import through the worker thread inside `app.asar`;
- tokenizer and deinflection;
- OCR of a real page on CUDA through the packaged worker (8 regions);
- no renderer errors.

### Spread and navigation build (`e1e279e`, 2026-12-11)

The first packaged smoke run passed its four resource checks and exited during Electron startup. The verifier now gives each run its own Chromium profile and JunkoManga database. This keeps the single-instance lock independent of an open reader. Successful runs remove their temporary data.

| Release check | Observed result |
|---|---|
| Unpacked Windows app | Opened first-run setup in a fresh profile. Downloaded and imported JMdict and KANJIDIC2, version `3.6.2+20261208010459`. |
| Reader and OCR | Imported a copy of `00012.jpeg` from volume 41 and opened it through the library. The packaged worker recognized eight text regions using the existing OCR environment. |
| Tokenization and offline dictionary | Selected the recognized text 知らなければ. The reader showed the dictionary form 知る, identified the negative conditional, and displayed the gloss “to know.” |
| Portable executable | Launched the portable wrapper with a second fresh profile. Its first-run window opened while the unpacked reader was still running. |
| Installer and portable payloads | Extracted the embedded application archive from each executable. All 166 relative paths and SHA-256 digests in each matched `dist/win-unpacked`. |

Type-check and all 31 unit tests passed again. The desktop checks above exercised the rebuilt app directly. The Playwright run from the restricted shell exited before Electron's debugger started, including with an isolated profile. The 10/10 automated result and silent install/uninstall above apply to the original build.
