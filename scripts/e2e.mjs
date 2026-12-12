// End-to-end acceptance run against the built app (Playwright drives the real Electron window).
//
//   node scripts/e2e.mjs [--no-build] [--skip-anki]
//
// Env: JUNKO_E2E_MANGA  parent folder with volume folders (read-only; hashed before/after)
//      JUNKO_E2E_OCR_ENV existing OCR Python env (default .junko-dev/ocr-env)
// Uses an isolated data folder (.junko-dev/e2e-data); only dictionary.db is kept between runs.
// Anki: adds notes to the deck "JunkoManga Test", imports a test .apkg there, then deletes that deck's notes.
import { _electron as electron } from 'playwright'
import { createHash } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import AdmZip from 'adm-zip'

const ROOT = resolve(import.meta.dirname, '..')
const MANGA = process.env.JUNKO_E2E_MANGA ?? 'D:/Anime/Usogui v41-49b/Usogui v41-49b'
const OCR_ENV = process.env.JUNKO_E2E_OCR_ENV ?? join(ROOT, '.junko-dev', 'ocr-env')
const DATA = join(ROOT, '.junko-dev', 'e2e-data')
const OUT = join(ROOT, '.junko-dev', 'e2e-out')
const ANKI = 'http://127.0.0.1:8765'
const TEST_DECK = 'JunkoManga Test'
const args = new Set(process.argv.slice(2))

