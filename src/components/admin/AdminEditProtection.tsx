'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { trackGuardedNavigation } from '@/src/components/NavigationProgress'
import { Button } from '@/src/components/ui/Button'
import { Dialog } from '@/src/components/ui/Dialog'
import { currentEntry, markHistoryEntry as markAdminEntry, navigationAnchor, type NavigationEntry as Entry } from '@/src/components/ui/navigationIntent'

type Guard = () => Promise<boolean>
type Protection = {
  register: (key: symbol, guard: Guard) => () => void
  requestNavigation: (action: () => void) => Promise<boolean>
  confirmDiscard: (message: string) => Promise<boolean>
}
const Context = createContext<Protection | null>(null)
const unprotected: Protection = {
  register: () => () => {},
  requestNavigation: async action => { action(); return true },
  confirmDiscard: async message => window.confirm(message),
}

export { markAdminEntry }

/** A standalone workspace can provide its own boundary or reuse the surrounding admin layout. */
export function AdminEditProtection({ children }: { children: React.ReactNode }) {
  const parent = useContext(Context)
  return parent ? children : <ProtectionProvider>{children}</ProtectionProvider>
}

function preventUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = ''
}

function ProtectionProvider({ children }: { children: React.ReactNode }) {
  const guards = useRef(new Map<symbol, Guard>())
  const origin = useRef<Entry | null>(null)
  const navigating = useRef(false)
  const router = useRouter()
  const routerRef = useRef(router)
  useEffect(() => { routerRef.current = router }, [router])
  const resolveConfirmation = useRef<((answer: boolean) => void) | null>(null)
  const [question, setQuestion] = useState<string | null>(null)
  const finish = useCallback((answer: boolean) => {
    resolveConfirmation.current?.(answer)
    resolveConfirmation.current = null
    setQuestion(null)
  }, [])
  const confirmDiscard = useCallback((message: string) => {
    if (resolveConfirmation.current) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      resolveConfirmation.current = resolve
      setQuestion(message)
    })
  }, [])
  const register = useCallback((key: symbol, guard: Guard) => {
    if (!guards.current.size) {
      markAdminEntry()
      origin.current = currentEntry()
      window.addEventListener('beforeunload', preventUnload)
    }
    guards.current.set(key, guard)
    return () => {
      if (guards.current.get(key) === guard) guards.current.delete(key)
      if (!guards.current.size) {
        origin.current = null
        window.removeEventListener('beforeunload', preventUnload)
      }
    }
  }, [])
  const requestNavigation = useCallback(async (action: () => void) => {
    if (navigating.current) return false
    navigating.current = true
    try {
      // Snapshot the list. Confirming one dialog can synchronously replace its guard.
      for (const guard of Array.from(guards.current.values())) {
        try { if (!await guard()) return false }
        catch { return false }
      }
      action()
      return true
    } finally { navigating.current = false }
  }, [])

  useEffect(() => {
    let mounted = true
    let replay: PopStateEvent | null = null
    let returning: Entry | null = null
    let historyPending = false
    let fallback: ReturnType<typeof setTimeout> | undefined

    const onClick = (event: MouseEvent) => {
      if (!guards.current.size) return
      const intent = navigationAnchor(event)
      if (!intent || intent.link.hasAttribute('data-admin-navigation')) return
      const { url } = intent
      if (url.pathname === location.pathname && url.search === location.search) return
      event.preventDefault()
      event.stopPropagation()
      trackGuardedNavigation(requestNavigation(() => routerRef.current.push(url.pathname + url.search + url.hash)))
    }
    const onPop = (event: PopStateEvent) => {
      if (event === replay) return
      if (returning?.href === location.href) {
        event.stopImmediatePropagation()
        clearTimeout(fallback)
        returning = null
        return
      }
      const source = origin.current
      if (!source || !guards.current.size) return
      if (source.href === location.href && !historyPending) return
      // popstate is not cancelable. Keep Next and local tab listeners on the
      // current form until the user accepts, then deliver just one traversal.
      event.stopImmediatePropagation()
      if (historyPending) return
      historyPending = true
      void requestNavigation(() => {
        if (!mounted || location.href === source.href) return
        replay = new PopStateEvent('popstate', { state: history.state })
        window.dispatchEvent(replay)
        replay = null
      }).then(accepted => {
        if (!mounted || accepted || location.href === source.href) return
        const destination = currentEntry()
        const delta = source.index != null && destination.index != null
          ? source.index - destination.index : source.length - destination.length
        returning = source
        history.go(delta || 1)
        // A stale, unindexed history entry may no longer be traversable.
        fallback = setTimeout(() => {
          if (returning && location.href === destination.href) history.replaceState(source.state, '', source.href)
          returning = null
        }, 800)
      }).finally(() => { historyPending = false })
    }
    document.addEventListener('click', onClick, true)
    window.addEventListener('popstate', onPop, true)
    return () => {
      mounted = false
      clearTimeout(fallback)
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('popstate', onPop, true)
      resolveConfirmation.current?.(false)
      resolveConfirmation.current = null
    }
  }, [requestNavigation])

  const api = useMemo(() => ({ register, requestNavigation, confirmDiscard }), [register, requestNavigation, confirmDiscard])
  return <Context.Provider value={api}>
    {children}
    <Dialog open={question !== null} layer="child" title="有尚未保存的修改" size="sm"
      onOpenChange={open => { if (!open) finish(false) }}
      footer={<>
        <Button variant="secondary" data-dialog-initial-focus="" onClick={() => finish(false)}>继续编辑</Button>
        <Button variant="danger" onClick={() => finish(true)}>放弃修改</Button>
      </>}>
      <p className="text-sm text-[var(--cd-color-text-primary)]">{question}</p>
    </Dialog>
  </Context.Provider>
}

export const useAdminEditProtection = () => useContext(Context) ?? unprotected

/** The same check can be passed to Dialog.beforeClose and an explicit cancel button. */
export function useAdminDirtyGuard(dirty: boolean, message = '离开后将丢失本次修改，确定放弃吗？', busy = false) {
  const { register, confirmDiscard } = useAdminEditProtection()
  const check = useCallback(async () => !dirty || (!busy && await confirmDiscard(message)), [dirty, busy, confirmDiscard, message])
  useEffect(() => {
    if (dirty) return register(Symbol('dirty-admin-form'), check)
  }, [dirty, register, check])
  return check
}
