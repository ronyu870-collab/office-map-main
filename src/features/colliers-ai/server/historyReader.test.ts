// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { STUDIO_THEME } from '@/src/lib/pitch/design/theme';
import { layoutFixture } from '@/src/lib/pitch/fixtures/layouts';
import { layoutSlides } from '@/src/lib/pitch/layout/engine';
import { GET as list, POST as create } from '@/src/app/api/v2/ai/conversations/route';
import { GET as open, PATCH as rename, DELETE as remove } from '@/src/app/api/v2/ai/conversations/[id]/route';
import { POST as chat } from '@/src/app/api/v2/ai/chat/route';
import { POST as feedback } from '@/src/app/api/v2/ai/feedback/route';
import { POST as exportAnswer } from '@/src/app/api/v2/ai/export/route';
import { GET as drafts, PUT as saveDraft, DELETE as deleteDraft } from '@/src/app/api/intelligence/pitch/v2/drafts/route';
import { GET as projects, POST as generate } from '@/src/app/api/intelligence/pitch/v2/projects/route';
import { POST as share } from '@/src/app/api/intelligence/pitch/v2/shares/route';
import { IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';
import { privateConversationStore, type Turn } from './conversations';
import { fixture, identity, requestFor, revision, sessionId } from './testFixture';
import { historyReader } from './historyReader';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), identity: vi.fn(), model: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('@/src/lib/server/impersonationAuth', async original => ({
  ...await original<typeof import('@/src/lib/server/impersonationAuth')>(),
  resolveEffectiveRequestIdentity: mocks.identity,
}));
vi.mock('./modelControl', async original => ({
  ...await original<typeof import('./modelControl')>(), controlledSdkModel: mocks.model,
}));

const employee = randomUUID(), admin = randomUUID(), sid = randomUUID();
const project = { id: randomUUID(), title: '客户汇报', state: 'draft', updated_at: new Date().toISOString(), version: 3 };
const draft = { id: 'personal', title: '员工草稿', scenario: 'site-selection', step: 'brief', prompt: '合成需求',
  updatedAt: Date.now(), slideCount: 0, draftAccessRevision: 'personal' };
const persona = { caller: { id: admin }, callerRole: 'admin', effectiveUserId: employee,
  effectiveRole: 'editor', isImpersonating: true, impersonationSessionId: sid };
const pageId = randomUUID();
const readRpc = vi.fn();
let db: ReturnType<typeof fixture>;
let client: SupabaseClient;

function request(path = '/api/v2/ai/conversations', method = 'GET') {
  const req = requestFor(path, undefined, { method, actor: admin });
  req.headers.set(IMPERSONATION_REQUEST_HEADER, employee);
  req.headers.set(IMPERSONATION_SESSION_HEADER, sid);
  req.headers.set('x-pitch-draft-owner', employee);
  return req;
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-only');
  vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'false');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'fixture');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', 'a'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'b'.repeat(64));
  db = fixture();
  mocks.identity.mockResolvedValue({ identity: persona });
  const result = (data: unknown) => ({ abortSignal: async () => ({ data, error: null }) });
  readRpc.mockImplementation((name, args) => {
    expect(name).toBe('impersonation_history_read_v1');
    expect(args).toMatchObject({ p_admin: admin, p_login: sessionId, p_session: sid, p_target: employee });
    if (args.p_read === 'pitch_history_projects') {
      if (!args.p_input.projectId) return result([project]);
      return { abortSignal: async () => {
        const [scene] = await layoutSlides(layoutFixture('chart-insight'), STUDIO_THEME, 'chart-insight');
        const page = { id: pageId, title: '合成图表' };
        return { data: { project, pages: [page], page: { ...page, scene, theme: STUDIO_THEME, media: [] } }, error: null };
      } };
    }
    if (args.p_read === 'pitch_history_drafts') {
      const metadata = { draft_id: draft.id, title: draft.title, updated_at: project.updated_at, revision: 1 };
      return result({ organizationId: 'colliers-china', ...(args.p_input.id ? { item: { ...metadata, payload: draft } }
        : { items: [metadata] }) });
    }
    if (!['pitch_query_authority', 'ai_query_authority'].includes(args.p_read)) throw new Error('unexpected side effect');
    return db.client.rpc(args.p_read, { p_actor: employee, p_effective: employee, p_session: sid });
  });
  client = { ...db.client, rpc: readRpc } as unknown as SupabaseClient;
  mocks.createClient.mockReturnValue(client);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it('opens the employee partition repeatedly without repairing a missing index or settling an unfinished turn', async () => {
  const key = Buffer.from('a'.repeat(64), 'hex');
  const store = privateConversationStore(db.client, identity(employee), key);
  const own = await store.create(revision);
  const other = await privateConversationStore(db.client, identity(admin), key).create(revision);
  const turn: Turn = {
    user: { id: 'prompt', role: 'user', parts: [{ type: 'text', text: '上个季度怎样？' }] },
    assistant: { id: 'answer', role: 'assistant', parts: [{ type: 'text', text: '员工保存的答复。' }] },
    evidence: [],
  };
  await store.append(own.id, 0, turn);
  const partition = 'colliers-ai-v2/current/' + employee + '/' + employee;
  db.files.delete(partition + '/index.json');
  db.storageReads.length = 0;
  const before = new Map(db.files);
  for (let i = 0; i < 2; i++) {
    const response = await list(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('vary')).toContain('X-Colliers-Impersonate-Session');
    expect((await response.json()).conversations).toEqual([expect.objectContaining({ id: own.id })]);
    const detail = await open(request(), { params: Promise.resolve({ id: own.id }) });
    expect(await detail.json()).toMatchObject({ messages: [turn.user, turn.assistant], confirmedMessageIds: [] });
  }
  expect((await open(request(), { params: Promise.resolve({ id: other.id }) })).status).toBe(404);
  expect(db.storageReads.every(entry => entry.path.startsWith(partition))).toBe(true);
  expect(db.files).toEqual(before);
  expect(new Set(readRpc.mock.calls.map(([, args]) => args.p_read))).toEqual(new Set(['ai_query_authority']));
  expect(db.auditStates.size).toBe(0);
  expect(mocks.model).not.toHaveBeenCalled();
});

