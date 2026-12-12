# Troubleshooting

## Windows says “Windows protected your PC”
The build is not code-signed. Click **More info → Run anyway**. If your organisation blocks unsigned apps, build from source instead.

## OCR
| Symptom | Fix |
|---|---|
| “Local OCR is not installed yet” | Settings › OCR › choose GPU or CPU. Needs ~3–6 GB free disk and an internet connection for the one-time download. |
| Setup fails during `pip install` | Check the last line shown under the progress bar. Usually a network/proxy problem — retry; the installer resumes (`--allow-existing`). Antivirus quarantining `uv.exe` or `python.exe` also breaks it. |
| Worker status “error”, message mentions CUDA | Update the NVIDIA driver, or set Settings › OCR › Device to **CPU** and press *Restart worker*. |
| First page takes 10–60 s | Normal once per session: models are loaded into memory. Following pages take ~1 s on GPU. |
| A bubble was missed | Press **R** (or the dashed-box tool) and drag around it — it's OCR'd on its own. |
| Text is wrong | Click the bubble → pencil icon → correct it. Corrections are kept even if the page is OCR'd again. |
| Custom endpoint: pages stay unprocessed and the app opens Settings › OCR | Settings › OCR › tick the consent box for that exact URL. Changing the URL resets consent. |
| Want OCR on another disk | Settings › OCR › Python environment folder, then run setup again for that folder. |

## Dictionary
- **“The offline dictionary is not installed”** — Settings › Dictionary › Download. Lookups still work through jisho.org meanwhile.
- **jisho.org errors / rate limit** — results are cached for 14 days; requests are spaced automatically. Offline JMdict avoids this entirely.

## Anki
| Symptom | Fix |
|---|---|
| “Could not reach AnkiConnect…” | Start Anki; install add-on **2055492159**; restart Anki. |
| AnkiConnect URL rejected | JunkoManga only talks to `127.0.0.1`/`localhost`. Fix the address in Settings › Anki & images. |
| “duplicate” | Anki already has a note with the same first field (the sentence) in that deck — e.g. you exported the sentence and then a word saved from the same bubble. Edit one of them, or use a different deck. |
| Exporting to your own note type fails | Anki Export › map at least one field. |
| Images missing in Anki | Images are uploaded with the note. If you deleted the context image in JunkoManga before exporting, re-capture it. |

## Library
- **Volume shows “folder missing”** — the folder was moved or the drive isn't connected. Library › *Relocate missing* (searches a folder you pick) or edit the volume › *Relocate*.
- **Wrong volume number / series** — fix it in the import table before importing, or later via the pencil on the volume/series.

## Data
- Everything lives in `%APPDATA%\JunkoManga`. Back it up from Settings › Data & backup.
- A failed restore keeps your current data; a successful one keeps the previous database as `junkomanga.db.before-restore`.
- Deleting `cache\` is always safe.

## Development
- `better-sqlite3` “was compiled against a different Node.js version”: run `npx electron-builder install-app-deps`. Unit tests must run through `npm test` (Electron's Node), not plain `npx vitest`.
- `npm install` warns about the Node engine on Node 20 — harmless; native modules are rebuilt for Electron.