const results = []
function check(id, name, ok, detail = '') {
  results.push({ id, name, ok: ok === true ? 'pass' : ok === false ? 'FAIL' : ok, detail })
  console.log(`${ok === true ? 'PASS' : ok === false ? 'FAIL' : String(ok).toUpperCase()}  [${id}] ${name}${detail ? ` — ${detail}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, timeout, label) {
  const end = Date.now() + timeout
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v) return v
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`)
    await sleep(500)
  }
}

// --- original files fingerprint (acceptance 19) ---
function fingerprint(dir) {
  const out = {}
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else {
        const st = statSync(p)
        out[p.slice(dir.length)] = `${st.size}:${st.mtimeMs}:${createHash('sha1').update(readFileSync(p)).digest('hex')}`
      }
    }
  }
  walk(dir)
  return out
}

// --- app helpers ---
let app, win
async function launch() {
  // Own Electron profile, so a JunkoManga that is already open doesn't block this one (single-instance lock).
  app = await electron.launch({ args: [ROOT, `--user-data-dir=${join(DATA, 'electron-profile')}`], cwd: ROOT, env: { ...process.env, JUNKO_DATA_DIR: DATA, ELECTRON_RENDERER_URL: '' } })
  win = await app.firstWindow()
  win.on('pageerror', (e) => pageErrors.push(e.message))
  win.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()))
  await win.waitForLoadState('domcontentloaded')
  await win.waitForFunction(() => !!window.junko)
}
const pageErrors = []
const call = (method, ...a) => win.evaluate(([m, x]) => window.junko.invoke(m, ...x), [method, a])
const shot = (name) => win.screenshot({ path: join(OUT, `${name}.png`) })
const stubOpen = (p) => app.evaluate(({ dialog }, path) => void (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })), p)
const stubSave = (p) => app.evaluate(({ dialog }, path) => void (dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })), p)
const nav = (label) => win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: label }).click()

async function anki(action, params = {}) {
  const r = await fetch(ANKI, { method: 'POST', body: JSON.stringify({ action, version: 6, params }) })
  const j = await r.json()
  if (j.error) throw new Error(`${action}: ${j.error}`)
  return j.result
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  if (!args.has('--no-build')) execFileSync(process.execPath, [join(ROOT, 'node_modules/electron-vite/bin/electron-vite.js'), 'build'], { cwd: ROOT, stdio: 'inherit' })
  // Fresh data folder, but keep the downloaded dictionary to save time.
  if (existsSync(DATA)) for (const f of readdirSync(DATA)) if (!f.startsWith('dictionary.db')) rmSync(join(DATA, f), { recursive: true, force: true })
  mkdirSync(DATA, { recursive: true })

  console.log('Fingerprinting original manga files…')
  const before = fingerprint(MANGA)
  console.log(`${Object.keys(before).length} files`)

  await launch()
  // First-run wizard is shown on a fresh profile; skip it from the UI.
  await win.getByRole('button', { name: 'Skip for now' }).click()
  await call('settings.set', { ocrEnvPath: OCR_ENV })
  const status = await call('setup.status')
  check('setup', 'OCR environment detected', status.ocrInstalled, status.ocrEnvPath)
  if (!status.dictInstalled) {
    console.log('Installing offline dictionary (first run)…')
    await call('setup.installDictionary')
  }
  const st2 = await call('setup.status')
  check('setup', 'Offline dictionary installed', st2.dictInstalled && st2.kanjiInstalled, st2.dictVersion ?? '')

  // 1–3: import the parent folder through the UI.
  await stubOpen(MANGA)
  await win.getByRole('button', { name: 'Import folder' }).click()
  const importBtn = win.getByRole('button', { name: /^Import [1-9]\d* volumes?$/ })
  await importBtn.waitFor({ timeout: 300000 })
  const label = await importBtn.textContent()
  await shot('01-import-plan')
  await importBtn.click()
  const series = await until(async () => (await call('library.series')).find((s) => s.volumeCount >= 9), 120000, 'import')
  check(1, 'Import a parent folder with multiple volume folders', series.volumeCount === 9, `${label?.trim()}; ${series.volumeCount} volumes`)
  const vols = await call('library.volumes', series.id)
  const nums = vols.map((v) => v.number)
  check(2, 'Recognize series and volume numbers', series.title === '嘘喰い' && series.author === '迫稔雄' && JSON.stringify(nums) === JSON.stringify([41, 42, 43, 44, 45, 46, 47, 48, 49]), `${series.title} / ${series.author} / ${nums.join(',')}`)
  await win.getByRole('button', { name: `Open ${series.title}` }).click()
  await win.getByRole('button', { name: 'Read volume 41' }).waitFor()
  const cardOrder = await win.getByRole('button', { name: /^Read volume / }).evaluateAll((els) => els.map((e) => Number(e.getAttribute('aria-label').replace('Read volume ', ''))))
  check(3, 'Volumes displayed in numerical order', JSON.stringify(cardOrder) === JSON.stringify([41, 42, 43, 44, 45, 46, 47, 48, 49]), cardOrder.join(','))
  await shot('02-series')

  // 4: open volume 41.
  const v41 = vols.find((v) => v.number === 41)
  await win.getByRole('button', { name: 'Read volume 41' }).click()
  const pages = await call('library.pages', v41.id)
  const names = pages.map((p) => p.fileName)
  const expected = [...names.filter((n) => /cover/i.test(n)), ...names.filter((n) => !/cover/i.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))]
  await win.locator('img[alt="Page 1"]').waitFor()
  check(4, 'Open a volume; pages in reading order', JSON.stringify(names) === JSON.stringify(expected) && names[1] === '00001.jpeg', `${names.length} pages: ${names.slice(0, 3).join(', ')} …`)

  // 5–6: go to the page with dialogue and wait for OCR.
  const target = pages.find((p) => p.fileName === '00005.jpeg')
  await win.getByLabel('Jump to page').fill(String(target.idx + 1))
  await win.getByLabel('Jump to page').press('Enter')
  await win.locator(`[data-page-id="${target.id}"] img`).waitFor()
  console.log('Waiting for OCR (first run loads the models)…')
  const t0 = Date.now()
  const regions = await until(async () => {
    const r = await call('ocr.regions', target.id)
    return r.length ? r : undefined
  }, 600000, 'OCR regions')
  const ocrSecs = ((Date.now() - t0) / 1000).toFixed(1)
  await win.locator(`[data-page-id="${target.id}"] .region`).first().waitFor({ state: 'attached' })
  check(5, 'Detect Japanese text regions', regions.length > 0, `${regions.length} regions in ${ocrSecs}s`)
  const vertical = regions.filter((r) => r.vertical && /[\u3040-\u30ff\u4e00-\u9fff]/.test(r.text))
  vertical.sort((a, b) => b.text.length - a.text.length) // prefer a full sentence bubble
  check(6, 'Recognize vertical Japanese text', vertical.length > 0, vertical.slice(0, 3).map((r) => r.text).join(' | '))
  await shot('03-reader-ocr')

  // 7–9: select a bubble with a kanji word, click the word, read the dictionary panel.
  let picked = null
  for (const r of vertical) {
    await win.locator(`[data-region-id="${r.id}"]`).click()
    const tok = win.locator('.fixed [data-base]').filter({ hasText: /[\u4e00-\u9fff]/ })
    if (await tok.first().waitFor({ timeout: 8000 }).then(() => true, () => false)) {
      picked = { region: r, token: tok.first() }
      break
    }
  }
  check(7, 'Select a detected speech bubble', !!picked, picked ? picked.region.text : 'no bubble with a kanji token')
  const base = await picked.token.getAttribute('data-base')
  await picked.token.click()
  const entry = win.locator('#dict-results article').first()
  await entry.waitFor({ timeout: 30000 })
  const entryText = (await entry.innerText()).replace(/\s+/g, ' ')
  check(8, 'Look up an individual Japanese word', true, `clicked “${base}”`)
  const reading = await entry.locator('rt').first().textContent().catch(() => '')
  check(9, 'Show dictionary form, reading and English meaning', /[A-Za-z]{3,}/.test(entryText) && !!reading, entryText.slice(0, 140))
  await shot('04-dictionary')
  await win.locator('#dict-search').fill('騙された')
  await win.getByText('騙す', { exact: false }).first().waitFor({ timeout: 15000 })
  const deinf = await win.locator('#dict-search').locator('xpath=../..').innerText()
  check('9b', 'Deinflection 騙された → 騙す', /騙された\s*→\s*騙す/.test(deinf), deinf.replace(/\s+/g, ' ').slice(0, 80))
  // Look the clicked word up again so "Save word" uses it.
  await picked.token.click().catch(async () => {
    await win.locator(`[data-region-id="${picked.region.id}"]`).click()
    await win.locator(`.fixed [data-base="${base}"]`).first().click()
  })
  await entry.waitFor()

  // 10: save word into a new vocabulary book.
  await win.locator('body').press('v')
  const wordDlg = win.getByRole('dialog', { name: 'Save word' })
  await wordDlg.waitFor()
  await wordDlg.getByPlaceholder('New book name').fill('E2E Book')
  await wordDlg.getByRole('button', { name: 'Add' }).click()
  await wordDlg.getByText('E2E Book').waitFor()
  await wordDlg.getByRole('button', { name: /^(Save word|Add to books)$/ }).click()
  await wordDlg.waitFor({ state: 'detached' })
  const books = await call('vocab.books')
  const book = books.find((b) => b.name === 'E2E Book')
  const words = await call('vocab.list', { bookId: book?.id })
  check(10, 'Save the word to a vocabulary book', words.length === 1, words[0] ? `${words[0].dictForm} 【${words[0].reading}】 in “${book.name}”, image ${words[0].image ? 'yes' : 'no'}` : 'not saved')

  // 11–12: save the sentence with an adjusted context crop.
  await win.locator(`[data-region-id="${picked.region.id}"]`).click()
  await win.locator('body').press('s')
  const sDlg = win.getByRole('dialog', { name: 'Save sentence' })
  await sDlg.waitFor()
  await sDlg.getByRole('button', { name: 'Larger panel' }).click()
  const se = sDlg.locator('[aria-label="Crop area"] > span').nth(3)
  const b = await se.boundingBox()
  await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await win.mouse.down()
  await win.mouse.move(b.x - 25, b.y - 35, { steps: 6 })
  await win.mouse.up()
  await shot('05-save-sentence-crop')
  await sDlg.getByRole('button', { name: 'Save sentence' }).click()
  await sDlg.waitFor({ state: 'detached' })
  let [sent] = await call('sentences.list', {})
  check(11, 'Save the entire sentence', !!sent && sent.regionId === picked.region.id, sent ? `“${sent.text}” target=${sent.targetWord}` : 'not saved')
  const firstImage = sent?.image
  const cropOk = !!sent?.crop && !!firstImage && existsSync(join(DATA, 'media', firstImage))

  // Edit the context image afterwards from Saved Sentences.
  await nav('Saved Sentences')
  await win.getByRole('button', { name: 'Edit' }).first().click()
  const eDlg = win.getByRole('dialog', { name: 'Edit sentence' })
  await eDlg.getByRole('button', { name: /^Full (page|spread)$/ }).click() // page 6 forms a spread with page 5
  await eDlg.getByRole('button', { name: 'Save' }).click()
  await eDlg.waitFor({ state: 'detached' })
  ;[sent] = await call('sentences.list', {})
  const edited = sent.image !== firstImage && existsSync(join(DATA, 'media', sent.image)) && !existsSync(join(DATA, 'media', firstImage)) && sent.crop.w === 1
  check(12, 'Capture and edit a context image', cropOk && edited, `custom crop ${firstImage} → full page ${sent.image}`)
  await shot('06-saved-sentences')

  // 17: saved sentence links back to its page and highlights the bubble.
  await win.getByRole('button', { name: 'Open source page' }).first().click()
  await win.locator(`[data-region-id="${sent.regionId}"].selected`).waitFor({ timeout: 30000 })
  const counter = await win.getByText(new RegExp(`^(${target.idx}–)?${target.idx + 1}(–${target.idx + 2})? / ${pages.length}$`)).count()
  check(17, 'Saved sentence links back to its original page', counter > 0, `page ${target.idx + 1}, region ${sent.regionId} highlighted`)

  // 18: overlay alignment at several zoom levels and after panning.
  const misalign = async () => {
    const boxImg = await win.locator(`[data-page-id="${target.id}"] img`).boundingBox()
    let worst = 0
    for (const r of regions) {
      const bb = await win.locator(`[data-region-id="${r.id}"]`).boundingBox()
      if (!bb) continue
      worst = Math.max(worst, Math.abs((bb.x - boxImg.x) / boxImg.width - r.x), Math.abs((bb.y - boxImg.y) / boxImg.height - r.y), Math.abs(bb.width / boxImg.width - r.w), Math.abs(bb.height / boxImg.height - r.h))
    }
    return worst
  }
  await win.locator('body').press('Escape')
  const m1 = await misalign()
  await win.locator('body').press('Control+Equal')
  await win.locator('body').press('Control+Equal')
  await win.locator('body').press('Control+Equal')
  await sleep(300)
  const m2 = await misalign()
  const canvas = await win.locator(`[data-page-id="${target.id}"]`).boundingBox()
  await win.mouse.move(canvas.x + canvas.width / 2, canvas.y + 40)
  await win.mouse.down()
  await win.mouse.move(canvas.x + canvas.width / 2 - 120, canvas.y + 140, { steps: 5 })
  await win.mouse.up()
  const m3 = await misalign()
  await shot('07-zoomed')
  await win.locator('body').press('Control+Digit0')
  check(18, 'OCR overlays stay aligned when zooming and panning', Math.max(m1, m2, m3) < 0.004, `max error ${(Math.max(m1, m2, m3) * 100).toFixed(3)}% of page (fit, 3× zoom-in, panned)`)

  await call('bookmarks.add', target.id, 'e2e')
  await app.close()

  // 13: restart and verify persistence.
  await launch()
  const afterWords = await call('vocab.list', {})
  const afterSent = await call('sentences.list', {})
  const afterBooks = await call('vocab.books')
  const cont = await call('library.continue')
  const marks = await call('bookmarks.list')
  await nav('Continue Reading')
  await win.locator('main').getByRole('button', { name: /Vol\. 41 /}).click()
  const restored = await win
    .getByText(new RegExp(`^(${target.idx}–)?${target.idx + 1}(–${target.idx + 2})? / ${pages.length}$`))
    .waitFor({ timeout: 20000 })
    .then(() => true, () => false)
  check(13, 'Saved data persists after restart', afterWords.length === 1 && afterSent.length === 1 && afterBooks.some((b) => b.name === 'E2E Book') && cont[0]?.id === v41.id && marks.length === 1 && restored, `words ${afterWords.length}, sentences ${afterSent.length}, bookmarks ${marks.length}, resumed at page ${cont[0]?.progressIdx + 1}`)
  await shot('08-after-restart')

  // CBZ/ZIP import (built from copies of three pages; originals are only read).
  const cbz = join(OUT, 'e2e-sample 第1巻.cbz')
  const zip = new AdmZip()
  for (const f of ['00003.jpeg', '00001.jpeg', '00002.jpeg']) zip.addFile(`pages/${f}`, readFileSync(join(MANGA, readdirSync(MANGA)[0], f)))
  zip.writeZip(cbz)
  const plan = await call('library.scan', cbz)
  const pv = plan.volumes[0]
  await call('library.commit', [{ folderPath: pv.folderPath, seriesTitle: pv.seriesTitle, author: pv.author, number: pv.number, title: pv.title, coverFile: pv.coverFile, skipDuplicateCover: false }])
  const cbzSeries = (await call('library.series')).find((x) => x.title === pv.seriesTitle)
  const cbzVol = cbzSeries && (await call('library.volumes', cbzSeries.id))[0]
  const cbzPages = cbzVol ? await call('library.pages', cbzVol.id) : []
  const loads = cbzPages.length ? await win.evaluate((id) => fetch(`junko://page/${id}`).then((r) => r.ok && r.headers.get('content-type')), cbzPages[0].id) : false
  check('cbz', 'Import a CBZ archive', cbzVol?.sourceType === 'archive' && cbzVol.number === 1 && cbzPages.map((p) => p.fileName.split('/').pop()).join() === '00001.jpeg,00002.jpeg,00003.jpeg' && !!loads, `${pv.seriesTitle} #${cbzVol?.number}: ${cbzPages.map((p) => p.fileName).join(', ')} (${loads})`)

  await libraryNavTests(series)

  // 14–16: Anki.
  const mediaFile = join(DATA, 'media', afterSent[0].image)
  const mediaBytes = readFileSync(mediaFile)
  await call('settings.set', { ankiDeck: TEST_DECK })
  await stubSave(join(OUT, 'e2e-export.apkg'))
  rmSync(join(OUT, 'e2e-export.apkg'), { force: true })
  await nav('Saved Sentences')
  await win.getByRole('checkbox', { name: 'Select sentence' }).first().check()
  await win.getByRole('button', { name: '.apkg' }).click()
  await until(async () => existsSync(join(OUT, 'e2e-export.apkg')), 30000, '.apkg file')
  const apkg = JSON.parse(
    execFileSync('python', ['-I', join(ROOT, 'scripts', 'inspect_apkg.py'), join(OUT, 'e2e-export.apkg')], { encoding: 'utf8' })
  )
  const apkgImg = apkg.media.find((m) => m.sha1 === createHash('sha1').update(mediaBytes).digest('hex'))
  check(15, 'Export a standalone .apkg', apkg.notes.length === 1 && apkg.deck === TEST_DECK && apkg.model === 'JunkoManga Sentence Mining', `${apkg.notes.length} note, deck “${apkg.deck}”, ${apkg.media.length} media`)
  check('16a', '.apkg card contains the actual manga image', !!apkgImg && apkg.notes[0].fields.ContextImage.includes(`src="${apkgImg.name}"`), apkgImg ? `${apkgImg.name} (${apkgImg.bytes} bytes, identical to saved crop)` : 'image missing')

  if (args.has('--skip-anki')) check(14, 'Export through AnkiConnect', 'skipped', '--skip-anki')
  else {
    let launched = null
    const up = () => anki('version').then(() => true, () => false)
    if (!(await up())) {
      const exe = join(process.env.LOCALAPPDATA, 'Programs', 'Anki', 'Anki.exe')
      if (existsSync(exe)) {
        console.log('Starting Anki…')
        launched = spawn(exe, [], { detached: true, stdio: 'ignore' })
        launched.unref()
        await until(up, 180000, 'AnkiConnect').catch(() => {})
      }
    }
    if (!(await up())) check(14, 'Export through AnkiConnect', 'blocked', 'AnkiConnect not reachable on 127.0.0.1:8765')
    else {
      try {
        await win.getByRole('button', { name: 'Anki', exact: true }).click()
        const ids = await until(async () => {
          const n = await anki('findNotes', { query: `deck:"${TEST_DECK}"` })
          return n.length ? n : undefined
        }, 60000, 'note in Anki')
        const [info] = await anki('notesInfo', { notes: ids })
        const img = info.fields.ContextImage.value.match(/src="([^"]+)"/)?.[1]
        const stored = img ? await anki('retrieveMediaFile', { filename: img }) : false
        const same = !!stored && Buffer.from(stored, 'base64').equals(mediaBytes)
        check(14, 'Export sentence + context image through AnkiConnect', info.fields.Expression.value.replace(/<[^>]*>/g, '').includes(afterSent[0].text.slice(0, 4)) && !!img, `note ${info.noteId} in “${TEST_DECK}”, model ${info.modelName}`)
        check('16b', 'AnkiConnect card contains the actual manga image', same, img ? `${img} byte-identical to the saved crop` : 'no image')
        const local = await call('sentences.get', afterSent[0].id)
        check('14b', 'App records the Anki note id', local.ankiNoteId === info.noteId, String(local.ankiNoteId))
        // Word export + .apkg import into Anki.
        // A word card built from the same bubble has the same first field, so Anki may call it a duplicate — that is reported, not hidden.
        const vr = await call('anki.export', [{ kind: 'vocab', id: afterWords[0].id }], {})
        check('14c', 'Word export through AnkiConnect reports a real status', ['added', 'duplicate'].includes(vr[0].status), `${vr[0].status}${vr[0].error ? ': ' + vr[0].error : ''}`)
        // Re-export the .apkg now that Anki is up, so it reuses the note type id (no "Name+" copy on import).
        rmSync(join(OUT, 'e2e-export.apkg'), { force: true })
        await call('anki.apkg', [{ kind: 'sentence', id: afterSent[0].id }], join(OUT, 'e2e-export.apkg'))
        const modelsBefore = await anki('modelNames')
        const expected = 1 + (vr[0].status === 'added' ? 1 : 0) + 1
        const ok = await anki('importPackage', { path: join(OUT, 'e2e-export.apkg').replace(/\\/g, '/') })
        const all = await until(async () => {
          const n = await anki('findNotes', { query: `deck:"${TEST_DECK}"` })
          return n.length >= expected ? n : undefined
        }, 20000, 'imported note').catch(() => [])
        const newModels = (await anki('modelNames')).filter((m) => !modelsBefore.includes(m))
        check('15b', '.apkg imports into Anki onto the existing note type', ok && all.length === expected && newModels.length === 0, `${all.length}/${expected} notes in test deck${newModels.length ? `; new note types: ${newModels.join(', ')}` : ''}`)
      } finally {
        const leftover = await anki('findNotes', { query: `deck:"${TEST_DECK}"` }).catch(() => [])
        if (leftover.length) await anki('deleteNotes', { notes: leftover })
        await anki('deleteDecks', { decks: [TEST_DECK], cardsToo: true }).catch(() => {})
        const gone = await anki('findNotes', { query: `deck:"${TEST_DECK}"` }).catch(() => ['?'])
        check('cleanup', `Deleted test notes from “${TEST_DECK}”`, gone.length === 0, `${leftover.length} notes removed`)
        if (launched) await anki('guiExitAnki').catch(() => {})
      }
    }
  }

  const sp = await spreadTests(pages, v41)
  await app.close()
  await launch()
  await spreadPersistence(pages, v41, sp)
  await app.close()

  // 19: originals untouched.
  const after = fingerprint(MANGA)
  const changed = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k])
  check(19, 'Original manga files unchanged', changed.length === 0, `${Object.keys(after).length} files compared (size, mtime, SHA-1)${changed.length ? `; changed: ${changed.slice(0, 3).join(', ')}` : ''}`)
  check('errors', 'No renderer errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))
}

