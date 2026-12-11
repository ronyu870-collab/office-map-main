// @vitest-environment node
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixture, requestFor } from '@/src/features/colliers-ai/server/testFixture';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { selectPitchVisualInspectionSlides, renderPitchVisualInspectionSvg, buildPitchVisualInspectionMosaic } from '@/src/lib/pitch-v2/visual-inspection-render';
import { pitchVisualInspectionFindings } from '@/src/lib/pitch-v2/visual-inspection';
import { pitchVisualInspectionResultSchema } from '@/src/lib/pitch-v2/visual-inspection-contract';
import { hasPitchVisualRegression } from '@/src/lib/pitch-v2/visual-audit';
import { pitchDeckSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';
import { POST } from './route';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: create }));

const url = '/api/intelligence/pitch/v2/visual-inspect';
const source = createSampleSiteSelectionDeck();
const deck = pitchDeckSchema.parse({ ...source, slides: [
  { ...source.slides[0], id: 'cover', variant: 'colliers-horizon', image: undefined },
  { ...source.slides[1], id: 'summary' },
  { id: 'chart', kind: 'chart-insight', variant: 'dual-split', title: 'Confidential Client TREND',
    chart: { type: 'bar', unit: 'Confidential pricing', categories: ['Unreleased site A', 'Unreleased site B'],
      series: [{ name: 'Owner confidential rent', values: [71245, 53132] }] },
    insights: [{ heading: 'Private context', body: 'contact-private@example.invalid' }] },
  { id: 'comparison', kind: 'comparison', variant: 'cards-2-3', title: '四个项目的交付条款',
    columns: ['面积', '租金', '交付'].map(label => ({ key: label, label })),
    options: ['东楼', '西楼', '北楼', '南楼'].map(name => ({ name, values: { 面积: '1200 ㎡', 租金: '20 万元', 交付: '下月' } })) },
  { id: 'density', kind: 'freeform', variant: 'open-story', title: '额外页面', sections: [{ heading: '正文', body: '内容' }] },
] });

let db: ReturnType<typeof fixture>;
const fetchProvider = vi.fn<typeof fetch>();

beforeEach(() => {
  db = fixture();
  create.mockReset().mockReturnValue(db.client);
  fetchProvider.mockReset().mockRejectedValue(new Error('UNMOCKED_PROVIDER_REQUEST'));
  vi.stubGlobal('fetch', fetchProvider);
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-service');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'test-audit');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', 'c'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'd'.repeat(64));
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-provider-token');
  vi.stubEnv('DEEPSEEK_API_BASE_URL', undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-flash');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_QUICK', undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_PROFESSIONAL', undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', undefined);
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'false');
  vi.stubEnv('AI_OPENAI_ENABLED', 'false');
  vi.stubEnv('AI_AGENT_MAX_TOKENS', '60000');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const send = (deck: PitchDeck) => POST(requestFor(url, { deck }));
const result = async (deck: PitchDeck) => pitchVisualInspectionResultSchema.parse(await (await send(deck)).json());

it('按封面、摘要、图表和对比取样，合成真实 2×2 PNG', async () => {
  const samples = selectPitchVisualInspectionSlides(deck);
  expect(samples.map(({ slide }) => slide.id)).toEqual(['cover', 'summary', 'chart', 'comparison']);
  const svg = await renderPitchVisualInspectionSvg(deck, samples[0]);
  expect(svg.svg).toContain('data:image/jpeg;base64,');
  expect(svg.maskedPhoto).toBe(false);
  const { image } = await buildPitchVisualInspectionMosaic(deck, samples);
  expect(await sharp(image).metadata()).toMatchObject({ format: 'png', width: 1584, height: 968 });
  const imageRegions = [{ left: 16, top: 44 }, { left: 800, top: 44 }, { left: 16, top: 520 }, { left: 800, top: 520 }];
  for (const region of imageRegions) {
    const thumbnail = await sharp(image).extract({ ...region, width: 768, height: 432 }).png().toBuffer();
    expect((await sharp(thumbnail).stats()).entropy).toBeGreaterThan(.1);
  }
});

