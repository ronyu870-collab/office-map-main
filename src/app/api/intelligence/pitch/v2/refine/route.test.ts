// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { issuePitchSourceReceipt, readPitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { layoutPitchPage } from '@/src/lib/pitch-v2/themes';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import type { PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';

const traceRpc = vi.fn(() => ({ abortSignal: async () => ({ error: null }) }));
vi.mock('server-only', () => ({}));

const { write, coordinate, selectEvidence, getMarketTrends, readEvidence, checkPitchAuthority, searchBuildings, readBuildingPhotos, loadMediaCatalog } = vi.hoisted(() => ({
  write: vi.fn(), coordinate: vi.fn(), selectEvidence: vi.fn(), getMarketTrends: vi.fn(), readEvidence: vi.fn(),
  checkPitchAuthority: vi.fn(), searchBuildings: vi.fn(), readBuildingPhotos: vi.fn(), loadMediaCatalog: vi.fn(),
}));
const permissionRevision = 'a'.repeat(64);
vi.mock('@/src/lib/media-library/catalog', async original => ({ ...await original<typeof import('@/src/lib/media-library/catalog')>(), loadMediaCatalog }));
vi.mock('@/src/lib/pitch-v2/server-data', () => ({ checkPitchAuthority }));
vi.mock('@/src/lib/pitch-v2/http', () => ({
  pitchJson: (value: unknown, status = 200) => Response.json(value, { status }),
  pitchRefineWriting: () => write,
  pitchRefineCoordinating: () => coordinate,
  pitchRefineEvidenceSelection: () => selectEvidence,
  pitchVisualWriting: () => ({}),
  pitchFailure: (error: Error) => Response.json({ error: '资料已变化', code: error.message }, { status: 409 }),
  withPitchRequest: (handler: (context: unknown) => Promise<Response>) => (request: Request) => handler({
    request, client: { rpc: traceRpc }, actor: { actorId: 'fixture-actor' }, authority: { permissionRevision },
    ports: () => ({ getMarketTrends, readEvidence, searchBuildings, readBuildingPhotos }),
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

it('只修改选中的文案块，私密稿件仅送这一槽位', async () => {
  const first = { ...page(), title: '先明确对外交付与验收安排', speakerNotes: '未披露的谈判底线',
    points: [{ heading: '验收', body: '完成交付后再复核验收范围' }, { heading: '内部限制', body: '仅供内部核对的底线' }] };
  const deck = pitchDeckSchema.parse({ ...payload([first, page('second')]).deck, privateBrief: true, scenario: 'executive-report' });
  write.mockResolvedValue({ 'points.0.body': '交付后复核验收范围' });
  const response = await POST(new Request('https://example.test/refine', { method: 'POST', body: JSON.stringify({
    ...payload(), deck, block: { path: 'points.0.body', action: 'concise' }, scope: 'slide', instruction: '精简一句',
  }) }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ mode: 'ai', affectedSlideIds: ['first'], deck: { slides: [
    { ...first, points: [{ ...first.points[0], body: '交付后复核验收范围' }, first.points[1]] }, deck.slides[1],
  ] } });
  expect(write).toHaveBeenCalledOnce();
  expect(traceRpc).toHaveBeenCalledWith('record_ai_trace_v1', { p_run: expect.objectContaining({
    request_kind: 'ppt_refine', status: 'ok', slide_count: 1, failed_slide_count: 0,
  }) });
  expect(write.mock.calls[0][0].slots).toEqual([expect.objectContaining({ path: 'points.0.body' })]);
  expect(JSON.stringify(write.mock.calls)).not.toMatch(/未披露|仅供内部核对/);
});

it.each([{ locked: true }, { modelWithheld: true }, { path: 'speakerNotes' }])('锁定、禁用模型及非白名单字段均不送模 %j', async flags => {
  const first = { ...page(), ...(flags.locked && { locked: true }), speakerNotes: '谈判底线' };
  const deck = { ...payload([first]).deck, modelWithheld: flags.modelWithheld };
  const response = await POST(new Request('https://example.test/refine', { method: 'POST', body: JSON.stringify({
    ...payload(), deck, instruction: '精简一句', block: { path: flags.path ?? 'points.0.body', action: 'concise' },
  }) }));
  expect(await response.json()).toMatchObject({ rejected: true, deck: { slides: [first] } });
  expect(write).not.toHaveBeenCalled();
});

it('更换图形保留完整原始系列，拒绝编辑数据路径', async () => {
  const chart = { type: 'bar', unit: '%', categories: ['2025', '2026'], series: [{ name: '验收率', values: [75, 91.25] }] };
  const first = { id: 'first', kind: 'chart-insight', variant: 'wide-chart', title: '验收率稳步提升', chart,
    insights: [{ heading: '经营进展', body: '复核结果后锁定下期目标' }] };
  const body = { ...payload(), deck: { ...payload().deck, slides: [first] }, instruction: '换一种呈现版式' };
  const post = (path: string) => POST(new Request('https://example.test/refine', { method: 'POST', body: JSON.stringify({
    ...body, block: { path, action: 'relayout' },
  }) }));
  const result = await (await post('chart')).json();
  expect(result.deck.slides[0].chart).toMatchObject({ ...chart, type: 'line' });
  expect(await (await post('chart.series.0.values.0')).json()).toMatchObject({ rejected: true, deck: { slides: [first] } });
  expect(write).not.toHaveBeenCalled();
});

it('换版式保留已展示的独立图表指标，允许同页调整图形', async () => {
  const first = { id: 'first', kind: 'chart-insight', variant: 'kpi-band-chart', title: '本季交付验收结果',
    chart: { type: 'bar', unit: '%', categories: ['2025', '2026'], series: [{ name: '验收率', values: [75, 91.25] }] },
    metrics: [{ label: '项目总数', value: '37 家' }], insights: [{ heading: '范围', body: '仅统计已验收项目' }] };
  const body = { ...payload(), deck: { ...payload().deck, slides: [first] }, instruction: '换一种呈现版式' };
  const post = (block?: { path: string; action: 'relayout' }) => POST(new Request('https://example.test/refine', {
    method: 'POST', body: JSON.stringify({ ...body, block }),
  }));
  for (const block of [{ path: 'variant', action: 'relayout' } as const, undefined]) {
    const response = await post(block);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ rejected: true, deck: { slides: [first] } });
  }
  const result = await (await post({ path: 'chart', action: 'relayout' })).json();
  expect(result.deck.slides[0]).toMatchObject({ ...first, chart: { ...first.chart, type: 'line' } });
  const visible = layoutPitchPage(result.deck, result.deck.slides[0], 0).marks.flatMap(mark => mark.kind === 'text' ? [mark.text] : []);
  expect(visible).toEqual(expect.arrayContaining(['项目总数', '37 家']));
  expect(write).not.toHaveBeenCalled();
});

it('替换原稿未保存 image 字段的项目默认配图，并保留其他页', async () => {
  const first = { id: 'first', kind: 'project-highlights', variant: 'spec-cards', title: '分区调度服务来访团队',
    projectName: '云廊中心', positioning: '办公总部',
    specs: [{ label: '面积', value: '500 ㎡' }, { label: '楼层', value: '12 层' }, { label: '朝向', value: '朝南' }],
    highlights: [{ heading: '办公', body: '集中办公区' }, { heading: '接待', body: '设置前台空间' }, { heading: '会议', body: '预留独立空间' }] };
  const deck = pitchDeckSchema.parse({ ...payload().deck, slides: [first, page('second')] });
  const post = (draft = deck) => POST(new Request('https://example.test/refine', { method: 'POST', body: JSON.stringify({
    ...payload(), deck: draft, instruction: '更换项目配图', block: { path: 'image', action: 'replace-image' },
  }) }));
  expect(deck.slides[0]).not.toHaveProperty('image');
  expect(layoutPitchPage(deck, deck.slides[0], 0).marks).not.toContainEqual(expect.objectContaining({
    kind: 'image', media: expect.objectContaining({ src: '/brand/colliers/arch-curved-sky.jpg' }),
  }));
  searchBuildings.mockResolvedValue([{ id: 'approved', name: '云廊中心' }, { id: 'unrelated', name: '云廊二期' }]);
  const approved = { src: '/photos/approved.webp', alt: '项目实景' };
  readBuildingPhotos.mockResolvedValue([{ buildingId: 'unrelated', dataUrl: '/photos/unrelated.webp', caption: '其他项目' },
    { buildingId: 'approved', dataUrl: approved.src, caption: approved.alt }]);
  loadMediaCatalog.mockResolvedValue(mediaSnapshot);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://pitchrefine.supabase.co');
  try {
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ affectedSlideIds: ['first'], deck: { slides: [{ ...first, image: approved }, deck.slides[1]] } });
    expect(searchBuildings).toHaveBeenCalledWith({ keyword: '云廊中心', limit: expect.any(Number) });
    expect(readBuildingPhotos).toHaveBeenCalledWith(['approved']);
    expect(checkPitchAuthority).toHaveBeenCalledOnce();

    readBuildingPhotos.mockResolvedValue([]);
    expect(await (await post()).json()).toMatchObject({ rejected: true, deck: { slides: [first, deck.slides[1]] } });
    expect(loadMediaCatalog).toHaveBeenCalledTimes(2);

    expect(await (await post({ ...deck, slides: [{ ...deck.slides[0], locked: true }, deck.slides[1]] })).json()).toMatchObject({ rejected: true });
    expect(await (await post({ ...deck, slides: [deck.slides[1], { ...deck.slides[1], id: 'first' }] })).json()).toMatchObject({ rejected: true });
    expect(loadMediaCatalog).toHaveBeenCalledTimes(2);
    expect(write).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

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

it('整套精修仅统计失败批次中的可编辑页，区分未开始、已完成及锁页', async () => {
  const slides = Array.from({ length: 16 }, (_, i) => ({ ...page(i ? 'p' + i : 'first'), ...(i === 1 && { locked: true }) }));
  coordinate.mockImplementation(({ pages }) => ({ audienceFocus: '管理层', terminology: [],
    pages: pages.filter((p: { protected: boolean }) => !p.protected).map(({ index }: { index: number }) => ({ index, role: '交付' })) }));
  write.mockImplementation(async ({ pageIds, onFailure, slots }) => {
    if (pageIds.includes('first')) { onFailure('json_parse'); return null; }
    await new Promise(resolve => setTimeout(resolve, 15));
    return { [slots[0].path]: '确认交付进展' };
  });
  const result = await POST(new Request('https://example.test/refine', { method: 'POST', body: JSON.stringify({
    ...payload(slides), scope: 'deck',
  }) }));
  expect(await result.json()).toMatchObject({ rejected: true, deck: { slides } });
  expect(write).toHaveBeenCalledTimes(3);
  expect(traceRpc).toHaveBeenCalledWith('record_ai_trace_v1', { p_run: expect.objectContaining({
    request_kind: 'ppt_refine', status: 'failed', failed_slide_count: 3, retry_count: 0,
    retry_reasons: [
      ...[0, 2, 3].map(i => ({ event: 'failed', page_id: 'page' + (i + 1), page_number: i + 1, reason: 'json_parse' })),
      ...[12, 13, 14, 15].map(i => ({ event: 'not_executed', page_id: 'page' + (i + 1), page_number: i + 1, reason: 'batch_stopped' })),
    ],
  }) });
});
