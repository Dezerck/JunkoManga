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
// A draft is invisible to installed copies, so they never see a release with files missing; it is made public last.
const tag = `v${version}`
const exists = (() => { try { execFileSync('gh', ['release', 'view', tag], { cwd: root, stdio: 'ignore' }); return true } catch { return false } })()
if (!exists) run('gh', ['release', 'create', tag, '--draft', '--target', 'master', '--title', `JunkoManga ${version}`, '--notes', `Windows installer: JunkoManga-Setup-${version}.exe. Installed copies update from Settings › Updates.`])
for (const f of files) {
  // Large uploads sometimes time out on GitHub's side; --clobber replaces a partial one.
  for (let attempt = 1; ; attempt++) {
    try {
      run('gh', ['release', 'upload', tag, f, '--clobber'])
      break
    } catch (e) {
      if (attempt === 3) throw e
      console.log(`Upload failed, retrying (${attempt}/3)…`)
    }
  }
}
run('gh', ['release', 'edit', tag, '--draft=false', '--latest'])
console.log(`Published JunkoManga ${version} to GitHub Releases.`)
