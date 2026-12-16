import { getSessionFast } from '@/src/services/Auth'
import { withImpersonationHeaders } from './impersonationHeaders'

export async function adminSubmission<T>(path:string,body?:unknown,actorId?:string):Promise<T> {
  const current=await getSessionFast()
  if (!current?.session.access_token || (actorId && current.session.user.id!==actorId))
    throw new Error('登录身份已变化，请重新打开页面。')
  const response=await fetch('/api/'+path,{
    method:body?'POST':'GET', cache:'no-store',
    headers:withImpersonationHeaders({Authorization:'Bearer '+current.session.access_token,'Content-Type':'application/json'}),
    body:body?JSON.stringify(body):undefined,
  })
  const result=await response.json()
  if (!response.ok) throw new Error(result.error || '操作未确认，请刷新核对。')
  return result
}
