'use client'

import { useState } from 'react'
import { useRefreshSystemConfig } from '@/src/lib/system-config/refresh'
import { authFetch } from './adminRequest'

export function useSettingsSave() {
  const refresh = useRefreshSystemConfig()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function save(payload: unknown, path = '/api/system-config') {
    setMessage('')
    setBusy(true)
    try {
      const result = await authFetch(path, { method: 'PATCH', body: JSON.stringify(payload) })
      try {
        await refresh()
        setMessage('已保存')
      } catch { setMessage('已保存，请刷新查看最新设置') }
      return result
    } catch (error) {
      setMessage(error instanceof Error && /[一-龥]/.test(error.message) ? error.message : '保存失败，请刷新后核对')
      return null
    } finally { setBusy(false) }
  }
  return { busy, message, save }
}
