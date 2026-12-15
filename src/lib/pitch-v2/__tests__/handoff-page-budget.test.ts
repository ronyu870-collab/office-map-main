// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { POST as download } from '@/src/app/api/intelligence/pitch/v2/download/route';
import type { ResultChart } from '@/src/lib/intelligence/query/charts';
import { generateDeckFromOutline } from '../generator';
import { planPitchOutline, type PitchGeneratedSources } from '../planner';
import { projectPitchTurn } from '../server-handoff';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { issuePitchSourceReceipt, readPitchSourceReceipt } from '../server-source-receipt';
import { assertHandoffReplay } from '../source-replay';
import { leadPitchSentences, pitchOpeningSummary } from '../sentence-copy';
import { pitchBoundedCopy } from '../structured-page';
import { auditPitchDeck } from '../visual-audit';

vi.mock('server-only', () => ({}));
const downloadContext = vi.hoisted(() => ({ actorId: 'fixture-handoff-owner', ports: vi.fn() }));
vi.mock('../http', async original => {
  const actual = await original<typeof import('../http')>();
  return {
    ...actual,
    withPitchRequest: (handler: (context: unknown, summarize: () => void) => Promise<Response>) => async (request: Request) => {
      try {
        return await handler({ request, client: {}, actor: { actorId: downloadContext.actorId },
          authority: { permissionRevision: 'fixture' }, ports: downloadContext.ports }, () => {});
      } catch (error) {
        return actual.pitchFailure(error);
      }
    },
  };
});
vi.mock('@/src/lib/pdf/wysiwygPdf', async original => {
  const actual = await original<typeof import('@/src/lib/pdf/wysiwygPdf')>();
  // Keep the real local PDF renderer while making the unit test independent of a browser installation.
  const unavailable = async () => { throw Error('CHROME_NOT_INSTALLED'); };
  return { ...actual, findChrome: unavailable, wysiwygPdf: unavailable };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type AiRead = Parameters<typeof projectPitchTurn>[0][number];
type Column = AiRead['result']['table']['columns'][number];
const summary = '建议先看北京银泰中心。按 1,200 ㎡、36 个月模拟报价，预计少花 99,687.60 元。';
const answer = `${summary}\n\n2026 年第二季度，北京 CBD 有两栋符合筛选条件。国贸三期季度净有效租金 265 元/㎡/月。`;
const buildings: PitchBuilding[] = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', name: '国贸三期', submarket: 'CBD', grade: 'A',
    effectiveRent: 265, vacancyRate: .08, totalArea: 90_000, vacantArea: 7_200, quarterLabel: '2026-Q2' },
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000009', name: '北京银泰中心', submarket: 'CBD', grade: 'A',
    effectiveRent: 245, vacancyRate: .12, totalArea: 66_000, vacantArea: 7_920, quarterLabel: '2026-Q2' },
];

const quarterColumns = [
  ['submarket', '子市场', null], ['grade', '等级', null], ['netEffectiveRent', '净有效租金', 'CNY/m2/month'],
  ['totalArea', '季度总面积', 'm2'], ['vacantArea', '季度空置面积', 'm2'], ['vacancy', '空置率', 'ratio'],
] as const;
const leaseColumns = [
  ['paidRent', '实付基本租金', 'CNY'], ['totalManagementFee', '全期物业费', 'CNY'], ['fitoutNet', '装修支出减补贴', 'CNY'],
  ['totalTermCost', '36 个月净总成本（TCO）', 'CNY'], ['deltaVsFirst', '较首方案多支出', 'CNY'], ['monthlyAvgOutlay', '月均支出', 'CNY/month'],
  ['rentFreeSaving', '免租与装修期合计节省', 'CNY'], ['nextFreeMonthSaving', '多争取一个月免租可省', 'CNY'],
  ['rentFreeMonths', '免租期', 'month'], ['fitoutMonths', '另计免租装修期', 'month'], ['netEffectiveRent', '折算净有效租金', 'CNY/m2/month'],
  ['faceMonthlyRent', '表观月租金', 'CNY/m2/month'], ['faceDailyRent', '表观日租金', 'CNY/m2/day'], ['managementFee', '物业费', 'CNY/m2/month'],
  ['effectiveDiscount', '免租折让幅度', 'ratio'],
] as const;

