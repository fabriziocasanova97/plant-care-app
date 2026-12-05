import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Route } from '../App'
import { db, deleteWatering, nextDue, getSetting, startOfDay, effectiveInterval, daysSince, addPhoto, deletePhoto, removePlant, type Photo } from '../db'
import { waterWithUndo, showToast } from '../toast'
import { useWinter } from '../hooks'
import { getPlant, sourcedWatering, winterSentences, type NcsuPlant } from '../data/ncsu'
import { CareInfo } from '../components/CareInfo'
import { WateringSource } from '../components/WateringSource'
import { PlantThumb } from '../components/PlantThumb'
import { dueLabel } from './Home'
import { wateringEvent, deliverIcs } from '../ics'
import { shrinkImage } from '../plantnet'
import { formatHour } from '../format'
import { BackIcon, PencilIcon, CheckIcon, CameraIcon, DropIcon, CalendarIcon, FlagIcon, CloseIcon, TrashIcon, SnowIcon } from '../components/Icons'

const dateLabel = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

function agoLabel(t: number): string {
  const d = daysSince(t)
  if (d === 0) return 'today'
  if (d === 1) return 'yesterday'
  return `${d} days ago`
}

/** One photo in the timeline; keeps its object URL alive only while mounted. */
function PhotoTile({ photo, onOpen }: { photo: Photo; onOpen: () => void }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const u = URL.createObjectURL(photo.blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [photo.blob])
  return (
    <button className="photo-tile" onClick={onOpen} aria-label={`Photo from ${dateLabel(photo.at)}`}>
      {url && <img src={url} alt="" />}
      <span>{new Date(photo.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
    </button>
  )
}

/** Full-screen photo. Closes on the X, on Escape, or on a tap outside the picture. */
function PhotoViewer({ photo, onClose, onDelete }: { photo: Photo; onClose: () => void; onDelete: () => void }) {
  const [url, setUrl] = useState<string>()
  const closeBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const u = URL.createObjectURL(photo.blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [photo.blob])
  useEffect(() => { closeBtn.current?.focus() }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="viewer" role="dialog" aria-label="Photo" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="viewer-bar">
        <span><strong>{dateLabel(photo.at)}</strong><small>{agoLabel(photo.at)}</small></span>
        <button ref={closeBtn} className="icon-btn" onClick={onClose} aria-label="Close"><CloseIcon /></button>
      </div>
      {url && <img src={url} alt="" />}
      <button className="btn small danger" onClick={onDelete}><TrashIcon /> Delete photo</button>
    </div>
  )
}

/** Noon on the day `daysAgo` days before today, so a logged day never shifts with the time zone or DST. */
function dayAt(daysAgo: number): number {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  d.setHours(12, 0, 0, 0)
  return d.getTime()
}

/** For when she watered but forgot to tap: log it for yesterday or an earlier day. */
function EarlierWatering({ plantId, name }: { plantId: number; name: string }) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState('')
  const log = (daysAgo: number, when: string) => { waterWithUndo(plantId, name, dayAt(daysAgo), when); setOpen(false); setPicked('') }
  // The date is logged only after "Log it", since the iPhone date wheel changes on every flick.
  const logPicked = () => {
    if (!picked) return
    const [y, m, d] = picked.split('-').map(Number)
    const day = new Date(y, m - 1, d, 12)
    const daysAgo = Math.round((startOfDay(Date.now()) - startOfDay(day.getTime())) / 86_400_000)
    if (daysAgo < 0) return
    log(daysAgo, daysAgo === 0 ? 'today' : daysAgo === 1 ? 'yesterday' : `on ${day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`)
  }
  if (!open) return <button type="button" className="link-btn" onClick={() => setOpen(true)}>Watered on an earlier day?</button>
  const today = new Date()
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return (
    <div className="earlier">
      <p className="earlier-q"><strong>When did you water it?</strong></p>
      <div className="row">
        <button type="button" className="btn small" onClick={() => log(1, 'yesterday')}>Yesterday</button>
        <button type="button" className="btn small" onClick={() => log(2, '2 days ago')}>2 days ago</button>
        <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Cancel"><CloseIcon /></button>
      </div>
      <label className="field">
        <span>Or pick the day</span>
        <div className="row">
          <input type="date" max={iso(today)} value={picked} onChange={(e) => setPicked(e.target.value)} />
          <button type="button" className="btn small primary" disabled={!picked} onClick={logPicked}>Log it</button>
        </div>
      </label>
    </div>
  )
}

/** Winter mode is on but this plant has no winter number: say so, and quote what NC State does say. */
function WinterNote({ ncsu }: { ncsu?: NcsuPlant }) {
  const quotes = ncsu ? winterSentences(ncsu) : []
  return (
    <div className="muted winter-note">
      <p><SnowIcon /> Winter mode doesn’t change this plant: NC State gives no winter number for it.</p>
      {quotes.length > 0 && ncsu && (
        <p>NC State on winter: {quotes.map((q, i) => <q key={i}>{q}</q>)}{' '}
          <a href={ncsu.url} target="_blank" rel="noreferrer">Source</a></p>
      )}
    </div>
  )
}

export default function PlantDetail({ id, go }: { id: number; go: (r: Route) => void }) {
  const plant = useLiveQuery(() => db.plants.get(id), [id])
  const log = useLiveQuery(() => db.waterings.where('plantId').equals(id).reverse().sortBy('at'), [id])
  const photos = useLiveQuery(() => db.photos.where('plantId').equals(id).reverse().sortBy('at'), [id])
  const winter = useWinter()
  // With push reminders on, a calendar event would be a second reminder that doesn't follow real waterings.
  const pushOn = useLiveQuery(() => getSetting('reminders').then((v) => v === '1'), [])
  const [hour, setHour] = useState(9)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [noteSaved, setNoteSaved] = useState(false)
  const savedTimer = useRef<number>()
  const [calendarNote, setCalendarNote] = useState<string | null>(null)
  const [viewing, setViewing] = useState<Photo | null>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  // Unsaved note text and its debounce timer, so leaving the page (even via the back button) never loses it.
  const pendingNote = useRef<string | null>(null)
  const noteTimer = useRef<number>()

  useEffect(() => { getSetting('reminderHour').then((h) => h && setHour(Number(h))) }, [])
  useEffect(() => { if (plant) setName(plant.nickname) }, [plant?.nickname])
  useEffect(() => () => {
    window.clearTimeout(noteTimer.current)
    if (pendingNote.current !== null) db.plants.update(id, { note: pendingNote.current.trim() })
  }, [id])
  // The full-screen photo lives in history, so the back button closes it instead of leaving the page.
  useEffect(() => {
    const onPop = () => setViewing(null)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  if (plant === undefined || !winter.loaded) return null // still loading from the database
  if (!plant) return <div className="empty">Plant not found.</div>
  const ncsu = plant.ncsuSlug ? getPlant(plant.ncsuSlug) : undefined
  const f = winter.on
  const label = dueLabel(plant, f)
  const every = effectiveInterval(plant, f)
  const hourLabel = formatHour(hour)
  const sourced = sourcedWatering(plant.ncsuSlug)
  // Offer NC State's numbers only where they differ from hers, and never change anything without a tap.
  const differs = !!sourced && (
    (sourced.summerDays !== undefined && sourced.summerDays !== plant.intervalDays) ||
    (sourced.winterDays !== undefined && sourced.winterDays !== plant.winterIntervalDays))
  const clamp = (d: number) => Math.min(60, Math.max(1, d))

  async function updateInterval(d: number) {
    await db.plants.update(id, { intervalDays: clamp(d) })
  }
  async function updateWinterInterval(d: number | undefined) {
    await db.plants.update(id, { winterIntervalDays: d === undefined ? undefined : clamp(d) })
  }
  // Says exactly what the button will change, e.g. "Use every 14 days (30 in winter)".
  const suggestLabel = !sourced ? '' : sourced.summerDays !== undefined
    ? `Use every ${sourced.summerDays} day${sourced.summerDays === 1 ? '' : 's'}${sourced.winterDays !== undefined ? ` (${sourced.winterDays} in winter)` : ''}`
    : `Use ${sourced.winterDays} days in winter`
  async function useSuggested() {
    if (!sourced) return
    const before = { intervalDays: plant!.intervalDays, winterIntervalDays: plant!.winterIntervalDays }
    await db.plants.update(id, {
      ...(sourced.summerDays !== undefined && { intervalDays: sourced.summerDays }),
      ...(sourced.winterDays !== undefined && { winterIntervalDays: sourced.winterDays }),
    })
    showToast({
      text: 'Now using NC State’s number.',
      cls: 'ok',
      action: { label: 'Undo', run: () => { db.plants.update(id, before); showToast(null) } },
    }, 10000)
  }
  async function saveName() {
    await db.plants.update(id, { nickname: name.trim() || plant!.nickname })
    setEditing(false)
  }
  function flushNote() {
    window.clearTimeout(noteTimer.current)
    if (pendingNote.current === null) return
    const text = pendingNote.current.trim()
    pendingNote.current = null
    db.plants.update(id, { note: text }).then(() => {
      setNoteSaved(true)
      window.clearTimeout(savedTimer.current)
      savedTimer.current = window.setTimeout(() => setNoteSaved(false), 2000)
    })
  }
  function onNoteChange(text: string) {
    setNote(text)
    pendingNote.current = text
    window.clearTimeout(noteTimer.current)
    noteTimer.current = window.setTimeout(flushNote, 600)
  }
  function openViewer(p: Photo) {
    history.pushState({ name: 'plant', id, viewer: true }, '')
    setViewing(p)
  }
  function closeViewer() {
    if ((history.state as { viewer?: boolean } | null)?.viewer) history.back()
    else setViewing(null)
  }
  async function remove() {
    if (!confirm(`Delete ${plant!.nickname} for good?\n\nIts photos, notes and watering history will be erased from this phone. This can’t be undone.`)) return
    await removePlant(id)
    go({ name: 'home' })
  }
  async function addToCalendar() {
    const first = nextDue(plant!, f) ?? startOfDay(Date.now())
    const body = wateringEvent({ ...plant!, intervalDays: every }, Math.max(first, startOfDay(Date.now())), hour)
    const how = await deliverIcs(`water-${plant!.nickname.replace(/\W+/g, '-').toLowerCase()}.ics`, body)
    setCalendarNote(how === 'cancelled' ? null
      : how === 'shared' ? 'In the share sheet, choose Calendar (or “Add to Calendar”).'
      : 'Open the downloaded .ics file to add it to your calendar.')
  }
  async function newPhoto(file: File | undefined) {
    if (!file) return
    await addPhoto(id, await shrinkImage(file))
  }
  async function removePhoto(p: Photo) {
    if (!confirm('Delete this photo? This can’t be undone.')) return
    await deletePhoto(p.id!)
    closeViewer()
  }

  return (
    <div>
      <div className="screen-head">
        <button className="icon-btn back" onClick={() => go({ name: 'home' })} aria-label="Back to my plants"><BackIcon /></button>
        {editing ? (
          <form className="name-edit" onSubmit={(e) => { e.preventDefault(); saveName() }}>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} autoFocus aria-label="Plant name" />
            <button type="submit" className="icon-btn" aria-label="Save name"><CheckIcon /></button>
          </form>
        ) : (
          <>
            <h1>{plant.nickname}{plant.isSample && <span className="tag test">Test</span>}</h1>
            <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Rename plant"><PencilIcon /></button>
          </>
        )}
      </div>

      <div className="photo-wrap">
        {photos && photos.length > 0 ? (
          <button type="button" className="photo-open" onClick={() => openViewer(photos[0])} aria-label="View photo full screen">
            <PlantThumb photo={plant.photo} big />
          </button>
        ) : (
          <PlantThumb photo={plant.photo} big />
        )}
        {/* No `capture`: the phone then offers both the camera and the photo library. */}
        <input ref={photoInput} className="hidden-input" type="file" accept="image/*" onChange={(e) => { newPhoto(e.target.files?.[0]); e.target.value = '' }} />
        <button type="button" className="photo-chip" onClick={() => photoInput.current?.click()}>
          <CameraIcon /> {plant.photo ? 'New photo' : 'Add photo'}
        </button>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <div className="muted">Next watering</div>
            <span className={`pill ${label.cls}`}>{label.text}</span>
          </div>
          <button className="btn water" onClick={() => waterWithUndo(id, plant.nickname)}><DropIcon /> Watered</button>
        </div>
        {plant.lastWateredAt !== null && <p className="muted mt">Last watered {agoLabel(plant.lastWateredAt)}.</p>}
        <EarlierWatering plantId={id} name={plant.nickname} />
        <label className="field">
          <span>Water every</span>
          <div className="stepper">
            <button type="button" aria-label="Fewer days" onClick={() => updateInterval(plant.intervalDays - 1)}>−</button>
            <strong>{plant.intervalDays} day{plant.intervalDays === 1 ? '' : 's'}</strong>
            <button type="button" aria-label="More days" onClick={() => updateInterval(plant.intervalDays + 1)}>+</button>
          </div>
        </label>
        {plant.winterIntervalDays !== undefined && (
          <div className="field">
            <span className="muted">In winter (when winter mode is on)</span>
            <div className="row">
              <div className="stepper">
                <button type="button" aria-label="Fewer days in winter" onClick={() => updateWinterInterval(plant.winterIntervalDays! - 1)}>−</button>
                <strong>{plant.winterIntervalDays} day{plant.winterIntervalDays === 1 ? '' : 's'}</strong>
                <button type="button" aria-label="More days in winter" onClick={() => updateWinterInterval(plant.winterIntervalDays! + 1)}>+</button>
              </div>
              <button type="button" className="btn small" onClick={() => updateWinterInterval(undefined)}>Stop using it</button>
            </div>
          </div>
        )}
        <WateringSource plant={ncsu} sourced={sourced}>
          {differs && !plant.suggestionDismissed && (
            <div className="stack">
              <button type="button" className="btn small primary" onClick={useSuggested}>{suggestLabel}</button>
              <button type="button" className="btn small" onClick={() => db.plants.update(id, { suggestionDismissed: true })}>Keep my number</button>
            </div>
          )}
        </WateringSource>
        {winter.on && plant.winterIntervalDays === undefined && <WinterNote ncsu={ncsu} />}
        {pushOn === false && (
          <>
            <button className="btn block mt" onClick={addToCalendar}><CalendarIcon /> Add reminder to Calendar</button>
            {calendarNote && <p className="notice ok mt">{calendarNote}</p>}
            <p className="muted">Adds an event every {every} days at {hourLabel}. It won’t move when you water early or late.</p>
          </>
        )}
      </div>

      <div className="card">
        <label className="switch-row">
          <span>
            <strong><FlagIcon className="inline" /> Keep an eye on it</strong>
            <small>Adds a little flag by its name on My plants.</small>
          </span>
          <input type="checkbox" role="switch" checked={!!plant.attention} onChange={(e) => db.plants.update(id, { attention: e.target.checked })} />
          <i aria-hidden="true" />
        </label>
        <label className="field">
          <span>My notes</span>
          <textarea rows={4} placeholder="Where it lives, what you’ve noticed…" value={note ?? plant.note ?? ''}
            onChange={(e) => onNoteChange(e.target.value)} onBlur={flushNote} />
          {noteSaved && <small className="muted saved-note" role="status">Saved</small>}
        </label>
      </div>

      {photos && photos.length > 1 && (
        <>
          <h2>Photos</h2>
          <div className="photo-strip">
            {photos.map((p) => <PhotoTile key={p.id} photo={p} onOpen={() => openViewer(p)} />)}
          </div>
        </>
      )}

      {ncsu ? (
        <CareInfo plant={ncsu} />
      ) : (
        <p className="notice">
          No NC State Extension profile is linked to this plant, so there are no care notes to show.
          {plant.identifiedAs && <> Identified by Pl@ntNet as <i>{plant.identifiedAs.scientificName}</i>.</>}
        </p>
      )}

      <h2>Watering log</h2>
      {log && log.length === 0 && <p className="muted">No waterings logged yet. Tap “Watered” the first time you water it.</p>}
      {log && log.length > 0 && (
        <ul className="log card">
          {log.map((w) => (
            <li key={w.id}>
              <span className="grow">{new Date(w.at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
              <button type="button" className="icon-btn small" aria-label="Delete this entry"
                onClick={() => { if (confirm('Delete this watering from the log?')) deleteWatering(w.id!) }}><CloseIcon /></button>
            </li>
          ))}
        </ul>
      )}

      <button className="btn small danger" style={{ marginTop: 24 }} onClick={remove}>Delete plant</button>

      {viewing && <PhotoViewer photo={viewing} onClose={closeViewer} onDelete={() => removePhoto(viewing)} />}
    </div>
  )
}
