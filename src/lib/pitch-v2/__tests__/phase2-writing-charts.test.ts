// @vitest-environment node
import { layoutLimits } from '../../shared-intelligence/design/spec';
import { writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { SaxesParser } from 'saxes';
import { describe, expect, it, vi } from 'vitest';
import { groundPitchChart, groundPitchMatrix, pitchGroundingTables } from '../chart-grounding';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { generateDeckFromOutline } from '../generator';
import { isScenarioLayout } from '../layout-catalog';
import type { OutlineSlideDraft, PitchOutlinePlan } from '../outline-types';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { pitchScenarioSchema, type PitchScenario } from '../scenarios';
import type { PitchDataPort } from '../server-data';
import { pitchVariants, type PitchChart, type PitchDeck } from '../types';
import { auditPitchDeck } from '../visual-audit';

const ports: PitchDataPort = {
  searchBuildings: async () => [], getMarketTrends: async () => undefined,
  readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
  readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }),
  searchBrochureHighlights: async () => [],
};
const heading = '先核对交付安排';
const points = [{ heading: '交付安排', body: '对照验收记录核对交付进度' }];
const draft = (id: string, kind: OutlineSlideDraft['kind'] = 'key-points', variant: string = pitchVariants[kind][0]): OutlineSlideDraft =>
  ({ id, kind, variant, title: heading, purpose: '安排交付复核', coreClaim: '对照验收记录核对交付进度' });
const plan = (scenario: PitchScenario, slides: OutlineSlideDraft[], source: string): PitchOutlinePlan => ({
  scenario, authoring: 'guided', language: 'zh', engineMode: 'structured',
  title: '交付情况与下一步', clientSummary: '对照验收记录核对交付进度', prompt: '成果：完成交付并归档验收记录',
  assumptions: { areaSqm: 1000, termMonths: 36, depositMonths: 0, fitOutPerSqm: 0 },
  slides, candidates: [], themeId: 'warm-editorial', dataNotes: [],
  intake: { answers: [], materials: [{ name: '运营台账.md', text: source }] },
});
const kpis = [
  '| 季度 | 交付量（件） | 验收量（件） | 通过率（%） |',
  '| --- | --- | --- | --- |', '| 第一季 | 28 | 24 | 80 |', '| 第二季 | 37 | 31 | 90 |', '| 第三季 | 49 | 42 | 95 |',
].join('\n');
const matrixSource = [
  '| 维度 | 权重（%） | 集中复核 | 分组复核 |', '| --- | --- | --- | --- |',
  '| 完整性 | 60 | 90 | 75 |', '| 交接效率 | 40 | 75 | 95 |',
].join('\n');
const bridgeSource = [
  '| 阶段 | 成本（万元） |', '| --- | --- |', '| 起值 | 120 |', '| 供应折让 | -25 |', '| 支持费用 | 13 |', '| 终值 | 108 |',
].join('\n');
const matrix = {
  dimensions: [{ label: '完整性', weight: 60 }, { label: '交接效率', weight: 40 }],
  options: [{ name: '集中复核', scores: [90, 75] }, { name: '分组复核', scores: [75, 95] }],
};
const commonChart = {
  categories: ['第一季', '第二季', '第三季'], unit: '件', series: [{ name: '交付量', values: [28, 37, 49] }],
};
const charts: PitchChart[] = [
  { ...commonChart, type: 'bar' }, { ...commonChart, type: 'line' }, { ...commonChart, type: 'horizontal-bar' },
  { ...commonChart, type: 'stacked-bar', series: [...commonChart.series, { name: '验收量', values: [24, 31, 42] }] },
  { ...commonChart, type: 'donut' },
  { ...commonChart, type: 'combo', secondaryUnit: '%', series: [...commonChart.series, { name: '通过率', values: [80, 90, 95] }] },
  { type: 'waterfall', categories: ['起值', '供应折让', '支持费用', '终值'], unit: '万元', series: [{ name: '成本', values: [120, -25, 13, 108] }] },
];
const structuredChart = (pageId: string, chart: PitchChart) => ({ pageId, chart, insights: points });
const isOverflow = (issue: ReturnType<typeof auditPitchDeck>[number]) => issue.kind === 'text-overflow';

