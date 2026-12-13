// Publishes the signed release in dist/ to GitHub Releases, where installed copies look for updates.
// Commits the version bump, pushes master, then uploads the installer, portable exe and signed manifest.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' })
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const manifest = JSON.parse(readFileSync(join(root, 'dist', 'JunkoManga-update.json'), 'utf8'))
if (manifest.version !== version) throw new Error(`dist/ holds ${manifest.version}, not ${version}. Run the build first.`)
const files = ['JunkoManga-update.json', `JunkoManga-Setup-${version}.exe`, `JunkoManga-Portable-${version}.exe`].map((f) => join(root, 'dist', f))
for (const f of files) if (!existsSync(f)) throw new Error(`Missing ${f}`)

const changed = execFileSync('git', ['status', '--porcelain', '--', 'package.json', 'package-lock.json'], { cwd: root, encoding: 'utf8' }).trim()
if (changed) run('git', ['commit', '-m', `Release ${version}`, '--', 'package.json', 'package-lock.json'])
run('git', ['push', 'origin', 'HEAD:master'])
run('gh', ['release', 'create', `v${version}`, ...files, '--target', 'master', '--title', `JunkoManga ${version}`, '--notes', `Windows installer: JunkoManga-Setup-${version}.exe. Installed copies update from Settings › Updates.`])
console.log(`Published JunkoManga ${version} to GitHub Releases.`)
