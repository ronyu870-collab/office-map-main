import { withRequestTimeout } from '@/src/lib/requestTimeout'
import { isMasterAreaChanged } from '@/src/lib/quarterly/masterAreaError'
import { getSessionFast } from '@/src/services/Auth'
import { withImpersonationHeaders } from './impersonationHeaders'

export async function adminSubmission<T>(path:string,body?:unknown,actorId?:string):Promise<T> {
  const current=await getSessionFast()
  if (!current?.session.access_token || (actorId && current.session.user.id!==actorId))
    throw Object.assign(new Error('登录身份已变化，请重新打开页面。'), { status: 401 })
  const response=await fetch('/api/'+path,{
    method:body?'POST':'GET', cache:'no-store',
    headers:withImpersonationHeaders({Authorization:'Bearer '+current.session.access_token,'Content-Type':'application/json'}),
    body:body?JSON.stringify(body):undefined,
  })
  if (!response.ok) {
    // An empty, non-JSON or stalled denial must not turn into an ambiguous
    // network failure and permit fallback confirmation through a draft.
    const result = await withRequestTimeout(500, undefined, () => response.json()).catch(() => {
      try { void response.body?.cancel().catch(() => {}) } catch { /* best effort */ }
      return null
    })
    const message = typeof result?.error === 'string' && result.error ? result.error : '操作未确认，请刷新核对。'
    const error = Object.assign(new Error(message), { status: response.status })
    const rejection = { code: result?.code, message: result?.reason }
    if (isMasterAreaChanged(rejection)) throw Object.assign(error, { cause: rejection })
    throw error
  }
  return response.json()
}
