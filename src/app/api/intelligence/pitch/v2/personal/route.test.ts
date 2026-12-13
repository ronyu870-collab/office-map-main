// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  verify: vi.fn(), rpc: vi.fn(), read: vi.fn(), catalog: vi.fn(), authority: vi.fn(), audit: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: (_url: string, key: string) => ({
  rpc: key === 'synthetic-server' ? mocks.rpc : mocks.read,
}) }));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: mocks.verify, loadDataAuthority: mocks.authority,
}));
vi.mock('@/src/lib/media-library/catalog', async original => ({
  ...await original<typeof import('@/src/lib/media-library/catalog')>(), loadMediaCatalog: mocks.catalog,
}));
vi.mock('@/src/lib/audit/coreEvents', () => ({ auditCoreResponse: mocks.audit, coreFileFormat: () => 'pptx' }));

const actorId = randomUUID();
const sessionId = randomUUID();
const scope = (data: string | null) => ({ abortSignal: async () => ({ data, error: null }) });
const request = (operation: string, body?: unknown) => new Request('https://example.invalid/personal?operation=' + operation, {
  method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer verified', 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
beforeEach(() => {
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-server');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-client');
  mocks.verify.mockResolvedValue({ actorId, sessionId, effectiveUserId: actorId });
  mocks.rpc.mockReturnValue(scope('personal-org'));
  mocks.audit.mockImplementation((_client, _event, response) => response);
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

it('uses an editor-only scope and drops a result when the grant changes', async () => {
  mocks.rpc.mockReturnValueOnce(scope('personal-org')).mockReturnValueOnce(scope(null));
  expect((await GET(request(''))).status).toBe(403);
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
  expect(mocks.rpc).toHaveBeenCalledWith('pitch_personal_scope', { p_actor: actorId, p_session: sessionId });
  expect(mocks.authority).not.toHaveBeenCalled();
});

it('creates a personal outline and deck without catalog, team, external services or data authority', async () => {
  const payload = { prompt: '# 经营复盘\n## 经营成果\n本季度交付 72 个项目，收入增长 12%。\n## 下一步\n完成 18 个重点项目验收，安排两次复盘。',
    scenario: 'general-document', authoring: 'guided', commercialSources: false, skip: true };
  const interview = await POST(request('interview', payload));
  expect(interview.status).toBe(200);
  const plan = await POST(request('plan', (await interview.json()).planInput));
  expect(plan.status).toBe(200);
  const outline = await plan.json();
  expect(outline.candidates).toEqual([]);
  const result = await POST(request('generate', { plan: outline }));
  expect(result.status).toBe(200);
  const deck = await result.json();
  expect(deck.privateBrief).toBe(true);
  expect(deck.restrictedSource).toBeUndefined();
  expect(deck.slides.length).toBeGreaterThan(1);
  expect(JSON.stringify(deck)).toContain('72');
  expect(mocks.authority).not.toHaveBeenCalled();
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.catalog).not.toHaveBeenCalled();
  expect(mocks.rpc.mock.calls.every(([name]) => name === 'pitch_personal_scope')).toBe(true);
});

it.each([{ projectId: 'other' }, { commercialSources: true }, { candidates: [{ id: 'building' }] },
  { history: [{ sourceReceipt: 'team' }] }, { image: { src: 'https://example.invalid/picture.jpg' } },
])('denies nested source material before planning %o', async input => {
  expect((await POST(request('plan', input))).status).toBe(403);
  expect(mocks.read).not.toHaveBeenCalled();
});

it.each(['version', 'grant'])('discards the rendered PDF on a %s change and audits the denial', async reason => {
  const id = randomUUID();
  const prompt = '# 经营复盘\n## 经营成果\n本季度交付 72 个项目，收入增长 12%。\n## 下一步\n完成 18 个重点项目验收。';
  const plan = await (await POST(request('plan', {
    prompt, scenario: 'general-document', authoring: 'guided', commercialSources: false,
  }))).json();
  const deck = await (await POST(request('generate', { plan }))).json();
  const payload = { id, title: deck.title, personalWorkspace: true, draftAccessRevision: 'personal',
    scenario: 'general-document', step: 'deck', prompt, updatedAt: Date.now(), slideCount: deck.slides.length, deck, plan };
  const eq = vi.fn();
  const rows = [{ payload }, reason === 'version' ? null : { revision: 3 }];
  const row = { eq, select: () => row, abortSignal: () => row, maybeSingle: async () => ({ data: rows.shift(), error: null }) };
  eq.mockReturnValue(row);
  mocks.read.mockReturnValue(row);
  if (reason === 'grant') mocks.rpc.mockReturnValueOnce(scope('personal-org')).mockReturnValueOnce(scope(null));
  const result = await POST(request('export', { id, revision: 3, format: 'pdf' }));
  expect(result.status).toBe(reason === 'version' ? 409 : 403);
  expect(result.headers.get('Content-Type')).toContain('application/json');
  expect(mocks.read).toHaveBeenCalledTimes(2);
  for (const [column, value] of Object.entries({ owner_id: actorId, organization_id: 'personal-org', draft_id: id, revision: 3 })) {
    expect(eq.mock.calls.filter(([key, data]) => key === column && value === data)).toHaveLength(2);
  }
  expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    actorId, sessionId, action: 'PPT_STUDIO_EXPORT', title: deck.title, pageCount: deck.slides.length,
  }), result);
});
