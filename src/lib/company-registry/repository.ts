import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { VerifiedQueryIdentity } from '@/src/lib/intelligence/query/serverAuthority';
import { cleanCompanyName, normalizeCompanyTaxId, validCompanyName } from './names';

export const companyText = z.string().max(200).transform(cleanCompanyName).refine(validCompanyName);
const optionalTaxId = z.string().max(35).transform(normalizeCompanyTaxId).pipe(z.string().regex(/^[A-Z0-9]{15,20}$/)).optional();

export const companyRegistryAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('official_lookup'), query: companyText }),
  z.strictObject({ action: z.literal('brand_hints'), brand: companyText }),
  z.strictObject({
    action: z.literal('confirm_save'),
    canonicalName: companyText,
    taxId: optionalTaxId,
    alias: companyText.optional(),
    brandKeyword: companyText.optional(),
    source: z.enum(['aliyun_invoice', 'manual_verified']).default('manual_verified'),
    candidateToken: z.string().max(160).optional(),
  }),
]);

export async function searchCompanyRegistry(client: SupabaseClient, query: string, signal: AbortSignal, admin?: VerifiedQueryIdentity) {
  const { data, error } = await client.rpc('search_standard_company_registry_v1', {
    p_query: query, p_limit: 8, p_include_history: !!admin,
    ...(admin && { p_actor: admin.actorId, p_session: admin.sessionId }),
  }).abortSignal(signal);
  if (error) throw error;
  return z.array(z.object({ canonical_name: z.string() })).parse(data).map(row => ({ canonicalName: row.canonical_name }));
}
