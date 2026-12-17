import { readinessSchema } from '@/src/lib/intelligence/control/readinessView';
import { deepSeekUsageResponseSchema, type DeepSeekUsageResponse } from '@/src/lib/intelligence/control/deepseekUsageView';
import { managementInputSchema, type ManagementInput } from '@/src/lib/intelligence/control/managementView';
import { z } from 'zod';
export type ManagementScope={actorId:string;sessionId:string};
export class ManagementError extends Error {constructor(public readonly reason:'denied'|'conflict'|'unavailable'|'invalid_configuration'){super(reason);}}
async function sessionFor(scope:ManagementScope,signal:AbortSignal){
  const [{getSessionFast},{getImpersonationTargetUserId}]=await Promise.all([import('./Auth'),import('./impersonationHeaders')]);
  const session=await getSessionFast();signal.throwIfAborted();
  if(!session||session.user.id!==scope.actorId||session.session.user.id!==scope.actorId||session.sessionId!==scope.sessionId||getImpersonationTargetUserId())throw new ManagementError('denied');
  return session;
}
export async function requestAiManagement(scope:ManagementScope,input:ManagementInput,signal:AbortSignal):Promise<unknown>{
  managementInputSchema.parse(input);const session=await sessionFor(scope,signal),bounded=AbortSignal.any([signal,AbortSignal.timeout(input.action==='test_run'?35000:16000)]);
  const response=await fetch('/api/intelligence/management',{method:'POST',cache:'no-store',signal:bounded,headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.session.access_token}`},body:JSON.stringify(input)});
  if(response.status===401||response.status===403)throw new ManagementError('denied');
  if(response.status===409)throw new ManagementError('conflict');if(response.status===422)throw new ManagementError('invalid_configuration');
  if(!response.ok||!response.body)throw new ManagementError('unavailable');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let bytes=0;
  try{while(true){const part=await reader.read();bounded.throwIfAborted();if(part.done)break;bytes+=part.value.byteLength;if(bytes>2*1024*1024)throw new ManagementError('unavailable');chunks.push(part.value);}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  const all=new Uint8Array(bytes);let at=0;for(const c of chunks){all.set(c,at);at+=c.byteLength;}
  const value=z.object({status:z.literal('ready'),data:z.unknown(),asOf:z.string()}).parse(JSON.parse(new TextDecoder().decode(all)));
  await sessionFor(scope,signal);bounded.throwIfAborted();return value.data;
}

export async function requestTraceReview(scope: ManagementScope, signal: AbortSignal, query: string, update?: object) {
  const session = await sessionFor(scope, signal);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  const response = await fetch('/api/admin/ai-trace-review' + query, {
    method: update ? 'PATCH' : 'GET', signal: bounded, cache: 'no-store',
    headers: { Authorization: 'Bearer ' + session.session.access_token, 'Content-Type': 'application/json' },
    body: update ? JSON.stringify(update) : undefined,
  });
  if (response.status === 403 || response.status === 401) throw new ManagementError('denied');
  if (response.status === 409 || response.status === 404) throw new ManagementError('conflict');
  if (!response.ok) throw new ManagementError('unavailable');
  const data = await response.json();
  await sessionFor(scope, bounded);
  return data;
}

export async function requestAiReadiness(scope: ManagementScope, signal: AbortSignal) {
  const session = await sessionFor(scope, signal);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  const response = await fetch('/api/intelligence/management/readiness', {
    headers: { Authorization: `Bearer ${session.session.access_token}` },
    cache: 'no-store',
    signal: bounded,
  });
  if (response.status === 401 || response.status === 403) throw new ManagementError('denied');
  if (!response.ok) throw new ManagementError('unavailable');
  const result = readinessSchema.parse(await response.json());
  await sessionFor(scope, signal);
  bounded.throwIfAborted();
  return result;
}

export async function requestDeepSeekUsage(
  scope: ManagementScope,
  range: { from: string; to: string },
  signal: AbortSignal,
): Promise<DeepSeekUsageResponse> {
  const session = await sessionFor(scope, signal);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(14_000)]);
  const params = new URLSearchParams({ from: range.from, to: range.to });
  const response = await fetch(`/api/intelligence/management/deepseek-usage?${params.toString()}`, {
    headers: { Authorization: `Bearer ${session.session.access_token}` },
    cache: 'no-store',
    signal: bounded,
  });
  if (response.status === 401 || response.status === 403) throw new ManagementError('denied');
  if (!response.ok) throw new ManagementError('unavailable');
  const result = deepSeekUsageResponseSchema.parse(await response.json());
  await sessionFor(scope, signal);
  bounded.throwIfAborted();
  return result;
}
