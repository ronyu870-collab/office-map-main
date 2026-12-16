// @vitest-environment node
import { writeFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { layoutChartGraphic } from '../commercial-graphics';
import { enrichPitchDocument } from '../document-enrich';
import { withDocumentSpeakerNotes } from '../document-speaker-notes';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { generateDeckFromOutline } from '../generator';
import { isOfficialPitchChart } from '../outline-copy';
import type { OutlineSlideDraft, PitchMarketSnapshot, PitchOutlinePlan } from '../outline-types';
import { preparePitchPageWriting, writePitchPage } from '../page-writing';
import { planPitchOutline } from '../planner';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { buildStructuredPage } from '../structured-page';
import { layoutPitchPage } from '../themes';
import { pitchVariants, type PitchChart, type PitchDeck, type PitchSlide } from '../types';
import { auditPitchDeck, fitGeneratedPitchDeck } from '../visual-audit';

async function singleSlideChart(zip: JSZip) {
  const charts = zip.file(/^ppt\/charts\/chart\d+\.xml$/);
  expect(charts).toHaveLength(1);
  const rels = await zip.file('ppt/slides/_rels/slide1.xml.rels')!.async('string');
  expect(rels).toContain(`/chart" Target="/${charts[0].name}"`);
  return charts[0].async('string');
}

const points = [{ heading: '交付复核', body: '核对交付凭证' }];
const outline = (id: string, kind: PitchSlide['kind'], title: string, variant: string = pitchVariants[kind][0]): OutlineSlideDraft =>
  ({ id, kind, variant, title, purpose: title });
const basic = (slides: OutlineSlideDraft[], source: string): PitchOutlinePlan => ({
  title: '交付复核', clientSummary: '核对本期记录', prompt: '核对本期材料',
  scenario: 'executive-report', language: 'zh', authoring: 'guided', engineMode: 'structured', themeId: 'warm-editorial',
  assumptions: { areaSqm: 1000, termMonths: 36, depositMonths: 0, fitOutPerSqm: 0 }, candidates: [], slides,
  dataNotes: [], intake: { answers: [], materials: [{ name: '原始记录.md', text: source }] },
});
const deckOf = (slide: PitchSlide): PitchDeck => ({
  title: '交付复核', themeId: 'warm-editorial', language: 'zh', slides: [slide],
  generation: { engineMode: 'ai', pageSources: { [slide.id]: 'ai' } },
});
const table = (headers: string[], ...rows: string[][]) =>
  [headers, headers.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
const chartBase = outline('delivery-data', 'chart-insight', '交付趋势', 'wide-chart');
const deliveryTable = table(['季度', '交付量（件）'], ['第一季', '28'], ['第二季', '37']);
const deliveryChart: PitchChart = {
  type: 'line', unit: '件', categories: ['第一季', '第二季'], series: [{ name: '交付量', values: [28, 37] }],
};
const boundary = (...sources: string[]) => ({ sources, ledger: buildVerifiedFactLedger({ sourceText: sources.join('\n') }), language: 'zh' as const });

describe('Phase 2 independent review regressions', () => {
  it('rejects a chart assembled from coordinates in two partial tables', () => {
    const copy = { chart: deliveryChart, insights: points };
    const headers = ['季度', '交付量（件）'];
    expect(buildStructuredPage(copy, chartBase, boundary(table(headers, ['第一季', '28']), table(headers, ['第二季', '37'])))).toBeUndefined();
    expect(buildStructuredPage(copy, chartBase, boundary(deliveryTable))?.page).toMatchObject({ chart: deliveryChart });
  });

  it('grounds labels and their values for metrics, facts, and building specifications', () => {
    const source = boundary('区域：华东\n范围：验收台账\n客户：晴川运营\n项目：海棠研发中心');
    const kpi = outline('region', 'kpi-showcase', '复核范围');
    const caseStudy = outline('case', 'case-study', '交付复核');
    const project = outline('property', 'project-highlights', '项目概况');
    const safeFact = { label: '区域', value: '华东' };
    const validCase = { client: '晴川运营', challenge: '交付资料分散', strategy: '按项目归档', outcome: '完成归档',
      facts: [safeFact, { label: '范围', value: '验收台账' }] };
    expect(buildStructuredPage({ conclusion: '复核交付范围', metrics: [safeFact] }, kpi, source)).toBeDefined();
    expect(buildStructuredPage(validCase, caseStudy, source)).toBeDefined();
    for (const label of ['已覆盖 999 家企业', '已覆盖所有企业', '范围']) {
      const altered = { ...safeFact, label };
      expect(buildStructuredPage({ conclusion: '复核交付范围', metrics: [altered] }, kpi, source), label).toBeUndefined();
      expect(buildStructuredPage({ ...validCase, facts: [altered, validCase.facts[1]] }, caseStudy, source), label).toBeUndefined();
      expect(buildStructuredPage({
        projectName: '海棠研发中心', positioning: '复核项目范围', specs: [altered, validCase.facts[1], { label: '项目', value: '海棠研发中心' }],
        highlights: [...points, ...points, ...points],
      }, project, source), label).toBeUndefined();
    }
    const dated = boundary(table(['季度', '交付量（件）'], ['2026-Q2', '37']));
    expect(buildStructuredPage({ conclusion: '核对交付量', metrics: [{ label: '2026-Q2 · 交付量', value: '37 件' }] }, kpi, dated)).toBeDefined();
    expect(buildStructuredPage({ conclusion: '核对交付量', metrics: [{ label: '2026-Q3 · 交付量', value: '37 件' }] }, kpi, dated)).toBeUndefined();
  });

  it('rejects new or detached commercial rules in slide copy while admitting an exact original clause', () => {
    const source = '交付凭证待归档。\n经资料负责人确认后，可以外发验收原件。';
    const office = { ...boundary(source), ledger: { ...boundary(source).ledger, office: true } };
    const page = outline('handover-check', 'key-points', '核对交付凭证');
    for (const body of ['可直接外发验收原件', '不得留存验收凭证', '必须销毁原件', '可以外发验收原件']) {
      expect(buildStructuredPage({ points: [{ heading: '交付凭证', body }] }, page, office), body).toBeUndefined();
    }
    expect(buildStructuredPage({ points: [{ heading: '交付凭证', body: '经资料负责人确认后，可以外发验收原件' }] }, page, office)).toBeDefined();
    expect(buildStructuredPage({ points: [{ heading: '交付凭证', body: '交付凭证待归档' }],
      speakerNotes: '核对归档情况。可直接外发验收原件。' }, page, office)?.page.speakerNotes).toBe('核对归档情况。');
  });

  it('uses authoritative roadmap start and end columns even if the wrong period appears in the row and prose', () => {
    const source = boundary(table(['条线', '任务', '开始', '结束'], ['业务组', '收集验收凭证', '准备', '归档'],
      ['业务组', '归档签收清单', '归档', '归档'], ['资料组', '核对交付明细', '核验', '核验']), '业务组收集验收凭证，归档时复核。');
    const base = outline('roadmap', 'workstream-roadmap', '交付分工');
    const roadmap = (start: number, span: number) => ({
      periods: ['准备', '核验', '归档'], streams: [
        { name: '业务组', tasks: [{ label: '收集验收凭证', start, span }] },
        { name: '资料组', tasks: [{ label: '核对交付明细', start: 1, span: 1 }] },
      ],
    });
    expect(buildStructuredPage(roadmap(2, 1), base, source)).toBeUndefined();
    expect(buildStructuredPage(roadmap(0, 3), base, source)).toBeDefined();
    const prose = boundary('业务组在准备阶段收集验收凭证。\n资料组在核验时核对交付明细。');
    expect(buildStructuredPage(roadmap(0, 1), base, prose)).toBeDefined();
  });

  it('grounds the fallback chart only in a table bound to the page topic or evidence', async () => {
    const unrelated = outline('training', 'chart-insight', '培训完成情况', 'wide-chart');
    const relevant = { ...chartBase, title: '交付量变化' };
    const source = `## 交付进度\n${deliveryTable}`;
    const plan = basic([unrelated, relevant], source);
    const ledger = buildVerifiedFactLedger({ plan, sourceText: source });
    const rowFact = ledger.facts.find(fact => fact.source === 'document' && fact.value.includes('| 第二季 | 37 |'))!;
    const bound = { ...chartBase, id: 'attached', title: '先核对进度', evidenceIds: [rowFact.id] };
    const topicOnly = { ...chartBase, id: 'by-section', title: '交付进度' };
    plan.slides.push(bound, topicOnly);
    const writing = await preparePitchPageWriting({ plan, buildings: [], highlights: [], write: async () => ({ pages: [] }) });
    expect(writePitchPage(unrelated, writing)).toMatchObject({ kind: 'key-points', generationStatus: 'failed', failureMessage: expect.stringContaining('资料') });
    for (const page of [relevant, bound, topicOnly]) expect(writePitchPage(page, writing)).toMatchObject({
      kind: 'chart-insight', chart: { type: 'line', unit: '件', categories: ['第一季', '第二季'], series: [{ name: '交付量', values: [28, 37] }] },
    });
    const unrelatedBinding = { ...bound, evidenceIds: ['fact-xxxxxx-xxxxxxx'] };
    const stale = await preparePitchPageWriting({ plan: { ...plan, slides: [unrelatedBinding] }, buildings: [], highlights: [] });
    expect(writePitchPage(unrelatedBinding, stale)?.kind).toBe('key-points');
  });

  it.each([false, true])('writes candidate rent comparisons from building data (market snapshot %s)', async hasMarket => {
    const buildings: PitchBuilding[] = [
      { id: 'east', name: '华宁大厦', submarket: 'CBD', quarterLabel: '2026-Q2', effectiveRent: 180 },
      { id: 'west', name: '启明大厦', submarket: 'CBD', quarterLabel: '2026-Q2', effectiveRent: 210 },
    ];
    const market: PitchMarketSnapshot | undefined = hasMarket ? {
      quarterLabel: '2026-Q2', sourceNote: '正式底表', headlineMetrics: [], series: [
        { name: 'CBD', metric: 'rent', categories: ['2026-Q1', '2026-Q2'], values: [245, 270] },
      ],
    } : undefined;
    const data: PitchDataPort = {
      searchBuildings: async () => buildings, getMarketTrends: async () => market, searchBrochureHighlights: async () => [],
      readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
      readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }),
    };
    const proposal = { kind: 'chart-insight', variant: 'wide-chart', title: '候选楼宇净有效租金对比', visualIntent: 'chart' };
    const plan = await planPitchOutline({
      scenario: 'site-selection', authoring: 'guided', pageCount: 3, pinnedBuildingIds: buildings.map(({ id }) => id),
      prompt: '为办公选址对比华宁大厦和启明大厦',
    }, data, { write: async () => ({ title: '候选条件对比', summary: '先核实交付条件', slides: [proposal] }) });
    const page = plan.slides.find(slide => slide.title === proposal.title)!;
    expect(page).toBeDefined();
    expect(page.marketMetric).toBeUndefined();
    expect(isOfficialPitchChart(page)).toBe(false);
    expect(isOfficialPitchChart({ ...page, id: 'rent-trend' })).toBe(true);
    expect(isOfficialPitchChart({ ...page, marketMetric: 'rent' })).toBe(true);
    const chart: PitchChart = {
      type: 'bar', unit: '元/㎡/月', categories: buildings.map(({ name }) => name),
      series: [{ name: '净有效租金', values: [180, 210] }],
    };
    const deck = await generateDeckFromOutline(plan, data, { write: async ({ stage }) => stage === 'pages'
      ? { pages: [{ pageId: page.id, chart, insights: points }] } : { insights: {} } });
    expect(deck.slides.find(slide => slide.id === page.id)).toMatchObject({ kind: 'chart-insight', chart });
    expect(deck.generation?.pageSources?.[page.id]).toBe('structured');
  });

  it('retains narration, authored basis, and the full wording from real text fitting', () => {
    const original: PitchSlide = {
      id: 'source', title: '验收记录', kind: 'key-points', variant: 'anchor-split', points, speakerNotes: '原稿记载交付凭证和签收记录。',
    };
    const talk = '先请听众核对验收记录，再介绍本页变化。';
    const full = [
      '核对交付记录和签收凭证。',
      '请项目组查看业务台账中的交接表，逐项复查文件的版本和记录日期。',
      '汇总尚待补充的签收凭证，将对应原始文件和审核意见放在同一目录。',
      '请验收团队复查电子档案与纸质凭证，发现差异后通知经办人核对原件。',
      '整理台账中正在处理的问题，把需要其他团队协助复核的交接内容汇总给项目经理。',
      '等各方核对结果汇总以后，再把相应的修改情况更新到交接表并安排回访。',
    ].join('');
    const slide: PitchSlide = {
      id: 'chart', kind: 'chart-insight', variant: 'kpi-band-chart', title: '核对交付量', chart: deliveryChart,
      insights: [{ heading: '交付依据', body: full }, ...points, ...points], sourcePageIds: [original.id],
      speakerNotes: [talk, `${original.title}\n${original.speakerNotes}`].join('\n\n'),
    };
    const fitted = fitGeneratedPitchDeck(deckOf(slide));
    const [page] = fitted.slides;
    if (page.kind !== 'chart-insight') throw new Error('Expected chart insight');
    const [excerpt, ...otherInsights] = page.insights;
    expect(excerpt.heading).toBe('交付依据');
    expect(excerpt.body).toMatch(/^核对交付记录和签收凭证。[\s\S]*。$/u);
    expect(excerpt.body.length).toBeLessThan(full.length);
    expect(full.startsWith(excerpt.body)).toBe(true);
    expect(otherInsights).toEqual([...points, ...points]);
    expect(fitted.slides[0].speakerNotes).toContain(`完整表述\n\n${full}`);
    const [result] = withDocumentSpeakerNotes(fitted.slides, [original], new Map(), 'zh');
    expect(result.speakerNotes).toBe([
      `口播\n${talk}`, `原稿依据\n${original.title}\n${original.speakerNotes}`, `完整表述\n\n${full}`,
    ].join('\n\n'));
  });

  it('restores all original groups sharing a duplicate split-page ID and keeps an unrelated rewrite', async () => {
    const originals: PitchSlide[] = ['first', 'second', 'third'].map((id, index) => ({
      id, kind: 'key-points', variant: 'anchor-split', title: ['交付范围', '资料归档', '凭证检查'][index], points,
      speakerNotes: ['核对交付范围', '安排资料归档', '安排凭证检查'][index],
    }));
    const split = (pageId: string, sourceId: string) => ({ pageId, sourcePageIds: [sourceId], kind: 'key-points', points });
    const result = await enrichPitchDocument(originals, { source: originals.map(page => page.speakerNotes).join('\n'), slides: originals },
      { language: 'zh', documentMode: 'enrich' }, async () => ({ pages: [
        split('first', 'first'), split('shared', 'first'), split('second', 'second'), split('shared', 'second'),
        { ...split('third', 'third'), title: '核对凭证清单' },
      ] }));
    expect(result.slides.slice(0, 2)).toEqual(originals.slice(0, 2));
    expect(result.slides[2]).toMatchObject({ id: 'third', title: '核对凭证清单' });
    expect(result.generation).toMatchObject({ fallback: true, pageSources: { third: 'ai' } });
  });

  it('keeps all scores visible on a dense five-by-four weighted matrix', async () => {
    const dimensions = ['完整性', '响应效率', '出入便利', '交付能力', '运维保障'].map(label => ({ label, weight: 20 }));
    const options = ['华东方案', '华北方案', '华中方案', '华南方案'].map((name, i) => ({
      name, scores: dimensions.map((_, j) => 61.125 + 5 * i + j),
    }));
    const slide: PitchSlide = { id: 'matrix', kind: 'decision-matrix', variant: 'weighted-bars',
      title: '复核方案优先顺序', conclusion: '按相同维度核对各项评分', matrix: { dimensions, options } };
    const deck = deckOf(slide);
    const page = layoutPitchPage(deck, slide, 0);
    const marks = page.marks.flatMap(mark => mark.kind === 'chart' ? layoutChartGraphic(mark.chart, mark.box, page) : [mark]);
    const visible = marks.flatMap(mark => mark.kind === 'text' ? [mark.text] : mark.kind === 'table' ? mark.rows.flat() : []);
    for (const { scores } of options) for (const score of scores) expect(visible).toContain(String(score));
    expect(auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
    if (process.env.PITCH_PHASE2_RENDER_DIR) {
      await writeFile(`${process.env.PITCH_PHASE2_RENDER_DIR}/dense-matrix.pdf`, await exportPitchV2Pdf(deck));
    }
  });

  it('keeps signed amounts on the upper edges of stacks crossing zero', async () => {
    const slide: PitchSlide = { id: 'bridge', kind: 'chart-insight', variant: 'wide-chart', title: '净额', insights: points,
      chart: { type: 'waterfall', unit: '万元', categories: ['起点', '转负', '转正', '持平', '终点'],
        series: [{ name: '合计', values: [12, -20, 11, 0, 3] }] } };
    const zip = await JSZip.loadAsync(await exportPitchV2Pptx(deckOf(slide)));
    const chart = await singleSlideChart(zip);
    const line = chart.match(/<c:lineChart>[\s\S]*?<\/c:lineChart>/)?.[0];
    expect(Array.from(line!.matchAll(/<a:t>([^<]*)<\/a:t>/g), m => m[1])).toEqual(['12', '-20', '+11', '0', '3']);
    const values = line!.match(/<c:val>[\s\S]*?<\/c:val>/)![0];
    expect(Array.from(values.matchAll(/<c:v>([^<]*)<\/c:v>/g), m => Number(m[1]))).toEqual([12, 12, 3, 3, 3]);
    expect(await zip.file('ppt/slides/slide1.xml')!.async('string')).not.toContain('纵轴从');
  });

  it('puts the budget amount on the exported slide while keeping its native line and workbook editable', async () => {
    const budget = 115.375;
    const slide: PitchSlide = { id: 'waterfall', kind: 'chart-insight', variant: 'wide-chart', title: '核对成本变动', insights: points,
      chart: { type: 'waterfall', unit: '万元', categories: ['起值', '折让', '终值'],
        series: [{ name: '成本', values: [120, -20, 100] }], budget } };
    const deck = deckOf(slide);
    const pptx = await exportPitchV2Pptx(deck);
    const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
    if (process.env.PITCH_PHASE2_RENDER_DIR) {
      await writeFile(`${process.env.PITCH_PHASE2_RENDER_DIR}/waterfall-budget.pptx`, pptx);
      await writeFile(`${process.env.PITCH_PHASE2_RENDER_DIR}/waterfall-budget.pdf`, await exportPitchV2Pdf(deck));
    }
    const page = await zip.file('ppt/slides/slide1.xml')!.async('string');
    const chart = await singleSlideChart(zip);
    const workbook = zip.file(/^ppt\/embeddings\/.+\.xlsx$/);
    expect(page).toContain('<c:chart');
    expect(page).toContain('预算上限 115.375 万元');
    expect(chart).toMatch(/<c:lineChart>[\s\S]*?<c:v>115\.375<\/c:v>[\s\S]*?<\/c:lineChart>/);
    expect(chart).toContain('<c:externalData');
    expect(workbook).toHaveLength(1);
    const embedded = await JSZip.loadAsync(await workbook[0].async('uint8array'), { checkCRC32: true });
    expect(await embedded.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('<v>115.375</v>');
  });
});
