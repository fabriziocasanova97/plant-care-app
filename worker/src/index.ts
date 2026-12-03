// Plant Pal reminders: keeps each phone's push address and its plants' due dates, and once a day,
// at the phone's reminder hour, sends one notification naming the plants that need water.
// No photos, notes or watering history ever reach this server.
//
// KV keys (id = the phone's random id):
//   phone:<id>  the phone's record, written only by the phone's own requests
//   sent:<id>   local date of the last daily send, written only by the cron (so the cron never
//               overwrites a newer phone record)
//   gone:<id>   a push address the push service said no longer exists
//   reg:<ip>:<date>  how many new phones an address registered that day
import { buildPushPayload, type PushSubscription } from '@block65/webcrypto-web-push'

export interface Env {
  REMINDERS: KVNamespace
  VAPID_PUBLIC_KEY: string
  VAPID_PRIVATE_KEY: string
  VAPID_SUBJECT: string
  /** Comma-separated origins allowed to call this server (the app's address). */
  ALLOWED_ORIGINS: string
}

interface DuePlant { name: string; due: string | null } // due = local YYYY-MM-DD; null = never watered

interface PhoneRecord {
  secretHash: string
  subscription: PushSubscription
  tz: string
  hour: number
  plants: DuePlant[]
  /** She turned reminders off. The record stays, so turning them on again never needs a new slot. */
  off?: boolean
}

const DAY_S = 24 * 60 * 60
const MAX_PHONES = 100
const MAX_NEW_PER_ADDRESS_PER_DAY = 5
const MAX_PLANTS = 300
/** A phone that hasn't synced for this long is forgotten (an active phone syncs whenever she waters). */
const PHONE_TTL = 180 * DAY_S

const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('')

/** Today's date and the current hour in a time zone, e.g. { date: '2026-12-04', hour: 9 }. */
export function localNow(tz: string, now = new Date()): { date: string; hour: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) }
}

export const duePlants = (plants: DuePlant[], today: string) => plants.filter((p) => p.due === null || p.due <= today)

/** "ZZ plant needs water today." / "ZZ plant and Pothos need…" / "A, B and C need…" / "A, B, C and 2 more need…" */
export function messageFor(names: string[]): { title: string; body: string; count: number } {
  const n = names.length
  let list: string
  if (n === 1) list = names[0]
  else if (n <= 3) list = `${names.slice(0, -1).join(', ')} and ${names[n - 1]}`
  else list = `${names.slice(0, 3).join(', ')} and ${n - 3} more`
  return { title: 'Time to water', body: `${list} ${n === 1 ? 'needs' : 'need'} water today.`, count: n }
}

async function send(env: Env, sub: PushSubscription, data: { title: string; body: string; count: number }): Promise<number> {
  const payload = await buildPushPayload(
    // No `topic`: Apple's push service answers 400 BadWebPushTopic to it.
    { data, options: { ttl: 12 * 60 * 60, urgency: 'normal' } },
    sub,
    { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
  )
  const res = await fetch(sub.endpoint, payload)
  // The push service explains a refusal in the body (Apple: {"reason": ...}); keep it in the logs.
  if (!res.ok) console.error(`push refused by ${new URL(sub.endpoint).host}: ${res.status} ${(await res.text()).slice(0, 200)}`)
  return res.status
}

function validTz(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false }
}

function cleanPlants(v: unknown): DuePlant[] | null {
  if (!Array.isArray(v) || v.length > MAX_PLANTS) return null
  const out: DuePlant[] = []
  for (const p of v) {
    if (typeof p?.name !== 'string' || !(p.due === null || (typeof p.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.due)))) return null
    out.push({ name: p.name.trim().slice(0, 60) || 'A plant', due: p.due })
  }
  return out
}

/** Bytes of a base64url string, or null if it isn't one. */
function b64uBytes(s: unknown): Uint8Array | null {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(s)) return null
  try {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '') + '='.repeat((4 - (s.replace(/=+$/, '').length % 4)) % 4))
    return Uint8Array.from(b, (c) => c.charCodeAt(0))
  } catch { return null }
}

/** A real push subscription: https endpoint, a 65-byte P-256 public key and a 16-byte auth secret. */
export function validSubscription(s: any): s is PushSubscription {
  if (typeof s?.endpoint !== 'string' || !s.endpoint.startsWith('https://') || s.endpoint.length > 1000) return false
  const key = b64uBytes(s.keys?.p256dh)
  const auth = b64uBytes(s.keys?.auth)
  return !!key && key.length === 65 && key[0] === 4 && !!auth && auth.length === 16
}