it('denies model, feedback, download, edit, delete, generation and both sharing paths before any RPC', async () => {
  const params = { params: Promise.resolve({ id: randomUUID() }) };
  for (const handler of [create, chat, feedback, exportAnswer, saveDraft, deleteDraft, generate, share]) {
    expect((await handler(request('/test', 'POST'))).status).toBe(403);
  }
  expect((await rename(request('/test', 'PATCH'), params)).status).toBe(403);
  expect((await remove(request('/test', 'DELETE'), params)).status).toBe(403);
  expect((await generate(request('/test?action=share_v2_create', 'POST'))).status).toBe(403);
  expect((await projects(request('/test?action=share_v2_insights'))).status).toBe(403);
  expect(readRpc).not.toHaveBeenCalled();
  expect(mocks.model).not.toHaveBeenCalled();
});

it('blocks mismatched, incomplete and revoked identities and refuses to widen the read client', async () => {
  const missing = request();
  missing.headers.delete(IMPERSONATION_SESSION_HEADER);
  expect((await list(missing)).status).toBe(403);
  const forged = request();
  forged.headers.set(IMPERSONATION_REQUEST_HEADER, randomUUID());
  expect((await list(forged)).status).toBe(403);
  mocks.identity.mockResolvedValueOnce({ identity: { ...persona, callerRole: 'editor' } });
  expect((await list(request())).status).toBe(403);
  expect(readRpc).not.toHaveBeenCalled();
  const scoped = await historyReader(request(), client, 'ai');
  expect(() => scoped.client.rpc('ai_knowledge_access', { p_input: { action: 'index' } })).toThrow('QUERY_DENIED');
  expect(() => scoped.client.rpc('ai_model_budget', {})).toThrow('QUERY_DENIED');
  expect(() => scoped.client.rpc('ai_query_authority', { p_actor: admin })).toThrow('QUERY_DENIED');
  expect(() => scoped.client.storage.from('pitch-studio-private').download('colliers-ai-v2/current/' + admin)).toThrow('QUERY_DENIED');
  const slides = await historyReader(request(), client, 'pitch');
  expect(() => slides.client.storage.from('pitch-studio-private').download('sources/' + admin + '/original.pdf')).toThrow('QUERY_DENIED');
  db.settings.revoke = true;
  expect((await list(request())).status).toBe(403);
  expect(db.storageReads).toHaveLength(0);
});

it.each([['42501', 403], ['23505', 409]] as const)('does not deliver a page when visibility or version changes during rendering (%s)', async (code, status) => {
  const read = readRpc.getMockImplementation()!;
  let loads = 0;
  readRpc.mockImplementation((name, args) => {
    if (args.p_read === 'pitch_history_projects' && ++loads === 2) {
      expect(args.p_input).toMatchObject({ projectId: project.id, version: project.version, page: 1 });
      return { abortSignal: async () => ({ data: null, error: { code } }) };
    }
    return read(name, args);
  });
  const page = await projects(request('/projects?action=get_project&projectId=' + project.id));
  expect(page.status).toBe(status);
  expect(await page.text()).not.toContain('data:image');
  expect(loads).toBe(2);
  expect(mocks.model).not.toHaveBeenCalled();
}, 15_000);

it('reads the employee cloud index, exact draft and saved project scene, without exporting or signing', async () => {
  const index = await drafts(request('/drafts'));
  expect(await index.json()).toMatchObject({ items: [{ title: '员工草稿', draft_id: draft.id }] });
  const req = request('/drafts?id=personal&organizationId=colliers-china');
  expect(await (await drafts(req)).json()).toMatchObject({ item: { payload: { title: '员工草稿', prompt: '合成需求' } } });
  const forged = request('/drafts');
  forged.headers.set('x-pitch-draft-owner', admin);
  expect((await drafts(forged)).status).toBe(403);
  expect(await (await projects(request('/projects?action=list_projects'))).json()).toEqual({ items: [project], next: null });
  const page = await projects(request('/projects?action=get_project&projectId=' + project.id + '&page=1&version=3'));
  expect(page.status).toBe(200);
  const detail = await page.json();
  expect(detail.page).toMatchObject({ title: '合成图表', image: expect.stringMatching(/^data:image\/webp;base64,/) });
  expect(Object.keys(detail.page).sort()).toEqual(['id', 'image', 'title']);
  expect(new Set(readRpc.mock.calls.map(([, args]) => args.p_read))).toEqual(
    new Set(['pitch_query_authority', 'pitch_history_drafts', 'pitch_history_projects']));
  expect(mocks.model).not.toHaveBeenCalled();
}, 15_000);
