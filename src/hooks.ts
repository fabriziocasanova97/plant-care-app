import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'

export interface WinterSettings {
  /** False until the settings have been read, so screens can wait instead of flashing summer values. */
  loaded: boolean
  on: boolean
}

/** Live winter-mode setting; re-renders when it changes anywhere in the app. */
export function useWinter(): WinterSettings {
  const row = useLiveQuery(() => db.settings.get('winterMode').then((r) => r?.value ?? ''), [])
  return { loaded: row !== undefined, on: row === '1' }
}
