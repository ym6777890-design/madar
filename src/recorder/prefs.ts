// Upload preference lives on the device so it applies offline too.
import { useSyncExternalStore } from 'react'

export interface Prefs { autoSync: boolean; consentAt: string | null }
const KEY = 'madar.prefs'
const EVENT = 'madar:prefs'
let raw = ''
let value: Prefs = { autoSync: false, consentAt: null }

export function getPrefs(): Prefs {
  const next = localStorage.getItem(KEY) ?? ''
  if (next !== raw) { raw = next; value = next ? JSON.parse(next) : { autoSync: false, consentAt: null } }
  return value
}
export function setPrefs(p: Prefs) {
  localStorage.setItem(KEY, JSON.stringify(p))
  dispatchEvent(new Event(EVENT))
}
export const usePrefs = () => useSyncExternalStore((fn) => { addEventListener(EVENT, fn); return () => removeEventListener(EVENT, fn) }, getPrefs)