// ── Series ⇄ volumes navigation ────────────────────────────────────────────────────────────────────────────
const vtAfter = (n) =>
  win.waitForFunction((k) => window.__vt.length > k && window.__vt.at(-1).end && window.__vt.at(-1), n, { timeout: 10000 }).then((h) => h.jsonValue())
async function libraryNavTests(series) {
  // Twelve one-page series (copies of one page) so the grid scrolls.
  const src = readFileSync(join(MANGA, readdirSync(MANGA)[0], '00002.jpeg'))
  const items = []
  for (const L of 'ABCDEFGHIJKL') {
    const f = join(OUT, `e2e-shelf ${L} 第1巻.cbz`)
    const z = new AdmZip()
    z.addFile('p/00001.jpeg', src)
    z.writeZip(f)
    const pv = (await call('library.scan', f)).volumes[0]
    items.push({ folderPath: pv.folderPath, seriesTitle: pv.seriesTitle, author: pv.author, number: pv.number, title: pv.title, coverFile: pv.coverFile, skipDuplicateCover: false })
  }
  await call('library.commit', items)
  await nav('Library')
  if (await win.locator('[data-series-detail]').count()) await win.getByRole('button', { name: 'Back to library' }).click()
  const cards = win.locator('[data-series-card]')
  await until(async () => (await cards.count()) >= 14, 20000, 'library cards')
  // Record each view transition: whether it ran, which shared elements morphed, how long it took, frame gaps.
  await win.evaluate(() => {
    const start = document.startViewTransition.bind(document)
    window.__vt = []
    document.startViewTransition = (arg) => {
      const t = start(arg)
      const rec = { start: performance.now(), ready: null, end: null, morphs: [], coverLoaded: null, frames: [] }
      const tick = (ts) => (rec.end ? null : (rec.frames.push(ts), requestAnimationFrame(tick)))
      requestAnimationFrame(tick)
      t.ready.then(
        () => {
          rec.ready = 'ok'
          rec.morphs = document.getAnimations().map((a) => a.effect?.pseudoElement).filter(Boolean)
          const img = document.querySelector('[data-series-detail] [data-vt="cover"] img')
          rec.coverLoaded = img ? img.complete && img.naturalWidth > 0 : null
        },
        (e) => (rec.ready = String(e))
      )
      t.finished.then(() => (rec.end = performance.now()), () => (rec.end = performance.now()))
      window.__vt.push(rec)
      return t
    }
  })
  const leftovers = () => win.evaluate(() => [...document.querySelectorAll('*')].filter((e) => e.style.viewTransitionName).length + (document.documentElement.dataset.vt ? 1 : 0))
  const fps = (r) => {
    const gaps = r.frames.slice(1).map((t, i) => t - r.frames[i])
    return { fps: gaps.length ? Math.round(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)) : 0, worst: Math.round(Math.max(0, ...gaps)) }
  }
  const sc = win.locator('[data-library-scroll]')
  const s0 = await sc.evaluate((el) => ((el.scrollTop = el.scrollHeight), el.scrollTop))
  const last = cards.last()
  const lastId = await last.getAttribute('data-series-card')
  let n = await win.evaluate(() => window.__vt.length)
  await last.getByRole('button', { name: /^Open / }).click()
  await win.locator(`[data-series-detail="${lastId}"]`).waitFor()
  const fwd = await vtAfter(n)
  n++
  await win.getByRole('button', { name: 'Back to library' }).click()
  const back = await vtAfter(n)
  const s1 = await sc.evaluate((el) => el.scrollTop)
  const dur = (r) => Math.round(r.end - r.start)
  const morphed = (r) => ['vt-cover', 'vt-title'].every((k) => r.morphs.includes(`::view-transition-group(${k})`))
  const f1 = fps(fwd)
  const f2 = fps(back)
  check('nav1', 'Series opens with a shared cover/title transition', fwd.ready === 'ok' && morphed(fwd) && fwd.coverLoaded === true && dur(fwd) >= 250 && dur(fwd) <= 700, `${dur(fwd)} ms, ${f1.fps} fps (worst frame ${f1.worst} ms), cover image decoded before the first frame: ${fwd.coverLoaded}`)
  check('nav2', 'Back reverses the transition and restores the library scroll position', back.ready === 'ok' && morphed(back) && s0 > 0 && Math.abs(s1 - s0) <= 2, `${dur(back)} ms, ${f2.fps} fps; scrollTop ${s0} → ${s1}`)
  // Rapid open/close, interrupting transitions midway (clicks go through the transition overlay).
  for (let r = 0; r < 4; r++) {
    await sc.evaluate((el) => (el.scrollTop = 0))
    await cards.nth(r).getByRole('button', { name: /^Open / }).click()
    await win.locator('[data-series-detail]').waitFor()
    if (r % 2) await win.keyboard.press('Escape')
    else await win.evaluate(() => document.querySelector('[aria-label="Back to library"]').click())
  }
  await cards.nth(5).getByRole('button', { name: /^Open / }).click()
  await nav('Library') // sidebar Library while a series is open goes back too
  await win.locator('[data-library]').waitFor()
  await sleep(1200)
  const stuck = await leftovers()
  const pending = await win.evaluate(() => window.__vt.filter((r) => !r.end).length)
  check('nav3', 'Rapid open/back and interrupted transitions settle cleanly', stuck === 0 && pending === 0 && (await win.locator('[data-series-detail]').count()) === 0, `${await win.evaluate(() => window.__vt.length)} transitions, ${stuck} leftover names, ${pending} unfinished`)
  // Reduced motion: no transition at all.
  let rm = 'skipped'
  try {
    await win.emulateMedia({ reducedMotion: 'reduce' })
    n = await win.evaluate(() => window.__vt.length)
    await cards.first().getByRole('button', { name: /^Open / }).click()
    await win.locator('[data-series-detail]').waitFor()
    await win.getByRole('button', { name: 'Back to library' }).click()
    await win.locator('[data-library]').waitFor()
    rm = (await win.evaluate(() => window.__vt.length)) === n
  } finally {
    await win.emulateMedia({ reducedMotion: null }).catch(() => {})
  }
  check('nav4', 'Reduced motion switches screens instantly', rm, rm === true ? 'no view transition started' : String(rm))
  await shot('09-library-after-nav')
}

