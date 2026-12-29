// @vitest-environment node
import { adminPermissions } from '@/src/lib/permissions/testing';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DELETE, GET, POST } from './route';

const mocks = vi.hoisted(() => ({ service: { from: vi.fn(), rpc: vi.fn() }, user: { from: vi.fn() }, verify: vi.fn(), create: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.create }));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: mocks.verify,
  loadDataAuthority: async () => ({ permissions: adminPermissions }),
}));

// Keep fixture UUIDs stable: the whole RPC is checked for the source price, including identifiers.
const owner = '2136abb0-7640-43ca-819e-461a149d26a2';
const sessionId = '11c7c795-1979-4007-a78d-519a130f112f';
const id = '94d700ff-d9b6-438d-9c42-a47547b8d09d';
const draft = {
  kind: 'cover', variant: 'minimal-center', id: 'previous-proposal', title: '可复用封面', recommendation: '客户私密底线 456789',
  speakerNotes: '口播内容', clientLogo: { src: '/internal-logo.webp' }, image: { src: '/internal-image.webp', alt: '实景图' },
};
const request = (method: string, body?: unknown, query = '', loggedIn = true) => new Request(
  'https://test.invalid/api/intelligence/pitch/v2/team-slides' + query, {
    method, headers: loggedIn ? { Authorization: 'Bearer team-token' } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  },
);

function chain(data: unknown, error: unknown = null) {
  const result = { data, error };
  const builder = {
    eq: vi.fn(() => builder), select: vi.fn(() => builder), order: vi.fn(() => builder), limit: vi.fn(() => builder),
    abortSignal: vi.fn(() => builder), maybeSingle: vi.fn(async () => result),
    then: (resolve: (value: typeof result) => void) => Promise.resolve(result).then(resolve),
  };
  return builder;
}

const auditInsert = vi.fn<(row: unknown) => Promise<{ error: null }>>();

beforeEach(() => {
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-service');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-public');
  mocks.create.mockImplementation((_url, key) => key === 'test-service' ? mocks.service : mocks.user);
  mocks.verify.mockResolvedValue({ actorId: owner, effectiveUserId: owner, sessionId });
  auditInsert.mockReset().mockResolvedValue({ error: null });
  mocks.service.from.mockImplementation(table => table === 'audit_logs' ? { insert: auditInsert } : chain(null));
});

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it('服务端 RPC 以核验后的会话原子保存已清洗副本', async () => {
  mocks.service.rpc.mockReturnValue(chain({ id, created: true }));
  const response = await POST(request('POST', { id, slide: draft }));
  expect(response.status).toBe(201);
  expect(mocks.user.from).not.toHaveBeenCalled();
  expect(mocks.service.rpc).toHaveBeenCalledWith('pitch_v2_team_save', { p_actor: owner, p_session: sessionId, p_id: id,
    p_slide: { id: 'team-template', kind: 'cover', variant: 'minimal-center', title: '方案封面', recommendation: '填写本次提案的核心建议。' } });
  expect(JSON.stringify(await response.json())).not.toMatch(/speakerNotes|456789|internal-image|clientLogo/);
});

it('有场景且通过版面检查的收藏只提交固定词表构成的范例元数据', async () => {
  mocks.service.rpc.mockReturnValue(chain({ id, created: true }));
  const sample = { id: 'historical-project', kind: 'cover', variant: 'minimal-center',
    title: '青屿资本的租金方案', subtitle: '栖湖中心 315 元', recommendation: '核对最新报价',
    speakerNotes: 'example@client.invalid' };
  const result = await POST(request('POST', { id, slide: sample, scenario: 'site-selection' }));
  expect(result.status).toBe(201);
  const metadata = { scenario: 'site-selection', slide_kind: 'cover', layout_variant: 'minimal-center',
    structure_summary: 'opening', reference_tags: ['cost', 'comparison'], reference_score: 100 };
  expect(mocks.service.rpc.mock.calls).toEqual([['pitch_v2_team_save', {
    p_actor: owner, p_session: sessionId, p_id: id, p_reference: metadata,
    p_slide: { id: 'team-template', kind: 'cover', variant: 'minimal-center', title: '方案封面', recommendation: '填写本次提案的核心建议。' },
  }]]);
  expect(await result.json()).toMatchObject({ referenceProfile: metadata });
  expect(JSON.stringify(mocks.service.rpc.mock.calls)).not.toMatch(/青屿资本|栖湖中心|315|example@client/);
});

