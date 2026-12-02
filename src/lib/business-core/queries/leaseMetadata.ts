import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { officeGrade } from '../semantics';
import type { LeasePlan, LeaseSnapshot } from '../../intelligence/lease/protocol';

const metadataSchema = z.object({
  source_record_id: z.uuid(), record_source: z.enum(['live', 'history']),
  building_grade: z.string().nullable(), district: z.string().nullable(),
  company: z.string().nullable().optional(), demand_type: z.string().nullable().optional(),
});
export type LeaseMetadata = z.infer<typeof metadataSchema>;

export function leaseCategory(grade: string | null | undefined) {
  const kind = officeGrade(grade);
  return kind === 'park' ? 'business_park' : kind === 'a' || kind === 'b' ? 'office' : null;
}

/** Only enrich identities returned by the current scoped lease grant.
 * Company names and demand types additionally require the explicit details grant. */
export async function readLeaseMetadata(client: SupabaseClient, snapshot: LeaseSnapshot, plan: LeasePlan,
  signal: AbortSignal, includeDetails: boolean) {
  if (includeDetails && (!snapshot.details || plan.mode !== 'details')) throw new Error('QUERY_DENIED');
  const result = new Map<string, LeaseMetadata>();
  for (const source of snapshot.sources) {
    if (plan.source !== 'combined' && source !== plan.source) continue;
    const ids = snapshot.rows.filter(row => row.source === source).map(row => row.id.slice(source.length + 1));
    for (let offset = 0; offset < ids.length; offset += 300) {
      const page = ids.slice(offset, offset + 300);
      const { data, error } = await client.from('lease_transactions_read_v1')
        .select(includeDetails ? 'source_record_id,record_source,building_grade,district,company,demand_type'
          : 'source_record_id,record_source,building_grade,district')
        .eq('record_source', source).in('source_record_id', page).abortSignal(signal);
      signal.throwIfAborted();
      if (error) throw new Error('LEASE_READ_UNAVAILABLE');
      const rows = z.array(metadataSchema).parse(data);
      if (rows.length !== page.length || new Set(rows.map(row => row.source_record_id)).size !== page.length
        || rows.some(row => row.record_source !== source || !page.includes(row.source_record_id))) throw new Error('QUERY_DENIED');
      for (const row of rows) result.set(source + ':' + row.source_record_id, row);
    }
  }
  return result;
}
