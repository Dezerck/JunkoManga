import { useEffect, useState } from 'react'
import { FileText, Loader2 } from 'lucide-react'
import { useStore } from '../store'
import { Button, Dialog } from '../ui'
import { importNovelFile, importNovelFolder } from '../novel/import'
import type { Language } from '../../../shared/types'

/** Asks which language a chosen novel file or folder is in, then imports it. */
export function NovelImportDialog() {
  const pick = useStore((s) => s.novelImport)
  const [status, setStatus] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => setErr(null), [pick])
  const close = (): void => useStore.setState({ novelImport: null })
  const run = async (language: Language): Promise<void> => {
    if (!pick) return
    setErr(null)
    setStatus('Importing…')
    try {
      await (pick.folder ? importNovelFolder(pick.path, language, setStatus) : importNovelFile(pick.path, language))
      useStore.setState((s) => ({ novelImport: null, view: 'library', novelId: null, settings: { ...s.settings, librarySection: 'novels' } }))
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setStatus(null)
    }
  }
  return (
    <Dialog
      open={!!pick}
      onClose={() => !status && close()}
      title={pick?.folder ? 'Import novel volumes' : 'Import novel'}
      footer={
        <>
          <Button variant="ghost" disabled={!!status} onClick={close}>
            Cancel
          </Button>
          <Button disabled={!!status} onClick={() => void run('en')}>
            Import as English
          </Button>
          <Button disabled={!!status} onClick={() => void run('ja')}>
            Import as Japanese
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-xs text-muted">
          <FileText size={14} className="shrink-0" /> <span className="jp truncate">{pick?.path}</span>
        </div>
        <p className="text-sm">Which language is {pick?.folder ? 'this series' : 'this novel'} in?</p>
        <p className="text-xs leading-relaxed text-muted">Spacing, paragraphs and chapters are read differently for each. If a novel came out wrong, import it again with the other language: it is updated in place.</p>
        {status && (
          <div className="flex items-center gap-2 text-xs" role="status">
            <Loader2 size={13} className="animate-spin" /> {status}
          </div>
        )}
        {err && <div className="whitespace-pre-line text-xs text-danger">{err}</div>}
      </div>
    </Dialog>
  )
}
