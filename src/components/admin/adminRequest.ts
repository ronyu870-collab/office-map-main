import { supabase } from '@/src/services/supabaseClient'
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders'

export async function adminRequest(path: string, options: RequestInit = {}) {
  const { data: { session }, error } = await supabase.auth.getSession()
  options.signal?.throwIfAborted()
  if (error || !session?.access_token) throw new Error('登录状态已失效，请重新登录后重试')
  const response = await fetch(path, {
    ...options,
    headers: withImpersonationHeaders({
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      Authorization: `Bearer ${session.access_token}`,
      ...(options.headers ?? {}),
    }),
  })
  return response
}

export async function authFetch(path: string, options: RequestInit = {}) {
  const response = await adminRequest(path, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error ?? '操作失败')
  return data
}
