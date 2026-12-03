// One app-wide message strip just above the tab bar, optionally with an action ("Undo").
import { useEffect, useState } from 'react'
import { markWatered, undoWatering } from './db'

export interface Toast {
  text: string
  cls?: 'ok' | 'err' | 'info'
  action?: { label: string; run: () => void }
}

let current: Toast | null = null
let timer: number | undefined
const listeners = new Set<(t: Toast | null) => void>()

/** Shows a message for `ms`. Errors stay until she taps them, so there's time to read them. */
export function showToast(t: Toast | null, ms = 5000) {
  current = t
  window.clearTimeout(timer)
  if (t && t.cls !== 'err') timer = window.setTimeout(() => showToast(null), ms)
  listeners.forEach((l) => l(current))
}

export function useToast(): Toast | null {
  const [t, setT] = useState<Toast | null>(current)
  useEffect(() => {
    listeners.add(setT)
    return () => { listeners.delete(setT) }
  }, [])
  return t
}

/** "Watered" with a few seconds to take it back, for mistaken taps. */
export async function waterWithUndo(plantId: number, name: string, at?: number, when?: string) {
  const u = await markWatered(plantId, at)
  showToast({
    text: when ? `Logged ${name} as watered ${when}.` : `Watered ${name}.`,
    cls: 'ok',
    action: { label: 'Undo', run: () => { undoWatering(u); showToast(null) } },
  }, 10000)
}
