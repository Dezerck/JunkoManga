# JunkoManga

A Windows desktop reader for learning Japanese from raw manga:
**read → select text → understand the word → save the sentence → capture the panel → export to Anki → keep reading.**

- Library that references your existing folders (never copies, renames or modifies them). Folders or CBZ/ZIP, recursive import, natural sort, 第N巻 volume detection, covers, progress, favourites, collections, missing-folder relocation.
- Reader: single page, two-page spread, vertical scroll; right-to-left by default; fit width/height/window, wheel/keyboard zoom, drag to pan, thumbnails, slider, jump to page, bookmarks, fullscreen and distraction-free mode.
- Local OCR (comic-text-detector + manga-ocr on your GPU or CPU) with an invisible, zoom-aligned overlay of speech bubbles. Results are cached; unchanged pages are never re-processed. Manual regions, corrections, per-bubble/page re-runs, background prefetch and whole-volume/series batches with pause/resume/cancel. Optional custom HTTP OCR endpoint (only after explicit consent for that URL).
- Dictionary: offline JMdict + KANJIDIC2 with jisho.org fallback, deinflection (勝った→勝つ, 騙された→騙す, 食べている→食べる), furigana, part of speech, JLPT, common flag, kanji details, “Open on Jisho”.
- Sentence analysis with clickable words, hover glosses, conjugation labels; optional AI translation (Anthropic Claude or a local Ollama/OpenAI-compatible model), always labelled “AI-generated”.
- Vocabulary books, saved sentences with an adjustable context-image crop, CSV/JSON export, status tracking (New/Learning/Familiar/Mastered).
- Anki: AnkiConnect export (creates the “JunkoManga Sentence Mining” note type, uploads the manga crop) or a standalone `.apkg` that works without Anki running.
- Statistics that separate tracked numbers from estimates. Backups (one .zip including context images).

## Install

Download one of the files from `dist/`:

- `JunkoManga-Setup-1.0.0.exe` — installer (per-user, choose folder, Start-menu + desktop shortcut).
- `JunkoManga-Portable-1.0.0.exe` — single file, no install.

These builds are **not code-signed**. Windows SmartScreen may say “Windows protected your PC”; click *More info → Run anyway* if you trust the build.

### First run

The setup window offers two optional downloads (both can be done later in **Settings**):

1. **Offline dictionary** (~13 MB) — JMdict + KANJIDIC2. Without it, lookups go to jisho.org.
2. **OCR** — pick **NVIDIA GPU** (≈3.5 GB download, ≈1 s/page) or **CPU** (≈1 GB, slower). JunkoManga uses its bundled `uv` to create a private Python 3.11 environment in `%APPDATA%\JunkoManga\ocr-env`, installs PyTorch + manga-ocr + comic-text-detector, and downloads the models (~450 MB, cached in `%USERPROFILE%\.cache`). Nothing touches your system Python.

## Using it

1. **Library → Import folder** and pick the parent folder that contains your volume folders (or drag it onto the window). Check the detected series/volume numbers, untick anything you don't want, import.
2. Open a volume. Pages are OCR'd as you read (plus a few pages ahead). Point at text to see the bubble outlines; click a bubble.
3. Click a word in the bubble card (or select part of it) — the right panel shows the dictionary entry. **V** saves the word, **S** saves the sentence with a context image (bubble / larger panel / custom crop / full page).
4. **Anki Export**: test the AnkiConnect connection, choose a deck, send new items — or save an `.apkg`.
5. Saved items link back to their page: *Open source page* jumps there and highlights the bubble.

### Keyboard shortcuts (change them in Settings)

| Key | Action | Key | Action |
|---|---|---|---|
| ← / → | next / previous page (RTL) | Space | advance |
| O | toggle OCR overlay | D | focus dictionary |
| V | save word | S | save sentence |
| C | capture context image | A | Anki card preview |
| B | bookmark | F | fullscreen |
| R | draw an OCR region | Z | distraction-free mode |
| Ctrl+F | dictionary search | Ctrl + = / − / 0 | zoom in / out / reset |
| Esc | close / deselect | | |

Shortcuts are ignored while typing in a text field.

### Anki setup

1. Install Anki (ankiweb.net) and open it.
2. *Tools → Add-ons → Get Add-ons…*, code **2055492159** (AnkiConnect), restart Anki.
3. In JunkoManga: **Anki Export → Test connection**. The first export creates the deck and the note type with fields
   `Expression, TargetWord, Reading, Furigana, Definition, Translation, ContextImage, GrammarNotes, PersonalNotes, Source, Volume, Page`.

JunkoManga only connects to AnkiConnect on this computer (127.0.0.1 / localhost). No Anki? Use **.apkg** export and import the file into Anki (desktop, AnkiDroid, AnkiMobile) later.

## Privacy

- Manga images are read from your folders and never uploaded, except to a custom OCR endpoint you configure *and* explicitly consent to for that exact URL.
- Optional AI translation sends only the selected line of text to the provider you choose.
- API keys are encrypted with Windows secure storage (Electron `safeStorage`).

## Data locations

| What | Where |
|---|---|
| Library, vocabulary, sentences, settings | `%APPDATA%\JunkoManga\junkomanga.db` |
| Context images, custom covers | `%APPDATA%\JunkoManga\media` |
| Offline dictionary | `%APPDATA%\JunkoManga\dictionary.db` |
| Thumbnails/temp | `%APPDATA%\JunkoManga\cache` (safe to clear) |
| OCR Python env | `%APPDATA%\JunkoManga\ocr-env` (configurable) |

**Settings → Data & backup** creates/restores a single .zip backup.

## Build from source

Requirements: Windows 10/11 x64, Node.js 20+ (22+ recommended), npm, and `resources/bin/uv.exe` (copy `uv.exe` from https://github.com/astral-sh/uv/releases — it is git-ignored because of its size).

```powershell
npm install
npm run dev        # development with hot reload
npm test           # unit tests (run under Electron's Node so the native SQLite module loads)
npm run typecheck
npm run e2e        # end-to-end acceptance run; see scripts/e2e.mjs for the env variables it needs
npm run dist       # builds dist/JunkoManga-Setup-*.exe and dist/JunkoManga-Portable-*.exe
```

Project layout:

```
src/main        Electron main process: database, library import, OCR queue + workers, dictionary, Anki, AI, backup, IPC
src/preload     the only bridge to the UI (one invoke channel, whitelisted events)
src/renderer    React UI (views/, components/, store.ts)
src/shared      types and default settings shared by both sides
python          OCR worker (JSON lines over stdin/stdout)
scripts         e2e test, .apkg inspector, license collector, icon generator
docs            progress log and troubleshooting
```

See [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) and [docs/PROGRESS.md](docs/PROGRESS.md).

## Credits

Dictionary data: JMdict and KANJIDIC2 © EDRDG (CC BY-SA 4.0). OCR: manga-ocr (Apache-2.0) and comic-text-detector/mokuro (GPL-3.0), installed separately on your PC. Full notices: `resources/licenses/`.
