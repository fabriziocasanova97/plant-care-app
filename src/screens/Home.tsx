import { useLiveQuery } from 'dexie-react-hooks'
import { db, daysUntilDue, isDue, effectiveInterval, seasonKey, setSetting, clearSamplePlants, WINTER_MONTHS, type Plant } from '../db'
import { waterWithUndo, showToast } from '../toast'
import { saveBackup } from '../backup'
import { useWinter } from '../hooks'
import type { Route } from '../App'
import { PlantThumb } from '../components/PlantThumb'
import { DropIcon, CheckIcon, SproutArt, SnowIcon, FlagIcon, CloseIcon } from '../components/Icons'

export function dueLabel(p: Plant, winter = false): { text: string; cls: 'ok' | 'soon' | 'due' } {
  const d = daysUntilDue(p, winter)
  if (d === null) return { text: 'Not watered yet', cls: 'due' }
  if (d < 0) return { text: `${-d} day${d === -1 ? '' : 's'} overdue`, cls: 'due' }
  if (d === 0) return { text: 'Water today', cls: 'due' }
  if (d === 1) return { text: 'Tomorrow', cls: 'soon' }
  return { text: `In ${d} days`, cls: 'ok' }
}

/** How much of the watering interval is left, 0–1 (null when never watered). */
function remainingFraction(p: Plant, winter: boolean): number | null {
  const d = daysUntilDue(p, winter)
  if (d === null) return null
  return Math.max(0, Math.min(1, d / effectiveInterval(p, winter)))
}

/**
 * A once-per-season nudge: turn winter mode on in Nov–Feb, off in the growing season. Winter mode
 * only changes plants that have NC State's winter number, so with none of those there's no nudge.
 */
function wantsWinterNudge(plants: Plant[], winterOn: boolean, dismissed: string): boolean {
  if (dismissed === seasonKey()) return false
  const isWinter = WINTER_MONTHS.has(new Date().getMonth())
  if (isWinter === winterOn) return false
  return !isWinter || plants.some((p) => p.winterIntervalDays)
}

function WinterNudge({ plants }: { plants: Plant[] }) {
  const isWinter = WINTER_MONTHS.has(new Date().getMonth())
  const changed = plants.filter((p) => p.winterIntervalDays)
  const dismiss = () => setSetting('winterNudge', seasonKey())
  // The button does the thing right here; Settings is still where she can fine-tune it.
  const toggle = async () => {
    await setSetting('winterMode', isWinter ? '1' : '0')
    await dismiss()
    showToast({
      text: isWinter ? 'Winter mode is on.' : 'Winter mode is off.',
      cls: 'ok',
      action: { label: 'Undo', run: () => { setSetting('winterMode', isWinter ? '0' : '1'); showToast(null) } },
    }, 10000)
  }
  const names = changed.map((p) => p.nickname)
  const list = names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
  return (
    <div className="nudge">
      <SnowIcon />
      <div className="grow">
        {isWinter
          ? <><strong>Winter is here.</strong> Winter mode waters {list} less often, as NC State advises for winter.</>
          : <><strong>Days are longer again.</strong> Winter mode is still on.</>}
      </div>
      <button className="btn small" onClick={toggle}>{isWinter ? 'Turn on' : 'Turn off'}</button>
      <button className="icon-btn" onClick={dismiss} aria-label="Not now"><CloseIcon /></button>
    </div>
  )
}

const MONTH = 30 * 24 * 60 * 60 * 1000

/** Once a month, if she has real plants and no recent backup: a quiet reminder with a button that saves one. */
function wantsBackupNudge(hasPlants: boolean, last: number, dismissed: number): boolean {
  const now = Date.now()
  return hasPlants && now - last >= MONTH && now - dismissed >= MONTH
}

function BackupNudge({ last }: { last: number }) {
  const dismiss = () => setSetting('backupNudge', String(Date.now()))
  const save = async () => {
    const how = await saveBackup()
    if (how !== 'cancelled') showToast({ text: 'Backup saved. Keep the file somewhere safe.', cls: 'ok' })
  }
  return (
    <div className="nudge">
      <div className="grow">
        <strong>{last ? 'Time for a new backup.' : 'Save a backup of your plants.'}</strong> They’re stored only on this phone.
      </div>
      <button className="btn small" onClick={save}>Save</button>
      <button className="icon-btn" onClick={dismiss} aria-label="Not now"><CloseIcon /></button>
    </div>
  )
}