it('文字溢出的页只保留团队收藏，不进入范例池', async () => {
  mocks.service.rpc.mockReturnValue(chain({ id, created: true }));
  const result = await POST(request('POST', { id, slide: { ...draft, title: '年度整体经营进展与重点复盘'.repeat(45) },
    scenario: 'executive-report' }));
  expect(result.status).toBe(201);
  expect(mocks.service.rpc.mock.calls[0][1]).not.toHaveProperty('p_reference');
  expect(await result.json()).not.toHaveProperty('referenceProfile');
});

it.each([
  { method: 'POST', handler: POST, rpc: 'pitch_v2_team_save', receipt: { id, created: false } },
  { method: 'DELETE', handler: DELETE, rpc: 'pitch_v2_team_remove', receipt: { id } },
])('$method 等待带事务审计的 RPC 回执，再确认成功', async ({ method, handler, rpc, receipt }) => {
  const pending = Promise.withResolvers<{ data: unknown; error: null }>();
  const req = request(method, method === 'POST' ? { id, slide: draft } : undefined, '?id=' + id);
  const abortSignal = vi.fn(() => pending.promise);
  mocks.service.rpc.mockReturnValue({ abortSignal });
  const settled = vi.fn();
  const response = handler(req).then(settled.mockImplementation((value: Response) => value));
  await vi.waitFor(() => expect(mocks.service.rpc).toHaveBeenCalledWith(rpc,
    expect.objectContaining({ p_actor: owner, p_session: sessionId, p_id: id })));
  expect(abortSignal).toHaveBeenCalledWith(req.signal);
  expect(settled).not.toHaveBeenCalled();
  pending.resolve({ data: receipt, error: null });
  expect((await response).status).toBe(200);
});

it.each([
  { method: 'POST', handler: POST, data: { id }, error: null },
  { method: 'DELETE', handler: DELETE, data: { id: randomUUID() }, error: null },
  { method: 'POST', handler: POST, data: { id, created: true }, error: { code: '23514' } },
  { method: 'DELETE', handler: DELETE, data: { id }, error: { code: '23514' } },
])('$method 在事务失败或回执无效时不确认成功', async ({ method, handler, data, error }) => {
  mocks.service.rpc.mockReturnValue(chain(data, error));
  const response = await handler(request(method, method === 'POST' ? { id, slide: draft } : undefined, '?id=' + id));
  expect(response.status).toBe(503);
});

it.each([
  { slide: { ...draft, stackingReference: { id: 'private-floor' } } },
  { slide: { ...draft, kind: 'stacking-plan' } },
  { slide: { ...draft, id: 'ai-reference' } },
  { slide: { ...draft, sourceRecordId: id } },
  { slide: { ...draft, sourceNote: '高力正式季度统计 · 2026-Q3' } },
  { slide: { ...draft, sourceNote: '候选楼宇成交汇总' } },
  { slide: draft, source: { restrictedSource: true } },
  { slide: draft, source: { projectSource: true } },
  { slide: draft, source: { privateBrief: true } },
  { slide: draft, source: { modelWithheld: true } },
])('拒绝受限页面，服务端清洗不能把它变成团队素材', async body => {
  const response = await POST(request('POST', { id, ...body }));
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: '受限来源或私有销控页无法收藏到团队页' });
  expect(mocks.service.rpc).not.toHaveBeenCalled();
});

it('旧团队记录中的来源标记在清洗前拦截，普通收藏照常加载', async () => {
  mocks.service.rpc.mockReturnValueOnce(chain(true));
  mocks.user.from.mockReturnValueOnce(chain([
    { id: randomUUID(), slide: { ...draft, sourceRecordId: randomUUID() }, created_by: owner },
    { id: randomUUID(), slide: { ...draft, sourceNote: 'Colliers market statistics' }, created_by: owner },
    { id: randomUUID(), slide: { ...draft, sourceNote: '候选楼宇成交汇总' }, created_by: owner },
    { id, slide: draft, created_by: owner },
  ]));
  mocks.service.from.mockReturnValue(chain({ role: 'editor' }));
  const response = await GET(request('GET'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ items: [{ id, canDelete: true, slide: { title: '方案封面' } }] });
});

it('将团队容量冲突映射为明确的中文错误', async () => {
  mocks.service.rpc.mockReturnValue(chain(null, { message: 'PITCH_TEAM_SLIDES_LIMIT', code: 'P0001' }));
  const response = await POST(request('POST', { id, slide: draft }));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: '团队收藏已达 60 页上限，请先移除旧页再收藏' });
});