async function verifyExports(deck: PitchDeck, chartCount: number, label: string) {
  expect(auditPitchDeck(deck).filter(isOverflow)).toEqual([]);
  const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
  const parsed = await PDFDocument.load(pdf);
  expect(parsed.getPageCount()).toBe(deck.slides.length);
  expect(parsed.getPages().every(page => page.getWidth() > 0 && page.getHeight() > 0)).toBe(true);
  const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
  const names = Object.keys(zip.files).filter(path => /^ppt\/charts\/chart\d+\.xml$/.test(path));
  expect(names).toHaveLength(chartCount);
  for (const name of Object.keys(zip.files).filter(path => /\.(?:xml|rels)$/.test(path))) {
    const xml = await zip.file(name)!.async('string');
    expect(() => new SaxesParser({ xmlns: true }).write(xml).close(), name).not.toThrow();
    if (names.includes(name)) expect(xml).toContain('<c:externalData');
  }
  const workbooks = Object.keys(zip.files).filter(path => /^ppt\/embeddings\/.+\.xlsx$/.test(path));
  expect(workbooks).toHaveLength(chartCount);
  for (const name of workbooks) {
    const workbook = await JSZip.loadAsync(await zip.file(name)!.async('uint8array'), { checkCRC32: true });
    const sheet = await workbook.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheet).toContain('<v>');
    expect(() => new SaxesParser({ xmlns: true }).write(sheet).close()).not.toThrow();
  }
  if (process.env.PITCH_PHASE2_RENDER_DIR) {
    await writeFile(`${process.env.PITCH_PHASE2_RENDER_DIR}/${label}.pdf`, pdf);
    await writeFile(`${process.env.PITCH_PHASE2_RENDER_DIR}/${label}.pptx`, pptx);
  }
  return zip;
}

