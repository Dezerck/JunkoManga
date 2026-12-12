import { safeStorage } from 'electron'
import { db } from './db'
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings'

export function getSettings(): Settings {
  const out: Record<string, unknown> = structuredClone(DEFAULT_SETTINGS)
  for (const row of db.prepare('SELECT key, value FROM settings WHERE key NOT LIKE ?').all('secret:%') as { key: string; value: string }[]) {
    if (!(row.key in DEFAULT_SETTINGS)) continue
    const def = (DEFAULT_SETTINGS as Record<string, unknown>)[row.key]
    const val = JSON.parse(row.value)
    // Merge objects so newly added sub-keys keep their defaults.
    out[row.key] = def && typeof def === 'object' && !Array.isArray(def) ? { ...def, ...val } : val
  }
  return out as Settings
}

export function setSettings(patch: Partial<Settings>): Settings {
  const stmt = db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  db.transaction(() => {
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in DEFAULT_SETTINGS)) throw new Error(`Unknown setting: ${k}`)
      stmt.run(k, JSON.stringify(v))
    }
  })()
  return getSettings()
}

// API keys: encrypted with Electron safeStorage (DPAPI on Windows). Never sent to the renderer.
export function setSecret(name: string, value: string): void {
  if (!value) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(`secret:${name}`)
    return
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is not available on this system; the key was not saved.')
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    `secret:${name}`,
    JSON.stringify(safeStorage.encryptString(value).toString('base64'))
  )
}

export function getSecret(name: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(`secret:${name}`) as { value: string } | undefined
  if (!row) return ''
  return safeStorage.decryptString(Buffer.from(JSON.parse(row.value), 'base64'))
}

export const hasSecret = (name: string): boolean => !!db.prepare('SELECT 1 FROM settings WHERE key = ?').get(`secret:${name}`)