function chartFor([key, label, unit]: readonly [string, string, NonNullable<Column['unit']>], values: number[]): ResultChart {
  return { kind: 'bar', version: 'result-chart/1', resultId: 'result', tableId: 'table', title: `${label}对比`,
    request: { kind: 'bar', field: key }, xLabel: '楼宇', xUnit: null, yLabel: label, yUnit: unit,
    points: buildings.map(({ id, name }, index) => ({
      label: name, x: name, y: values[index], xText: name, yText: String(values[index]),
      xCell: null, yCell: { entityId: id, key, sourceIds: [] }, state: 'valid',
    })), summary: [], limitations: [], renderedCount: 2, unknownCount: 0, connectNulls: false, zeroBaseline: true };
}

function read(tool: 'compare_buildings' | 'calculate_lease_economics', columns: readonly (readonly [string, string, Column['unit']])[],
  rows: (string | number)[][], charts: ResultChart[]): AiRead {
  return {
    result: {
      resultId: 'result', snapshotId: 'snapshot', createdAt: '2026-12-15T00:00:00.000Z', dataVersion: tool,
      scopeFingerprint: 'fixture-scope', registryVersion: 'test', operation: 'compare',
      parameters: { buildingIds: buildings.map(row => row.id), areaSqm: 1200, termMonths: 36 },
      analysis: undefined, limitations: [], sources: [], table: {
        id: 'table', columns: [{ key: 'name', label: '楼宇', unit: null }, ...columns.map(([key, label, unit]) => ({ key, label, unit }))],
        rows: buildings.map(({ id, name }, row) => ({ entityId: id, cells: {
          name: { kind: 'text', value: name, sourceIds: [] },
          ...Object.fromEntries(columns.map(([key], column) => {
            const value = rows[row][column];
            return [key, typeof value === 'string' ? { kind: 'text', value, sourceIds: [] } : {
              kind: 'number', value: { numeric: value, exact: { numerator: String(value), denominator: '1' } }, sourceIds: [],
            }];
          })),
        } })),
      },
    },
    chart: undefined, charts, peers: [], summary: answer, question: '比较两栋候选楼宇的季度指标和全租期成本',
    tool, evidence: [], domain: 'quarter', period: { year: 2026, quarter: 2 },
    periodKey: '2026-Q2', from: '2026-06-30', dataAsOf: '2026-06-30', conversationBrief: undefined, periodLabel: '2026-Q2 · 模拟数据',
    binding: { domain: 'quarter', permissionRevision: 'fixture', policyVersion: 'test' },
  };
}

