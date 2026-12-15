import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeaseTransaction } from '@/src/types/lease-transaction';

const PAGE_SIZE = 500;
const READ_BUDGET_MS = 20_000;

/** Authorized callers only. Never return a truncated list when a later page fails. */
export async function readTeamTransactions(client: SupabaseClient): Promise<LeaseTransaction[]> {
  return readActiveFamilies(client, { pageSize: PAGE_SIZE, since: '2026-04-23T00:00:00Z' });
}

export async function readActiveFamilies(client: SupabaseClient, options: { pageSize: number; since?: string; maxRows?: number }) {
  const started = Date.now();
  const seen = new Set<string>();
  const upperCreatedAt = new Date(started).toISOString();
  const records: LeaseTransaction[] = [];
  let cursor = { createdAt: '', familyId: '' };
  for (;;) {
    if (Date.now() - started >= READ_BUDGET_MS) throw new Error('Team transaction read timeout');
    let query = client
      .from('lease_transactions_active_v1')
      .select('*')
      .order('created_at', { ascending: false })
      .order('family_id', { ascending: false })
      .limit(options.pageSize);
    if (options.since) query = query.gte('created_at', options.since);
    query = query.lte('created_at', upperCreatedAt);
    if (cursor.createdAt) {
      // Keep the database timestamp verbatim: Date would discard PostgreSQL microseconds.
      // A deleted cursor row still defines this boundary; offsets do not.
      query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},family_id.lt.${cursor.familyId})`);
    }
    const { data, error } = await query
      .abortSignal(AbortSignal.timeout(Math.max(1, Math.min(10_000, READ_BUDGET_MS - (Date.now() - started)))));
    if (error) throw new Error(error.message);
    if (Date.now() - started >= READ_BUDGET_MS) throw new Error('Team transaction read timeout');
    const page = (data ?? []) as LeaseTransaction[];
    for (const row of page) {
      if (!row.family_id) throw new Error('Missing lease family');
      if (seen.has(row.family_id)) continue;
      seen.add(row.family_id);
      records.push(row);
      if (options.maxRows && records.length >= options.maxRows) return records;
    }
    if (page.length < options.pageSize) return records;
    const last = page[page.length - 1];
    if (!last.created_at || !last.family_id) throw new Error('Team transaction page is missing its cursor');
    if (cursor.createdAt === last.created_at && cursor.familyId === last.family_id) {
      throw new Error('Team transaction pagination did not advance');
    }
    cursor = { createdAt: last.created_at, familyId: last.family_id };
  }
}
