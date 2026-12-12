// Collects license texts of every npm package shipped in the app (main + renderer bundles) into
// resources/licenses/THIRD_PARTY_LICENSES.txt. Run before packaging: node scripts/licenses.mjs
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
// Runtime deps plus the dev deps that Vite bundles into the renderer.
const roots = [...Object.keys(pkg.dependencies), 'react', 'react-dom', 'zustand', 'lucide-react', '@radix-ui/react-dialog', '@radix-ui/react-context-menu', '@tanstack/react-virtual']

function findPkg(name, from) {
  for (let d = from; ; d = dirname(d)) {
    const p = join(d, 'node_modules', name, 'package.json')
    if (existsSync(p)) return p
    if (dirname(d) === d) return null
  }
}

const seen = new Map()
function visit(name, from) {
  const p = findPkg(name, from)
  if (!p || seen.has(p)) return
  const j = JSON.parse(readFileSync(p, 'utf8'))
  const dir = dirname(p)
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f))
  seen.set(p, { name: j.name, version: j.version, license: typeof j.license === 'string' ? j.license : j.license?.type ?? 'see package', text: file ? readFileSync(join(dir, file), 'utf8').trim() : null })
  for (const dep of Object.keys(j.dependencies ?? {})) visit(dep, dir)
}
for (const r of roots) visit(r, ROOT)

const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
const body = list.map((p) => `${'='.repeat(78)}\n${p.name} ${p.version} — ${p.license}\n${'='.repeat(78)}\n${p.text ?? '(no license file in package; license field: ' + p.license + ')'}\n`).join('\n')
mkdirSync(join(ROOT, 'resources', 'licenses'), { recursive: true })
writeFileSync(join(ROOT, 'resources', 'licenses', 'THIRD_PARTY_LICENSES.txt'), `JunkoManga bundles the following npm packages.\nElectron and Chromium licenses are in LICENSE.electron.txt and LICENSES.chromium.html next to JunkoManga.exe.\n\n${body}`)
console.log(`${list.length} packages`)