// ── Double-page spreads ────────────────────────────────────────────────────────────────────────────────────
const unitAttr = () => win.locator('[data-unit]').getAttribute('data-unit')
const waitUnit = (v, timeout = 15000) => win.waitForFunction((x) => document.querySelector('[data-unit]')?.getAttribute('data-unit') === x, v, { timeout })
async function jumpTo(n) {
  await win.getByLabel('Jump to page').fill(String(n))
  await win.getByLabel('Jump to page').press('Enter')
}
const imgBox = (pageId) => win.locator(`[data-page-id="${pageId}"] img`).first().boundingBox()
function jpegSize(buf) {
  for (let i = 2; i < buf.length - 9; ) {
    if (buf[i] !== 0xff) i++
    else if (buf[i + 1] >= 0xc0 && buf[i + 1] <= 0xc3) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }
    else i += 2 + buf.readUInt16BE(i + 2)
  }
  return { w: 0, h: 0 }
}
async function misalignOn(pageId, regs) {
  const img = await imgBox(pageId)
  let worst = 0
  for (const r of regs) {
    const bb = await win.locator(`[data-region-id="${r.id}"]`).boundingBox()
    if (!bb) continue
    worst = Math.max(worst, Math.abs((bb.x - img.x) / img.width - r.x), Math.abs((bb.y - img.y) / img.height - r.y), Math.abs(bb.width / img.width - r.w), Math.abs(bb.height / img.height - r.h))
  }
  return worst
}

