/** The notification panel owns its read receipt and navigation, including cancellation. */
export function isNotificationLink(link: Element) {
  return !!link.closest('[role="dialog"][aria-label="消息提醒"]')
}

export function isPlainClick(event: Pick<MouseEvent, 'defaultPrevented' | 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

export function navigationAnchor(event: MouseEvent) {
  if (!isPlainClick(event) || !(event.target instanceof Element)) return null
  const link = event.target.closest<HTMLAnchorElement>('a[href]')
  if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')
    || link.getAttribute('aria-disabled') === 'true' || isNotificationLink(link)) return null
  if (!URL.canParse(link.href, window.location.href)) return null
  const url = new URL(link.href, window.location.href)
  return url.origin === window.location.origin ? { link, url } : null
}

export type NavigationEntry = { href: string; state: unknown; index?: number; length: number }

export function currentEntry(): NavigationEntry {
  // Navigation API indices also handle multi-step traversal. Older browsers use
  // the position of the admin entry stamped when its URL was committed.
  const navigation = (window as Window & { navigation?: { currentEntry?: { index: number } } }).navigation
  return {
    href: location.href, state: history.state, length: history.length,
    index: navigation?.currentEntry?.index ?? history.state?.adminPosition,
  }
}

export function markHistoryEntry() {
  if (currentEntry().index == null) {
    history.replaceState({ ...history.state, adminPosition: history.length }, '')
  }
}

/** A ref for the active anchor in a horizontal tab strip, including after rotation. */
export function revealSelectedTab(tab: HTMLAnchorElement | null) {
  const strip = tab?.parentElement
  if (!tab || !strip) return
  const reveal = () => {
    if (strip.scrollWidth > strip.clientWidth) tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  reveal()
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(reveal)
  observer.observe(strip)
  return () => observer.disconnect()
}
