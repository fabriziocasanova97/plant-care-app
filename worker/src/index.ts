// Plant Pal reminders: keeps each phone's push address and its plants' due dates, and once a day,
// at the phone's reminder hour, sends one notification naming the plants that need water.
// No photos, notes or watering history ever reach this server.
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
  /** Local date of the last daily check, so each day is handled once. */
  lastChecked?: string
}

const MAX_PHONES = 20
const MAX_PLANTS = 300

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
    { data, options: { ttl: 12 * 60 * 60, urgency: 'normal', topic: 'water' } },
    sub,
    { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
  )
  const res = await fetch(sub.endpoint, payload)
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

function validSubscription(s: any): s is PushSubscription {
  return typeof s?.endpoint === 'string' && s.endpoint.startsWith('https://') && s.endpoint.length < 1000
    && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string'
}

async function handle(req: Request, env: Env): Promise<Response> {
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
    if (!existing && (await env.REMINDERS.list({ prefix: 'phone:' })).keys.length >= MAX_PHONES) return json({ error: 'full' }, 429)
    const record: PhoneRecord = { secretHash, subscription: body.subscription, tz: body.tz, hour, plants, lastChecked: existing?.lastChecked }
    await env.REMINDERS.put(key, JSON.stringify(record))
    return json({ ok: true })
  }
  if (!existing) return json({ error: 'not found' }, 404)

  if (url.pathname === '/test') {
    const { date } = localNow(existing.tz)
    const due = duePlants(existing.plants, date).map((p) => p.name)
    const msg = due.length ? messageFor(due)
      : { title: 'Reminders are on', body: 'Nothing needs water today. You’ll get a message like this on days a plant does.', count: 0 }
    const status = await send(env, existing.subscription, msg)
    if (status === 404 || status === 410) { await env.REMINDERS.delete(key); return json({ error: 'gone' }, 410) }
    return json({ ok: status >= 200 && status < 300, status })
  }
  if (url.pathname === '/unsubscribe') {
    await env.REMINDERS.delete(key)
    return json({ ok: true })
  }
  return json({ error: 'not found' }, 404)
}

/** Runs every hour: each phone whose local time just reached its reminder hour gets today's list, once. */
export async function daily(env: Env, now = new Date()) {
  let cursor: string | undefined
  do {
    const page = await env.REMINDERS.list({ prefix: 'phone:', cursor })
    for (const { name } of page.keys) {
      const r = await env.REMINDERS.get<PhoneRecord>(name, 'json')
      if (!r) continue
      const { date, hour } = localNow(r.tz, now)
      if (hour < r.hour || r.lastChecked === date) continue
      const due = duePlants(r.plants, date).map((p) => p.name)
      if (due.length) {
        const status = await send(env, r.subscription, messageFor(due))
        if (status === 404 || status === 410) { await env.REMINDERS.delete(name); continue } // she turned notifications off
        if (status >= 500 || status === 429) continue // push service hiccup: try again next hour
      }
      await env.REMINDERS.put(name, JSON.stringify({ ...r, lastChecked: date }))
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
