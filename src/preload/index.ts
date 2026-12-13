import { contextBridge, ipcRenderer, webUtils } from 'electron'

// The only bridge into the main process: named API calls and a fixed set of event channels.
const EVENTS = ['ocr:state', 'ocr:page', 'ocr:log', 'ocr:consent', 'setup:progress', 'window:shown'] as const

contextBridge.exposeInMainWorld('junko', {
  invoke: (method: string, ...args: unknown[]) => ipcRenderer.invoke('api', method, args),
  on: (channel: string, cb: (payload: unknown) => void) => {
    if (!(EVENTS as readonly string[]).includes(channel)) throw new Error(`Unknown event ${channel}`)
    const listener = (_e: unknown, payload: unknown): void => cb(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  pathForFile: (file: File) => webUtils.getPathForFile(file)
})
