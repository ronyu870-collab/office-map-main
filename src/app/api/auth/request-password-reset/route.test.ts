import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  candidates: [] as Array<{ user_id: string; chinese_name: string | null; full_name: string | null; role: string; is_offboarded: boolean }>,
  admins: [] as Array<{ user_id: string }>,
  authUsers: new Map<string, { id: string; email?: string; banned_until?: string | null }>(),
  rpcCalls: [] as Array<{ name: string; params: Record<string, unknown> }>,
  receipts: [] as Record<string, unknown>[],
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === 'audit_operation_receipts') {
        return {
          insert: (row: Record<string, unknown>) => ({
            select: async () => {
              state.receipts.push(row);
              return { error:null, data:[{...row,state:'pending'}] };
            },
          }),
        };
      }
      if (table === 'user_roles') {
        return {
          select: (columns: string) => {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq: (col: string, val: unknown) => {
                filters[col] = val;
                return chain;
              },
              limit: async () => ({
                data: state.candidates.filter(row => row.is_offboarded === filters.is_offboarded),
                error: null,
              }),
              then: (resolve: (value: { data: unknown; error: null }) => void) => {
                if (columns === 'user_id' && filters.role === 'admin') {
                  resolve({ data: state.admins, error: null });
                } else {
                  resolve({ data: state.candidates, error: null });
                }
              },
            };
            return chain;
          },
        };
      }
      throw new Error('Unexpected table: ' + table);
    },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          const user = state.authUsers.get(id);
          return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'not found' } };
        },
      },
    },
    rpc: async (name: string, params: Record<string, unknown>) => {
      state.rpcCalls.push({ name, params });
      if (name === 'audit_complete_operation') return { data: true, error: null };
      return { data: 'notif-1', error: null };
    },
  }),
}));

import { POST } from './route';

function makeRequest(body: unknown): NextRequest {
  return new Request('https://app.example.test/api/auth/request-password-reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'service-role-test');
  state.candidates = [];
  state.admins = [];
  state.authUsers.clear();
  state.rpcCalls = [];
  state.receipts = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('POST /api/auth/request-password-reset', () => {
  it('rejects invalid email or phone format with 400', async () => {
    const res = await POST(makeRequest({ email: 'not-an-email', phone: '123' }));
    expect(res.status).toBe(400);
    expect(state.rpcCalls).toHaveLength(0);
  });

  it('returns neutral 200 without notifying admins when email and phone do not match an active user', async () => {
    state.candidates = [{ user_id: 'u-1', chinese_name: '张三', full_name: 'San Zhang', role: 'viewer', is_offboarded: false }];
    state.authUsers.set('u-1', { id: 'u-1', email: 'other@colliers.com' });
    state.admins = [{ user_id: 'admin-1' }];

    const res = await POST(makeRequest({ email: 'missing@colliers.com', phone: '13800138000' }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(state.rpcCalls).toHaveLength(0);
    expect(state.receipts).toHaveLength(0);
  });

  it('notifies all other active admins via enqueue_user_notification_v1 and writes durable audit receipt', async () => {
    state.candidates = [{ user_id: 'admin-self', chinese_name: '王小明', full_name: 'Ming Wang', role: 'admin', is_offboarded: false }];
    state.authUsers.set('admin-self', { id: 'admin-self', email: 'Ming.Wang@Colliers.com' });
    state.admins = [{ user_id: 'admin-self' }, { user_id: 'admin-vivi' }, { user_id: 'admin-becky' }];

    const res = await POST(makeRequest({ email: 'ming.wang@colliers.com', phone: '13800138000' }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);

    const notifyCalls = state.rpcCalls.filter(call => call.name === 'enqueue_user_notification_v1');
    expect(notifyCalls).toHaveLength(2);
    expect(notifyCalls.map(call => call.params.p_user_id)).toEqual(['admin-vivi', 'admin-becky']);
    expect(notifyCalls[0].params).toMatchObject({
      p_category: 'admin_feedback',
      p_title: '收到密码重置申请',
      p_target_href: '/admin?section=users&userId=admin-self',
    });
    expect(String(notifyCalls[0].params.p_summary)).toContain('王小明（ming.wang@colliers.com）');
    expect(String(notifyCalls[0].params.p_dedupe_key)).toMatch(/^password-reset:admin-self:\d+$/);

    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0]).toMatchObject({
      actor_id: 'admin-self',
      action_type: 'PASSWORD_RESET_REQUEST',
      module: 'auth',
      target_id: 'admin-self',
    });
    expect(state.rpcCalls.some(call => call.name === 'audit_complete_operation')).toBe(true);
  });
});
