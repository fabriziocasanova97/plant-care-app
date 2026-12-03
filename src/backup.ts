// Backup and restore: everything she has in the app (plants, waterings, photos, settings) as
// one .json file she keeps somewhere safe. Photos are stored inside the file as data URLs.
import { db, getSetting, setSetting, type Plant, type Watering, type Photo, type Setting } from './db'
import { deliverFile } from './share'

const FORMAT = 1
/** Settings that belong to this phone, not to her plants: never written to or read from a backup. */
const LOCAL_ONLY = new Set(['plantnetKey', 'lastBackupAt', 'reminders', 'pushId', 'pushSecret', 'pushLastSync', 'pushSyncError'])

type Stored<T, K extends keyof T> = Omit<T, K> & { [P in K]: string | null }

export interface BackupFile {
  app: 'plant-pal'
  format: number
  createdAt: number
  plants: Stored<Plant, 'photo'>[]
  waterings: Watering[]
  photos: Stored<Photo, 'blob'>[]
  settings: Setting[]
}

export interface BackupSummary { createdAt: number; plants: number; waterings: number; photos: number }

const toDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(r.result as string)
  r.onerror = () => reject(r.error)
  r.readAsDataURL(b)
})
const toBlob = async (url: string | null) => (url ? await (await fetch(url)).blob() : null)

export async function makeBackup(): Promise<BackupFile> {
  const [plants, waterings, photos, settings] = await Promise.all([
    db.plants.toArray(), db.waterings.toArray(), db.photos.toArray(), db.settings.toArray(),
  ])
  return {
    app: 'plant-pal',
    format: FORMAT,
    createdAt: Date.now(),
    plants: await Promise.all(plants.map(async (p) => ({ ...p, photo: p.photo ? await toDataUrl(p.photo) : null }))),
    waterings,
    photos: await Promise.all(photos.map(async (p) => ({ ...p, blob: await toDataUrl(p.blob) }))),
    settings: settings.filter((s) => !LOCAL_ONLY.has(s.key)),
  }
}

/** Build the backup and hand it to the share sheet (or download it). Remembers when it was saved. */
export async function saveBackup(): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const backup = await makeBackup()
  const d = new Date(backup.createdAt)
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const file = new File([JSON.stringify(backup)], `plant-pal-backup-${stamp}.json`, { type: 'application/json' })
  const how = await deliverFile(file)
  if (how !== 'cancelled') await setSetting('lastBackupAt', String(backup.createdAt))
  return how
}

export async function lastBackupAt(): Promise<number | null> {
  const v = Number(await getSetting('lastBackupAt'))
  return v > 0 ? v : null
}

/** Read a chosen file and check it really is a Plant Pal backup. Throws a plain-words error if not. */
export async function readBackup(file: File): Promise<{ backup: BackupFile; summary: BackupSummary }> {
  let data: BackupFile
  try {
    data = JSON.parse(await file.text())
  } catch {
    throw new Error('That file is not a Plant Pal backup.')
  }
  if (data?.app !== 'plant-pal' || !Array.isArray(data.plants) || !Array.isArray(data.waterings) || !Array.isArray(data.photos)) {
    throw new Error('That file is not a Plant Pal backup.')
  }
  if (data.format > FORMAT) throw new Error('This backup was made by a newer version of Plant Pal. Close and reopen the app to update it, then try again.')
  return {
    backup: data,
    summary: { createdAt: data.createdAt, plants: data.plants.length, waterings: data.waterings.length, photos: data.photos.length },
  }
}

/**
 * Replace everything in the app with the backup, in one transaction: if anything fails, nothing
 * changes. The Pl@ntNet key saved on this phone is kept.
 */
export async function restoreBackup(b: BackupFile) {
  // Turn photos back into Blobs first; IndexedDB transactions close if they wait on other work.
  const plants: Plant[] = await Promise.all(b.plants.map(async (p) => ({ ...p, photo: await toBlob(p.photo) })))
  const photos: Photo[] = await Promise.all(b.photos.map(async (p) => ({ ...p, blob: (await toBlob(p.blob))! })))
  const settings = (b.settings ?? []).filter((s) => !LOCAL_ONLY.has(s.key))
  await db.transaction('rw', [db.plants, db.waterings, db.photos, db.settings], async () => {
    await Promise.all([db.plants.clear(), db.waterings.clear(), db.photos.clear()])
    const keep = await db.settings.where('key').anyOf([...LOCAL_ONLY]).toArray()
    await db.settings.clear()
    await db.plants.bulkAdd(plants)
    await db.waterings.bulkAdd(b.waterings)
    await db.photos.bulkAdd(photos)
    await db.settings.bulkPut([...settings, ...keep])
  })
}
