import { beforeEach, expect, it, vi } from 'vitest';
import { adminReplyToFeedback, deleteAdminFeedback, getAdminFeedbackIssues, updateAdminFeedbackPriority, updateAdminFeedbackStatus } from '../feedbackAdminApi';

const request = vi.hoisted(() => vi.fn());
vi.mock('@/src/services/supabaseClient', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient('https://synthetic.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => request(new URL(String(input)), init?.method, init?.body && JSON.parse(String(init.body))) },
  });
  return { supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
    from: client.from.bind(client), rpc: client.rpc.bind(client),
  } };
});

beforeEach(() => { request.mockReset(); });

it('sends a reply without an implicit transition and scopes status / priority changes to the expected value', async () => {
  request.mockImplementation(() => Response.json({ id: 'one' }));
  await adminReplyToFeedback({ issueId: 'one', content: ' 确认 ' });
  expect(request.mock.calls[0][2]).toEqual({ p_issue_id: 'one', p_content: '确认', p_images: [], p_next_status: null });
  await updateAdminFeedbackStatus('one', 'resolved', 'in_progress');
  await updateAdminFeedbackPriority('one', 'high', 'medium');
  expect(request.mock.calls[1][0].searchParams.get('status')).toBe('eq.in_progress');
  expect(request.mock.calls[1][2]).toEqual({ status: 'resolved' });
  expect(request.mock.calls[2][0].searchParams.get('priority')).toBe('eq.medium');
  expect(request.mock.calls[2][2]).toEqual({ priority: 'high' });
});

it('does not accept zero affected rows or delete past newer activity', async () => {
  request.mockImplementation(() => Response.json([]));
  await expect(updateAdminFeedbackStatus('one', 'resolved', 'open')).rejects.toThrow('刷新');
  await expect(updateAdminFeedbackPriority('one', 'high', 'medium')).rejects.toThrow('刷新');
  const expected = { status: 'open', priority: 'low', last_activity_at: '2026-11-01T04:00:00+08:00' } as const;
  await expect(deleteAdminFeedback('one', expected)).rejects.toThrow('刷新');
  expect(Object.fromEntries(request.mock.calls[2][0].searchParams)).toMatchObject({
    id: 'eq.one', status: 'eq.open', priority: 'eq.low', last_activity_at: 'eq.' + expected.last_activity_at,
  });
  await expect(deleteAdminFeedback('one', { ...expected, last_activity_at: null })).rejects.toThrow('刷新');
  expect(request.mock.calls[3][0].searchParams.get('last_activity_at')).toBe('is.null');
});

it('loads direct-link targets and read receipts beyond the first page', async () => {
  request.mockImplementation((url: URL) => {
    const start = Number(url.searchParams.get('offset'));
    const isRead = url.pathname.endsWith('admin_issue_reads');
    const rows = Array.from({ length: Math.min(200, 501 - start) }, (_, i) => isRead
      ? { issue_id: String(start + i), last_read_at: '2026-12-01T08:00:00Z' }
      : { id: String(start + i), source: 'user_feedback', last_user_activity_at: '2026-12-01T06:00:00Z' });
    return Response.json(rows, { headers: { 'content-range': `${start}-${start + rows.length - 1}/501` } });
  });
  const data = await getAdminFeedbackIssues();
  expect(data).toHaveLength(501);
  expect(data.at(-1)).toMatchObject({ id: '500', has_unread_user_activity: false, last_read_at: '2026-12-01T08:00:00Z' });
});

it('rejects missing or inconsistent reply receipts before a draft can be cleared', async () => {
  const submit = () => adminReplyToFeedback({ issueId: 'one', content: '待确认' });
  for (const response of [null, [], { id: 'two' }, [{ id: 'one' }, { id: 'two' }]]) {
    request.mockImplementationOnce(() => Response.json(response));
    await expect(submit()).rejects.toThrow(/核对沟通记录/);
  }
  request.mockImplementationOnce(() => Response.json([{ id: 'one' }]));
  await expect(submit()).resolves.toBeUndefined();
});
