import { afterAll, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AdmZip from 'adm-zip'
import { SeriesMatcher } from '../src/main/seriesMatching'

const temp = mkdtempSync(join(tmpdir(), 'junko-import-'))
vi.mock('electron', () => ({ app: { getPath: () => temp } }))
const { scan, commitImport, listSeries, mergeSeries, saveProgress, addBookmark, updateSeries } = await import('../src/main/library')
const { db } = await import('../src/main/db')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9toAAAAASUVORK5CYII=', 'base64')

function volume(...names: string[]): string {
  const dir = join(temp, ...names)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '001.png'), png)
  return dir
}

afterAll(() => {
  db.close()
  rmSync(temp, { recursive: true, force: true })
})

it('resolves bilingual releases, remembers manual assignments and preserves the existing library during a merge', async () => {
  const english = (await scan(volume('Blue Lock v33', 'Blue Lock v33'))).volumes[0]
  commitImport([{ ...english, skipDuplicateCover: false, language: 'ja' as const }])
  const target = db.prepare('SELECT id FROM series').pluck().get() as number
  const folder = volume('Blue Lock v03-12', '[作者] ブルーロック 第03巻')
  const japanese = (await scan(folder)).volumes[0]
  expect(japanese.seriesTitle).toBe('Blue Lock')
  // Recreate the split produced by older builds.
  commitImport([{ ...japanese, seriesTitle: 'ブルーロック', skipDuplicateCover: false, language: 'ja' as const }])
  const { id, series_id, cover_page_id } = db.prepare('SELECT id, series_id, cover_page_id FROM volumes WHERE number=3').get() as { id: number; series_id: number; cover_page_id: number }
  saveProgress(id, 0, cover_page_id)
  const bookmark = addBookmark(cover_page_id, 'keep')
  db.prepare("INSERT INTO collections (id,name) VALUES (1,'test')").run()
  db.prepare('INSERT INTO collection_series VALUES (1,?)').run(series_id)
  updateSeries(series_id, { favorite: true })
  expect(mergeSeries(series_id, target)).toBe(1)
  expect(db.prepare('SELECT id, favorite FROM series').all()).toEqual([{ id: target, favorite: 1 }])
  expect(db.prepare('SELECT series_id FROM collection_series').pluck().get()).toBe(target)
  expect(db.prepare('SELECT page_id FROM bookmarks WHERE id=?').pluck().get(bookmark)).toBe(cover_page_id)
  expect(db.prepare('SELECT volume_id FROM reading_progress').pluck().get()).toBe(id)
  expect(db.prepare('SELECT COUNT(*) FROM volumes').pluck().get()).toBe(2)
  // A localized archive in a completely different directory reuses the learned title.
  const archive = join(temp, 'ブルーロック 第03巻.cbz')
  const zip = new AdmZip()
  zip.addFile('page.png', png)
  zip.writeZip(archive)
  expect((await scan(archive)).volumes[0]).toMatchObject({ seriesTitle: 'Blue Lock', duplicateOf: id })
  updateSeries(target, { title: 'My Blue Lock' })
  expect((await scan(folder)).volumes[0].seriesTitle).toBe('My Blue Lock')
  expect((await scan(volume('Blue Lock v34'))).volumes[0].seriesTitle).toBe('My Blue Lock')
})

it('uses shared source names in either language and does not pick an ambiguous alias', () => {
  const matcher = new SeriesMatcher()
  matcher.remember('ブルーロック', join('Blue Lock v03-12', 'ブルーロック 第03巻'))
  expect(matcher.match('Blue Lock v33.cbz', 'Blue Lock')).toBe('ブルーロック')
  matcher.remember('Edition B', join('Other v1', 'Blue Lock v1'))
  expect(matcher.match('Blue Lock v34.cbz', 'Blue Lock')).toBe('Blue Lock')
  expect(matcher.match(join('Downloads', 'Different v1'), 'Different')).toBe('Different')
})

it('keeps a language per volume and suggests it for the rest of the series', async () => {
  const one = (await scan(volume('Akagi v01', 'Akagi v01'))).volumes[0]
  expect(one.language).toBe(null)
  commitImport([{ ...one, skipDuplicateCover: false, language: 'en' as const }])
  const two = (await scan(volume('Akagi v02', 'Akagi v02'))).volumes[0]
  expect(two.language).toBe('en')
  commitImport([{ ...two, skipDuplicateCover: false, language: 'ja' as const }])
  expect((await scan(one.folderPath)).volumes[0].language).toBe('en')
  const akagi = listSeries().find((s) => s.title === 'Akagi')!
  expect(akagi.languages).toEqual(['ja', 'en'])
  updateSeries(akagi.id, { language: 'en' })
  expect(listSeries().find((s) => s.id === akagi.id)!.languages).toEqual(['en'])
})