it('受限原件和锁页不取样，脱敏渲染不会读取图像地址或发出业务原文与数值', async () => {
  const limited = pitchDeckSchema.parse({ ...deck, restrictedSource: true, slides: deck.slides.map((slide, i) => i === 0
    ? { ...slide, image: { src: 'https://private.test/customer-document.jpg', alt: 'Private Customer Name' } }
    : i === 1 ? { ...slide, sourcePageIds: ['protected-document'] } : i === 3 ? { ...slide, locked: true } : slide) });
  const samples = selectPitchVisualInspectionSlides(limited);
  expect(samples.map(({ slide }) => slide.id)).toEqual(['cover', 'chart', 'density']);
  const cover = await renderPitchVisualInspectionSvg(limited, samples[0]);
  expect(cover.maskedPhoto).toBe(true);
  expect(cover.svg).not.toMatch(/private\.test|Private Customer Name/);
  const chart = await renderPitchVisualInspectionSvg(limited, samples[1]);
  expect(chart.svg).not.toMatch(/Confidential|Unreleased site|71245|53132|contact-private/);
  const next = pitchDeckSchema.parse({ ...limited, slides: limited.slides.map(slide => slide.kind === 'chart-insight'
    ? { ...slide, chart: { ...slide.chart, series: [{ ...slide.chart.series[0], values: [2000000, -3000000] }] } } : slide) });
  expect((await renderPitchVisualInspectionSvg(next, selectPitchVisualInspectionSlides(next)[1])).svg).toBe(chart.svg);
  expect(fetchProvider).not.toHaveBeenCalled();
});

it('preserves the color crop for catalog art and masks even same-bucket images missing from the manifest', async () => {
  const asset = mediaSnapshot.find(asset => asset.category === 'cover-hero')!;
  const width = 160, height = 24;
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) pixels[3 * i + (i % width < width / 2 ? 0 : 2)] = 255;
  const fixture = await sharp(pixels, { raw: { width, height, channels: 3 } }).webp({ lossless: true }).toBuffer();
  fetchProvider.mockResolvedValueOnce(new Response(new Uint8Array(fixture), { headers: { 'content-type': 'image/webp' } }));
  const withCover = (src: string) => pitchDeckSchema.parse({ ...deck, slides: [{
    ...deck.slides[0], variant: 'full-bleed-hero', image: { src, alt: 'Reference', focalX: 100, fallbackSrc: '/photos/private.webp' },
  }] });
  const publicDeck = withCover(asset.publicUrl);
  const visible = await renderPitchVisualInspectionSvg(publicDeck, selectPitchVisualInspectionSlides(publicDeck)[0]);
  expect(visible.maskedPhoto).toBe(false);
  const jpeg = visible.svg.match(/data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/)?.[1];
  expect(jpeg).toBeDefined();
  const { data } = await sharp(Buffer.from(jpeg!, 'base64')).extract({ left: 20, top: 20, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  expect(data[2]).toBeGreaterThan(data[0] + 30);
  const unlisted = withCover(asset.publicUrl.replace(/[^/]+$/, 'unlisted-building.webp'));
  const hidden = await renderPitchVisualInspectionSvg(unlisted, selectPitchVisualInspectionSlides(unlisted)[0]);
  expect(hidden.maskedPhoto).toBe(true);
  expect(hidden.svg).not.toMatch(/data:image\/jpeg|unlisted-building|private.webp/);
  expect(fetchProvider).toHaveBeenCalledTimes(1);
  expect(fetchProvider).toHaveBeenCalledWith(asset.publicUrl, expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
});

it('只为实际样页提供已校验的建议，移除重复发现并保持比较数据', () => {
  const findings = pitchVisualInspectionFindings(deck, selectPitchVisualInspectionSlides(deck), new Set([1]), { findings: [
    { tile: 1, kind: 'low-contrast' }, { tile: 4, kind: 'text-wall' }, { tile: 4, kind: 'text-wall' }, { tile: 4, kind: 'overlap' },
  ] });
  expect(findings.map(({ slideId, kind }) => ({ slideId, kind }))).toEqual([
    { slideId: 'comparison', kind: 'text-wall' }, { slideId: 'comparison', kind: 'overlap' },
  ]);
  const replacement = findings[0].patch?.slides;
  expect(replacement).toEqual([{ ...deck.slides[3], variant: 'matrix-table' }]);
  const next = { ...deck, slides: [...deck.slides.slice(0, 3), ...replacement!, deck.slides[4]] };
  expect(pitchDeckSchema.safeParse(next).success).toBe(true);
  expect(hasPitchVisualRegression(deck, next)).toBe(false);
  expect(findings[1].patch).toBeUndefined();
});

it('未登录不读请求体，私密和拒绝送模标记不进入模型路由', async () => {
  const anonymous = requestFor(url, { deck }, { signed: false });
  expect((await POST(anonymous)).status).toBe(401);
  expect(anonymous.bodyUsed).toBe(false);
  expect(await result({ ...deck, privateBrief: true })).toMatchObject({ status: 'withheld' });
  expect(await result({ ...deck, modelWithheld: true })).toMatchObject({ status: 'withheld' });
  expect(await result({ ...deck, slides: deck.slides.map(slide => ({ ...slide, locked: true })) })).toMatchObject({ status: 'no-eligible-slides' });
  expect(db.calls.some(call => call.name === 'ai_control_runtime')).toBe(false);
  expect(fetchProvider).not.toHaveBeenCalled();
});

it('未配置视觉能力时明确降级，未产生预扣或模型调用', async () => {
  const response = await send(deck);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ status: 'unavailable', reason: 'not-configured', inspectedSlideIds: [], findings: [] });
  expect(db.calls.some(call => call.name === 'ai_control_runtime')).toBe(true);
  expect(db.calls.some(call => call.name === 'pitch_model_budget')).toBe(false);
  expect(fetchProvider).not.toHaveBeenCalled();
});

