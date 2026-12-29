import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { scheduleOrdinaryReceipt } from '@/src/lib/audit/ordinaryReceipt';
import type { AuditBudget } from '@/src/lib/audit/protectedDelivery';

type UploadIntent = {
  id: string;
  actor_id: string;
  target_id: string;
  details: { expected_bytes: number; version_evidence?: number; reservation?: string; upload_expires_at?: number };
};
const storedIntent = z.object({
  id: z.uuid(), actor_id: z.string().min(1), target_id: z.string().min(1).max(1024),
  created_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
  state: z.enum(['pending', 'success', 'failed']),
  details: z.object({
    expected_bytes: z.number().int().min(1).max(104857600), version_evidence: z.literal(1).optional(),
    reservation: z.string().min(1).optional(), upload_expires_at: z.number().int().positive().optional(),
    upload_lease_until: z.number().int().nonnegative().optional(), upload_renewed_in_flight: z.boolean().optional(),
  }),
});
type StoredIntent = z.infer<typeof storedIntent>;
type LookupResult = {receipt: StoredIntent; legacy: boolean} | 'missing' | 'pending' | 'forbidden';

const missingFunction = (code?: string) => code === 'PGRST202' || code === '42883';

async function abortable<T>(signal: AbortSignal, query: PromiseLike<T> & {abortSignal?: (signal: AbortSignal) => PromiseLike<T>}) {
  return typeof query.abortSignal === 'function' ? query.abortSignal(signal) : query;
}

function auditRow({id, actor_id, target_id, details}: UploadIntent) {
  return { id, actor_id, target_id, target_table: 'oss_objects', module: 'oss', action_type: 'OSS_UPLOAD',
    details: { expected_bytes: details.expected_bytes, evidence: 'upload_authorized',
      ...(details.version_evidence === 1 && {version_evidence: 1}) } };
}

// Preparation and confirmation can finish out of order. Never overwrite a terminal state.
async function ensureReceipt(client: SupabaseClient, intents: UploadIntent[], budget: AuditBudget) {
  const {error} = await budget.wait(signal => abortable(signal, client.from('audit_operation_receipts')
    .upsert(intents.map(auditRow), {onConflict:'id', ignoreDuplicates:true})));
  return !error;
}

/** The object name, actor and expected size must be durable before issuing a permit.
 * Old installations used audit receipts as the only business manifest. Fall back
 * only if the additive business RPC is absent, never on a refusal or timeout. */
export async function prepareUploadManifest(
  client: SupabaseClient, actor: string, intents: UploadIntent[], parent: AbortSignal,
): Promise<'ready' | 'legacy' | 'unavailable' | 'forbidden'> {
  try {
    const result = await withRequestTimeout(3000, parent, async signal => {
      const {data,error} = await abortable(signal, client.rpc('oss_upload_prepare_v1', {
        p_actor: actor, p_files: intents.map(({id,target_id,details}) => ({
          id, target_id, expected_bytes: details.expected_bytes, version_evidence: details.version_evidence === 1,
          reservation: details.reservation, upload_expires_at: details.upload_expires_at,
        })),
      }));
      if (error?.code === '42501') return 'forbidden';
      if (missingFunction(error?.code)) {
        const legacy = await abortable(signal, client.from('audit_operation_receipts').insert(intents.map(intent => {
          const row = auditRow(intent);
          return { ...row, details: { ...row.details, ...intent.details } };
        })));
        return legacy.error ? 'unavailable' : 'legacy';
      }
      return !error && data === intents.length ? 'ready' : 'unavailable';
    });
    return result;
  } catch { return 'unavailable'; }
}

export function recordUploadPermits(client: SupabaseClient, intents: UploadIntent[]) {
  scheduleOrdinaryReceipt('oss/prepare-upload', budget => ensureReceipt(client, intents, budget));
}

export async function lookupUploadManifest(
  client: SupabaseClient, actor: string, id: string, parent: AbortSignal,
): Promise<LookupResult> {
  try {
    return await withRequestTimeout<LookupResult>(3000, parent, async signal => {
      const {data,error} = await abortable(signal, client.rpc('oss_upload_lookup_v1', {
        p_actor: actor, p_id: id, p_confirm: false,
      }));
      if (error?.code === '42501') return 'forbidden';
      if (error && !missingFunction(error.code)) return 'pending';
      const legacy = data == null;
      let row: unknown = data;
      if (legacy) {
        // Outstanding, pre-upgrade uploads only carry their original operation_id.
        const prior = await abortable(signal, client.from('audit_operation_receipts')
          .select('id,actor_id,action_type,target_id,details,state,created_at')
          .eq('id',id).eq('actor_id',actor).eq('action_type','OSS_UPLOAD').maybeSingle());
        if (prior.error) return 'pending';
        if (!prior.data || prior.data.action_type !== 'OSS_UPLOAD') return 'missing';
        row = prior.data;
      }
      const parsed = storedIntent.safeParse(row);
      if (!parsed.success) return 'pending';
      if (parsed.data.id !== id || parsed.data.actor_id !== actor) return 'missing';
      return {receipt: parsed.data, legacy};
    });
  } catch { return 'pending'; }
}

/** Called only after HEAD verifies the advertised object version, size and date. */
export async function confirmUploadManifest(
  client: SupabaseClient, receipt: StoredIntent, legacy: boolean, parent: AbortSignal,
  evidence: {verified_bytes: number; etag: string; last_modified: string},
): Promise<'confirmed' | 'pending' | 'forbidden'> {
  if (!legacy) {
    try {
      const {data,error} = await withRequestTimeout(3000, parent, signal => abortable(signal,
        client.rpc('oss_upload_lookup_v1', {p_actor: receipt.actor_id, p_id: receipt.id, p_confirm: true})));
      if (error?.code === '42501') return 'forbidden';
      const result = storedIntent.safeParse(data);
      if (error || !result.success || result.data.state !== 'success' || result.data.id !== receipt.id
        || result.data.actor_id !== receipt.actor_id || result.data.target_id !== receipt.target_id
        || result.data.created_at !== receipt.created_at || result.data.details.expected_bytes !== evidence.verified_bytes
        || result.data.details.version_evidence !== receipt.details.version_evidence) return 'pending';
    } catch { return 'pending'; }
  }
  scheduleOrdinaryReceipt('oss/confirm-upload', async budget => {
    if (!legacy && !(await ensureReceipt(client, [receipt], budget))) return false;
    const result = await budget.wait(signal => abortable(signal, client.rpc('audit_complete_operation', {
      p_id: receipt.id, p_state: 'success', p_details: {...evidence, evidence: 'server_object_verified'},
    })));
    return !result.error && result.data === true;
  });
  return 'confirmed';
}
