import { BrowserWindow, app } from 'electron'
import { join } from 'node:path'

/** Sends an event to every renderer. Channel names must be in the preload's EVENT allowlist. */
export function broadcast(channel: string, payload: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload)
}

/** Bundled resources (uv.exe, python worker): resources/ in dev, process.resourcesPath when packaged. */
export function resourcePath(...parts: string[]): string {
  if (app.isPackaged) return join(process.resourcesPath, ...parts)
  const devMap: Record<string, string> = { bin: 'resources/bin', python: 'python', licenses: 'resources/licenses' }
  const [first, ...rest] = parts
  return join(app.getAppPath(), devMap[first] ?? first, ...rest)
}