function completion(content: string) {
  return Response.json({ id: 'fixture-response', object: 'chat.completion', created: 1, model: 'deepseek-flash',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 521, completion_tokens: 24, total_tokens: 545 } });
}

function numericalDecks(perturbed: boolean): PitchDeck[] {
  const title = perturbed ? '商业复核（− 9.87e+6）' : '商业复核(0)';
  const score = perturbed ? 0 : 85;
  const amount = perturbed ? '($9,876,543.21)' : '０';
  const matrix = {
    kind: 'decision-matrix', variant: 'weighted-bars', title, conclusion: '先评估交付',
    matrix: {
      dimensions: [
        { label: '成本', weight: perturbed ? 99 : 1 }, { label: '交付', weight: perturbed ? 1 : 99 },
      ],
      options: [{ name: '方案甲', scores: [score, 100 - score] }, { name: '方案乙', scores: [100 - score, score] }],
    },
  };
  return [
    pitchDeckSchema.parse({ ...deck, title, slides: [
      { id: 'scores', kind: 'comparison', variant: 'score-cards', title,
        columns: [{ key: 'cost', label: '成本', numeric: true }, { key: 'id', label: '附项', numeric: true }],
        options: [
          { name: '方案甲', values: { cost: amount, id: perturbed ? '九十九分' : '0.5 pts' }, score, recommended: perturbed },
          { name: '方案乙', values: { cost: perturbed ? -1e8 : 0 }, score: 100 - score, recommended: !perturbed },
        ] },
      { ...matrix, id: 'weighted' },
      { id: 'cost-bridge', kind: 'cost-waterfall', variant: 'bridge', title, unit: '元',
        start: { label: '初始', value: perturbed ? 1e12 : 0 },
        adjustments: [{ label: '补贴', value: perturbed ? -7e8 : 0 }, { label: '配置', value: perturbed ? 1e5 : -4 }],
        endLabel: '期末', budget: perturbed ? 999997 : 0, actions: [{ heading: '核算', body: '复核口径' }] },
      { id: 'positions', kind: 'positioning-matrix', variant: 'quadrants', title,
        axes: { xLow: '低租金', xHigh: '高租金', yLow: '低配套', yHigh: '高配套' },
        preferred: perturbed ? 'lower-left' : 'upper-right',
        points: [{ name: '方案甲', x: score, y: 100 - score }, { name: '方案乙', x: 100 - score, y: score }],
        insights: [{ heading: '比较', body: '复核筛选条件' }] },
    ] }),
    pitchDeckSchema.parse({ ...deck, title, generation: { engineMode: 'ai', pageSources: { 'weighted-ai': 'ai' } }, slides: [
      { ...matrix, id: 'weighted-ai' },
      { ...source.slides[1], id: 'summary', title,
        metrics: [{ label: '交付', value: perturbed ? '九十九分' : '一分' },
          { label: '签订', value: amount, delta: perturbed ? '下降五成' : '无变动' }],
        target: { label: '目标分值', value: perturbed ? '九十九分' : '0.5 pts' },
        bars: [{ name: '项目甲', primary: perturbed ? 70000 : 0, totalLabel: amount, muted: perturbed },
          { name: '项目乙', primary: 0, secondary: perturbed ? 5e7 : 0, totalLabel: amount, muted: !perturbed }] },
      { id: 'chart-kpis', kind: 'chart-insight', variant: 'kpi-band-chart', title,
        chart: { type: 'bar', unit: '元', categories: ['本期', '目标'], focusIndex: perturbed ? 1 : 0,
          series: [{ name: '成交', values: perturbed ? [3000, -9.6e7] : [0, 0] }] },
        insights: [{ heading: '预算', body: perturbed ? '核对负九百六十万元' : '核对零元' }] },
      { id: 'funnel', kind: 'funnel-stages', variant: 'stage-taper', title,
        diagram: { nodes: [{ heading: '申请', body: '确认来源' }, { heading: '通过', body: '验证结果' }],
          focusIndex: perturbed ? 1 : 0, measure: { label: '转化', unit: '项', values: perturbed ? [9e8, 0] : [34, 33] } } },
    ] }),
    pitchDeckSchema.parse({ ...deck, title, slides: [
      { id: 'explicit-kpi', kind: 'chart-insight', variant: 'kpi-band-chart', title,
        chart: { type: 'bar', unit: '元', categories: ['本期', '目标'], series: [{ name: '成交', values: [0, 10] }] },
        metrics: [{ label: '交付', value: perturbed ? '九十九分' : '0.5 pts' }],
        insights: [{ heading: '预算', body: '复核交付口径' }] },
    ] }),
  ];
}

