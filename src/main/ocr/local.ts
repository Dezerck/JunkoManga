import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { dataDir } from '../db'
import { getSettings } from '../settings'
import { broadcast, resourcePath } from '../events'

export const envPath = (): string => getSettings().ocrEnvPath || join(dataDir, 'ocr-env')
export const envPython = (): string => join(envPath(), 'Scripts', 'python.exe')
export const ocrInstalled = (): boolean => existsSync(envPython())

const childEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', HF_HUB_DISABLE_TELEMETRY: '1', TRANSFORMERS_VERBOSITY: 'error', PYTHONNOUSERSITE: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

/** One long-lived Python process holding the models in memory. Restarted on crash or device change. */
export class LocalWorker {
  private proc: ChildProcess | null = null
  private pending = new Map<number, Pending>()
  private seq = 0
  private ready: Promise<string> | null = null
  status: 'stopped' | 'starting' | 'ready' | 'error' | 'not-installed' = 'stopped'
  error: string | null = null
  device: string | null = null
  onStatus: () => void = () => {}
  lastLog = ''

  start(): Promise<string> {
    if (this.ready) return this.ready
    if (!ocrInstalled()) {
      this.status = 'not-installed'
      this.onStatus()
      return Promise.reject(new Error('Local OCR is not installed yet. Open Settings > OCR and run the OCR setup.'))
    }
    this.status = 'starting'
    this.error = null
    this.onStatus()
    const proc = spawn(envPython(), ['-u', resourcePath('python', 'ocr_worker.py')], { env: childEnv(), windowsHide: true })
    this.proc = proc
    createInterface({ input: proc.stdout! }).on('line', (line) => {
      let msg: { id?: number; ok?: boolean; result?: unknown; error?: string }
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      const p = msg.id != null ? this.pending.get(msg.id) : undefined
      if (!p) return
      this.pending.delete(msg.id!)
      clearTimeout(p.timer)
      msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error || 'OCR failed'))
    })
    createInterface({ input: proc.stderr! }).on('line', (line) => {
      this.lastLog = line.slice(0, 300)
      if (this.status === 'starting') broadcast('ocr:log', this.lastLog)
    })
    proc.on('exit', (code) => {
      const err = new Error(`OCR worker stopped (exit code ${code}). ${this.lastLog}`)
      for (const p of this.pending.values()) {
        clearTimeout(p.timer)
        p.reject(err)
      }
      this.pending.clear()
      this.proc = null
      this.ready = null
      if (this.status !== 'stopped') {
        this.status = 'error'
        this.error = err.message
      }
      this.onStatus()
    })
    proc.on('error', (e) => {
      this.status = 'error'
      this.error = e.message
      this.onStatus()
    })
    // First init may download models (~500 MB), so allow a long timeout.
    this.ready = this.call<{ device: string }>({ cmd: 'init', device: getSettings().ocrDevice }, 30 * 60_000).then(
      (r) => {
        this.status = 'ready'
        this.device = r.device
        this.onStatus()
        return r.device
      },
      (e: Error) => {
        this.status = 'error'
        this.error = e.message
        this.onStatus()
        this.stop()
        throw e
      }
    )
    return this.ready
  }

  call<T>(req: Record<string, unknown>, timeoutMs = 120_000): Promise<T> {
    if (!this.proc?.stdin?.writable) return Promise.reject(new Error('OCR worker is not running'))
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('OCR timed out'))
      }, timeoutMs)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      this.proc!.stdin!.write(JSON.stringify({ ...req, id }) + '\n')
    })
  }

  async run<T>(req: Record<string, unknown>): Promise<T> {
    await this.start()
    return this.call<T>(req)
  }

  stop(): void {
    this.status = 'stopped'
    this.ready = null
    this.proc?.kill()
    this.proc = null
    this.onStatus()
  }
}

let installing = false

/** Creates the isolated Python env with uv and pre-downloads the models. Streams progress events. */
export async function installOcr(device: 'gpu' | 'cpu', worker: LocalWorker): Promise<void> {
  if (installing) throw new Error('OCR setup is already running')
  installing = true
  const uv = resourcePath('bin', 'uv.exe')
  const report = (message: string, fraction: number | null, extra: Record<string, unknown> = {}): void =>
    broadcast('setup:progress', { task: 'ocr', message, fraction, ...extra })
  const run = (args: string[], label: string, fraction: number): Promise<void> =>
    new Promise((resolve, reject) => {
      report(label, fraction)
      const p = spawn(uv, args, { env: { ...childEnv(), UV_LINK_MODE: 'copy', NO_COLOR: '1' }, windowsHide: true })
      let tail = ''
      const onLine = (line: string): void => {
        const clean = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim()
        if (clean) {
          tail = clean
          report(`${label} — ${clean.slice(0, 160)}`, fraction)
        }
      }
      createInterface({ input: p.stderr! }).on('line', onLine)
      createInterface({ input: p.stdout! }).on('line', onLine)
      p.on('error', reject)
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${label} failed (exit ${code}): ${tail}`))))
    })
  try {
    if (!existsSync(uv)) throw new Error(`Bundled uv.exe is missing at ${uv}. Reinstall JunkoManga.`)
    worker.stop()
    await run(['venv', '--allow-existing', '--python', '3.11', envPath()], 'Creating Python 3.11 environment', 0.05)
    await run(
      ['pip', 'install', '--python', envPython(), 'mokuro==0.2.5', 'torch', 'torchvision', `--torch-backend=${device === 'gpu' ? 'auto' : 'cpu'}`],
      device === 'gpu' ? 'Installing PyTorch (CUDA) + manga-ocr — about 3 GB download' : 'Installing PyTorch (CPU) + manga-ocr — about 600 MB download',
      0.2
    )
    report('Downloading OCR models (comic-text-detector + manga-ocr-base, about 500 MB) and loading them', 0.8)
    await worker.start()
    report(`OCR ready on ${worker.device?.toUpperCase()}`, 1, { done: true })
  } catch (e) {
    report('OCR setup failed', null, { done: true, error: (e as Error).message })
    throw e
  } finally {
    installing = false
  }
}
