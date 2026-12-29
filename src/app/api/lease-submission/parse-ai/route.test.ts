// @vitest-environment node
import { beforeEach, it, expect, vi } from 'vitest';
import { recognizeDeal } from '@/src/app/lease-submission/recognizeDeal';
import { POST, maxDuration } from './route';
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
    {
      field: 'lease_term_months',
      value: 42,
      confidence: 'medium',
      uncertainReason: expect.stringContaining('空白'),
    },
  ]);
  expect(mocks.append.mock.calls.at(-1)?.[1]).toBe('succeeded');
});
it('omits industry queries and prompt entries', async () => {
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  const response = await send({ text: '外资律所、芯片公司、私募基金' });
  expect(response.status).toBe(200);
  const prompt = JSON.parse(mocks.generate.mock.calls[0][0].prompt);
  expect(mocks.industry).not.toHaveBeenCalled();
  expect(prompt).not.toHaveProperty('industries');
  expect(prompt).not.toHaveProperty('industryCandidates');
});

it('prefers the final supported correction and retains prose after a contact', async () => {
  const text = '联系人张三 面积1200平，不对，是1500平';
  mocks.generate.mockResolvedValueOnce(output(JSON.stringify({ values: [
    ...values, { ...values[0], value: 1500, sourceSnippet: '1500平' },
  ] })));
  const result = await (await send({ text })).json();
  expect(result.values).toMatchObject([{value:1500}]);
  expect(mocks.generate.mock.calls[0][0]).toMatchObject({temperature:0});
  expect(mocks.generate.mock.calls[0][0].prompt).toContain('面积1200平');
  expect(mocks.generate.mock.calls[0][0].prompt).not.toContain('张三');
});
it('returns explicit scope even if the model supplied unsafe mixed values', async () => {
  mocks.generate.mockResolvedValueOnce(output(JSON.stringify({ deal_scope:'multiple_deals', values })));
  expect(await (await send()).json()).toMatchObject({deal_scope:'multiple_deals',values:[]});
});

it('removes the contact and phone without consuming unpunctuated deal facts', async () => {
  const text = '联系人王总 13800138000，签了国贸中心1200平租金260';
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  expect((await send({text})).status).toBe(200);
  const prompt = mocks.generate.mock.calls[0][0].prompt;
  expect(prompt).not.toMatch(/王总|13800138000/);
  expect(prompt).toContain('签了国贸中心1200平租金260');
});

it.each(['联系人：张三, 李四，','微信：成交小王，','微信：成交小王','微信：租金小王，','联系人张三，','联系人张三负责对接，','联系人：Alice，','微信：小王，','联系人张三负责对接','微信小王','联系人：Alice Wang'])('模型载荷完整脱敏 %s',async prefix=>{
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  const facts = '面积800平租金260';
  await send({text:prefix+facts});
  const text = JSON.parse(mocks.generate.mock.calls[0][0].prompt).text;
  expect(text).not.toMatch(/张三|李四|Alice|Wang|小王|负责对接|成交|租金小王/);
  expect(text).toContain(facts);
});
it('给鉴权、模型和结算预留时间',()=>expect(maxDuration).toBe(45));

it.each([
  ['张三，李四','面积800平'], ['张三、李四','面积800平'], ['张三, 李四','面积800平'],
  ['张三， 李四、王总, 赵经理','租金260，面积800平'],
  ['张三，李四','楼宇国贸中心，企业星河，租期三年'],
  ['张三，李四','装修两月，起租明年，新租，免租两月'],
])('联系人列表脱敏并保留成交字段 %s %s',async (names,facts)=>{
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  await send({text:'联系人：'+names+'，'+facts});
  const text = JSON.parse(mocks.generate.mock.calls[0][0].prompt).text;
  expect(text).not.toMatch(/张三|李四|王总|赵经理/);
  expect(text).toContain(facts);
});

it.each(['联系人：张三，李四面积800平','联系人：张三，成交小王，面积800平','联系人：张三、王总，李四，面积800平'])('多联系人与紧邻正文分开处理 %s',async raw=>{
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  await send({text:raw});
  const text = JSON.parse(mocks.generate.mock.calls[0][0].prompt).text;
  expect(text).not.toMatch(/张三|李四|王总|成交小王/);
  expect(text).toContain('面积800平');
});

