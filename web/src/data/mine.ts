// The treasuries this browser knows: the ones it opened and the ones it was
// sent a link to, newest first. Only their addresses, only in this browser.

import { useSyncExternalStore } from 'react'
import { isStrkey } from './xdr.ts'

const KEY = 'orrery.treasuries'
const MOST = 40

function load(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && isStrkey(id, 'C')) : []
  } catch {
    return []
  }
}

let list = typeof window === 'undefined' ? [] : load()
const listeners = new Set<() => void>()

function save(next: string[]) {
  list = next.slice(0, MOST)
  try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* Kept for this page only. */ }
  for (const listener of listeners) listener()
}

function subscribe(changed: () => void) {
  const elsewhere = (e: StorageEvent) => {
    if (e.key !== KEY) return
    list = load()
    changed()
  }
  listeners.add(changed)
  window.addEventListener('storage', elsewhere)
  return () => { listeners.delete(changed); window.removeEventListener('storage', elsewhere) }
}

export const useMine = (): string[] => useSyncExternalStore(subscribe, () => list, () => list)
export function remember(id: string) { if (!list.includes(id)) save([id, ...list]) }
export const forget = (id: string) => save(list.filter(x => x !== id))
