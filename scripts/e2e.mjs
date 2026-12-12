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
  app = await electron.launch({ args: [ROOT], cwd: ROOT, env: { ...process.env, JUNKO_DATA_DIR: DATA, ELECTRON_RENDERER_URL: '' } })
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
  await eDlg.getByRole('button', { name: 'Full page' }).click()
  await eDlg.getByRole('button', { name: 'Save' }).click()
  await eDlg.waitFor({ state: 'detached' })
  ;[sent] = await call('sentences.list', {})
  const edited = sent.image !== firstImage && existsSync(join(DATA, 'media', sent.image)) && !existsSync(join(DATA, 'media', firstImage)) && sent.crop.w === 1
  check(12, 'Capture and edit a context image', cropOk && edited, `custom crop ${firstImage} → full page ${sent.image}`)
  await shot('06-saved-sentences')

  // 17: saved sentence links back to its page and highlights the bubble.
  await win.getByRole('button', { name: 'Open source page' }).first().click()
  await win.locator(`[data-region-id="${sent.regionId}"].selected`).waitFor({ timeout: 30000 })
  const counter = await win.getByText(new RegExp(`^${target.idx + 1} / ${pages.length}$`)).count()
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
    .getByText(new RegExp(`^${target.idx + 1} / ${pages.length}$`))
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

  await app.close()

  // 19: originals untouched.
  const after = fingerprint(MANGA)
  const changed = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k])
  check(19, 'Original manga files unchanged', changed.length === 0, `${Object.keys(after).length} files compared (size, mtime, SHA-1)${changed.length ? `; changed: ${changed.slice(0, 3).join(', ')}` : ''}`)
  check('errors', 'No renderer errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))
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
