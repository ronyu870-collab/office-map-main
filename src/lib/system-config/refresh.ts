'use client'

import { useSWRConfig } from 'swr'

export function useRefreshSystemConfig() {
  const { mutate } = useSWRConfig()
  return async () => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('site-config-changed')
        channel.postMessage('refresh')
        channel.close()
      }
    } catch { /* Some browsers restrict cross-tab messages. Focus refresh still runs. */ }
    await mutate(key => Array.isArray(key) && key[0] === '/api/system-config')
  }
}
