import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { saveBackup, readBackup, restoreBackup } from '../backup'
import { showToast } from '../toast'

const dateLabel = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export function BackupCard() {
  const last = useLiveQuery(() => db.settings.get('lastBackupAt').then((r) => Number(r?.value) || null), [])
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  async function save() {
    setBusy(true)
    try {
      const how = await saveBackup()
      if (how === 'shared') showToast({ text: 'Backup saved. Keep the file somewhere safe, like Files or iCloud Drive.', cls: 'ok' })
      if (how === 'downloaded') showToast({ text: 'Backup downloaded. Keep the file somewhere safe.', cls: 'ok' })
    } catch (e) {
      showToast({ text: `Could not make the backup (${(e as Error).message}).`, cls: 'err' })
    } finally {
      setBusy(false)
    }
  }

  async function restore(file: File | undefined) {
    if (!file) return
    try {
      const { backup, summary } = await readBackup(file)
      const ok = confirm(
        `Replace everything in Plant Pal with the backup from ${dateLabel(summary.createdAt)}?\n\n`
        + `It has ${n(summary.plants, 'plant')}, ${n(summary.waterings, 'watering')} and ${n(summary.photos, 'photo')}.\n\n`
        + 'The plants in the app now will be replaced.')
      if (!ok) return
      setBusy(true)
      await restoreBackup(backup)
      showToast({ text: `Restored ${n(summary.plants, 'plant')} from the backup.`, cls: 'ok' })
    } catch (e) {
      showToast({ text: (e as Error).message, cls: 'err' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <h3>Backup</h3>
      <p className="muted" style={{ marginTop: 0 }}>
        Your plants, photos and watering history are saved only on this phone. Save a backup now and then,
        and keep the file somewhere safe, like Files, iCloud Drive or an email to yourself.
      </p>
      <p className="muted">{last ? `Last backup: ${dateLabel(last)}.` : 'No backup yet.'}</p>
      <input ref={fileInput} className="hidden-input" type="file" onChange={(e) => { restore(e.target.files?.[0]); e.target.value = '' }} />
      <div className="stack">
        <button className="btn primary" onClick={save} disabled={busy}>Save a backup</button>
        <button className="btn" onClick={() => fileInput.current?.click()} disabled={busy}>Restore from a backup</button>
      </div>
    </div>
  )
}
