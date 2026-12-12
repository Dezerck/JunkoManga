import { useEffect, useState } from 'react'
import { BookA, Check, Cpu, Loader2, ScanText, Zap } from 'lucide-react'
import { api, on } from '../api'
import { useStore } from '../store'
import { Button, cx, Dialog, Progress } from '../ui'
import type { ProgressEvent, SetupStatus } from '../../../shared/types'

/** Live progress of the dictionary / OCR installers (events from the main process). */
export function useSetupProgress(): { dict: ProgressEvent | null; ocr: ProgressEvent | null } {
  const [p, setP] = useState<{ dict: ProgressEvent | null; ocr: ProgressEvent | null }>({ dict: null, ocr: null })
  useEffect(() => on<ProgressEvent>('setup:progress', (e) => setP((s) => ({ ...s, [e.task]: e }))), [])
  return p
}

export function DictInstaller({ status, onDone }: { status: SetupStatus | null; onDone: () => void }) {
  const { dict } = useSetupProgress()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async (): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      await api('setup.installDictionary')
      onDone()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      {status?.dictInstalled && !busy ? (
        <div className="flex items-center gap-2 text-sm text-ok">
          <Check size={15} /> Installed ({status.dictVersion ?? 'unknown version'}){status.kanjiInstalled ? ' with KANJIDIC2' : ''}
        </div>
      ) : null}
      <Button variant={status?.dictInstalled ? 'subtle' : 'primary'} disabled={busy} onClick={run}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : <BookA size={13} />} {status?.dictInstalled ? 'Update dictionary' : 'Download dictionary (~13 MB)'}
      </Button>
      {busy && dict && (
        <div className="space-y-1">
          <Progress value={dict.fraction} />
          <div className="text-xs text-muted">{dict.message}</div>
        </div>
      )}
      {err && <div className="text-xs text-danger">{err}</div>}
    </div>
  )
}

export function OcrInstaller({ status, onDone }: { status: SetupStatus | null; onDone: () => void }) {
  const { ocr } = useSetupProgress()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async (device: 'gpu' | 'cpu'): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      await api('setup.installOcr', device)
      onDone()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      {status?.ocrInstalled && !busy && (
        <div className="flex items-center gap-2 text-sm text-ok">
          <Check size={15} /> Installed in <span className="truncate font-mono text-xs">{status.ocrEnvPath}</span>
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <button disabled={busy} onClick={() => run('gpu')} className="rounded-lg border border-line p-3 text-left hover:border-accent disabled:opacity-50">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Zap size={14} className="text-accent" /> NVIDIA GPU (CUDA)
          </div>
          <div className="mt-1 text-xs text-muted">Fast (≈1 s per page). Needs an NVIDIA card. Downloads ≈3.5 GB, uses ≈6 GB disk.</div>
        </button>
        <button disabled={busy} onClick={() => run('cpu')} className="rounded-lg border border-line p-3 text-left hover:border-accent disabled:opacity-50">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Cpu size={14} /> CPU only
          </div>
          <div className="mt-1 text-xs text-muted">Works on any PC, slower (≈5–15 s per page). Downloads ≈1 GB, uses ≈2.5 GB disk.</div>
        </button>
      </div>
      {busy && (
        <div className="space-y-1">
          <Progress value={ocr?.fraction ?? null} />
          <div className="truncate text-xs text-muted">{ocr?.message ?? 'Starting…'}</div>
          <div className="text-[11px] text-muted">This can take several minutes. You can keep using the app; OCR becomes available when it finishes.</div>
        </div>
      )}
      {err && <div className="whitespace-pre-wrap text-xs text-danger">{err}</div>}
    </div>
  )
}

/** First-run setup: offline dictionary + local OCR models. Skippable; reachable later from Settings. */
export function SetupWizard() {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const refresh = (): Promise<void> => api('setup.status').then(setStatus)

  useEffect(() => {
    void Promise.all([api('settings.get'), api('setup.status')]).then(([s, st]) => {
      setStatus(st)
      if (!s.setupDismissed && (!st.dictInstalled || !st.ocrInstalled)) setOpen(true)
    })
  }, [])

  const finish = (): void => {
    setOpen(false)
    void useStore.getState().updateSettings({ setupDismissed: true })
  }

  return (
    <Dialog
      open={open}
      onClose={finish}
      title="Welcome to JunkoManga"
      footer={
        <Button variant={status?.dictInstalled && status.ocrInstalled ? 'primary' : 'ghost'} onClick={finish}>
          {status?.dictInstalled && status.ocrInstalled ? 'Start reading' : 'Skip for now'}
        </Button>
      }
    >
      <div className="space-y-5 text-[13px]">
        <p className="text-muted">
          Two optional downloads make the app work offline. Both are stored in the app's data folder, and your manga files are never modified or uploaded. You can do this later in Settings.
        </p>
        <section className={cx('space-y-2')}>
          <h3 className="flex items-center gap-2 font-semibold">
            <BookA size={15} /> 1. Offline dictionary
          </h3>
          <p className="text-xs text-muted">JMdict (English) and KANJIDIC2 from the Electronic Dictionary Research and Development Group, CC BY-SA 4.0. Without it, lookups use jisho.org online.</p>
          <DictInstaller status={status} onDone={refresh} />
        </section>
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 font-semibold">
            <ScanText size={15} /> 2. Manga text recognition (OCR)
          </h3>
          <p className="text-xs text-muted">
            Installs Python 3.11, PyTorch, comic-text-detector and manga-ocr into an isolated folder, then downloads the models (~450 MB). Runs locally; nothing is sent online.
          </p>
          <OcrInstaller status={status} onDone={refresh} />
        </section>
      </div>
    </Dialog>
  )
}
