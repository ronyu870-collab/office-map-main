import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { permissionFixture } from '@/src/lib/permissions/testing';
import { GET } from './route';

const access = vi.hoisted(() => ({ context: vi.fn(), read: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: () => ({ rpc: access.context }) }));
vi.mock('../team-submissions/readTeamTransactions', () => ({ readActiveFamilies: access.read }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({
      data: { role: 'admin', session_id: 'active' },
    }) }) }), insert: async () => ({ error: null }) }),
    rpc: async () => ({ data: true }),
  }),
}));
const request = () => new NextRequest('https://example.test/api/lease-submission/export', {
  headers: { authorization: 'Bearer operator' },
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic');
  access.context.mockReset().mockResolvedValue({ data: permissionFixture('editor') });
  access.read.mockReset().mockResolvedValue([{ company: '不可交付的公司名' }]);
});
it('requires current management permission before reading and after export preparation', async () => {
  expect((await GET(request())).status).toBe(403);
  expect(access.read).not.toHaveBeenCalled();
  access.context.mockResolvedValueOnce({ data: permissionFixture() });
  const denied = await GET(request());
  expect(access.read).toHaveBeenCalledOnce();
  expect(denied.status).toBe(403);
  expect(await denied.text()).not.toContain('不可交付的公司名');
  access.context.mockResolvedValue({ data: permissionFixture() });
  expect((await GET(request())).status).toBe(200);
  expect(access.context.mock.calls.every(([name]) => name === 'unified_permission_context')).toBe(true);
  vi.unstubAllEnvs();
});
