'use client'

import { useSyncExternalStore } from 'react'
import { markHistoryEntry } from './navigationIntent'

const changeEvent = 'workspace-search-change'

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener)
  window.addEventListener(changeEvent, listener)
  return () => {
    window.removeEventListener('popstate', listener)
    window.removeEventListener(changeEvent, listener)
  }
}

export function useWorkspaceSearch() {
  return useSyncExternalStore(subscribe, () => window.location.search, () => '')
}

/** Keep the return trail. Next's patched history methods supply their own router state. */
export function writeWorkspaceLocation(href: string, replace = false) {
  const { colliersTrail, adminPosition } = history.state ?? {}
  const position = Number.isInteger(adminPosition) ? adminPosition + (replace ? 0 : 1) : undefined
  history[replace ? 'replaceState' : 'pushState']({ colliersTrail, adminPosition: position }, '', href)
  markHistoryEntry()
  window.dispatchEvent(new Event(changeEvent))
}