async function handle(req: Request, env: Env, now = new Date()): Promise<Response> {
  const url = new URL(req.url)
  if (req.method !== 'POST') return new Response('Plant Pal reminders', { status: 200 })
  let body: any
  try { body = await req.json() } catch { return json({ error: 'bad json' }, 400) }
  const id = typeof body?.id === 'string' && /^[a-f0-9]{32}$/.test(body.id) ? body.id : null
  const secret = typeof body?.secret === 'string' && body.secret.length >= 32 ? body.secret : null
  if (!id || !secret) return json({ error: 'missing id' }, 400)
  const key = `phone:${id}`
  const existing = await env.REMINDERS.get<PhoneRecord>(key, 'json')
  const secretHash = await sha256(secret)
  if (existing && existing.secretHash !== secretHash) return json({ error: 'forbidden' }, 403)

  if (url.pathname === '/sync') {
    const plants = cleanPlants(body.plants)
    const hour = Number(body.hour)
    if (!plants || !validTz(body.tz) || !Number.isInteger(hour) || hour < 0 || hour > 23 || !validSubscription(body.subscription)) {
      return json({ error: 'bad data' }, 400)
    }
    if (!existing) {
      // New phone: a small per-address daily limit, so nobody can quickly fill the server.
      const regKey = `reg:${req.headers.get('cf-connecting-ip') ?? 'unknown'}:${localNow('UTC', now).date}`
      const count = Number(await env.REMINDERS.get(regKey)) || 0
      if (count >= MAX_NEW_PER_ADDRESS_PER_DAY) return json({ error: 'too many' }, 429)
      if ((await env.REMINDERS.list({ prefix: 'phone:' })).keys.length >= MAX_PHONES) return json({ error: 'full' }, 429)
      await env.REMINDERS.put(regKey, String(count + 1), { expirationTtl: 2 * DAY_S })
    }
    // Turned on (or the time moved) after today's reminder time: start tomorrow, not tonight.
    if (!existing || existing.off || existing.hour !== hour || existing.tz !== body.tz) {
      const local = localNow(body.tz, now)
      if (local.hour >= hour) await env.REMINDERS.put(`sent:${id}`, local.date, { expirationTtl: 3 * DAY_S })
    }
    const record: PhoneRecord = { secretHash, subscription: body.subscription, tz: body.tz, hour, plants }
    await env.REMINDERS.put(key, JSON.stringify(record), { expirationTtl: PHONE_TTL })
    return json({ ok: true })
  }
  if (!existing) return json({ error: 'not found' }, 404)

  if (url.pathname === '/test') {
    if (existing.off) return json({ error: 'off' }, 409)
    const { date } = localNow(existing.tz, now)
    const due = duePlants(existing.plants, date).map((p) => p.name)
    const msg = due.length ? messageFor(due)
      : { title: 'Reminders are on', body: 'Nothing needs water today. You’ll get a message like this on days a plant does.', count: 0 }
    const status = await send(env, existing.subscription, msg)
    if (status === 404 || status === 410) {
      await env.REMINDERS.put(`gone:${id}`, existing.subscription.endpoint, { expirationTtl: PHONE_TTL })
      return json({ error: 'gone' }, 410)
    }
    return json({ ok: status >= 200 && status < 300, status })
  }
  if (url.pathname === '/unsubscribe') {
    await env.REMINDERS.put(key, JSON.stringify({ ...existing, off: true }), { expirationTtl: PHONE_TTL })
    return json({ ok: true })
  }
  return json({ error: 'not found' }, 404)
}

/** One phone's daily check. Today's send is claimed before sending, so a failure can never repeat it. */
async function checkPhone(env: Env, name: string, now: Date) {
  const r = await env.REMINDERS.get<PhoneRecord>(name, 'json')
  if (!r || r.off) return
  const id = name.slice('phone:'.length)
  if ((await env.REMINDERS.get(`gone:${id}`)) === r.subscription.endpoint) return // that address no longer exists
  const { date, hour } = localNow(r.tz, now)
  if (hour < r.hour) return
  const sentKey = `sent:${id}`
  if ((await env.REMINDERS.get(sentKey)) === date) return
  const due = duePlants(r.plants, date).map((p) => p.name)
  await env.REMINDERS.put(sentKey, date, { expirationTtl: 3 * DAY_S }) // if this write fails, nothing is sent
  if (!due.length) return
  const status = await send(env, r.subscription, messageFor(due))
  if (status === 404 || status === 410) {
    await env.REMINDERS.put(`gone:${id}`, r.subscription.endpoint, { expirationTtl: PHONE_TTL }) // she turned notifications off
  } else if (status >= 500 || status === 429) {
    await env.REMINDERS.delete(sentKey) // push service hiccup: try again next hour
  }
}

/** Runs every hour: each phone whose local time has reached its reminder hour gets today's list, once. */
export async function daily(env: Env, now = new Date()) {
  let cursor: string | undefined
  do {
    const page = await env.REMINDERS.list({ prefix: 'phone:', cursor })
    for (const { name } of page.keys) {
      // One broken record or network error must never stop the other phones' reminders.
      try { await checkPhone(env, name, now) } catch (e) { console.error(`reminder check failed for ${name}: ${(e as Error).message}`) }
    }
    cursor = page.list_complete ? undefined : page.cursor
  } while (cursor)
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
}

function cors(req: Request, env: Env, res: Response): Response {
  const origin = req.headers.get('origin') ?? ''
  const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim())
  if (!allowed.includes(origin)) return res
  const out = new Response(res.body, res)
  out.headers.set('access-control-allow-origin', origin)
  out.headers.set('access-control-allow-methods', 'POST, OPTIONS')
  out.headers.set('access-control-allow-headers', 'content-type')
  out.headers.set('vary', 'origin')
  return out
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return cors(req, env, new Response(null, { status: 204 }))
    try {
      return cors(req, env, await handle(req, env))
    } catch (e) {
      return cors(req, env, json({ error: (e as Error).message }, 500))
    }
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(daily(env))
  },
} satisfies ExportedHandler<Env>

/** For tests: the request handler with a fixed clock. */
export const handleAt = handle