it('列表走 RLS，删除走受控 RPC，匿名和代操作被拒绝', async () => {
  mocks.user.from.mockReturnValueOnce(chain([{ id, slide: draft, created_by: randomUUID() }]));
  mocks.service.from.mockReturnValue(chain({ role: 'editor' }));
  mocks.service.rpc.mockReturnValueOnce(chain(true)).mockReturnValue(chain(null, { code: '42501' }));
  expect(await (await GET(request('GET'))).json()).toMatchObject({ items: [{ id, canDelete: false }] });
  expect((await DELETE(request('DELETE', undefined, '?id=' + id))).status).toBe(403);
  expect(mocks.service.rpc).toHaveBeenCalledWith('pitch_v2_team_remove', { p_actor: owner, p_session: sessionId, p_id: id });
  expect((await GET(request('GET', undefined, '', false))).status).toBe(401);
  mocks.verify.mockResolvedValue({ actorId: owner, effectiveUserId: randomUUID() });
  expect((await POST(request('POST', { id, slide: draft }))).status).toBe(403);
  expect(mocks.user.from).toHaveBeenCalledTimes(1);
});

it('团队列表拒绝没有收藏权限的身份', async () => {
  mocks.service.rpc.mockReturnValueOnce(chain(false));
  expect((await GET(request('GET'))).status).toBe(403);
  expect(mocks.service.rpc).toHaveBeenCalledWith('pitch_v2_team_has_access', { p_actor: owner, p_session: sessionId });
  expect(mocks.user.from).not.toHaveBeenCalled();
});


it('记录已核验账号被拒绝删除团队范例，保留原有权限结果', async () => {
  mocks.service.rpc.mockReturnValue(chain(null, { code: '42501' }));
  const response = await DELETE(request('DELETE', undefined, '?id=' + id));
  expect(response.status).toBe(403);
  expect(auditInsert).toHaveBeenCalledWith(expect.objectContaining({ action_type: 'PPT_TEAM_SLIDE_DELETE',
    user_id: owner, auth_session_id: sessionId, module: 'ppt-studio', target_name: '团队范例',
    details: expect.objectContaining({ outcome: 'denied' }) }));
});

it('旧团队草稿在换人或换团队后不会收藏到新团队', async () => {
  const message = request('POST', { id, slide: draft });
  message.headers.set('x-pitch-draft-owner', randomUUID());
  message.headers.set('x-pitch-draft-org', 'earlier');
  expect((await POST(message.clone())).status).toBe(403);
  expect(mocks.service.rpc).not.toHaveBeenCalled();
  message.headers.set('x-pitch-draft-owner', owner);
  mocks.service.rpc.mockReturnValue(chain('other'));
  expect((await POST(message)).status).toBe(403);
  expect(mocks.service.rpc.mock.calls.map(([name]) => name)).toEqual(['pitch_v2_draft_scope']);
});

it.each(['GET', 'POST', 'DELETE'])('区分 %s 的组织冲突、权限拒绝和暂时无法复核范围，始终不跨账号读写', async method => {
  const run = () => {
    const req = request(method, method === 'POST' ? { id, slide: draft } : undefined, '?id=' + id);
    req.headers.set('x-pitch-draft-owner', owner);
    req.headers.set('x-pitch-draft-org', 'colliers-china');
    return (method === 'POST' ? POST : method === 'DELETE' ? DELETE : GET)(req);
  };
  mocks.service.rpc.mockReturnValueOnce(chain('different-org'))
    .mockReturnValueOnce(chain(null, { code: '42501' }))
    .mockReturnValueOnce(chain(null, { code: 'offline' }));
  for (const status of [403, 403, 503]) expect((await run()).status).toBe(status);
  vi.useFakeTimers();
  try {
    const abort = vi.fn<(signal: AbortSignal) => Promise<never>>(() => new Promise<never>(() => {}));
    mocks.service.rpc.mockReturnValueOnce({abortSignal: abort});
    const result = run();
    const settled = vi.fn();
    void result.then(settled);
    await vi.advanceTimersByTimeAsync(2999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    expect((await result).status).toBe(503);
    expect(abort.mock.calls[0][0].aborted).toBe(true);
    expect(mocks.service.rpc.mock.calls.map(([name]) => name)).toEqual(Array(4).fill('pitch_v2_draft_scope'));
    expect(mocks.user.from).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});
