// @vitest-environment node
import { adminPermissions, permissionFixture } from '@/src/lib/permissions/testing';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DELETE, GET, PATCH, PUT } from './route';

const mocks = vi.hoisted(() => ({
  service: { rpc: vi.fn() },
  user: { rpc: vi.fn(), from: vi.fn() },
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
    range: vi.fn(() => builder), eq: vi.fn(() => builder), select: vi.fn(() => builder), order: vi.fn(() => builder), limit: vi.fn(() => builder),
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
  mocks.authority.mockResolvedValue({ permissions: adminPermissions, grants: ['query:catalog', 'export:internal'], permissionRevision: 'current' });
});

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

it('云端列表和明细通过本人 RLS 客户端读取，响应禁用缓存', async () => {
  const row = { draft_id: id, revision: 1, updated_at: new Date().toISOString() };
  const list = query([row]);
  const detail = query({ ...row, payload: draft });
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.rpc.mockReturnValueOnce(list).mockReturnValueOnce(detail);
  const response = await GET(request('GET'));
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({ organizationId, items: [row] });
  expect(mocks.user.rpc).toHaveBeenCalledWith('pitch_v2_visible_drafts');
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
  expect(mocks.user.rpc).not.toHaveBeenCalled();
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
    p_operation: mutation.operationId, p_org: organizationId, p_payload: { ...draft, editStamp: undefined, draftAccessRevision: 'personal' },
  }));
  expect(settled).not.toHaveBeenCalled();
  pending.resolve({ data: { id, revision: 1 }, error: null });
  expect((await response).status).toBe(200);
  mocks.service.rpc.mockReturnValue(query({ id, revision: 7 }));
  expect((await DELETE(request('DELETE', { ...mutation, revision: 1 }))).status).toBe(503);
  expect(mocks.service.rpc).toHaveBeenCalledWith('pitch_v2_draft_archive', expect.objectContaining({ p_expected: 1, p_actor: actorId }));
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

it.each(['LOGIN_REVOKED', 'LOGIN_REQUIRED'])('登录绑定不可用时草稿写入返回独立错误码 %s', async message => {
  mocks.service.rpc.mockReturnValue(query(null, { code: '42501', message }));
  for (const response of [await PUT(request('PUT', { ...mutation, draft })), await DELETE(request('DELETE', mutation))]) {
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 'LOGIN_REVOKED', error: expect.stringContaining('请重新登录') });
  }
  mocks.service.rpc.mockReturnValue(query(null, { code: '42501', message: 'PITCH_DENIED' }));
  const denied = await PUT(request('PUT', { ...mutation, draft }));
  expect(denied.status).toBe(403);
  expect(await denied.json()).not.toHaveProperty('code', 'LOGIN_REVOKED');
});

