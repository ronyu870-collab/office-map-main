// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectRoadmapPayload } from '@/src/types/projectRoadmap';

import { GET } from './route';

const mock = vi.hoisted(() => ({ getUser: vi.fn(), role: vi.fn(), rpc: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: mock.getUser },
    from: (table: string) => ({
      select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: () => mock.role(table, id) }) }),
    }),
    rpc: (name: string, input: unknown) => ({ abortSignal: () => mock.rpc(name, input) }),
  }),
}));

const adminId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const sessionId = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const pitchHref = '/intelligence/pitch';

function request({ token = adminToken(), target }: { token?: string | null; target?: string } = {}) {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (target !== undefined) headers.set('X-Colliers-Impersonate-User', target);
  return new Request('https://example.test/api/admin/project-roadmap', { headers });
}

function adminToken() {
  const claims = { sub: adminId, session_id: sessionId, exp: Math.floor(Date.now() / 1000) + 600 };
  return `test.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.test');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-service-key');
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  mock.getUser.mockImplementation(async (token: string) => token === 'invalid'
    ? { data: { user: null }, error: { status: 401 } }
    : { data: { user: { id: adminId, app_metadata: {} } }, error: null });
  mock.role.mockResolvedValue({ data: { user_id: adminId, role: 'admin' }, error: null });
  mock.rpc.mockResolvedValue({ data: { scopes: [{ organizationId: 'synthetic-scope' }] }, error: null });
});

afterEach(() => vi.unstubAllEnvs());

describe('管理员项目路线图', () => {
  it.each([null, 'invalid'])('未登录或会话失效返回 401', async token => {
    const response = await GET(request({ token }));
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).not.toHaveProperty('projects');
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('非管理员不能访问或触发 Pitch 资格检查', async () => {
    mock.role.mockResolvedValue({ data: { role: 'editor' }, error: null });
    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(await response.json()).not.toHaveProperty('projects');
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it.each([adminId, ''])('拒绝模拟请求，包括模拟本人或空模拟标头', async target => {
    const response = await GET(request({ target }));
    expect(response.status).toBe(403);
    expect(await response.json()).not.toHaveProperty('projects');
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('对有 Pitch 资格的管理员返回完整且禁止缓存的路线图', async () => {
    const response = await GET(request());
    const data: ProjectRoadmapPayload = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(data.stations.map(station => station.projects.length)).toEqual([3, 3, 2, 4]);
    expect(Object.keys(data.projects)).toHaveLength(12);
    const steps = Object.values(data.projects).flatMap(project => project.steps);
    expect(steps).toHaveLength(49);
    expect(steps.every(step => step.detail && step.deliverable && step.acceptance)).toBe(true);
    expect(data.projects['ai-hub'].links).toContainEqual({ label: 'Colliers AI', href: '/ai' });
    expect(data.projects['pitch-ppt'].links).toContainEqual({ label: '客户提案', href: pitchHref });
    expect(mock.rpc).toHaveBeenCalledWith('pitch_studio_access', {
      p_actor: adminId, p_session: sessionId, p_input: { action: 'catalog' },
    });
  });

  it.each([
    { data: null, error: { code: '42501' } },
    { data: { scopes: [] }, error: null },
  ])('无 Pitch 资格时过滤所有提案链接，其他链接保留', async result => {
    mock.rpc.mockResolvedValueOnce(result);
    const response = await GET(request());
    const data: ProjectRoadmapPayload = await response.json();
    expect(response.status).toBe(200);
    expect(Object.values(data.projects).flatMap(project => project.links.map(link => link.href))).not.toContain(pitchHref);
    expect(data.projects['lead-gen'].links).toContainEqual({ label: '到期监控', href: '/lease-submission/expiry' });

    const authorized: ProjectRoadmapPayload = await (await GET(request())).json();
    expect(authorized.projects['pitch-ppt'].links).toContainEqual({ label: '客户提案', href: pitchHref });
  });

  it('关闭 Pitch 开关时不查询资格，仍返回路线图', async () => {
    vi.stubEnv('PITCH_STUDIO_ENABLED', 'false');
    const response = await GET(request());
    const data: ProjectRoadmapPayload = await response.json();
    expect(response.status).toBe(200);
    expect(data.projects['pitch-ppt'].links).toEqual([]);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
