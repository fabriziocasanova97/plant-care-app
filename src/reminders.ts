// Push reminders. The phone subscribes to notifications and keeps the reminder server
// (worker/, on Cloudflare) up to date with each plant's name and next due date. The server
// sends one notification at her reminder time on days something is due. Nothing else leaves
// the phone: no photos, notes or watering history.
import { db, getSetting, setSetting, nextDue, WINTER_EXTRA_DEFAULT, type Plant } from './db'

/** The Cloudflare worker in worker/. To deploy it, see "Push reminders" in CLAUDE.md (needs CLOUDFLARE_API_TOKEN). */
const PROD_SERVER = 'https://plant-pal-reminders.fabriziocasanova97.workers.dev'
export const REMINDER_SERVER = import.meta.env.DEV ? 'http://localhost:8787' : PROD_SERVER

/** Public half of the push key pair (the private half is a Cloudflare secret). Same value as worker/wrangler.toml. */
const VAPID_PUBLIC_KEY = 'BNPXha7qq3Mw3gjlOUoI2be0BMMmgoSxNbaf7m9Jf8pMl9AsY9_BNpMnIVE0GPlAnEMPqOasA8xObZfUhrQHF18'

export type Support = 'ok' | 'not-installed' | 'unsupported' | 'unavailable'

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

export function reminderSupport(): Support {
  if (!REMINDER_SERVER) return 'unavailable'
  const hasPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  // On iPhone, web push exists only for apps added to the Home Screen (iOS 16.4+).
  if (isIos() && !isStandalone()) return 'not-installed'
  return hasPush ? 'ok' : 'unsupported'
}

const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')

/** This phone's id and secret on the reminder server, made once. */
async function identity() {
  let id = await getSetting('pushId')
  let secret = await getSetting('pushSecret')
  if (!id || !secret) {
    id = randomHex(16)
    secret = randomHex(32)
    await setSetting('pushId', id)
    await setSetting('pushSecret', secret)
  }
  return { id, secret }
}

const localDate = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** What the server needs: each real plant's name and next due day, with winter mode applied. */
export function snapshot(plants: Plant[], winterFactor: number) {
  return plants
    .filter((p) => !p.isSample)
    .map((p) => {
      const due = nextDue(p, winterFactor)
      return { name: p.nickname, due: due === null ? null : localDate(due) }
    })
}

async function winterFactor() {
  if ((await getSetting('winterMode')) !== '1') return 0
  const extra = Number(await getSetting('winterExtra'))
  return (Number.isFinite(extra) && extra > 0 ? extra : WINTER_EXTRA_DEFAULT) / 100
}

async function post(path: string, body: object) {
  const res = await fetch(REMINDER_SERVER + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

const urlB64ToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0))

/** Send the current plant list to the server if it changed since the last successful send. */
export async function syncReminders(force = false): Promise<void> {
  if ((await getSetting('reminders')) !== '1' || !REMINDER_SERVER) return
  const reg = await navigator.serviceWorker?.ready
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) {
    // Notifications were turned off in the phone's settings (or the subscription expired).
    await setSetting('reminders', 'lost')
    return
  }
  const body = {
    ...(await identity()),
    subscription: sub.toJSON(),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    hour: Number((await getSetting('reminderHour')) ?? 9) || 0,
    plants: snapshot(await db.plants.toArray(), await winterFactor()),
  }
  const fingerprint = JSON.stringify(body)
  if (!force && fingerprint === (await getSetting('pushLastSync'))) return
  const { status } = await post('/sync', body)
  if (status !== 200) {
    // Reachable but refused: remember it so Settings can say the reminders may be out of date.
    await setSetting('pushSyncError', String(status))
    throw new Error(`The reminder server answered ${status}.`)
  }
  await setSetting('pushLastSync', fingerprint)
  await setSetting('pushSyncError', '')
}

/** Ask for permission, subscribe, and send the plant list. Must run from a tap. */
export async function turnOnReminders(): Promise<void> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked for Plant Pal. Turn them on in the phone’s Settings → Notifications → Plant Pal, then try again.'
      : 'Notifications were not allowed. Tap Turn on reminders again and choose Allow.')
  }
  const reg = await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(VAPID_PUBLIC_KEY) })
  if (!sub) throw new Error('Could not set up notifications on this phone.')
  await setSetting('reminders', '1')
  try {
    await syncReminders(true)
  } catch (e) {
    await setSetting('reminders', '0')
    throw new Error(navigator.onLine === false ? 'You’re offline. Connect to the internet and try again.' : `Could not reach the reminder server. ${(e as Error).message}`)
  }
}

export async function turnOffReminders(): Promise<void> {
  await setSetting('reminders', '0')
  await setSetting('pushLastSync', '')
  const reg = await navigator.serviceWorker?.ready
  await (await reg?.pushManager.getSubscription())?.unsubscribe().catch(() => {})
  const id = await getSetting('pushId')
  const secret = await getSetting('pushSecret')
  if (id && secret) await post('/unsubscribe', { id, secret }).catch(() => {})
}

/** Ask the server to send a notification right now, so she can see one arrive. */
export async function sendTestReminder(): Promise<void> {
  await syncReminders(true)
  const { status, data } = await post('/test', await identity())
  if (status === 410) {
    await setSetting('reminders', 'lost')
    throw new Error('This phone no longer accepts notifications from Plant Pal. Tap Turn on reminders again.')
  }
  if (status !== 200 || !data.ok) throw new Error(`The test reminder could not be sent (${data.status ?? status}).`)
}