it('分值、权重、金额、坐标、漏斗比例和数值文案变化时，发给模型的 PNG 字节相同', async () => {
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'true');
  const received: string[] = [];
  fetchProvider.mockImplementation(async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    const parts = body.messages.find((message: { role: string }) => message.role === 'user').content;
    expect(parts).toHaveLength(1);
    received.push(parts[0].image_url.url);
    return completion('{"findings":[]}');
  });
  const baseline = numericalDecks(false);
  const perturbed = numericalDecks(true);
  for (const [i, first] of baseline.entries()) {
    expect(await result(first)).toMatchObject({ status: 'reviewed',
      inspectedSlideIds: expect.arrayContaining(first.slides.map(slide => slide.id)) });
    expect(await result(perturbed[i])).toMatchObject({ status: 'reviewed',
      inspectedSlideIds: expect.arrayContaining(first.slides.map(slide => slide.id)) });
    const [before, after] = received.splice(0, 2).map(png => Buffer.from(png.replace(/^data:image\/png;base64,/, ''), 'base64'));
    expect(await sharp(before).metadata()).toMatchObject({ format: 'png', width: 1584, height: 968 });
    expect(before.equals(after)).toBe(true);
  }
});

it('写审计并预扣后只发送一张 PNG，结算实际用量并返回可执行补丁', async () => {
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'true');
  fetchProvider.mockImplementation(async (_url, options) => {
    const reservation = db.calls.find(call => call.name === 'pitch_model_budget' && call.args.p_action === 'reserve');
    expect(reservation?.args.p_input).toMatchObject({ attempt: 1, permissionRevision: 'a'.repeat(64), reserveUsd: expect.any(Number) });
    expect(db.calls.some(call => call.args.p_kind === 'running')).toBe(true);
    const body = JSON.parse(String(options?.body));
    expect(JSON.stringify(body)).not.toContain('Unreleased site');
    const parts = body.messages.find((message: { role: string }) => message.role === 'user').content;
    expect(parts).toHaveLength(1);
    const photo = Buffer.from(parts[0].image_url.url.replace(/^data:image\/png;base64,/, ''), 'base64');
    expect(await sharp(photo).metadata()).toMatchObject({ format: 'png', width: 1584, height: 968 });
    return completion('{"findings":[{"tile":4,"kind":"text-wall"}]}');
  });
  expect(await result(deck)).toMatchObject({ status: 'reviewed', inspectedSlideIds: ['cover', 'summary', 'chart', 'comparison'],
    findings: [{ slideId: 'comparison', kind: 'text-wall', patch: { slides: [{ variant: 'matrix-table' }] } }] });
  expect(fetchProvider).toHaveBeenCalledOnce();
  expect(db.calls.filter(call => call.name === 'pitch_model_budget').map(call => call.args.p_action)).toEqual(['reserve', 'settle']);
  expect(db.calls.find(call => call.args.p_action === 'settle')?.args.p_input).toMatchObject({ usageStatus: 'provider_reported' });
  expect(db.calls.some(call => call.args.p_kind === 'succeeded')).toBe(true);
});

it('即使模型返回越界补丁字段也结算并写失败审计', async () => {
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'true');
  fetchProvider.mockImplementation(async () => completion('{"findings":[{"tile":1,"kind":"overlap","fields":{"title":"bad"}}]}'));
  expect(await result(deck)).toMatchObject({ status: 'failed', findings: [] });
  expect(db.calls.some(call => call.args.p_action === 'settle')).toBe(true);
  expect(db.calls.some(call => call.args.p_kind === 'failed')).toBe(true);
});

it('预扣拒绝时不会把拼图交给视觉模型', async () => {
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'true');
  db.settings.pitchExternalAi = false;
  expect(await result(deck)).toMatchObject({ status: 'failed', findings: [] });
  expect(db.calls.filter(call => call.name === 'pitch_model_budget').map(call => call.args.p_action)).toEqual(['reserve']);
  expect(fetchProvider).not.toHaveBeenCalled();
});

it('视觉查询在途撤权时仍结算，响应不交付审阅结果', async () => {
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'true');
  fetchProvider.mockImplementation(async () => {
    db.settings.export = false;
    return completion('{"findings":[{"tile":4,"kind":"text-wall"}]}');
  });
  const response = await send(deck);
  expect(response.status).toBe(403);
  expect(await response.json()).not.toHaveProperty('findings');
  expect(db.calls.some(call => call.args.p_action === 'settle')).toBe(true);
  expect(db.calls.some(call => call.args.p_kind === 'failed')).toBe(true);
});
