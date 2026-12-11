'use client'

import { useEffect, useRef, useState } from 'react'
import { useImpersonation } from '@/src/contexts/ImpersonationContext'

export function useStartUserSimulation(operatorUserId: string | undefined) {
  const { startImpersonation, isImpersonating } = useImpersonation()
  const pending = useRef<AbortController | null>(null)
  const [entering, setEntering] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => () => {
    pending.current?.abort()
    pending.current = null
  }, [operatorUserId])

  async function simulate(target: { id: string; name: string; disabled?: boolean }) {
    if (!operatorUserId || isImpersonating || target.disabled || target.id === operatorUserId || pending.current) return
    if (!window.confirm(`确定要模拟 ${target.name} 吗？\n\n模拟期间将以该用户身份浏览，所有操作为只读。`)) return
    const request = new AbortController()
    pending.current = request
    setEntering(target.id)
    setError('')
    try {
      await startImpersonation(target.id, operatorUserId, request.signal)
    } catch (error) {
      if (!request.signal.aborted && pending.current === request) {
        pending.current = null
        setEntering(null)
        setError(error instanceof Error ? error.message : '进入模拟失败，请重试')
      }
    }
  }

  return { simulate, entering, error, isImpersonating }
}
