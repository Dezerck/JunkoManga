// Smoke test of a packaged build: node scripts/verify-packaged.mjs <path to JunkoManga.exe>
// Checks the things that only break after packaging: asar paths (kuromoji dict, dictionary worker),
// bundled resources (uv.exe, python worker, licenses) and OCR through the packaged worker script.
import { _electron as electron } from 'playwright'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const exe = resolve(process.argv[2] ?? join(ROOT, 'dist', 'win-unpacked', 'JunkoManga.exe'))
const runsDir = join(ROOT, '.junko-dev')
mkdirSync(runsDir, { recursive: true })
const DATA = mkdtempSync(join(runsDir, 'pkg-data-'))
console.log('Smoke test profile:', DATA)
const MANGA = process.env.JUNKO_E2E_MANGA ?? 'D:/Anime/Usogui v41-49b/Usogui v41-49b'
const OCR_ENV = process.env.JUNKO_E2E_OCR_ENV ?? join(ROOT, '.junko-dev', 'ocr-env')

let failed = 0
const check = (name, ok, detail = '') => (console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`), ok || failed++)

const res = join(dirname(exe), 'resources')
check('bundled uv.exe', existsSync(join(res, 'bin', 'uv.exe')))
check('bundled OCR worker script', existsSync(join(res, 'python', 'ocr_worker.py')))
check('license notices', ['NOTICE.md', 'THIRD_PARTY_LICENSES.txt'].every((f) => existsSync(join(res, 'licenses', f))) && existsSync(join(dirname(exe), 'LICENSES.chromium.html')))
check('kuromoji dictionary unpacked from asar', existsSync(join(res, 'app.asar.unpacked', 'node_modules', 'kuromoji', 'dict', 'base.dat.gz')))

// Electron's single-instance lock is scoped to its user-data directory.
const app = await electron.launch({
  executablePath: exe,
  args: [`--user-data-dir=${join(DATA, 'electron-profile')}`],
  env: { ...process.env, JUNKO_DATA_DIR: DATA }
})
try {
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push(e.message))
  await win.waitForFunction(() => !!window.junko)
  const call = (m, ...a) => win.evaluate(([m, x]) => window.junko.invoke(m, ...x), [m, a])
  await win.getByRole('heading', { name: 'Welcome to JunkoManga' }).waitFor()
  check('packaged app starts and shows setup', await win.getByText('Welcome to JunkoManga').isVisible())
  await win.getByRole('button', { name: 'Skip for now' }).click()

  await call('setup.installDictionary')
  const st = await call('setup.status')
  check('dictionary download + import (worker thread inside asar)', st.dictInstalled && st.kanjiInstalled, st.dictVersion)
  const toks = await call('dict.analyze', '騙された')
  check('tokenizer (kuromoji dict from app.asar.unpacked)', toks[0]?.base === '騙す', toks.map((t) => `${t.surface}→${t.base}`).join(' '))
  const look = await call('dict.lookup', '勝った', null, 'offline')
  check('offline lookup with deinflection', look.base === '勝つ' && look.entries.length > 0, `${look.query} → ${look.base}: ${look.entries[0]?.senses[0]?.glosses[0]}`)

  await call('settings.set', { ocrEnvPath: OCR_ENV })
  const vol = join(MANGA, readdirSync(MANGA)[0])
  const plan = await call('library.scan', vol)
  const v = plan.volumes[0]
  await call('library.commit', [{ folderPath: v.folderPath, seriesTitle: v.seriesTitle, author: v.author, number: v.number, title: v.title, coverFile: v.coverFile, skipDuplicateCover: false }])
  const [series] = await call('library.series')
  const [volume] = await call('library.volumes', series.id)
  const page = (await call('library.pages', volume.id)).find((p) => p.fileName === '00012.jpeg')
  await call('ocr.enqueue', [page.id], 'now')
  let regions = []
  for (let i = 0; i < 240 && !regions.length; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    regions = await call('ocr.regions', page.id)
  }
  const state = await call('ocr.state')
  check('OCR through the packaged worker script', regions.length > 0, `${regions.length} regions on ${state.device}: ${regions.slice(0, 2).map((r) => r.text).join(' | ')}`)
  check('no renderer errors', errors.length === 0, errors.join(' | '))
} finally {
  await app.close()
}
if (!failed) rmSync(DATA, { recursive: true, force: true, maxRetries: 5 })
process.exit(failed ? 1 : 0)