it.each([
  ['联系人：张三，李四（乙方）', '面积800平'],
  ['联系人：张三，李四（物业）', '面积800平'],
  ['联系人：张三，李四（租户）', '面积800平'],
  ['联系人：张三，王平', '面积800平'],
  ['联系人：张三，王一平', '面积800平'],
  ['联系人：张三，李一平（物业）', '面积800平'],
  ['联系人：张三，王二平、陈三平经理', '面积800平'],
  ['联系人：张三，李一平（物业） [已隐去]', '八百平，租金260'],
  ['联系人：王一平', '一千平，面租每月260'],
  ['联系人：张三，王一平', '八百平米，租金260'],
  ['联系人：张三，王平  手机：13800138000、李四 邮箱：li@example.org', '面积800平'],
  ['联系人：张三，13800138000，王平', '面积800平'],
  ['联系人：张三，王平（租户）经理', '星河科技，国贸中心，面积800平'],
  ['联系人：张三，李四 13800138000', '面积800平'],
  ['联系人：张三，王平经理（物业） 13800138000', '面积800平'],
  ['联系人：张三，李四(租户)先生 li@example.org', '面积800平'],
  ['联系人：张三，李四 微信号：wx_abc123', '面积800平'],
  ['联系人：张三，李四 [已隐去]、王平（物业）', '面积800平'],
  ['联系人：张三，王平（物业/租户）', '面积800平'],
  ['联系人：张三，王平（面积800平）', '面积800平'],
  ['联系人：张三，王平', '未签约，面积800平'],
  ['联系人：张三', '星河银行，面积800平'],
  ['联系人：张三', '远洋资本，面积800平'],
  ['联系人：张三', 'SOHO，面积800平'],
  ['联系人：张三', '星河科技（租户），面积800平'],
  ['联系人：张三', '国贸国际，面积800平'],
  ['联系人：张三', '日租，面积800平'],
  ['联系人：张三', '18F，面积800平'],
  ['对接人：张三(甲方)/李四先生和王女士', '面积800平'],
  ['微信号：张三，Alice Wang、wx_123-x', '面积800平'],
  ['联系人：张三，李四经理(甲方)', '星河科技，国贸中心，面积800平'],
  ['联系人：张三', '星河科技，国贸中心，面积800平'],
  ['联系人：张三', '未成交，面积800平'],
  ['联系人：张三', '国贸中心，面积800平'],
  ['联系人：张三', '意向，面积800平'],
  ['联系人：张三', '还在谈，面积800平'],
  ['联系人：张三', 'Q4，面积800平'],
  ['联系人：张三', '已取消，面积800平'],
  ['联系人：张三', '星河集团，面积800平'],
  ['联系人：张三', '搬迁，面积800平'],
  ['联系人：张三', '续租，面积800平'],
  ['联系人：张三', '成交，面积800平'],
  ['对接人：张三（乙方）负责对接', '国贸广场，面积800平'],
])('首位与并列联系人独立判断 %s 后保留 %s',async (contacts,facts)=>{
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  await send({text:contacts+'，'+facts});
  const text = JSON.parse(mocks.generate.mock.calls[0][0].prompt).text;
  expect(text).toBe('[已隐去]，'+facts);
});

it('姓名末尾的中文数字不会拼入后面的阿拉伯数字面积',async ()=>{
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  await send({text:'联系人张三800平租金260'});
  expect(JSON.parse(mocks.generate.mock.calls[0][0].prompt).text).toBe('[已隐去]800平租金260');
});

it.each(['800平', '八百平', '一千二百平', '一万平', '面积800平'])('姓名中的一平不截断紧跟的面积 %s', async area => {
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  await send({ text: '联系人：张三，王一平' + area + '租金260' });
  expect(JSON.parse(mocks.generate.mock.calls[0][0].prompt).text).toBe('[已隐去]' + area + '租金260');
});

it.each([
  ['王一平', '八十平租金260'],
  ['张三', '八百平租金260'],
  ['李四', '一千二百平租金260'],
  ['王一平', '八百平租金260'],
  ['李四', '十平方米租金260'],
  ['张三', '八十平方租金260'],
  ['张三', '十平租金260'],
  ['张三', '面积待核实租金260'],
  ['王一平', '租金待定'],
  ['李四（物业）', '未成交'],
  ['张三', '签约日期待确认'],
])('联系人 %s 与口述正文 %s 紧连时仅保留正文', async (name, facts) => {
  mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
  await send({ text: '联系人：赵总，' + name + facts });
  expect(JSON.parse(mocks.generate.mock.calls[0][0].prompt).text).toBe('[已隐去]' + facts);
});

it.each(['星河科技八百平', '国贸中心八十平', '未成交', '面积800平', '八十平租金260'])(
  '无并列姓名时保留完整业务片段 %s', async facts => {
    mocks.generate.mockResolvedValueOnce(output('{"values":[]}'));
    await send({ text: '联系人：赵总，' + facts });
    expect(JSON.parse(mocks.generate.mock.calls[0][0].prompt).text).toBe('[已隐去]，' + facts);
  },
);
