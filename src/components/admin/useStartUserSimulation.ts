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
    if (pending.current) return
    if (!operatorUserId) return setError('尚未确认管理员身份，请刷新后重试。')
    if (isImpersonating) return setError('模拟期间请通过顶部的“切换员工”更换用户。')
    if (target.disabled || !target.id) return setError('该账号当前不可模拟。')
    if (target.id === operatorUserId) return setError('不能模拟自己。')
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

  return { simulate, entering, error, clearError: () => setError(''), isImpersonating }
}