async function spreadTests(pages, v41) {
  const id = (i) => pages[i].id
  const idxOf = new Map(pages.map((p) => [p.id, p.idx]))
  const row = async (a) => (await call('spreads.list', v41.id)).find((r) => r.firstPageId === id(a) && r.secondPageId === id(a + 1))
  await nav('Continue Reading')
  await win.locator('main').getByRole('button', { name: /Vol\. 41 / }).click()
  await win.locator('[data-unit]').waitFor()

  // Automatic detection (runs in the background while the volume is open).
  await until(async () => (await call('spreads.pending', v41.id, '1r')).length === 0, 300000, 'spread detection')
  const rows = await call('spreads.list', v41.id)
  const links = rows.filter((r) => r.autoConfidence >= 0.55).map((r) => idxOf.get(r.firstPageId)).sort((a, b) => a - b)
  const sure = [4, 46, 88, 110, 116, 132, 168] // labelled spreads detected with ≥ 0.8 in the offline evaluation
  const allowed = new Set([...sure, 104, 30, 174, 202, 210]) // plus borderline / suggestion-band pairs
  const sugg = rows.filter((r) => r.autoConfidence >= 0.3 && r.autoConfidence < 0.55).map((r) => idxOf.get(r.firstPageId))
  check('sp1', 'Detect split double-page spreads automatically', rows.length === pages.length - 1 && sure.every((i) => links.includes(i)) && links.every((i) => allowed.has(i)), `${rows.length} seams scored; linked pages ${links.map((i) => `${i + 1}–${i + 2}`).join(', ')}; suggested ${sugg.map((i) => `${i + 1}–${i + 2}`).join(', ') || 'none'}`)

  // Use the first detected spread with text on both halves (some spreads are wordless).
  const JP = /[一-鿿぀-ヿ]{2}/
  let S = -1
  const regs = {}
  for (const f of links) {
    await call('ocr.enqueue', [id(f), id(f + 1)], 'now')
    await until(async () => ((ps) => [f, f + 1].every((i) => ['done', 'error'].includes(ps[i].ocrStatus)))(await call('library.pages', v41.id)), 300000, `OCR of pages ${f + 1}–${f + 2}`)
    const r = await Promise.all([f, f + 1].map((i) => call('ocr.regions', id(i))))
    if (r.every((x) => x.some((g) => JP.test(g.text)))) {
      S = f
      regs[f] = r[0]
      regs[f + 1] = r[1]
      break
    }
  }
  if (S < 0) throw new Error('no detected spread has text on both pages')
  const T = S + 1
  const U = `${S},${T}`

  // Rendering: one seamless spread, first page on the right.
  await jumpTo(T)
  await waitUnit(U)
  const kind = await win.locator('[data-unit]').getAttribute('data-spread')
  const footer = await win.getByText(`${S + 1}–${T + 1} / ${pages.length}`, { exact: true }).count()
  let a = await imgBox(id(S))
  let b = await imgBox(id(T))
  const gap = a.x - (b.x + b.width)
  check('sp2', 'Spread pages render together, right-to-left, without a gap', kind === 'auto' && footer === 1 && a.x > b.x && Math.abs(gap) <= 1 && Math.abs(a.height - b.height) < 0.5 && Math.abs(a.y - b.y) < 0.5, `page ${S + 1} at x=${Math.round(a.x)}, page ${T + 1} at x=${Math.round(b.x)}, seam gap ${gap.toFixed(2)} px`)
  await shot('10-spread')

  // OCR and lookups on both halves.
  const looked = []
  for (const i of [S, T]) {
    const jp = regs[i].filter((r) => JP.test(r.text))
    let ok = false
    for (const r of jp.slice(0, 4)) {
      await win.locator(`[data-region-id="${r.id}"]`).click()
      if (await win.locator('.fixed [data-base]').first().waitFor({ timeout: 8000 }).then(() => true, () => false)) {
        ok = true
        break
      }
    }
    looked.push(ok)
    await win.locator('body').press('Escape')
  }
  check('sp3', 'OCR selection and lookup work on both halves of a spread', looked.every(Boolean), `page ${S + 1}: ${regs[S].length} regions, page ${T + 1}: ${regs[T].length} regions; lookups ${looked.join('/')}`)

  // Zoom and pan move both halves together; overlays stay aligned.
  const both = async () => Math.max(await misalignOn(id(S), regs[S]), await misalignOn(id(T), regs[T]))
  const m1 = await both()
  for (let k = 0; k < 3; k++) await win.locator('body').press('Control+Equal')
  await sleep(300)
  const m2 = await both()
  a = await imgBox(id(S))
  b = await imgBox(id(T))
  const zoomGap = a.x - (b.x + b.width)
  const c = await win.locator('[data-unit]').locator('..').boundingBox() // the visible reading area
  await win.mouse.move(c.x + c.width / 2, c.y + 40)
  await win.mouse.down()
  await win.mouse.move(c.x + c.width / 2 - 150, c.y + 130, { steps: 5 })
  await win.mouse.up()
  const m3 = await both()
  await shot('11-spread-zoomed')
  await win.locator('body').press('Control+Digit0')
  check('sp4', 'Zoom/pan keep both pages together with overlays aligned', Math.max(m1, m2, m3) < 0.004 && Math.abs(zoomGap) <= 2 && Math.abs(a.height - b.height) < 1, `max overlay error ${(Math.max(m1, m2, m3) * 100).toFixed(3)}%; seam gap at zoom ${zoomGap.toFixed(2)} px`)

  // Context capture across both pages, from a bubble on the left-hand page.
  const bubble = regs[T].find((r) => JP.test(r.text))
  await win.locator(`[data-region-id="${bubble.id}"]`).click()
  await win.locator('body').press('s')
  const dlg = win.getByRole('dialog', { name: 'Save sentence' })
  await dlg.waitFor()
  const composite = await dlg.locator('[data-spread-crop]').count()
  await dlg.getByRole('button', { name: 'Full spread' }).click()
  await shot('12-spread-capture')
  await dlg.getByRole('button', { name: 'Save sentence' }).click()
  await dlg.waitFor({ state: 'detached' })
  const sent = (await call('sentences.list', {})).find((x) => x.regionId === bubble.id)
  const img = sent?.image ? readFileSync(join(DATA, 'media', sent.image)) : Buffer.alloc(0)
  const dim = jpegSize(img)
  const spreadIds = sent?.crop?.spread?.pages?.map((p) => p.id) ?? []
  check('sp5', 'Context capture spans both pages and keeps the source page', composite === 1 && sent?.pageId === id(T) && sent?.pageNumber === T + 1 && spreadIds.join() === [id(T), id(S)].join() && dim.w / dim.h > 1.3, `saved from page ${sent?.pageNumber}; image ${dim.w}×${dim.h}`)
  const apkgPath = join(OUT, 'e2e-spread.apkg')
  rmSync(apkgPath, { force: true })
  await call('anki.apkg', [{ kind: 'sentence', id: sent.id }], apkgPath)
  const pkg = JSON.parse(execFileSync('python', ['-I', join(ROOT, 'scripts', 'inspect_apkg.py'), apkgPath], { encoding: 'utf8' }))
  const inPkg = pkg.media.some((m) => m.sha1 === createHash('sha1').update(img).digest('hex'))
  check('sp6', 'Anki package includes the two-page context image', inPkg && pkg.notes[0]?.fields.ContextImage.includes('<img'), `${pkg.media.length} media file(s)`)

  // One page turn passes a whole spread; no page is shown twice.
  await jumpTo(100)
  await waitUnit('99')
  const seen = ['99']
  for (let k = 0; k < 20; k++) {
    await win.locator('body').press('ArrowLeft')
    await win.waitForFunction((p) => document.querySelector('[data-unit]')?.getAttribute('data-unit') !== p, seen.at(-1))
    seen.push(await unitAttr())
  }
  await win.locator('body').press('ArrowRight')
  await waitUnit(seen.at(-2))
  const flat = seen.flatMap((u) => u.split(',').map(Number))
  const want = links.filter((i) => i >= 99 && i + 1 <= flat.at(-1)).map((i) => `${i},${i + 1}`)
  check('sp7', 'Page turns step over whole spreads, each page once', want.length > 0 && flat.every((v, i) => v === 99 + i) && want.every((u) => seen.includes(u)), seen.join(' → '))

  // Manual pairing from the toolbar panel.
  const ocrIds = async () => (await call('ocr.regions', id(S))).map((r) => r.id).join() + '|' + (await call('ocr.regions', id(T))).map((r) => r.id).join()
  const before = await ocrIds()
  await jumpTo(11)
  await waitUnit('10')
  await win.getByRole('button', { name: 'Double-page spread', exact: true }).click()
  const panel = win.getByRole('dialog', { name: 'Double-page spread' })
  await panel.getByRole('button', { name: 'Link with next page' }).click()
  await waitUnit('10,11')
  const linkedKind = await win.locator('[data-unit]').getAttribute('data-spread')
  a = await imgBox(id(10))
  b = await imgBox(id(11))
  const rtlOk = a.x > b.x
  await panel.getByRole('button', { name: 'Swap sides' }).click()
  await until(async () => (await imgBox(id(10))).x < (await imgBox(id(11))).x, 5000, 'swap')
  await panel.getByLabel('Trim inner edges').focus()
  for (let k = 0; k < 20; k++) await win.keyboard.press('ArrowRight')
  await sleep(700)
  a = await imgBox(id(10))
  b = await imgBox(id(11))
  const r10 = await row(10)
  const trimOk = Math.abs((b.x - a.x) / a.width - (1 - 2 * 0.02)) < 0.006
  check('sp8', 'Link with next page, swap sides and trim the seam', linkedKind === 'manual' && rtlOk && r10?.manual === 'linked' && r10.swapped && Math.abs((r10.seam?.trim ?? 0) - 0.02) < 1e-6 && trimOk, `row ${JSON.stringify({ manual: r10?.manual, swapped: r10?.swapped, seam: r10?.seam })}`)
  await win.locator('body').press('Escape')

  // Thumbnail context menu and two-page selection.
  await win.getByRole('button', { name: 'Page thumbnails' }).click()
  await jumpTo(21)
  await waitUnit('20')
  await win.locator('[data-thumb="20"]').click({ button: 'right' })
  await win.getByRole('menuitem', { name: 'Link with next page' }).click()
  await waitUnit('20,21')
  const viaMenu = (await row(20))?.manual === 'linked'
  await jumpTo(31)
  await win.waitForFunction(() => document.querySelector('[data-unit]')?.getAttribute('data-unit').split(',').includes('30'))
  const r30 = await row(30)
  const banner = r30.autoConfidence >= 0.3 && r30.autoConfidence < 0.55 ? await win.getByText(/^Pages 31–32 look like one double-page spread/).waitFor({ timeout: 5000 }).then(() => true, () => false) : null
  await win.locator('[data-thumb="30"]').click({ modifiers: ['Control'] })
  await win.locator('[data-thumb="31"]').click({ modifiers: ['Control'] })
  await win.getByRole('button', { name: 'Combine pages 31–32' }).click()
  await waitUnit('30,31')
  const viaSel = (await row(30))?.manual === 'linked'
  check('sp9', 'Link from the thumbnail menu and by selecting two thumbnails', viaMenu && viaSel && banner !== false, `menu: pages 21–22; selection: pages 31–32; suggestion banner for 31–32 (${Math.round(r30.autoConfidence * 100)}%): ${banner ?? 'n/a'}`)
  await win.getByRole('button', { name: 'Page thumbnails' }).click()

  // Reset to automatic, and unlink an automatic spread.
  await jumpTo(21)
  await waitUnit('20,21')
  await win.getByRole('button', { name: 'Double-page spread', exact: true }).click()
  await panel.getByRole('button', { name: 'Reset to automatic detection' }).click()
  await waitUnit('20')
  const reset = await row(20)
  await win.locator('body').press('Escape')
  await jumpTo(T)
  await waitUnit(U)
  await win.getByRole('button', { name: 'Double-page spread', exact: true }).click()
  await panel.getByRole('button', { name: 'Unlink spread' }).click()
  await waitUnit(String(S)) // jumpTo(T) is 1-based: it opened page S + 1, i.e. index S
  await win.locator('body').press('Escape')
  const rS = await row(S)
  const after = await ocrIds()
  check('sp10', 'Reset to automatic and unlink; OCR is not rerun', reset?.manual == null && !reset?.swapped && reset?.seam == null && rS?.manual === 'unlinked' && after === before, `21–22 back to automatic; ${S + 1}–${T + 1} unlinked (auto ${Math.round(rS?.autoConfidence * 100)}%); OCR region ids unchanged`)

  // Landscape page (a copy of two real pages side by side, inside a test CBZ).
  const dir = readdirSync(MANGA)[0]
  const wide = join(OUT, 'e2e-wide.jpg')
  execFileSync(join(OCR_ENV, 'Scripts', 'python.exe'), ['-I', '-c', 'import sys\nfrom PIL import Image\na,b=Image.open(sys.argv[1]),Image.open(sys.argv[2])\nw=Image.new("RGB",(a.width+b.width,a.height),"white")\nw.paste(b,(0,0));w.paste(a,(b.width,0));w.save(sys.argv[3],quality=88)', join(MANGA, dir, '00013.jpeg'), join(MANGA, dir, '00014.jpeg'), wide])
  const cbz = join(OUT, 'e2e-wide 第1巻.cbz')
  const z = new AdmZip()
  ;['00010.jpeg', '00011.jpeg', null, '00016.jpeg', '00017.jpeg'].forEach((f, k) => z.addFile(`p/${k + 1}.jpeg`, readFileSync(f ? join(MANGA, dir, f) : wide)))
  z.writeZip(cbz)
  const pv = (await call('library.scan', cbz)).volumes[0]
  await call('library.commit', [{ folderPath: pv.folderPath, seriesTitle: pv.seriesTitle, author: pv.author, number: pv.number, title: pv.title, coverFile: pv.coverFile, skipDuplicateCover: false }])
  await nav('Library')
  if (await win.locator('[data-series-detail]').count()) await win.getByRole('button', { name: 'Back to library' }).click()
  await win.getByRole('button', { name: `Open ${pv.seriesTitle}` }).click()
  await win.getByRole('button', { name: /^Read volume / }).first().click()
  await win.locator('[data-unit]').waitFor()
  const wv = (await call('library.series')).find((x) => x.title === pv.seriesTitle)
  const wvol = (await call('library.volumes', wv.id))[0]
  await until(async () => (await call('spreads.pending', wvol.id, '1r')).length === 0, 60000, 'landscape detection')
  const wrows = await call('spreads.list', wvol.id)
  const wpages = await call('library.pages', wvol.id)
  const single = []
  for (let k = 1; k <= 5; k++) {
    await jumpTo(k)
    await win.waitForFunction((i) => document.querySelector('[data-unit]')?.getAttribute('data-unit').split(',').includes(String(i)), k - 1)
    single.push(await unitAttr())
  }
  await win.getByLabel('Reading mode').selectOption('double')
  await jumpTo(1)
  await waitUnit('0')
  const dbl = ['0']
  for (let k = 0; k < 3; k++) {
    await win.locator('body').press('ArrowLeft')
    await win.waitForFunction((p) => document.querySelector('[data-unit]')?.getAttribute('data-unit') !== p, dbl.at(-1))
    dbl.push(await unitAttr())
  }
  await shot('13-landscape-double')
  await win.getByLabel('Reading mode').selectOption('single')
  const wideRows = wrows.filter((r) => [r.firstPageId, r.secondPageId].includes(wpages[2].id))
  check('sp11', 'A landscape page is shown on its own and never auto-paired', wpages[2].width > wpages[2].height && wideRows.every((r) => r.autoConfidence === 0) && single.join('|') === '0|1|2|3|4' && dbl.join('|') === '0|1|2|3,4', `single: ${single.join(' | ')}; two-page: ${dbl.join(' | ')}`)
  return { S }
}

