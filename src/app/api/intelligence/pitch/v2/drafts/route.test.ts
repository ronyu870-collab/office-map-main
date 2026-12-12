// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DELETE, GET, PUT } from './route';

const mocks = vi.hoisted(() => ({
  service: { rpc: vi.fn() },
  user: { from: vi.fn() },
  verify: vi.fn(), authority: vi.fn(), create: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.create }));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: mocks.verify,
  loadDataAuthority: mocks.authority,
}));

const actorId = randomUUID();
const sessionId = randomUUID();
const id = randomUUID();
const organizationId = 'verified-org';
const mutation = { id, operationId: randomUUID(), organizationId, revision: 0 };
const draft = { id, title: '提案草稿', scenario: 'site-selection', step: 'brief', prompt: '整理选址分析',
  updatedAt: Date.now(), slideCount: 0, editStamp: { editor: 'local-page', change: 1 } };

function request(method: string, body?: unknown, options: { owner?: string; auth?: boolean; query?: string } = {}) {
  const headers = new Headers({ 'x-pitch-draft-owner': options.owner ?? actorId });
  if (options.auth !== false) headers.set('Authorization', 'Bearer verified-session');
  return new Request('https://example.invalid/api/intelligence/pitch/v2/drafts' + (options.query ?? ''), {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function query(data: unknown, error: unknown = null) {
  const result = { data, error };
  const builder = {
    eq: vi.fn(() => builder), select: vi.fn(() => builder), order: vi.fn(() => builder), limit: vi.fn(() => builder),
    abortSignal: vi.fn(() => builder), maybeSingle: vi.fn(async () => result),
    then: (resolve: (value: typeof result) => void) => Promise.resolve(result).then(resolve),
  };
  return builder;
}

beforeEach(() => {
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-server');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-client');
  mocks.create.mockImplementation((_url, key) => key === 'synthetic-server' ? mocks.service : mocks.user);
  mocks.verify.mockResolvedValue({ actorId, effectiveUserId: actorId, sessionId });
  mocks.authority.mockResolvedValue({ grants: ['query:catalog', 'export:internal'], permissionRevision: 'current' });
});

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

it('云端列表和明细通过本人 RLS 客户端读取，响应禁用缓存', async () => {
  const row = { draft_id: id, revision: 1, updated_at: new Date().toISOString() };
  const list = query([row]);
  const detail = query({ ...row, payload: draft });
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.from.mockReturnValueOnce(list).mockReturnValueOnce(detail);
  const response = await GET(request('GET'));
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({ organizationId, items: [row] });
  expect(list.select).toHaveBeenCalledWith('draft_id,revision,updated_at');
  expect(list.eq).toHaveBeenCalledWith('owner_id', actorId);
  expect(list.eq).toHaveBeenCalledWith('organization_id', organizationId);
  const item = await GET(request('GET', undefined, { query: '?' + new URLSearchParams({ id, organizationId }) }));
  expect(await item.json()).toMatchObject({ organizationId, item: { payload: { id, title: '提案草稿' } } });
  expect(detail.eq).toHaveBeenCalledWith('draft_id', id);
});

it('拒绝缺少登录与旧浏览器账号，并在读取前校验组织', async () => {
  expect((await GET(request('GET', undefined, { auth: false }))).status).toBe(401);
  expect((await PUT(request('PUT', { ...mutation, draft }, { owner: randomUUID() }))).status).toBe(403);
  expect(mocks.service.rpc).not.toHaveBeenCalled();
  mocks.service.rpc.mockReturnValue(query(organizationId));
  const foreign = await GET(request('GET', undefined, { query: '?id=' + id + '&organizationId=foreign' }));
  expect(foreign.status).toBe(403);
  expect(mocks.user.from).not.toHaveBeenCalled();
});

it('服务端使用核验后的会话与预期版本，只在审计事务返回匹配回执后提交成功', async () => {
  const pending = Promise.withResolvers<{ data: unknown; error: null }>();
  mocks.service.rpc.mockReturnValue({ abortSignal: () => pending.promise });
  const settled = vi.fn();
  const response = PUT(request('PUT', { ...mutation, draft, actorId: randomUUID() })).then((value) => {
    settled();
    return value;
  });
  await vi.waitFor(() => expect(mocks.service.rpc).toHaveBeenCalledWith('pitch_v2_draft_save', {
    p_actor: actorId, p_session: sessionId, p_id: id, p_expected: 0,
    p_operation: mutation.operationId, p_org: organizationId, p_payload: { ...draft, editStamp: undefined },
  }));
  expect(settled).not.toHaveBeenCalled();
  pending.resolve({ data: { id, revision: 1 }, error: null });
  expect((await response).status).toBe(200);
  mocks.service.rpc.mockReturnValue(query({ id, revision: 7 }));
  expect((await DELETE(request('DELETE', { ...mutation, revision: 1 }))).status).toBe(503);
  expect(mocks.service.rpc).toHaveBeenCalledWith('pitch_v2_draft_remove', expect.objectContaining({ p_expected: 1, p_actor: actorId }));
});

it('草稿身份不匹配、超大正文、版本冲突和越权分别失败', async () => {
  expect((await PUT(request('PUT', { ...mutation, draft: { ...draft, id: 'different' } }))).status).toBe(400);
  expect((await DELETE(request('DELETE', { ...mutation, rejected: '字'.repeat(2500) }))).status).toBe(413);
  expect(mocks.service.rpc).not.toHaveBeenCalled();
  mocks.service.rpc.mockReturnValueOnce(query(null, { code: '23505', message: 'PITCH_DRAFT_CONFLICT' }))
    .mockReturnValueOnce(query(null, { code: '42501', message: 'PITCH_DENIED' }));
  expect((await PUT(request('PUT', { ...mutation, draft }))).status).toBe(409);
  expect((await DELETE(request('DELETE', { ...mutation, revision: 1 }))).status).toBe(403);
});

it('两台设备通过实际 PUT/GET 无损交换超过 4MB 的重复照片草稿，拒绝损坏与身份错配', async () => {
  const { createPitchDraftCloud, draftSaveSchema } = await import('@/src/lib/pitch-v2/draft-cloud');
  const { createPitchPreset } = await import('@/src/lib/pitch-v2/sample-deck');
  const deck = createPitchPreset('law-firm').deck;
  const image = { src: 'data:image/jpeg;base64,' + 'A'.repeat(280000), alt: '现场照片' };
  const slides = Array.from({ length: 18 }, (_, i) => ({ ...deck.slides[0], id: 'cover-' + i, image }));
  const input = draftSaveSchema.parse({ ...mutation, draft: { ...draft, deck: { ...deck, slides }, slideCount: 18 } });
  expect(JSON.stringify(input).length).toBeGreaterThan(4_000_000);
  let saved: Record<string, unknown> = {};
  mocks.service.rpc.mockImplementation((name, args) => {
    if (name === 'pitch_v2_draft_scope') return query(organizationId);
    saved = args.p_payload;
    return query({ id, revision: 1 });
  });
  mocks.user.from.mockImplementation(() => query({ draft_id: id, revision: 1, updated_at: new Date().toISOString(), payload: saved }));
  const transport = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const req = new Request(new URL(String(url), 'https://example.invalid'), init);
    if (init?.method === 'PUT') {
      const body = await req.clone().text();
      expect(body.length).toBeLessThan(50_000);
      expect(body).not.toContain('data:image');
      return PUT(req);
    }
    return GET(req);
  });
  const device = () => createPitchDraftCloud(actorId, async () => ({ Authorization: 'Bearer verified-session' }));
  try {
    expect(await device().write(input)).toEqual({ id, revision: 1 });
    expect(saved.format).toBe('pitch-draft/gzip-1');
    expect(JSON.stringify(saved)).not.toContain('data:image');
    expect((await device().read(id, organizationId))?.payload.deck?.slides).toEqual(slides);
    for (const change of [{ bytes: 'not-gzip' }, { id: 'different' }]) {
      expect((await PUT(request('PUT', { ...mutation, draft: { ...saved, ...change } }))).status).toBe(400);
    }
    expect(mocks.service.rpc.mock.calls.filter(([name]) => name === 'pitch_v2_draft_save')).toHaveLength(1);
  } finally { transport.mockRestore(); }
});
