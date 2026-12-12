import { app, BrowserWindow, Menu, shell } from 'electron'
import { join } from 'node:path'
import { registerProtocol, registerSchemePrivileges } from './images'
import { registerIpc } from './ipc'
import { resumePersistedQueue, worker } from './ocr'
import { stopWebhookServer } from './ocr/http'
import { getSettings } from './settings'

registerSchemePrivileges()

if (!app.requestSingleInstanceLock()) app.quit()

function createWindow(): BrowserWindow {
  const s = getSettings()
  const bg = s.theme === 'light' ? '#f6f6f7' : s.theme === 'oled' ? '#000000' : '#141416'
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'JunkoManga',
    backgroundColor: bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: bg, symbolColor: s.theme === 'light' ? '#333' : '#ccc', height: 36 },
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
