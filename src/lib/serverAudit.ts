import type { SupabaseClient } from '@supabase/supabase-js';
import { auditedResponse } from './audit/routeOutcome';
import { AuditBudget, auditUnavailable } from './audit/protectedDelivery';
import { scheduleOrdinaryReceipt } from './audit/ordinaryReceipt';
import { after } from 'next/server';
import { sanitizeAuditDetails, sanitizeAuditPayload } from '@/src/utils/auditSanitizer';

export type ServerAuditPayload = Record<string, unknown> & {
  action_type: string;
};

function simulationRead(payload: ServerAuditPayload) {
  const details = payload.details as Record<string, unknown> | undefined;
  return details?.is_impersonating === true || details?.isImpersonating === true;
}

const MANAGED_ORDINARY_ACTIONS = new Set(['BUILDING_PHOTO_ACCESS', 'SALES_MATERIAL_ACCESS', 'OSS_FILE_ACCESS', 'AI_REQUIREMENT_PARSE', 'AI_RECOMMENDATION']);

type ResultDetails = Record<string, unknown>;
type ResultSource = ResultDetails | (() => ResultDetails);

function mayDeferReceipt(payload: ServerAuditPayload, context: string) {
  if (context === 'map/submarket') return payload.action_type === 'ADMIN_DATA_OPERATION'
    && payload.module === 'map' && payload.target_table === 'map_submarket_profiles';
  if (payload.module !== 'oss' || payload.target_table !== 'oss_objects') return false;
  return (context === 'oss/create-folder' && payload.action_type === 'OSS_CREATE_FOLDER')
    || (context === 'oss/delete' && payload.action_type === 'OSS_DELETE')
    || (context === 'oss/move' && payload.action_type === 'OSS_MOVE');
}

async function beginReceipt(client: SupabaseClient, payload: ServerAuditPayload, budget: AuditBudget, confirmIntent = false) {
  try {
    const id = crypto.randomUUID();
    const { error, data } = await budget.wait(async signal => {
      const request = client.from('audit_operation_receipts').insert({ id, actor_id:payload.user_id,
        action_type:payload.action_type,target_table:payload.target_table,target_id:payload.target_id,module:payload.module,
        details:sanitizeAuditPayload(payload.details || {}) });
      // Account effects cannot be undone by a later audit callback. Verify the
      // returned intent in the same INSERT before invoking the effect.
      const write = confirmIntent ? request.select('id,actor_id,action_type,target_table,target_id,state') : request;
      return typeof write.abortSignal === 'function' ? write.abortSignal(signal) : write;
    });
    if (error) return null;
    if (confirmIntent) {
      const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
      if (row?.id !== id || row.state !== 'pending' || row.actor_id !== payload.user_id || row.action_type !== payload.action_type ||
          (row.target_table ?? null) !== (payload.target_table ?? null) ||
          (row.target_id ?? null) !== (payload.target_id ?? null)) return null;
    }
    return id;
  } catch { return null; }
}

/** Critical actions require a durable intent before the effect and protected
 * deliveries also require terminal evidence. Only explicitly listed ordinary
 * edits can persist both receipts in after(), without repeating the effect.
 */
export async function withCriticalAudit<T extends Response>(
  client: SupabaseClient, payload: ServerAuditPayload, context: string,
  run: (recordResult: (details: ResultSource) => void) => Promise<T>,
  requireCompletion: boolean | 'after-response' = false, budget = new AuditBudget(),
): Promise<T | Response> {
  let outcome: ResultSource = {};
  const record = (details: ResultSource) => { outcome = details; };
  const complete = async (id: string, state: 'success' | 'failed', deadline: AuditBudget) => {
    try {
      const outcomeDetails = sanitizeAuditPayload(typeof outcome === 'function' ? outcome() : outcome);
      const result = await deadline.wait(async signal => {
        const write = client.rpc('audit_complete_operation', { p_id:id,p_state:state,p_details:outcomeDetails });
        return typeof write.abortSignal === 'function' ? write.abortSignal(signal) : write;
      });
      if (result.error || result.data !== true) console.error('[audit][server] pending critical receipt', {context,id});
      return !result.error && result.data === true;
    } catch { console.error('[audit][server] pending critical receipt', {context,id}); return false; }
  };

  if (requireCompletion === 'after-response' && mayDeferReceipt(payload, context)) {
    let state: 'success' | 'failed' = 'failed';
    try {
      const response = await run(record);
      if (response.ok) state = 'success';
      return response.ok ? response : auditedResponse(response);
    } finally {
      scheduleOrdinaryReceipt(context, async deadline => {
        const id = await beginReceipt(client, payload, deadline);
        return id ? complete(id, state, deadline) : false;
      });
    }
  }

  const id = await beginReceipt(client, payload, budget, requireCompletion !== true || payload.target_table === 'user_roles');
  if (!id) return auditUnavailable('关键操作凭据暂时无法保存，请稍后重试。');
  try {
    const response = await run(record);
    const confirmed = await complete(id, response.ok ? 'success' : 'failed', budget);
    // An existing refusal contains no deliverable. An unavailable failure receipt
    // must not hide a 403, conflict or size limit from the caller.
    if (response.ok && requireCompletion && !confirmed) {
      await budget.release(response);
      return auditUnavailable('审计凭据尚未确认，请稍后重试。');
    }
    return confirmed && !response.ok ? auditedResponse(response) : response;
  } catch (error) { await complete(id, 'failed', budget); throw error; }
}
/** Next 16 after() is backed by waitUntil on Vercel and request lifecycle on Node.
 * It is bounded best effort, not a durable queue. Never use for critical operations.
 */
export function scheduleAuditBestEffort(client: SupabaseClient, payload: ServerAuditPayload, context: string): void {
  if (simulationRead(payload)) return;
  if (!MANAGED_ORDINARY_ACTIONS.has(payload.action_type)) throw new Error('AUDIT_REQUIRES_RELIABLE_DELIVERY');
  try {
    after(async () => { await writeAuditBestEffort(client, payload, context); });
  } catch {
    // Unsupported lifecycle is observable, and must not fail an ordinary access response.
    console.error('[audit][server] lifecycle unavailable', { context });
  }
}

/**
 * Persist a server-side audit event before the business response returns.
 * Audit failures are reported to server logs but intentionally do not turn an
 * already-successful business mutation into a user-facing failure.
 */
export async function writeAuditBestEffort(
  client: SupabaseClient,
  payload: ServerAuditPayload,
  context: string,
): Promise<boolean> {
  if (simulationRead(payload)) return false;
  try {
    const { error } = await new AuditBudget().wait(async signal => {
      const write = client.from('audit_logs').insert({...payload,details:sanitizeAuditDetails(payload.action_type,payload.details,payload.module)});
      return typeof write.abortSignal === 'function' ? write.abortSignal(signal) : write;
    });
    if (error) {
      console.error('[audit][server] write failed', {
        context,
        code: error.code,
      });
      return false;
    }
    return true;
  } catch {
    console.error('[audit][server] write threw', { context });
    return false;
  }
}
