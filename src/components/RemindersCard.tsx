import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, setSetting } from '../db'
import { formatHour } from '../format'
import { reminderSupport, turnOnReminders, turnOffReminders, sendTestReminder, syncReminders } from '../reminders'

/** Reminder time (saved as soon as she picks it) and, where the phone allows, push notifications. */
export function RemindersCard() {
  const rows = useLiveQuery(() => db.settings.bulkGet(['reminders', 'reminderHour', 'pushSyncError']), [])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  if (!rows) return null
  const state = rows[0]?.value ?? '0' // '1' on, '0' off, 'lost' = the phone stopped accepting them
  const hour = Number(rows[1]?.value ?? 9)
  const syncFailed = !!rows[2]?.value
  const support = reminderSupport()

  async function run(f: () => Promise<void>, ok: string) {
    setBusy(true)
    setNote(null)
    try { await f(); setNote({ ok: true, text: ok }) } catch (e) { setNote({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }

  return (
    <div className="card">
      <h3>Reminders</h3>
      {support !== 'not-installed' && (
        <label className="field" style={{ marginTop: 0 }}>
          <span>Reminder time</span>
          <select value={hour} onChange={(e) => setSetting('reminderHour', e.target.value)}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{formatHour(h)}</option>)}
          </select>
        </label>
      )}

      {support === 'not-installed' && (
        <p className="muted">To get notifications on iPhone, add Plant Pal to your Home Screen first (in Safari: Share, then “Add to Home Screen”) and open it from there.</p>
      )}
      {support === 'unsupported' && <p className="muted">This browser can’t show notifications. Calendar reminders still work from each plant’s page.</p>}

      {support === 'ok' && (state === '1' ? (
        <>
          <p className="notice ok">On. You’ll get a notification at {formatHour(hour)} on days a plant needs water.</p>
          {syncFailed && (
            <p className="notice mt">
              The reminder server didn’t accept the latest changes, so a reminder could be out of date.{' '}
              <button type="button" className="link-btn" disabled={busy} onClick={() => run(() => syncReminders(true), 'Reminders are up to date.')}>Try again</button>
            </p>
          )}
          <div className="row mt">
            <button className="btn" disabled={busy} onClick={() => run(sendTestReminder, 'Sent. It should appear in a few seconds.')}>Send a test reminder</button>
            <button className="btn" disabled={busy} onClick={() => run(turnOffReminders, 'Reminders are off.')}>Turn off</button>
          </div>
        </>
      ) : (
        <>
          {state === 'lost' && <p className="notice">Notifications were turned off on this phone. Turn them on again to keep getting reminders.</p>}
          <p className="muted">Get a notification at {formatHour(hour)} on days a plant needs water, even when the app is closed.</p>
          <button className="btn primary block" disabled={busy} onClick={() => run(turnOnReminders, 'Reminders are on.')}>Turn on reminders</button>
        </>
      ))}
      {note && <p className={`notice ${note.ok ? 'ok' : 'err'} mt`} role="status">{note.text}</p>}
      {support === 'ok' && (
        <p className="muted">To send them, Plant Pal’s reminder server (on Cloudflare) keeps each plant’s name and next watering day. Photos, notes and history stay on this phone.</p>
      )}
    </div>
  )
}
