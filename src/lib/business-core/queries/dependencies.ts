import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuditKeys } from '../../shared-intelligence/operations/query-audit/auditStore';

export function queryHttpDependencies(): { client: SupabaseClient; keys: AuditKeys; enabled: boolean } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, secret = process.env.SUPABASE_SECRET_KEY;
  const keyId = process.env.AI_QUERY_AUDIT_KEY_ID;
  const encryption = process.env.AI_QUERY_AUDIT_ENCRYPTION_KEY, digest = process.env.AI_QUERY_AUDIT_DIGEST_KEY;
  if (!url || !secret || !keyId || !/^[A-Za-z0-9_-]{1,80}$/.test(keyId)
    || !encryption || !/^[a-f0-9]{64}$/i.test(encryption) || !digest || !/^[a-f0-9]{64}$/i.test(digest) || encryption.toLowerCase() === digest.toLowerCase()) throw new Error('QUERY_CONFIGURATION_UNAVAILABLE');
  return {
    client: createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), AbortSignal.timeout(10000)]) }) } }),
    keys: { keyId, encryptionKey: Buffer.from(encryption, 'hex'), digestKey: Buffer.from(digest, 'hex') }, enabled: process.env.AI_QUERY_HTTP_ENABLED === 'true',
  };
}
