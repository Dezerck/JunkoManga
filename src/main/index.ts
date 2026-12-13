import { app, BrowserWindow, Menu, shell } from 'electron'
import { join } from 'node:path'
import { registerProtocol, registerSchemePrivileges } from './images'
import { registerIpc } from './ipc'
import { resumePersistedQueue, worker } from './ocr'
import { stopWebhookServer } from './ocr/http'
import { getSettings } from './settings'
import { THEMES } from '../shared/settings'

registerSchemePrivileges()

if (!app.requestSingleInstanceLock()) app.quit()

function createWindow(): BrowserWindow {
  const s = getSettings()
  const t = THEMES[s.theme] ?? THEMES.dark
  const bg = t.bg
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'JunkoManga',
    backgroundColor: bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: bg, symbolColor: t.light ? '#333' : '#ccc', height: 36 },
    icon: join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => win.show())
  // Minimizing doesn't mark the page hidden on Windows; tell it, so animated backgrounds can pause.
  for (const [ev, shown] of [['minimize', false], ['hide', false], ['restore', true], ['show', true]] as const) win.on(ev as 'minimize', () => win.webContents.send('window:shown', shown))
  // No popups or navigation away from the app; https links open in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(process.env.ELECTRON_RENDERER_URL ?? 'file://')) e.preventDefault()
  })
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  registerProtocol()
  registerIpc()
  resumePersistedQueue()
  const win = createWindow()
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore()
    win.focus()
  })
})

app.on('window-all-closed', () => {
  worker.stop()
  stopWebhookServer()
  app.quit()
})
