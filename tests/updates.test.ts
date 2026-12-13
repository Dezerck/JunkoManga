import { expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { downloadGithubRelease, newerRelease, readRelease, stageRelease } from '../src/main/updates'

it('compares numeric release versions and rejects invalid names', () => {
  expect(newerRelease('1.0.10', '1.0.2')).toBe(true)
  expect(newerRelease('1.1.0', '2.0.0')).toBe(false)
  expect(newerRelease('1.0.1', '1.0.1')).toBe(false)
  expect(newerRelease('../2.0.0', '1.0.1')).toBe(false)
})

it('rejects an unsigned release and a substituted installer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'junko-update-'))
  const release = { version: '1.0.2', sha256: 'a'.repeat(64), signature: '' }
  try {
    writeFileSync(join(dir, 'JunkoManga-update.json'), JSON.stringify(release))
    await expect(readRelease(dir, '1.0.1')).rejects.toThrow('verified')
    writeFileSync(join(dir, 'JunkoManga-update.json'), '{ not json')
    await expect(readRelease(dir, '1.0.1')).rejects.toThrow('verified')
    writeFileSync(join(dir, 'JunkoManga-update.json'), JSON.stringify(release))
    writeFileSync(join(dir, 'JunkoManga-Setup-1.0.2.exe'), 'different bytes')
    await expect(stageRelease(dir, release, dir)).rejects.toThrow('match')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('downloads the latest GitHub release into a folder, refusing odd version names', async () => {
  const root = mkdtempSync(join(tmpdir(), 'junko-gh-'))
  const serve = (manifest: object): void => {
    const files: Record<string, string> = { 'u/json': JSON.stringify(manifest), 'u/exe': 'installer bytes' }
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('/releases/latest')
        ? new Response(JSON.stringify({ assets: [{ name: 'JunkoManga-update.json', browser_download_url: 'u/json' }, { name: 'JunkoManga-Setup-1.0.9.exe', browser_download_url: 'u/exe' }] }))
        : new Response(files[url]))
  }
  try {
    serve({ version: '1.0.9', sha256: 'a'.repeat(64), signature: '' })
    const dir = await downloadGithubRelease(root, true, 'x/y')
    expect(readFileSync(join(dir, 'JunkoManga-Setup-1.0.9.exe'), 'utf8')).toBe('installer bytes')
    await expect(readRelease(dir, '1.0.1')).rejects.toThrow('verified') // unsigned, so still refused
    serve({ version: '../../evil' })
    await expect(downloadGithubRelease(root, true, 'x/y')).rejects.toThrow('verified')
  } finally {
    vi.unstubAllGlobals()
    rmSync(root, { recursive: true, force: true })
  }
})
