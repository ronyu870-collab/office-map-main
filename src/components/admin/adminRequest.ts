import { supabase } from '@/src/services/supabaseClient'
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders'
import { businessError, errorField } from '@/src/components/ui/businessError'

export async function adminRequest(path: string, options: RequestInit = {}) {
  options.signal?.throwIfAborted()
  const { data: { session }, error } = await supabase.auth.getSession()
  options.signal?.throwIfAborted()
  if (error || !session?.access_token) throw new Error('登录状态已失效，请重新登录后重试')
  const headers = withImpersonationHeaders(options.headers)
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  headers.set('Authorization', `Bearer ${session.access_token}`)
  try {
    return await fetch(path, { ...options, headers })
  } catch (cause) {
    options.signal?.throwIfAborted()
    if (cause instanceof Error && cause.name === 'AbortError') throw cause
    throw new Error(businessError(cause, '无法连接服务，请检查网络后重试'))
  }
}

export async function authFetch(path: string, options: RequestInit = {}) {
  const response = await adminRequest(path, options)
  const type = response.headers.get('content-type')?.split(';')[0].trim() ?? ''
  const invalid = '服务返回内容异常，未能确认操作结果，请刷新核对'
  const rejected = (body?: unknown) => {
    const failure = { ...(body && typeof body === 'object' ? body : {}), status: response.status }
    return Object.assign(new Error(businessError(failure, response.ok ? invalid : '操作未完成，请刷新后重试')), {
      status: response.status, field: errorField(body),
    })
  }
  if (!/^application\/(?:[\w.+-]+\+)?json$/i.test(type)) throw rejected()
  let data
  try {
    data = await response.json()
  } catch (cause) {
    options.signal?.throwIfAborted()
    if (cause instanceof Error && cause.name === 'AbortError') throw cause
    throw rejected()
  }
  options.signal?.throwIfAborted()
  if (!response.ok || data === null || typeof data !== 'object' || data.error || data.success === false
    || data.ok === false || data.status === 'error' || (Array.isArray(data.errors) && data.errors.length)) {
    throw rejected(data)
  }
  return data
}