/** One plant in the list. Module-level so rows keep their identity (and photo URLs) across re-renders. */
function Row({ p, f, go }: { p: Plant; f: boolean; go: (r: Route) => void }) {
  const label = dueLabel(p, f)
  const left = remainingFraction(p, f)
  return (
    <div className="card plant-card">
      <button className="plant-row" onClick={() => go({ name: 'plant', id: p.id! })}>
        <PlantThumb photo={p.photo} />
        <div className="grow">
          <div className="title">
            {p.attention && <FlagIcon className="flag" aria-hidden={false} role="img" aria-label="Flagged" />}
            {p.nickname}
            {p.isSample && <span className="tag test">Test</span>}
          </div>
          <div className="muted sci">{p.identifiedAs?.scientificName ?? 'Not identified'}</div>
          <div className="status-row">
            <div className={`track ${label.cls}`} aria-hidden="true">
              <i style={{ width: `${Math.round((left ?? 0) * 100)}%` }} />
            </div>
            <span className={`pill ${label.cls}`}>{label.text}</span>
          </div>
        </div>
      </button>
      {label.cls === 'due' && (
        <button className="btn small water watered-btn" onClick={() => waterWithUndo(p.id!, p.nickname)}>
          <DropIcon /> Watered
        </button>
      )}
      {label.cls === 'soon' && (
        // Due tomorrow: she may water it with the others today.
        <button className="btn small watered-btn" onClick={() => waterWithUndo(p.id!, p.nickname)}>
          <DropIcon /> Watered
        </button>
      )}
    </div>
  )
}

export default function Home({ go }: { go: (r: Route) => void }) {
  const plants = useLiveQuery(() => db.plants.toArray(), [])
  const winter = useWinter()
  // Banner state: '' = never set. Undefined while loading, so no banner flashes.
  const nudge = useLiveQuery(() => db.settings.bulkGet(['winterNudge', 'lastBackupAt', 'backupNudge']).then((r) => r.map((x) => x?.value ?? '')), [])
  if (!plants || !winter.loaded || !nudge) return null
  const f = winter.on
  const lastBackup = Number(nudge[1]) || 0
  // At most one banner, most useful first, so her plants stay in view.
  const banner = plants.some((p) => p.isSample) ? 'test'
    : wantsWinterNudge(plants, winter.on, nudge[0]) ? 'winter'
    : wantsBackupNudge(plants.some((p) => !p.isSample), lastBackup, Number(nudge[2]) || 0) ? 'backup'
    : null

  const sorted = [...plants].sort((a, b) => (daysUntilDue(a, f) ?? -999) - (daysUntilDue(b, f) ?? -999))
  const due = sorted.filter((p) => isDue(p, f))
  const later = sorted.filter((p) => !isDue(p, f))

  if (plants.length === 0) {
    return (
      <div>
        <div className="screen-head"><h1>My plants</h1></div>
        <div className="empty">
          <SproutArt />
          <h2>Nothing growing here yet</h2>
          <p>Add your first plant from a photo, or find it by name.</p>
          <button className="btn primary" onClick={() => go({ name: 'add' })}>Add a plant</button>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="screen-head">
        <h1>My plants</h1>
        {winter.on && <span className="pill winter" title="Winter mode is on"><SnowIcon /> Winter</span>}
      </div>
      {banner === 'winter' && <WinterNudge plants={plants} />}
      {banner === 'backup' && <BackupNudge last={lastBackup} />}
      {banner === 'test' && (
        <div className="nudge test">
          <div className="grow"><strong>Test plants are loaded.</strong> Look around, then remove them in one tap.</div>
          <button className="btn small" onClick={clearSamplePlants}>Remove test plants</button>
        </div>
      )}
      {due.length === 0 ? (
        <div className="status-line">
          <CheckIcon />
          <div><strong>Nothing needs water today</strong></div>
        </div>
      ) : (
        <div className="status-line needs">
          <DropIcon />
          <div><strong>{due.length === 1 ? '1 plant needs water' : `${due.length} plants need water`}</strong></div>
        </div>
      )}
      {due.length > 0 && <h2>Water today</h2>}
      {due.map((p) => <Row key={p.id} p={p} f={f} go={go} />)}
      {later.length > 0 && <h2>Coming up</h2>}
      {later.map((p) => <Row key={p.id} p={p} f={f} go={go} />)}
    </div>
  )
}
