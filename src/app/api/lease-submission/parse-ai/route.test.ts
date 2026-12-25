// @vitest-environment node
import { beforeEach, it, expect, vi } from 'vitest';
import { recognizeDeal } from '@/src/app/lease-submission/recognizeDeal';
import { POST } from './route';
import { adminPermissions } from '@/src/lib/permissions/testing';
const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  authority: vi.fn(),
  generate: vi.fn(),
  settle: vi.fn(),
  receive: vi.fn(),
  append: vi.fn(),
  control: vi.fn(),
  industry: vi.fn(),
}));
vi.mock('@/src/services/Auth', () => ({
  getSessionFast: async () => ({ session: { access_token: 'synthetic' } }),
}));
vi.mock('@/src/services/leaseCompanyLookupClient', () => ({
  searchLeaseCompanies: async () => ({ suggestions: [] }),
}));
vi.mock('ai', () => ({ generateText: mocks.generate }));
vi.mock('@/src/lib/intelligence/query/serverAuthority', () => ({
  verifyQueryIdentity: mocks.verify,
  loadDataAuthority: mocks.authority,
}));
vi.mock('@/src/features/colliers-ai/server/modelControl', () => ({
  readModelControl: mocks.control,
  controlledSdkModel: () => ({ model: {}, timeout: 8000, maxOutputTokens: 4096, settle: mocks.settle }),
}));
vi.mock('@/src/lib/intelligence/query/dependencies', () => ({
  queryHttpDependencies: () => {
    const query = {
      select: () => query,
      eq: () => query,
      limit: () => query,
      in: () => query,
      order: () => query,
      range: () => query,
      abortSignal: mocks.industry,
    };
    return { client: { from: () => query }, keys: {} };
  },
}));
vi.mock('@/src/lib/system-config/service', () => ({ getSystemConfigKey: async () => ({ demand_types: [] }) }));
vi.mock('@/src/lib/intelligence/query/auditStore', () => ({
  createRpcAuditPort: () => ({ receive: mocks.receive, append: mocks.append }),
}));
const auth = { permissions: adminPermissions, permissionRevision: 'v1', allBuildings: true, allSubmarkets: true };
const input = { text: '面积1200平，电话：13800000000' };
const values = [{ field: 'area_sqm', value: 1200, sourceSnippet: '面积1200平', confidence: 'high' }];
const output = (text: string) => ({ text, usage: { inputTokens: 40, outputTokens: 22 }, finishReason: 'stop' });
function send(body: object = input, headers: Record<string, string> = {}) {
  return POST(
    new Request('https://test.invalid/api/lease-submission/parse-ai', {
      method: 'POST',
      body: JSON.stringify(body),
      headers,
    }),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.industry.mockResolvedValue({ data: [], count: 0 });
  mocks.receive.mockResolvedValue({ replayed: false });
  mocks.verify.mockResolvedValue({ actorId: 'u', effectiveUserId: 'u', expiresAt: Date.now() + 60000 });
  mocks.authority.mockResolvedValue(auth);
  mocks.generate.mockResolvedValue(output(JSON.stringify({ values })));
});
it('audits only metadata, strips contacts and settles model usage once', async () => {
  const res = await send();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ values: [{ ...values[0], display: '1,200 ㎡' }] });
  expect(mocks.generate.mock.calls[0][0]).toMatchObject({ maxRetries: 0 });
  expect(mocks.generate.mock.calls[0][0].prompt).not.toContain('13800000000');
  expect(mocks.settle).toHaveBeenCalledExactlyOnceWith({ inputTokens: 40, outputTokens: 22 });
  expect(mocks.append.mock.calls.map((c) => c[1])).toEqual(['running', 'succeeded']);
  expect(JSON.stringify(mocks.receive.mock.calls)).not.toContain('1200');
});
it('blocks cross-origin, impersonation, invalid input and unauthenticated callers', async () => {
  expect((await send(input, { origin: 'https://else.invalid' })).status).toBe(403);
  expect((await send(input, { 'X-Colliers-Impersonate-User': 'u' })).status).toBe(403);
  expect((await send({ ...input, system: 'override' })).status).toBe(400);
  mocks.verify.mockRejectedValueOnce(new Error('QUERY_UNAUTHENTICATED'));
  expect((await send()).status).toBe(401);
  expect(mocks.generate).not.toHaveBeenCalled();
});
it('denies a revoked permission after completion', async () => {
  mocks.authority
    .mockResolvedValueOnce(auth)
    .mockResolvedValueOnce(auth)
    .mockResolvedValueOnce({ ...auth, permissionRevision: 'v2' });
  expect((await send()).status).toBe(403);
  expect(mocks.append.mock.calls.at(-1)?.[1]).toBe('failed');
  expect(mocks.settle).toHaveBeenCalledOnce();
});
it.each([
  'bad json',
  JSON.stringify({ values: 'not a list' }),
  JSON.stringify({ values: [{ ...values[0], field: 'submitter_id' }] }),
  JSON.stringify({ values: [{ ...values[0], sourceSnippet: '虚构' }] }),
])('rejects malformed or unsupported evidence: %s', async (text) => {
  mocks.generate.mockResolvedValueOnce(output(text));
  expect((await send()).status).toBe(503);
  expect(mocks.settle).toHaveBeenCalledOnce();
});
it('settles SDK timeouts and never retries budget denials', async () => {
  mocks.generate.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
  expect((await send()).status).toBe(503);
  expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(undefined);
  mocks.control.mockRejectedValueOnce(new Error('BUDGET_EXCEEDED'));
  expect((await send()).status).toBe(503);
  expect(mocks.generate).toHaveBeenCalledOnce();
});

