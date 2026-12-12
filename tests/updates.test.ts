import { expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { newerRelease, readRelease, stageRelease } from '../src/main/updates'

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