describe('Phase 2 writing and grounded export', () => {
  it('writes a commercial site-selection brief from the authorized ledger and rejects a foreign figure', async () => {
    const rows = [
      { id: 'east', name: '启明中心', submarket: 'CBD', quarterLabel: '2026-Q2', effectiveRent: 260 },
      { id: 'west', name: '远桥大厦', submarket: 'CBD', quarterLabel: '2026-Q2', effectiveRent: 290 },
    ];
    const data = { ...ports, searchBuildings: async () => rows };
    const input = plan('site-selection', [draft('recommendation'), draft('bad-claim'), draft('terms', 'chart-insight', 'wide-chart')], '');
    input.prompt = '办公选址，核对交付安排。成果：完成交付并归档验收记录';
    input.candidates = rows.map(row => ({ ...row, matchStatus: 'pinned', matchReason: '已确认' }));
    const write: PitchWritingPort = async ({ stage, brief }) => {
      if (stage !== 'pages') return { insights: {} };
      const request = JSON.parse(brief);
      expect(request.pages[0]).toMatchObject({ coreClaim: '对照验收记录核对交付进度', capacity: { charsPerSlot: layoutLimits['key-points'].pointChars } });
      expect(request.factLedger).toEqual(expect.arrayContaining([expect.objectContaining({ subject: '启明中心', value: '260 元/㎡/月' })]));
      return { pages: [
        { pageId: 'recommendation', title: '先复核交付条件', points, speakerNotes: '介绍交付记录，再核对现场条件' },
        { pageId: 'bad-claim', points: [{ heading: '执行结果', body: '已锁定月租 999 万元' }] },
        structuredChart('terms', { type: 'horizontal-bar', unit: '元/㎡/月', categories: rows.map(row => row.name),
          series: [{ name: '净有效租金', values: [260, 290] }] }),
      ] };
    };
    const deck = await generateDeckFromOutline(input, data, { write });
    expect(deck.generation).toMatchObject({ fallback: true, pageSources: { recommendation: 'ai', 'bad-claim': 'structured', terms: 'ai' } });
    expect(deck.slides[0]).toMatchObject({ title: '先复核交付条件', kind: 'key-points', points });
    expect(JSON.stringify(deck)).not.toContain('999');
    await verifyExports(deck, 1, 'site-selection');
  });

  it('writes the internal quarterly review in bounded groups and exports all seven chart types', async () => {
    const slides = charts.map((_, index) => draft(`chart-${index}`, 'chart-insight', 'wide-chart'));
    slides.push(draft('matrix', 'decision-matrix', 'weighted-bars'), draft('bad-chart', 'chart-insight', 'wide-chart'),
      draft('invalid'), draft('summary', 'executive-summary'), ...Array.from({ length: 7 }, (_, index) => draft(`supplement-${index}`)));
    let concurrent = 0;
    let peak = 0;
    const write: PitchWritingPort = async ({ stage, brief }) => {
      if (stage !== 'pages') return { insights: {} };
      const pages = JSON.parse(brief).pages as { pageId: string }[];
      expect(pages.length).toBeLessThanOrEqual(4);
      peak = Math.max(peak, ++concurrent);
      try {
        await new Promise(resolve => setTimeout(resolve, 5));
        if (pages.some(page => page.pageId === 'supplement-5')) throw new Error('provider temporarily unavailable');
        return { pages: pages.map(({ pageId }) => {
          if (pageId === 'matrix') return { pageId, conclusion: '按同一维度比较复核方案', matrix };
          if (pageId === 'invalid') return { pageId, points: 'malformed' };
          if (pageId === 'summary') return { pageId, verdict: '按验收记录复核交付', rationale: points,
            metrics: [{ label: '第三季 · 交付量', value: '49 件' }] };
          if (pageId === 'bad-chart') return structuredChart(pageId, { ...charts[0], unit: '万元' });
          const index = /^chart-(\d+)$/.exec(pageId);
          return index ? structuredChart(pageId, charts[Number(index[1])]) : { pageId, points };
        }) };
      } finally { concurrent--; }
    };
    const deck = await generateDeckFromOutline(plan('executive-report', slides, [kpis, matrixSource, bridgeSource].join('\n\n')), ports, { write });
    expect(peak).toBe(3);
    expect(deck.slides.flatMap(slide => slide.kind === 'chart-insight' ? [slide.chart.type] : [])).toEqual(charts.map(chart => chart.type));
    expect(deck.generation).toMatchObject({ fallback: true, pageSources: { matrix: 'ai', 'bad-chart': 'structured', invalid: 'structured',
      'supplement-5': 'structured', 'supplement-0': 'ai' } });
    expect(deck.slides.find(slide => slide.id === 'summary')).toMatchObject({ kind: 'executive-summary',
      metrics: expect.arrayContaining([expect.objectContaining({ label: '第一季 · 交付量', value: '28 件' })]) });
    expect(deck.slides.find(slide => slide.id === 'bad-chart')?.kind).toBe('key-points');
    const zip = await verifyExports(deck, 8, 'quarterly');
    const xml = await Promise.all(zip.file(/^ppt\/charts\/chart\d+\.xml$/).map(file => file.async('string')));
    const waterfall = xml.find(chart => chart.includes('Waterfall position (hidden)'));
    expect(waterfall).toContain('<a:noFill/>');
    expect(waterfall).toContain('<c:v>108</c:v>');
  });

  it('allows the chart and weight layouts across all scenarios and isolates a forged score in a project review', async () => {
    for (const scenario of pitchScenarioSchema.options) {
      expect(isScenarioLayout(scenario, 'chart-insight', 'wide-chart')).toBe(true);
      expect(isScenarioLayout(scenario, 'decision-matrix', 'weighted-bars')).toBe(true);
    }
    const source = ['挑战：原始台账分散', '做法：按交付批次归档', '成果：交付记录完成归档', '客户：晴川运营',
      '区域：华东', '范围：验收记录', '', matrixSource].join('\n');
    const input = plan('project-review', [draft('case', 'case-study'), draft('tradeoffs', 'decision-matrix', 'weighted-bars'),
      draft('delivery', 'chart-insight', 'wide-chart')], source + '\n\n' + kpis);
    const deck = await generateDeckFromOutline(input, ports, { write: async ({ stage }) => stage === 'pages' ? { pages: [{
      pageId: 'case', client: '晴川运营', challenge: '原始台账分散', strategy: '按交付批次归档',
      outcome: '交付记录完成归档', facts: [{ label: '区域', value: '华东' }, { label: '范围', value: '验收记录' }],
    }, { pageId: 'tradeoffs', conclusion: '比较复核安排', matrix: { ...matrix, options: [{ name: '集中复核', scores: [99, 75] }, matrix.options[1]] } },
    structuredChart('delivery', charts[1])] } : { insights: {} } });
    expect(deck.generation).toMatchObject({ fallback: true, pageSources: { case: 'ai', tradeoffs: 'structured', delivery: 'ai' } });
    expect(deck.slides.map(slide => slide.kind)).toEqual(['case-study', 'key-points', 'chart-insight']);
    expect(deck.slides[0]).toMatchObject({ kind: 'case-study', challenge: '原始台账分散', strategy: '按交付批次归档' });
    await verifyExports(deck, 1, 'project-review');
  });


  it.each(['leasing-agency', 'single-building', 'quarterly-brief'] as const)('generates a grounded native chart in %s', async scenario => {
    const input = plan(scenario, [draft('progress-chart', 'chart-insight', 'wide-chart')], kpis);
    const deck = await generateDeckFromOutline(input, ports, { write: async ({ stage }) => stage === 'pages'
      ? { pages: [structuredChart('progress-chart', charts[0])] } : { insights: {} } });
    expect(deck.generation?.pageSources).toEqual({ 'progress-chart': 'ai' });
    await verifyExports(deck, 1, scenario);
  });
  it('reorganizes and upgrades a multi-table document while retaining protected and failed originals', async () => {
    const schedule = [
      '| 条线 | 任务 | 开始 | 结束 |', '| --- | --- | --- | --- |',
      '| 业务组 | 收集交付凭证 | 准备 | 准备 |', '| 业务组 | 归档签收清单 | 归档 | 归档 |',
      '| 复核组 | 核对交付资料 | 核验 | 核验 |',
    ].join('\n');
    const prompt = ['# 交付运营汇报', '## 交付准备', '核对验收记录和交付依赖。', '---',
      '## 归档安排', '核对凭证清单和签收记录。', '---', '## 本期指标', kpis, '---', '## 成本核对', bridgeSource, '---',
      '## 复核方案', matrixSource, '---', '## 访问规则', '未经审批不得外发原件。', '---', '## 阶段分工', schedule].join('\n\n');
    const input = await planPitchOutline({ prompt, scenario: 'general-document', documentMode: 'enrich' }, ports);
    const faithfulWriter = vi.fn<PitchWritingPort>();
    const faithful = await generateDeckFromOutline({ ...input, documentMode: 'faithful' }, ports, { write: faithfulWriter });
    expect(faithfulWriter).not.toHaveBeenCalled();
    const get = (title: string) => {
      const slide = faithful.slides.find(slide => slide.title.includes(title));
      expect(slide, JSON.stringify(faithful.slides.map(({ id, title, kind }) => ({ id, title, kind })))).toBeDefined();
      return slide!;
    };
    const first = faithful.slides.find(slide => slide.kind === 'freeform' && slide.speakerNotes?.includes('核对验收记录和交付依赖'))!;
    const next = get('归档安排'), kpi = get('本期指标'), cost = get('成本核对'), score = get('复核方案'), rule = get('访问规则'), roadmap = get('阶段分工');
    const write: PitchWritingPort = async () => ({ pages: [
      { pageId: first.id, sourcePageIds: [first.id, next.id], kind: 'key-points', title: '交付依据与归档检查', points: [
        { heading: '交付准备', body: '核对验收记录和交付依赖' }, { heading: '归档安排', body: '核对凭证清单和签收记录' },
      ] },
      { pageId: kpi.id, sourcePageIds: [kpi.id], kind: 'chart-insight', chart: charts[5], insights: points },
      { pageId: 'kpi-detail', sourcePageIds: [kpi.id], kind: 'kpi-showcase', title: '末期交付进度',
        metrics: [{ label: '第三季 · 交付量', value: '49 件' }], conclusion: '对照交付计划核对完成情况' },
      { pageId: cost.id, sourcePageIds: [cost.id], kind: 'cost-waterfall', unit: '万元', start: { label: '起值', value: 120 },
        adjustments: [{ label: '供应折让', value: -25 }, { label: '支持费用', value: 13 }], endLabel: '终值', endValue: 108, actions: points },
      { pageId: score.id, sourcePageIds: [score.id], kind: 'decision-matrix', matrix: {
        ...matrix, dimensions: [{ label: '完整性', weight: 61 }, { label: '交接效率', weight: 39 }],
      }, conclusion: '比较复核安排' },
      { pageId: rule.id, sourcePageIds: [rule.id], kind: 'freeform', sections: [{ heading: '访问规则', body: '可直接外发原件' }] },
      { pageId: roadmap.id, kind: 'workstream-roadmap', periods: ['准备', '核验', '归档'], streams: [
        { name: '业务组', tasks: [{ label: '收集交付凭证', start: 0, span: 1 }, { label: '归档签收清单', start: 2, span: 1 }] },
        { name: '复核组', tasks: [{ label: '核对交付资料', start: 1, span: 1 }] },
      ] },
    ] });
    const deck = await generateDeckFromOutline(input, ports, { write });
    const byId = (id: string) => deck.slides.find(slide => slide.id === id);
    expect(byId(first.id)).toMatchObject({ sourcePageIds: [first.id, next.id], speakerNotes: expect.stringContaining('核对凭证清单和签收记录') });
    expect(byId(next.id)).toBeUndefined();
    expect(byId(kpi.id)).toMatchObject({ kind: 'chart-insight', sourcePageIds: [kpi.id] });
    expect(byId('kpi-detail')).toMatchObject({ kind: 'kpi-showcase', sourcePageIds: [kpi.id] });
    expect(byId(cost.id)).toMatchObject({ kind: 'cost-waterfall', sourcePageIds: [cost.id] });
    expect(byId(score.id)).toMatchObject({ kind: 'decision-matrix', matrix });
    expect(byId(rule.id)).toMatchObject({ title: rule.title, kind: rule.kind });
    expect(byId(roadmap.id)).toMatchObject({ kind: 'workstream-roadmap', sourcePageIds: [roadmap.id] });
    const agenda = deck.slides.filter(slide => slide.kind === 'agenda').flatMap(slide => slide.items);
    expect(agenda).toEqual(expect.arrayContaining([{ title: '交付依据与归档检查', summary: '核对验收记录和交付依赖' }]));
    expect(agenda.map(item => item.title)).not.toContain('归档安排');
    expect(JSON.stringify(byId(rule.id))).toContain('未经审批不得外发原件');
    expect(JSON.stringify(deck)).not.toContain('可直接外发原件');
    expect(deck.generation).toMatchObject({ fallback: true, enriched: true, pageSources: {
      [first.id]: 'ai', [kpi.id]: 'ai', [cost.id]: 'ai', [score.id]: 'structured', [rule.id]: 'structured',
    } });
    await expect(generateDeckFromOutline({ ...input, documentMode: 'faithful' }, ports, { write })).resolves.toEqual(faithful);
    const onProgress = vi.fn();
    const streamed = await generateDeckFromOutline(input, ports, { write, onProgress });
    expect(streamed.slides).toEqual(deck.slides);
    expect(onProgress.mock.calls.map(([event]) => event.type).slice(0, 2)).toEqual(['evidence_ready', 'outline_ready']);
    expect(onProgress.mock.calls.map(([event]) => event)).toContainEqual(expect.objectContaining({
      type: 'slide_ready', slideId: first.id, source: 'ai', total: deck.slides.length,
      slide: expect.objectContaining({ sourcePageIds: [first.id, next.id] }),
    }));
    expect(onProgress.mock.calls.map(([event]) => event).filter(event => event.type === 'slide_ready').map(event => event.slideId))
      .toEqual(expect.arrayContaining(deck.slides.map(slide => slide.id)));
    expect(streamed.generation?.fallbackPageIds).toEqual([score.id, rule.id]);
    await verifyExports(deck, 3, 'document');
  });

  it('requires the exact chart coordinate, source dataset, units and both waterfall boundaries', () => {
    const ledger = buildVerifiedFactLedger({});
    const tables = pitchGroundingTables([kpis, bridgeSource, matrixSource]);
    expect(charts.every(chart => groundPitchChart(chart, ledger, tables))).toBe(true);
    expect(groundPitchChart({ ...charts[0], categories: ['第一季', '第三季', '第二季'] }, ledger, tables)).toBeUndefined();
    expect(groundPitchChart({ ...charts[0], series: [{ name: '验收量', values: [28, 37, 49] }] }, ledger, tables)).toBeUndefined();
    expect(groundPitchChart({ ...charts[5], secondaryUnit: '件' }, ledger, tables)).toBeUndefined();
    expect(groundPitchChart({ ...charts[6], series: [{ name: '成本', values: [119, -25, 13, 107] }] }, ledger, tables)).toBeUndefined();
    expect(groundPitchMatrix(matrix, tables, ledger)).toBe(true);
    expect(groundPitchMatrix({ ...matrix, options: matrix.options.map(option => ({ ...option, scores: [...option.scores].reverse() })) }, tables, ledger)).toBe(false);
  });
});
