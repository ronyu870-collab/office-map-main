import 'server-only';
import { IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';
import { cache } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { evaluatePermission, type PermissionContext } from '../permissions';
import { configUpdateSchema, systemConfigSchema, type SystemConfig, type SystemConfigKey } from './schema';
import { DEFAULT_SYSTEM_CONFIG } from './defaults';

export function configClient(token?: string, requestHeaders?: Headers) {
  // Never forward arbitrary browser headers or attach a projection to service credentials.
  const headers: Record<string, string> = {};
  if (token && requestHeaders) {
    for (const key of [IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER]) {
      if (requestHeaders.has(key)) headers[key] = requestHeaders.get(key) ?? '';
    }
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = token ? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY : process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('CONFIG_UNAVAILABLE');
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false },
    ...(token && { accessToken: async () => token }), global: { headers, fetch: (input, init) =>
      fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.any([AbortSignal.timeout(8000), ...(init?.signal ? [init.signal] : [])]) }) } });
}

export function parseSystemConfig(rows: readonly { key: string; schema_version: number; value: unknown }[]): SystemConfig {
  const config = structuredClone(DEFAULT_SYSTEM_CONFIG);
  for (const row of rows) {
    if (row.schema_version !== 1) continue;
    const parsed = configUpdateSchema.safeParse({ key: row.key, value: row.value });
    if (parsed.success) Object.assign(config, { [parsed.data.key]: parsed.data.value });
  }
  return config;
}

// Request-scoped deduplication only. A subsequent request must observe revocations immediately.
const reads = new WeakMap<SupabaseClient, Promise<SystemConfig>>();
const defaultClient = cache(() => configClient());
export function getSystemConfig(client = defaultClient()): Promise<SystemConfig> {
  const hit = reads.get(client);
  if (hit) return hit;
  const read = (async () => {
    try {
      const { data, error } = await client.from('site_system_config').select('key,value,schema_version');
      if (!error && Array.isArray(data)) return parseSystemConfig(data);
    } catch { /* Read-only interfaces may still render the standard order. */ }
    return structuredClone(DEFAULT_SYSTEM_CONFIG);
  })();
  reads.set(client, read);
  return read;
}
export async function getSystemConfigKey<K extends SystemConfigKey>(key: K, client?: SupabaseClient): Promise<SystemConfig[K]> {
  return (await getSystemConfig(client))[key];
}

// Always use the caller's bearer-scoped client. The table trigger stamps auth.uid()
// and appends SYSTEM_CONFIG_UPDATE in the same transaction, including direct RLS writes.
export async function updateSystemConfig(client: SupabaseClient, context: PermissionContext, input: unknown) {
  if (!evaluatePermission(context, 'manage')) throw new Error('CONFIG_DENIED');
  const update = configUpdateSchema.parse(input);
  const { data, error } = await client.from('site_system_config').upsert({ ...update, schema_version: 1 }, { onConflict: 'key' })
    .select('key,value,schema_version,updated_at').single();
  if (error || data?.key !== update.key) throw new Error(error?.code === '42501' ? 'CONFIG_DENIED' : 'CONFIG_UNAVAILABLE');
  reads.delete(client);
  return { ...data, value: systemConfigSchema.shape[update.key].parse(data.value) };
}