describe('问答带入原生大纲', () => {
  it('截取完整句子与首段，保留小数与后文硬数字', () => {
    expect(leadPitchSentences(answer, 90)).not.toContain('国贸三期季度净有效租金');
    expect(pitchOpeningSummary(answer, 90)).toBe(summary);
    expect(leadPitchSentences('The cost difference is 99,687.60 yuan. We should confirm handover dates.', 45))
      .toBe('The cost difference is 99,687.60 yuan.');
    expect(leadPitchSentences('国贸三期与北京银泰中心的全租期成本采用同样的测算条件。', 11)).toBeUndefined();
    expect(pitchBoundedCopy(11).safeParse('先核对楼宇的租赁报价。另一个数字是 7。').success).toBe(false);
  });

  it('原生 10 页保留完整成本依据，真实下载接口按签名导出 PDF 与 PPTX 并拒绝混用', async () => {
    vi.stubEnv('SUPABASE_SECRET_KEY', 'compact-handoff-test-key');
    vi.stubEnv('WYSIWYG_PDF_ADAPTER', 'local_chrome');
    vi.stubGlobal('fetch', async () => { throw Error('Fixture is offline'); });
    const quarter = read('compare_buildings', quarterColumns,
      [['CBD', '甲级', 265, 90_000, 7200, .08], ['CBD', '甲级', 245, 66_000, 7920, .12]],
      [chartFor(quarterColumns[2], [265, 245]), chartFor(quarterColumns[3], [90_000, 66_000]),
        chartFor(quarterColumns[4], [7200, 7920]), chartFor(quarterColumns[5], [8, 12])]);
    const lease = read('calculate_lease_economics', leaseColumns,
      [[11_436_180.48, 1_512_000, 300_000, 13_248_180.48, 0, 368_005, 100_000, 190_000, 3, 0, 260.56, 288, 9.47, 35, .08],
        [10_973_692.88, 1_684_800, 490_000, 13_148_492.88, -99_687.60, 365_235, 140_000, 201_000, 2, 1, 251.94, 263, 8.6, 39, .06]],
      [chartFor(leaseColumns[3], [13_248_180.48, 13_148_492.88]), chartFor(leaseColumns[10], [260.56, 251.94])]);
    const reads = [quarter, lease];
    const project = () => projectPitchTurn(reads);
    const referral = project();
    expect(referral.pages).toHaveLength(12);
    expect(referral.compactPages?.filter(page => page.kind === 'comparison').map(page => page.columns.length)).toEqual([6, 8, 7]);
    expect(referral.compactPages?.filter(page => page.kind === 'chart-insight')).toHaveLength(1);
    const data: PitchDataPort = {
      readHandoff: vi.fn(async () => project()), searchBuildings: vi.fn(async () => buildings),
      getMarketTrends: vi.fn(async () => undefined), searchBrochureHighlights: vi.fn(async () => []),
      readAiReference: vi.fn(async () => ({ title: '', caption: '', sections: [], buildingIds: [] })),
      readTopic: vi.fn(async () => ({ available: false, title: '', caption: '', sections: [] })),
    };
    const plan = await planPitchOutline({
      prompt: '沿用本轮问答，做约 10 页北京 CBD 办公选址提案。比较国贸三期与北京银泰中心。',
      handoff: { source: { kind: 'ai-evidence', conversationId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001',
        turnId: 'answer', evidenceId: 'ev1-' + 'a'.repeat(64), digest: 'a'.repeat(64) } },
      language: 'zh', authoring: 'guided', commercialSources: true, themeId: 'colliers-official',
    }, data);
    expect(plan.pageCount).toBe(10);
    expect(plan.slides).toHaveLength(10);
    expect(plan.aiSummary).toBe(summary);
    expect(plan.slides.filter(page => page.kind === 'timeline')).toHaveLength(1);
    expect(plan.slides.filter(page => page.kind === 'spotlight')).toHaveLength(2);
    let generatedSources: PitchGeneratedSources | undefined;
    const generated = await generateDeckFromOutline(plan, data, { onProgress: () => {}, captureSources: source => { generatedSources = source; } });
    const deck = issuePitchSourceReceipt(generated, plan, generatedSources, downloadContext.actorId);
    expect(deck.slides).toHaveLength(10);
    expect(deck.slides[0]).toMatchObject({ kind: 'cover', recommendation: summary });
    expect(deck.slides[1]).toMatchObject({ kind: 'executive-summary', verdict: summary });
    expect(auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
    expect(JSON.stringify(deck)).not.toContain('高力国际正式季度数据');
    expect(deck.slides).toContainEqual(expect.objectContaining({ kind: 'chart-insight', chart: expect.objectContaining({
      series: [{ name: leaseColumns[3][1], values: [13_248_180.48, 13_148_492.88] }],
    }) }));
    expect(plan.handoffFingerprint).toBe(referral.compactFingerprint);
    expect(plan.handoffFingerprint).not.toBe(referral.fingerprint);
    const [oldPage] = referral.pages;
    const old = { ...plan, handoffFingerprint: referral.fingerprint,
      slides: [{ ...plan.slides[0], id: oldPage.id, kind: oldPage.kind, variant: oldPage.variant,
        title: oldPage.title, handoffEvidence: true as const }] };
    expect(() => assertHandoffReplay(old, project())).not.toThrow();
    expect(() => assertHandoffReplay(plan, project(), deck)).not.toThrow();
    expect(() => assertHandoffReplay({ ...plan, handoffFingerprint: old.handoffFingerprint }, project())).toThrow('PITCH_HANDOFF_CHANGED');
    const invalid = { ...plan, slides: plan.slides.map(page => page.handoffEvidence ? { ...page, id: page.id + '-missing' } : page) };
    expect(() => assertHandoffReplay(invalid, project())).toThrow('PITCH_HANDOFF_CHANGED');

    const receipt = readPitchSourceReceipt(deck, downloadContext.actorId)!;
    const compactIds = deck.slides.filter(page => page.id.startsWith('handoff-reference-compact-')).map(page => page.id);
    expect(receipt.handoffPageIds).toEqual(compactIds);
    const post = (format: 'pdf' | 'pptx', submittedPlan = plan, submittedDeck = deck) =>
      download(new Request('https://example.test/api/intelligence/pitch/v2/download', {
        method: 'POST', body: JSON.stringify({ plan: submittedPlan, deck: submittedDeck, format }),
      }));
    downloadContext.ports.mockReturnValue(data);
    const pdf = await post('pdf');
    expect(pdf.status, pdf.ok ? undefined : await pdf.clone().text()).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()).toBe(10);
    const pptx = await post('pptx');
    expect(pptx.status, pptx.ok ? undefined : await pptx.clone().text()).toBe(200);
    expect(pptx.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation');
    const archive = await JSZip.loadAsync(await pptx.arrayBuffer());
    expect(archive.file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(10);
    const compare = deck.slides.filter(page => page.kind === 'comparison').find(page => compactIds.includes(page.id))!;
    const forged = { ...compare, options: compare.options.map(option => ({ ...option, values: { ...option.values, vacancy: 99 } })) };
    const replace = (page: typeof compare | typeof oldPage) => ({ ...deck,
      slides: deck.slides.map(item => item.id === compare.id ? { ...page, sourceRecordId: deck.sourceRecordId } : item) });
    expect((await post('pptx', plan, replace(forged))).status).toBe(409);
    const edited = { ...compare, title: '未经证实的季度数据', subtitle: '虚构的指标结论' };
    expect(() => assertHandoffReplay(plan, project(), replace(edited))).toThrow('PITCH_HANDOFF_CHANGED');
    expect((await post('pptx', plan, replace({ ...compare, subtitle: edited.subtitle }))).status).toBe(409);
    const rewritten = { ...plan, slides: plan.slides.map(item => item.id === compare.id
      ? { ...item, title: edited.title, manualPurpose: true as const, purpose: edited.subtitle } : item) };
    expect((await post('pptx', rewritten, replace(edited))).status).toBe(409);
    expect((await post('pdf', plan, replace(oldPage))).status).toBe(409);
    expect((await post('pptx', { ...plan, handoffFingerprint: old.handoffFingerprint })).status).toBe(409);
    expect((await post('pdf', plan, { ...deck, slides: deck.slides.filter(page => page.id !== compare.id) })).status).toBe(409);
    const oldDeck = issuePitchSourceReceipt({ ...generated, handoffFingerprint: old.handoffFingerprint,
      slides: [oldPage] }, old, generatedSources, downloadContext.actorId);
    expect((await post('pptx', old, oldDeck)).status).toBe(200);
    downloadContext.ports.mockReturnValue({ ...data, readHandoff: vi.fn(async () => ({
      ...referral, fingerprint: 'f'.repeat(64), compatibleFingerprint: 'e'.repeat(64),
    })) });
    expect((await post('pptx', old, oldDeck)).status).toBe(409);
  }, 15_000);
});
