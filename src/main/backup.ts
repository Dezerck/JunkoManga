import AdmZip from 'adm-zip'
import { cpSync, existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { db, dbFile, mediaDir, reopen, tmpDir } from './db'
import Database from 'better-sqlite3'

/** Portable backup: a consistent DB snapshot + all saved context images and custom covers. */
export async function createBackup(file: string): Promise<void> {
  const snap = join(tmpDir, `backup-${Date.now()}.db`)
  await db.backup(snap)
  try {
    const zip = new AdmZip()
    zip.addLocalFile(snap, '', 'junkomanga.db')
    if (existsSync(mediaDir)) zip.addLocalFolder(mediaDir, 'media')
    zip.addFile('backup.json', Buffer.from(JSON.stringify({ app: 'JunkoManga', format: 1, createdAt: new Date().toISOString() })))
    // Write to a temp name first so an interrupted backup never leaves a truncated file at the target.
    zip.writeZip(file + '.partial')
    renameSync(file + '.partial', file)
  } finally {
    rmSync(snap, { force: true })
  }
}

/** Replaces the current data with the backup. The current DB is kept as junkomanga.db.before-restore. */
export function restoreBackup(file: string): void {
  const zip = new AdmZip(file)
  if (!zip.getEntry('junkomanga.db') || !zip.getEntry('backup.json')) throw new Error('This file is not a JunkoManga backup.')
  const dir = mkdtempSync(join(tmpDir, 'restore-'))
  try {
    zip.extractAllTo(dir, true)
    const check = new Database(join(dir, 'junkomanga.db'), { readonly: true })
    const ok = check.pragma('integrity_check', { simple: true })
    check.close()
    if (ok !== 'ok') throw new Error('The backup database failed its integrity check.')
    // Stage next to the live DB so the swap below is two renames on one volume.
    cpSync(join(dir, 'junkomanga.db'), dbFile + '.restoring')
    if (existsSync(join(dir, 'media'))) cpSync(join(dir, 'media'), mediaDir, { recursive: true, force: true })
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.close()
    try {
      rmSync(dbFile + '.before-restore', { force: true })
      renameSync(dbFile, dbFile + '.before-restore')
      for (const ext of ['-wal', '-shm']) rmSync(dbFile + ext, { force: true })
      renameSync(dbFile + '.restoring', dbFile)
    } catch (e) {
      if (!existsSync(dbFile) && existsSync(dbFile + '.before-restore')) renameSync(dbFile + '.before-restore', dbFile)
      throw e
    } finally {
      reopen()
    }
  } finally {
    rmSync(dbFile + '.restoring', { force: true })
    rmSync(dir, { recursive: true, force: true })
  }
}
