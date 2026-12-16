// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { permissionFixture } from '@/src/lib/permissions/testing';
import type { ProjectRoadmapPayload } from '@/src/types/projectRoadmap';

import { GET, PATCH } from './route';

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

function authority(enabled=true) {
  const permission_context = permissionFixture();
  if (!enabled) permission_context.config.module_flags.ppt_studio='off';
  return { data: {
    allowed:true, access_policy:'unified-role/1', permission_context, actor_id:adminId,
    effective_user_id:adminId, session_id:sessionId, policy_version:'unified-role/1', permission_revision:'a'.repeat(64),
    capabilities:['query:catalog'], fields:[], all_submarkets:true, submarkets:[], all_buildings:true, building_ids:[],
  },error:null };
}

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
  mock.getUser.mockImplementation(async (token: string) => token === 'invalid'
    ? { data: { user: null }, error: { status: 401 } }
    : { data: { user: { id: adminId, app_metadata: {} } }, error: null });
  mock.role.mockResolvedValue({ data: { user_id: adminId, role: 'admin',session_id:sessionId,is_offboarded:false }, error: null });
  mock.rpc.mockImplementation(async name => name === 'pitch_query_authority' ? authority() : name === 'admin_project_roadmap_read'
    ? { data: { counts: [], overrides: [] }, error: null }
    : { data: { scopes: [{ organizationId: 'synthetic-scope' }] }, error: null });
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

  it('离职管理员未过期令牌不得读取或修改管理数据', async () => {
    mock.role.mockResolvedValue({data:{role:'admin',session_id:sessionId,is_offboarded:true}});
    expect((await GET(request())).status).toBe(403);
    expect((await PATCH(patch({}))).status).toBe(403);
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
    let pitchCalls = 0;
    mock.rpc.mockImplementation(async name => {
      if (name === 'admin_project_roadmap_read') return { data: { overrides: [], counts: [] }, error: null };
      if (name === 'pitch_query_authority') return authority();
      return ++pitchCalls === 1 ? result : { data: { scopes: [{ organizationId: 'synthetic-scope' }] }, error: null };
    });
    const response = await GET(request());
    const data: ProjectRoadmapPayload = await response.json();
    expect(response.status).toBe(200);
    expect(Object.values(data.projects).flatMap(project => project.links.map(link => link.href))).not.toContain(pitchHref);
    expect(data.projects['lead-gen'].links).toContainEqual({ label: '到期监控', href: '/lease-submission/expiry' });

    const authorized: ProjectRoadmapPayload = await (await GET(request())).json();
    expect(authorized.projects['pitch-ppt'].links).toContainEqual({ label: '客户提案', href: pitchHref });
  });

  it('统一权限关闭 Pitch 时不读取提案目录，仍返回路线图', async () => {
    mock.rpc.mockImplementation(async name => name==='pitch_query_authority' ? authority(false) :
      {data:{counts:[],overrides:[]},error:null});
    const response = await GET(request());
    const data: ProjectRoadmapPayload = await response.json();
    expect(response.status).toBe(200);
    expect(data.projects['pitch-ppt'].links).toEqual([]);
    expect(mock.rpc).toHaveBeenCalledWith('admin_project_roadmap_read', { p_actor: adminId });
    expect(mock.rpc).toHaveBeenCalledWith('pitch_query_authority',{p_actor:adminId,p_effective:adminId,p_session:sessionId});
    expect(mock.rpc.mock.calls.some(([name])=>name==='pitch_studio_access')).toBe(false);
  });
});

const revision = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const updated = { project_id: 'pitch-ppt', status: '交付复核', progress: 82, focus: '复核新版演示文件' };

function patch(body: object, target?: string) {
  return new Request('https://example.test/api/admin/project-roadmap', {
    method: 'PATCH', headers: {
      Authorization: `Bearer ${adminToken()}`, 'Content-Type': 'application/json',
      ...(target === undefined ? {} : { 'X-Colliers-Impersonate-User': target }),
    },
    body: JSON.stringify(body),
  });
}

it('applies saved overrides and groups explicit and module-mapped plans without counting a plan twice', async () => {
  mock.rpc.mockImplementation(async name => name === 'admin_project_roadmap_read' ? { data: {
    overrides: [{ ...updated, revision }],
    counts: [
      { roadmap_project_id: 'pitch-ppt', module: 'research', ready: 2, in_progress: 0, done: 1 },
      { roadmap_project_id: null, module: 'ppt', ready: 1, in_progress: 1, done: 0 },
      { roadmap_project_id: 'annual-report', module: 'ppt', ready: 1, in_progress: 0, done: 0 },
      { roadmap_project_id: null, module: 'general', ready: 4, in_progress: 0, done: 0 },
    ],
  } } : { data: { scopes: [] } });
  const response = await GET(request());
  expect(response.status).toBe(200);
  const data: ProjectRoadmapPayload = await response.json();
  expect(data.projects['pitch-ppt']).toMatchObject({ status: updated.status, progress: 82, phaseFocus: updated.focus, overrideRevision: revision });
  expect(data.planCounts).toEqual({
    'pitch-ppt': { readyCount: 3, inProgressCount: 1, doneCount: 1 },
    'annual-report': { readyCount: 1, inProgressCount: 0, doneCount: 0 },
  });
});

it('validates and writes through the authenticated operator, and translates a stale revision into conflict', async () => {
  expect((await PATCH(patch({ ...updated, progress: 101, expected_revision: null }))).status).toBe(400);
  expect((await PATCH(patch({ ...updated, project_id: 'unknown', expected_revision: null }))).status).toBe(400);
  expect((await PATCH(patch({ ...updated, expected_revision: null }, adminId))).status).toBe(403);
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.rpc.mockResolvedValueOnce({ data: { ...updated, revision }, error: null });
  const response = await PATCH(patch({ ...updated, expected_revision: null }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ...updated, revision });
  expect(mock.rpc).toHaveBeenCalledWith('admin_project_roadmap_save', {
    p_actor: adminId, p_project: 'pitch-ppt', p_project_title: '核心方案 PPT', p_status: '交付复核',
    p_progress: 82, p_focus: updated.focus, p_expected_revision: null,
  });
  mock.rpc.mockResolvedValueOnce({ error: { code: '40001' } });
  expect((await PATCH(patch({ ...updated, expected_revision: revision }))).status).toBe(409);
});
