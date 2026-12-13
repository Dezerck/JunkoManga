import { createHash, verify } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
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

export const GITHUB_REPO = 'Dezerck/JunkoManga'

/** Downloads the latest GitHub release's manifest (and, for installing, its installer) into a new folder under `root`,
 *  laid out like a release folder so readRelease/stageRelease verify it exactly as they do a local one. */
export async function downloadGithubRelease(root: string, withInstaller: boolean, repo = GITHUB_REPO): Promise<string> {
  const get = (url: string): Promise<Response> =>
    fetch(url, { headers: { 'User-Agent': 'JunkoManga', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(withInstaller ? 600000 : 20000) }).catch(() => {
      throw new Error('Could not reach GitHub to check for updates. Check your internet connection.')
    })
  const res = await get(`https://api.github.com/repos/${repo}/releases/latest`)
  if (res.status === 404) throw new Error('No JunkoManga release has been published on GitHub yet.')
  if (!res.ok) throw new Error(`GitHub returned HTTP ${res.status} while checking for updates. Try again later.`)
  const assets = ((await res.json()) as { assets?: { name: string; browser_download_url: string }[] }).assets ?? []
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, 'github-'))
  const save = async (name: string): Promise<void> => {
    const asset = assets.find((a) => a.name === name)
    if (!asset) throw new Error(`The latest GitHub release is missing ${name}.`)
    const file = await get(asset.browser_download_url)
    if (!file.ok || !file.body) throw new Error(`Downloading ${name} from GitHub failed (HTTP ${file.status}).`)
    await pipeline(Readable.fromWeb(file.body as import('node:stream/web').ReadableStream), createWriteStream(join(dir, name)))
  }
  try {
    await save('JunkoManga-update.json')
    if (withInstaller) {
      // The manifest is verified later; here its version only names the installer, so it must be a plain version.
      const version = (JSON.parse(await readFile(join(dir, 'JunkoManga-update.json'), 'utf8')) as Release).version
      if (typeof version !== 'string' || !versionPattern.test(version)) throw new Error('This update could not be verified as a JunkoManga release.')
      await save(`JunkoManga-Setup-${version}.exe`)
    }
    return dir
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    throw e
  }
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
