// Runs a Node script with Electron's bundled Node, so native modules built for Electron (better-sqlite3) load in tests.
import { spawnSync } from 'node:child_process'
import electron from 'electron'
const r = spawnSync(electron, process.argv.slice(2), { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
process.exit(r.status ?? 1)
