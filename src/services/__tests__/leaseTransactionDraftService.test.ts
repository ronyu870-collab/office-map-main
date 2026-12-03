import { afterEach, expect, it, vi } from 'vitest';
import { deleteLeaseTransactionDraft, saveLeaseTransactionDraft, type LeaseTransactionDraftSnapshot } from '../leaseTransactionDraftService';

vi.mock('../supabaseClient', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return { supabase: createClient('https://draft.test', 'test-key', {
    auth: { persistSession: false }, global: { fetch: (input, init) => fetch(input, init) },
  }) };
});
afterEach(() => vi.unstubAllGlobals());

it('keeps the newer cloud draft across stale saves, first saves and submit cleanup', async () => {
  let row: { user_id: string; updated_at: string } | null = null;
  const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const query = new URL(String(input)).searchParams;
    const values = init?.body ? JSON.parse(String(init.body)) : null;
    if (init?.method === 'POST') {
      if (row) return Response.json({ code: '23505', message: 'duplicate' }, { status: 409 });
      row = values;
    } else {
      const matched = row && query.get('user_id') === 'eq.' + row.user_id &&
        (!query.has('updated_at') || query.get('updated_at') === 'eq.' + row.updated_at);
      if (!matched) return Response.json([]);
      row = init?.method === 'DELETE' ? null : { ...row, ...values };
    }
    return Response.json(row ? [row] : []);
  });
  vi.stubGlobal('fetch', transport);
  const draft = { version: 1, values: {}, ui: {} } as LeaseTransactionDraftSnapshot;
  const first = await saveLeaseTransactionDraft('owner', '', draft, null);
  const second = await saveLeaseTransactionDraft('owner', '', draft, first);
  expect(second).not.toBe(first);
  await expect(saveLeaseTransactionDraft('owner', '', draft, first)).rejects.toThrow(/其他窗口/);
  await expect(saveLeaseTransactionDraft('owner', '', draft, null)).rejects.toThrow(/其他窗口/);
  await deleteLeaseTransactionDraft('owner', first);
  await deleteLeaseTransactionDraft('owner', null);
  expect(row).toMatchObject({ user_id: 'owner', updated_at: second });
  await deleteLeaseTransactionDraft('owner', second);
  expect(row).toBeNull();
});