it('passes the client request through the actual route and preserves a high-confidence model-only suggestion', async () => {
  const text = '新租，签字主体青石商贸，面积1200平';
  mocks.generate.mockResolvedValueOnce(
    output(
      JSON.stringify({
        values: [
          ...values,
          { field: 'company', value: '青石商贸', sourceSnippet: '签字主体青石商贸', confidence: 'high' },
        ],
      }),
    ),
  );
  const fetchRoute = vi.fn(async (url: string, init: RequestInit) =>
    POST(new Request(new URL(url, 'https://test.invalid'), init)),
  );
  vi.stubGlobal('fetch', fetchRoute);
  try {
    const result = await recognizeDeal(text, { buildings: [] }, new AbortController().signal);
    expect(result.fallback).toBe(false);
    expect(fetchRoute.mock.calls[0][0]).toBe('/api/lease-submission/parse-ai');
    expect(result.values.find((v) => v.field === 'company')).toMatchObject({
      display: '青石商贸',
      confidence: 'high',
      sourceSnippet: '签字主体青石商贸',
    });
    expect(result.values.find((v) => v.field === 'area_sqm')).toMatchObject({ value: 1200, confidence: 'high' });
    expect(mocks.settle).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
it.each([{ value: '1200' }, { unit: 'monthly' }, { value: -10 }, { field: 'transaction_year', value: 2199 }])(
  'rejects semantically invalid model data %o',
  async (patch) => {
    mocks.generate.mockResolvedValueOnce(output(JSON.stringify({ values: [{ ...values[0], ...patch }] })));
    expect((await send()).status).toBe(503);
    expect(mocks.append.mock.calls.at(-1)?.[1]).toBe('failed');
  },
);

it.each(['json', 'JSON', ''])('accepts a closed %s fence around one JSON object', async (lang) => {
  const fence = '```';
  mocks.generate.mockResolvedValueOnce(
    output('  ' + fence + lang + '\n' + JSON.stringify({ values }) + '\n' + fence + '  '),
  );
  const res = await send();
  expect(res.status).toBe(200);
  expect((await res.json()).values).toMatchObject(values);
  expect(mocks.settle).toHaveBeenCalledOnce();
});
it('isolates bad fields, keeps the first valid duplicate and marks only whitespace-tolerant quotes', async () => {
  const text = '面积1200平，租期 三年半，外资律所';
  const items = [
    null,
    { ...values[0], value: 'invalid' },
    { ...values[0], sourceSnippet: '虚构面积' },
    ...values,
    { ...values[0], value: 1800 },
    { ...values[0], field: 'company', value: '虚构', sourceSnippet: '  ' },
    { ...values[0], field: 'industry', value: '专业服务', sourceSnippet: '外资律所' },
    { ...values[0], field: 'lease_term_months', value: 42, sourceSnippet: '租期三年半' },
    { ...values[0], field: 'submitter_id' },
    { ...values[0], field: 'building_grade', value: '999' },
    { ...values[0], field: 'transaction_year', value: 2200 },
    { ...values[0], field: 'face_rent', value: 10 },
  ];
  mocks.generate.mockResolvedValueOnce(output(JSON.stringify({ values: items })));
  const res = await send({ text });
  expect(res.status).toBe(200);
  expect((await res.json()).values).toMatchObject([
    { ...values[0], display: '1,200 ㎡' },
    { field: 'industry', value: '专业服务', confidence: 'high' },
    {
      field: 'lease_term_months',
      value: 42,
      confidence: 'medium',
      uncertainReason: expect.stringContaining('空白'),
    },
  ]);
  expect(mocks.append.mock.calls.at(-1)?.[1]).toBe('succeeded');
});
it('includes all active industry names but only relevant sub-industries and matching aliases', async () => {
  mocks.industry
    .mockResolvedValueOnce({
      count: 4,
      data: [
        { industry_level1: '专业服务', sub_industry: '法律服务', aliases: ['律所', '法务'] },
        { industry_level1: '专业服务', sub_industry: '咨询', aliases: [] },
      ],
    })
    .mockResolvedValueOnce({
      count: 4,
      data: [
        { industry_level1: '科技', sub_industry: '半导体', aliases: ['芯片'] },
        { industry_level1: '金融', sub_industry: '保险', aliases: ['保险公司'] },
      ],
    });
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  const response = await send({ text: '外资律所、芯片公司、私募基金' });
  expect(response.status).toBe(200);
  const prompt = JSON.parse(mocks.generate.mock.calls[0][0].prompt);
  expect(prompt.industries).toEqual(['专业服务', '科技', '金融']);
  expect(prompt.industryCandidates).toEqual([
    { industry_level1: '专业服务', sub_industry: '法律服务', aliases: ['律所'] },
    { industry_level1: '科技', sub_industry: '半导体', aliases: ['芯片'] },
  ]);
});