async function spreadPersistence(pages, v41, { S }) {
  const id = (i) => pages[i].id
  const rows = await call('spreads.list', v41.id)
  const row = (a) => rows.find((r) => r.firstPageId === id(a) && r.secondPageId === id(a + 1))
  const r10 = row(10)
  await nav('Continue Reading')
  await win.locator('main').getByRole('button', { name: /Vol\. 41 / }).click()
  await win.locator('[data-unit]').waitFor()
  await jumpTo(S + 2)
  await waitUnit(String(S + 1))
  await jumpTo(11)
  await waitUnit('10,11')
  const a = await imgBox(id(10))
  const b = await imgBox(id(11))
  check('sp12', 'Spread decisions persist after restart', r10?.manual === 'linked' && r10.swapped && Math.abs((r10.seam?.trim ?? 0) - 0.02) < 1e-6 && row(30)?.manual === 'linked' && row(20)?.manual == null && row(S)?.manual === 'unlinked' && a.x < b.x, `10–11 linked+swapped+trim ${r10?.seam?.trim}; 30–31 linked; ${S + 1}–${S + 2} unlinked; 20–21 automatic`)
}

try {
  await main()
} catch (e) {
  check('run', 'E2E run completed', false, e.stack?.split('\n').slice(0, 3).join(' '))
  if (win) await shot('error').catch(() => {})
  if (app) await app.close().catch(() => {})
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
const failed = results.filter((r) => r.ok === 'FAIL')
console.log(`\n${results.filter((r) => r.ok === 'pass').length} passed, ${failed.length} failed, ${results.length - failed.length - results.filter((r) => r.ok === 'pass').length} skipped/blocked`)
process.exit(failed.length ? 1 : 0)
