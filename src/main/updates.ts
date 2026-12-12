import { createHash, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import publicKey from './update-public-key.json'

const versionPattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
type Release = { version: string; sha256: string; signature: string }

export function newerRelease(candidate: string, current: string): boolean {
  if (!versionPattern.test(candidate) || !versionPattern.test(current)) return false
  const installed = current.split('.').map(Number)
  const next = candidate.split('.').map(Number)
  const difference = next.findIndex((n, i) => n !== installed[i])
  return difference >= 0 && next[difference] > installed[difference]
}

export async function readRelease(folder: string, current: string): Promise<Release | null> {
  if (!folder) throw new Error('Choose the folder that contains your JunkoManga updates.')
  let raw: string
  try {
    raw = await readFile(join(folder, 'JunkoManga-update.json'), 'utf8')
  } catch {
    throw new Error('Could not read JunkoManga-update.json. Extract the update ZIP into this folder and try again.')
  }
  let release: Release
  try {
    release = JSON.parse(raw) as Release
  } catch {
    throw new Error('This update could not be verified as a JunkoManga release.')
  }
  if (!release || typeof release.version !== 'string' || !versionPattern.test(release.version) ||
      typeof release.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(release.sha256) || typeof release.signature !== 'string' ||
      !verify(null, Buffer.from(`JunkoManga Windows x64\n${release.version}\n${release.sha256}\n`), publicKey, Buffer.from(release.signature, 'base64'))) {
    throw new Error('This update could not be verified as a JunkoManga release.')
  }
  return newerRelease(release.version, current) ? release : null
}

export async function stageRelease(folder: string, release: Release, stagingRoot: string): Promise<string> {
  await mkdir(stagingRoot, { recursive: true })
  const dir = await mkdtemp(join(stagingRoot, 'release-'))
  const file = `JunkoManga-Setup-${release.version}.exe`
  const local = join(dir, file)
  try {
    await copyFile(join(folder, file), local)
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(local)) hash.update(chunk)
    if (hash.digest('hex') !== release.sha256) throw new Error('The installer does not match the signed release. Copy the complete update again.')
    return local
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    throw e
  }
}