it('草稿范围或详情明确报告登录撤销时保留原因', async () => {
  const stale = query(null, { code: '42501', message: 'LOGIN_REVOKED' });
  mocks.service.rpc.mockReturnValueOnce(stale).mockReturnValueOnce(query(organizationId));
  mocks.user.rpc.mockReturnValue(stale);
  for (const search of ['', '?' + new URLSearchParams({ id, organizationId })]) {
    const response = await GET(request('GET', undefined, { query: search }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'LOGIN_REVOKED' });
  }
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
  mocks.user.rpc.mockImplementation(() => query({ draft_id: id, revision: 1, updated_at: new Date().toISOString(), payload: saved }));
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

it('降级后的编辑读取旧版云草稿时也收不到叠楼页，未绑定来源的明细同样清除', async () => {
  const { createSampleSiteSelectionDeck } = await import('@/src/lib/pitch-v2/sample-deck');
  const deck = createSampleSiteSelectionDeck();
  const floor = deck.slides.find(slide => slide.kind === 'stacking-plan')!;
  mocks.authority.mockResolvedValue({ permissions: { ...permissionFixture('editor', true), isImpersonating: false },
    grants: ['query:catalog', 'export:internal'], permissionRevision: 'current' });
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.rpc.mockReturnValue(query({ draft_id: id, revision: 1, updated_at: new Date().toISOString(),
    payload: { ...draft, deck: { ...deck, slides: [deck.slides[0], floor] }, slideCount: 2 } }));
  const response = await GET(request('GET', undefined, { query: '?id=' + id + '&organizationId=' + organizationId }));
  expect(response.status).toBe(200);
  const { unpackDraft } = await import('@/src/lib/pitch-v2/draft-packing');
  const visible = await unpackDraft((await response.json()).item.payload);
  expect(visible).toMatchObject({ slideCount: 1, deck: { slides: [deck.slides[0]] } });
  expect(JSON.stringify(visible)).not.toContain('stacking-plan');
});

it('本人普通草稿也核验工作台权限，带来源草稿核对版本，模拟身份不得保存', async () => {
  mocks.authority.mockResolvedValue({ permissions: adminPermissions, grants: [] });
  mocks.service.rpc.mockReturnValue(query({ id, revision: 1 }));
  expect((await PUT(request('PUT', { ...mutation, draft }))).status).toBe(200);
  expect(mocks.authority).toHaveBeenCalledOnce();
  const bound = { ...draft, projectId: randomUUID() };
  expect((await PUT(request('PUT', { ...mutation, draft: bound }))).status).toBe(403);
  expect(mocks.service.rpc).toHaveBeenCalledTimes(1);
  mocks.authority.mockResolvedValue({ permissions: adminPermissions, grants: ['query:catalog', 'export:internal'], permissionRevision: 'new' });
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.rpc.mockReturnValue(query({ draft_id: id, revision: 1, updated_at: new Date().toISOString(),
    payload: { ...bound, draftAccessRevision: 'revoked' } }));
  const response = await GET(request('GET', undefined, { query: '?id=' + id + '&organizationId=' + organizationId }));
  expect(response.status).toBe(403);
  expect(await response.text()).not.toContain(bound.projectId);
  mocks.user.rpc.mockReturnValue(query({ draft_id: id, revision: 1, updated_at: new Date().toISOString(),
    payload: { ...bound, draftAccessRevision: 'new' } }));
  const upgraded = await GET(request('GET', undefined, { query: '?id=' + id + '&organizationId=' + organizationId }));
  expect(upgraded.status).toBe(200);
  expect((await upgraded.json()).item.revision).toBe(1);
  mocks.verify.mockResolvedValue({ actorId, effectiveUserId: randomUUID(), sessionId });
  expect((await PUT(request('PUT', { ...mutation, draft }))).status).toBe(403);
});

it('拆页标记不授予企业权限，检索证据和知识摘要必须核验', async () => {
  const { createPitchPreset } = await import('@/src/lib/pitch-v2/sample-deck');
  const { plan, deck } = createPitchPreset('law-firm');
  mocks.authority.mockResolvedValue({ permissions: adminPermissions, grants: [] });
  mocks.service.rpc.mockReturnValue(query({ id, revision: 1 }));
  const personal = { ...draft, deck: { ...deck, slides: [{ ...deck.slides[0], sourcePageIds: ['markdown-1'] }] }, slideCount: 1 };
  expect((await PUT(request('PUT', { ...mutation, draft: personal }))).status).toBe(200);
  expect(mocks.authority).toHaveBeenCalledOnce();
  expect(mocks.service.rpc.mock.calls[0][1].p_payload.draftAccessRevision).toBe('personal');
  const hash = 'a'.repeat(64);
  for (const binding of [
    { retrievedEvidence: [{ request: { tool: 'quarterly_market' }, version: hash, permissionRevision: hash, signature: hash }] },
    { knowledgeHighlights: [{ buildingName: '甲楼', title: '租约', excerpt: '测试', source: '资料库' }] },
  ]) {
    expect((await PUT(request('PUT', { ...mutation, draft: { ...personal, plan: { ...plan, ...binding } } }))).status).toBe(403);
  }
  expect(mocks.authority).toHaveBeenCalledTimes(3);
  expect(mocks.service.rpc).toHaveBeenCalledTimes(1);
});

it('可见草稿 RPC 未注册时，列表与明细均返回 503 且不读取旧表', async () => {
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.rpc.mockReturnValue(query(null, { code: 'PGRST202' }));
  for (const search of ['', '?' + new URLSearchParams({ id, organizationId })]) {
    const response = await GET(request('GET', undefined, { query: search }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: '暂时无法同步草稿。' });
  }
  expect(mocks.user.rpc.mock.calls).toEqual([['pitch_v2_visible_drafts'], ['pitch_v2_visible_drafts']]);
  expect(mocks.user.from).not.toHaveBeenCalled();
});

it.each(['42501', 'PGRST301', '57014', ''])('权限或服务故障 %s 不回退到表读取', async code => {
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.rpc.mockReturnValue(query(null, { code }));
  expect((await GET(request('GET'))).status).toBe(503);
  expect(mocks.user.from).not.toHaveBeenCalled();
});

it('只列出本人归档的标题，恢复由本人客户端执行并核验下一版回执', async () => {
  const archived = { draft_id: id, title: draft.title, revision: 2, updated_at: new Date().toISOString() };
  const page = query([{ ...archived, payload: draft }]);
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.rpc.mockReturnValueOnce(page).mockReturnValueOnce(query({ id, revision: 3 }));
  expect(await (await GET(request('GET', undefined, { query: '?archived=1&offset=100' }))).json())
    .toEqual({ organizationId, items: [archived] });
  expect(page.range).toHaveBeenCalledWith(100,199);
  expect(page.eq).toHaveBeenCalledWith('owner_id',actorId);
  expect(mocks.user.rpc).toHaveBeenCalledWith('pitch_v2_archived_drafts');
  const input = { ...mutation, revision: 2, action: 'restore' };
  expect((await DELETE(request('DELETE',input))).status).toBe(400);
  expect((await PATCH(request('PATCH',input,{ owner:randomUUID() }))).status).toBe(403);
  expect((await PATCH(request('PATCH',input))).status).toBe(200);
  expect(mocks.user.rpc).toHaveBeenCalledWith('pitch_v2_draft_restore', {
    p_id:id,p_operation:mutation.operationId,p_expected:2,p_org:organizationId,
  });
});

it('归档接口未部署时关闭入口，绝不回退历史硬删除方法', async () => {
  mocks.service.rpc.mockReturnValue(query(null,{ code: 'PGRST202' }));
  expect((await PATCH(request('PATCH',{...mutation,revision:1,action:'archive'}))).status).toBe(503);
  expect(mocks.service.rpc.mock.calls.map(([name]) => name)).toEqual(['pitch_v2_draft_archive']);
});

it.each([false, true])('旧草稿索引混入坏行时只返回已校验的本人条目，归档列表 %s', async archived => {
  const row = { draft_id: id, revision: 1, updated_at: new Date().toISOString(), ...(archived && { title: '归档旧稿' }) };
  const list = query([{ ...row, payload: '正文不应出现在索引中' }, null, { draft_id: 2 }, { ...row, updated_at: 'bad' }]);
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.rpc.mockReturnValue(list);
  const response = await GET(request('GET', undefined, { query: archived ? '?archived=1' : '' }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ organizationId, items: [row], partial: true });
  expect(list.eq).toHaveBeenCalledWith('owner_id', actorId);
  expect(list.eq).toHaveBeenCalledWith('organization_id', organizationId);
});

it('只在旧正文读取时补齐展示字段，写入仍执行原有严格校验', async () => {
  const updated_at = new Date().toISOString();
  const payload = { id, scenario: draft.scenario, prompt: '旧稿原文' };
  mocks.service.rpc.mockReturnValue(query(organizationId));
  mocks.user.rpc.mockReturnValue(query({ draft_id: id, revision: 1, updated_at, payload }));
  const response = await GET(request('GET', undefined, { query: '?' + new URLSearchParams({ id, organizationId }) }));
  expect(await response.json()).toMatchObject({ organizationId, item: { payload: {
    ...payload, step: 'brief', slideCount: 0, updatedAt: Date.parse(updated_at),
  } } });
  expect((await PUT(request('PUT', { ...mutation, draft: payload }))).status).toBe(400);
});

it('正文流超过限额且取消挂起，100ms 后仍返回 413，不启动数据库操作', async () => {
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(4100)); }, cancel,
  });
  const input = request('PATCH');
  Object.defineProperty(input, 'body', { value: stream });
  const response = await PATCH(input);
  expect(response.status).toBe(413);
  expect(cancel).toHaveBeenCalledOnce();
  expect(mocks.service.rpc).not.toHaveBeenCalled();
}, 2000);
