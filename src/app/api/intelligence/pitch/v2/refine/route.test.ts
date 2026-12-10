// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';
import { issuePitchSourceReceipt, readPitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import type { PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';

vi.mock('server-only', () => ({}));

const { write, coordinate, selectEvidence, getMarketTrends, readEvidence, checkPitchAuthority, searchBuildings } = vi.hoisted(() => ({
  write: vi.fn(), coordinate: vi.fn(), selectEvidence: vi.fn(), getMarketTrends: vi.fn(), readEvidence: vi.fn(), checkPitchAuthority: vi.fn(), searchBuildings: vi.fn(),
}));
const permissionRevision = 'a'.repeat(64);
vi.mock('@/src/lib/pitch-v2/server-data', () => ({ checkPitchAuthority }));
vi.mock('@/src/lib/pitch-v2/http', () => ({
  pitchJson: (value: unknown, status = 200) => Response.json(value, { status }),
  pitchRefineWriting: () => write,
  pitchRefineCoordinating: () => coordinate,
  pitchRefineEvidenceSelection: () => selectEvidence,
  pitchFailure: (error: Error) => Response.json({ error: '资料已变化', code: error.message }, { status: 409 }),
  withPitchRequest: (handler: (context: unknown) => Promise<Response>) => (request: Request) => handler({
    request, actor: { actorId: 'fixture-actor' }, authority: { permissionRevision }, ports: () => ({ getMarketTrends, readEvidence, searchBuildings }),
  }),
}));

beforeEach(() => vi.resetAllMocks());

const page = (id = 'first') => ({ id, title: '经营进展', kind: 'key-points', variant: 'structured-grid',
  points: [{ heading: '验收', body: '先复核交付结果。' }] });
const payload = (slides = [page()], instruction = '整套改成管理层口吻') => ({
  deck: { title: '经营汇报', slides }, activeSlideId: 'first', instruction,
});
const streamRequest = (body: unknown, signal?: AbortSignal) => new Request('https://example.test/refine', {
  method: 'POST', signal, headers: { Accept: 'text/event-stream' }, body: JSON.stringify(body),
});
const events = (body: string) => body.trim().split('\n\n').map(event => JSON.parse(event.split('\n')[1].slice(6)));

it('中止 HTTP 请求时取消写作并返回原改稿失败状态', async () => {
  const controller = new AbortController();
  const slide = { id: 'first', title: '经营进展', kind: 'key-points', variant: 'structured-grid',
    points: [{ heading: '验收', body: '先复核交付结果。' }] };
  let begin: (signal: AbortSignal) => void = () => {};
  const started = new Promise<AbortSignal>(resolve => { begin = resolve; });
  write.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise(() => begin(signal)));
  const result = POST(new Request('https://example.test/refine', {
    method: 'POST', signal: controller.signal,
    body: JSON.stringify({ deck: { title: '经营汇报', slides: [slide] },
      activeSlideId: slide.id, instruction: '改成管理层口吻' }),
  }));
  const signal = await started;
  controller.abort();
  expect(signal.aborted).toBe(true);
  expect((await result).status).toBe(499);
});

it('英文图表通过有签名市场回执的英文账本核对', async () => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-pitch-signing-key');
  try {
    const slide = { id: 'first', title: 'Review occupancy costs', kind: 'key-points', variant: 'structured-grid',
      points: [{ heading: 'Evidence', body: 'Review the quarterly figures' }] };
    const deck = pitchDeckSchema.parse({ title: 'Office shortlist', slides: [slide], language: 'en', scenario: 'site-selection' });
    const signed = issuePitchSourceReceipt(deck, { language: 'en', slides: [] } as unknown as PitchOutlinePlan, {
      buildingIds: [], topics: [], market: { submarkets: ['CBD', 'Wangjing'], period: '2026-Q2',
        series: ['CBD', 'Wangjing'].map(name => ({ name, metric: 'rent', periods: ['2026-Q2'] })) },
    }, 'fixture-actor');
    getMarketTrends.mockResolvedValue({ quarterLabel: '2026-Q2', headlineMetrics: [],
      series: ['CBD', 'Wangjing'].map((name, index) => ({ name, metric: 'rent', categories: ['2026-Q2'], values: [240 + 20 * index] })) });
    const chart = { type: 'bar', unit: 'RMB/m²/mo', categories: ['CBD', 'Wangjing'],
      series: [{ name: 'Net effective rent', values: [240, 260] }] };
    write.mockResolvedValueOnce({ patches: [{ op: 'transform_slide_kind', slideId: 'first', kind: 'chart-insight', variant: 'wide-chart',
      content: { chart, insights: [{ heading: 'Office shortlist', body: 'Review the quarterly figures' }] } }] });
    const result = await POST(new Request('https://example.test/refine', { method: 'POST', body: JSON.stringify({
      deck: signed, activeSlideId: 'first', instruction: 'Turn this slide into a bar chart',
    }) }));
    expect(getMarketTrends).toHaveBeenCalledWith(['CBD', 'Wangjing'], '2026-Q2');
    expect(await result.json()).toMatchObject({ deck: { slides: [{ kind: 'chart-insight', chart }], sourceReceipt: signed.sourceReceipt } });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('逐阶段流式推送整套改稿，验证权限后才交付预览', async () => {
  coordinate.mockResolvedValue({ audienceFocus: '便于管理层决策', terminology: ['验收'], pages: [{ index: 0, role: '交付核验' }] });
  write.mockResolvedValue({ 's0.title': '先明确验收进度' });
  const response = await POST(streamRequest(payload()));
  expect(response.headers.get('Content-Type')).toMatch(/^text\/event-stream/);
  expect(events(await response.text())).toEqual([
    { type: 'stage', stage: 'coordinator' }, { type: 'stage', stage: 'editing' },
    { type: 'progress', completed: 1, total: 1 }, { type: 'stage', stage: 'validation' },
    expect.objectContaining({ type: 'done', result: expect.objectContaining({ deck: expect.objectContaining({
      slides: [expect.objectContaining({ title: '先明确验收进度' })],
    }) }) }),
  ]);
  expect(checkPitchAuthority.mock.invocationCallOrder[0]).toBeGreaterThan(write.mock.invocationCallOrder[0]);
});

it('取消 SSE reader 时中止本轮模型写作', async () => {
  const response = await POST(streamRequest(payload([page()], '改管理层口吻')));
  let resolveStarted!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>(resolve => { resolveStarted = resolve; });
  write.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise(() => resolveStarted(signal)));
  const reader = response.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('editing');
  const signal = await started;
  await reader.cancel();
  await vi.waitFor(() => expect(signal.aborted).toBe(true));
  expect(checkPitchAuthority).not.toHaveBeenCalled();
});

it.each(['ok', 'denied', 'changed'] as const)('新增楼宇空置率证据时处理 %s 结果', async status => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-pitch-signing-key');
  const building = '测试中心';
  const request = { tool: 'search_buildings', query: building, limit: 4, metrics: ['vacancyRate'] };
  const reference = { request, version: 'b'.repeat(64), permissionRevision: status === 'changed' ? 'c'.repeat(64) : permissionRevision,
    signature: 'd'.repeat(64) };
  const facts = [{ id: 'fixture-vacancy', label: '空置率', value: '17.5%', source: '高力国际正式季度数据', subject: building,
    period: '2026-Q3', modelAllowed: true }];
  try {
    readEvidence.mockResolvedValueOnce(status === 'denied' ? { status, facts: [] } : { status: 'ok', reference, facts, buildings: [{ name: building }] });
    const body = payload([page()], `补充${building}的最新空置率`);
    const response = await POST(streamRequest({ ...body, deck: { ...body.deck, scenario: 'site-selection' } }));
    const final = events(await response.text()).at(-1);
    expect(readEvidence).toHaveBeenCalledWith(expect.objectContaining(request));
    if (status === 'changed') expect(final).toMatchObject({ type: 'error', status: 409, code: 'PITCH_SOURCE_CHANGED' });
    else if (status === 'denied') expect(final).toMatchObject({ type: 'done', result: { rejected: true, deck: { slides: [page()] } } });
    else {
      expect(final.result.deck.slides[1]).toMatchObject({ id: 'pitch-evidence-refine-bbbbbbbbbbbb', sections: [{
        heading: building, body: '2026-Q3 · 空置率 17.5%',
      }] });
      expect(readPitchSourceReceipt(final.result.deck, 'fixture-actor')?.retrievedEvidence).toEqual([reference]);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(['verified', 'historical', 'tampered-deck', 'hallucinated', 'unauthorized', 'revoked', 'unsigned'] as const)(
  '只用授权且与当前页匹配的楼宇数据写讲稿：%s', async outcome => {
    vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-pitch-signing-key');
    try {
      const building = '仁和中心';
      const id = '90d930bd-2f81-415e-b4b2-72e4e27274a2';
      const area = outcome === 'tampered-deck' ? 29000 : 20000;
      const deck = pitchDeckSchema.parse({ title: '候选对比', scenario: 'site-selection', slides: [{ id: 'first',
        kind: 'comparison', variant: 'matrix-table', title: '核对交付安排', subtitle: '联系人 private@example.com',
        speakerNotes: outcome === 'tampered-deck' ? `${building} 2026-Q3 季度总面积为 29000 ㎡。` : undefined,
        columns: [{ key: 'area', label: '季度总面积（㎡）' }, { key: 'quarter', label: '数据季度' }],
        options: [{ name: building, values: { area, quarter: '2026-Q3' } }],
      }] });
      const signed = outcome === 'unsigned' ? deck : issuePitchSourceReceipt(deck, { slides: [] } as unknown as PitchOutlinePlan,
        { buildingIds: [id], topics: [] }, 'fixture-actor');
      searchBuildings.mockImplementation(async (query: { period?: string }) => outcome === 'unauthorized' ? [] : [
        outcome === 'historical' && !query.period ? { id, name: building, totalArea: 30000, quarterLabel: '2026-Q4' }
          : { id, name: building, totalArea: 20000, quarterLabel: '2026-Q3' },
      ]);
      if (outcome === 'revoked') checkPitchAuthority.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('QUERY_DENIED'));
      const sentence = `${building} 2026-Q3 季度总面积为 ${outcome === 'hallucinated' ? 99999 : area} ㎡。`;
      write.mockResolvedValue({ speakerNotes: sentence });
      const response = await POST(streamRequest({ deck: signed, activeSlideId: 'first', instruction: '写这页的口播讲稿' }));
      const final = events(await response.text()).at(-1);
      if (outcome === 'unauthorized' || outcome === 'revoked') {
        expect(final.type).toBe('error');
        expect(write).not.toHaveBeenCalled();
      } else if (outcome === 'verified' || outcome === 'historical') {
        expect(checkPitchAuthority.mock.invocationCallOrder[1]).toBeLessThan(write.mock.invocationCallOrder[0]);
        expect(write.mock.calls[0][0]).toMatchObject({ noteFacts: [expect.objectContaining({ subject: building, period: '2026-Q3',
          label: '季度总面积', value: '20000 ㎡', source: 'building' })] });
        expect(final).toMatchObject({ type: 'done', result: { deck: { slides: [expect.objectContaining({ speakerNotes: sentence })] } } });
        if (outcome === 'historical') expect(searchBuildings).toHaveBeenCalledWith({ buildingIds: [id], limit: 1, period: '2026-Q3' });
      } else {
        expect(final).toMatchObject({ type: 'done', result: { rejected: true } });
        if (outcome !== 'hallucinated') {
          expect(write.mock.calls[0][0].noteFacts).toBeUndefined();
          expect(write.mock.calls[0][0].slots[0].text).toBe('');
        }
      }
      expect(JSON.stringify(write.mock.calls)).not.toContain('private@example.com');
      if (outcome === 'unsigned') expect(searchBuildings).not.toHaveBeenCalled();
      else expect(searchBuildings).toHaveBeenCalledWith({ buildingIds: [id], limit: 1 });
    } finally {
      vi.unstubAllEnvs();
    }
  },
);
