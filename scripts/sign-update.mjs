import { createHash, createPublicKey, sign } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dist = resolve(process.argv[2] ?? join(root, 'dist'))
const keyPath = process.env.JUNKO_UPDATE_PRIVATE_KEY || join(root, '.junko-dev', 'update-private.pem')
if (!existsSync(keyPath)) {
  console.log('Installer built without an in-app update manifest. Set JUNKO_UPDATE_PRIVATE_KEY to sign a release.')
} else {
  const key = await readFile(keyPath)
  const pinned = JSON.parse(await readFile(join(root, 'src/main/update-public-key.json'), 'utf8'))
  if (createPublicKey(key).export({ type: 'spki', format: 'pem' }) !== pinned) throw new Error('The signing key does not match this app.')
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(join(dist, `JunkoManga-Setup-${version}.exe`))) hash.update(chunk)
  const sha256 = hash.digest('hex')
  const signature = sign(null, Buffer.from(`JunkoManga Windows x64\n${version}\n${sha256}\n`), key).toString('base64')
  const manifest = join(dist, 'JunkoManga-update.json')
  await writeFile(manifest + '.tmp', JSON.stringify({ version, sha256, signature }, null, 2) + '\n')
  await rename(manifest + '.tmp', manifest)
  console.log(`Signed in-app update ${version}`)
}
