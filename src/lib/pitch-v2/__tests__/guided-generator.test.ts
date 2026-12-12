// @vitest-environment node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { createBusinessSlide, isBusinessSlideKind } from '../business-slides';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import { buildGuidedOutline } from '../guided-outline';
import type { PitchOutlinePlan } from '../outline-types';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { presentationFromDeck } from '../presentation';
import { refinePitchDeck } from '../refine';
import type { PitchDataPort } from '../server-data';
import { layoutPitchPage } from '../themes';
import { pitchSlideSchema, pitchVariants, type PitchDeck, type SlideKind } from '../types';
import { auditPitchDeck, fitGeneratedPitchDeck } from '../visual-audit';

const forbidden = /4200|4,200|987654|765432|1999-Q1|CBD|租赁成本|免租|核对候选楼宇|Office selection and leasing/i;
const ports = () => ({
  searchBuildings: vi.fn(async () => []),
  getMarketTrends: vi.fn<PitchDataPort['getMarketTrends']>(async () => undefined),
  searchBrochureHighlights: vi.fn(async () => []),
  readAiReference: vi.fn(),
  readTopic: vi.fn(),
  readHandoff: vi.fn(),
  readStacking: vi.fn(),
} satisfies PitchDataPort);

const outline = (scenario: NonNullable<PitchOutlinePlan['scenario']>, pageCount: number, language: PitchOutlinePlan['language'] = 'zh'): PitchOutlinePlan => {
  const themeId = 'colliers-official';
  const guided = buildGuidedOutline(scenario, themeId, language, pageCount);
  return { ...guided, clientSummary: guided.title, prompt: guided.title, pageCount, scenario, themeId, language,
    authoring: 'guided', candidates: [], dataNotes: [], engineMode: 'structured',
    assumptions: { areaSqm: 4200, termMonths: 894, fitOutPerSqm: 987654, depositMonths: 5 } };
};

function expectNoOfficeReads(book: ReturnType<typeof ports>) {
  for (const call of Object.values(book)) expect(call).not.toHaveBeenCalled();
}

async function verifyFiles(deck: PitchDeck, file: string) {
  const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
  const output = process.env.PPT_STUDIO_ARTIFACT_DIR;
  if (output) {
    await mkdir(output, { recursive: true });
    await Promise.all([writeFile(join(output, `${file}.pdf`), pdf), writeFile(join(output, `${file}.pptx`), pptx),
      writeFile(join(output, `${file}-layout.json`), JSON.stringify(deck.slides.map((slide, index) => ({ slide, layout: layoutPitchPage(deck, slide, index) })), null, 2))]);
  }
  const document = await PDFDocument.load(pdf);
  expect(document.getPageCount()).toBe(deck.slides.length);
  expect(document.getSubject()).not.toMatch(forbidden);
  const zip = await JSZip.loadAsync(pptx);
  const native = Object.keys(zip.files).filter(file => /^ppt\/slides\/slide\d+\.xml$/.test(file));
  expect(native).toHaveLength(deck.slides.length);
  expect(await zip.file('docProps/core.xml')!.async('string')).not.toMatch(forbidden);
  const xml = await Promise.all(native.map(file => zip.file(file)!.async('string')));
  for (const slide of xml) {
    expect(slide).toContain('<p:txBody>');
    expect([...slide.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(match => match[1]).join(' ')).not.toMatch(forbidden);
    for (const [, paragraph] of slide.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)) {
      const paragraphs = paragraph.match(/<a:pPr\b/g) ?? [];
      expect(paragraphs.length).toBeLessThanOrEqual(1);
      if (paragraphs.length) expect(paragraph).toMatch(/^<a:pPr\b/);
    }
  }

  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: pdf, useSystemFonts: false, useWorkerFetch: false });
  try {
    const rendered = await task.promise;
    const pages = await Promise.all(deck.slides.map(async (_, index) => {
      const page = await rendered.getPage(index + 1);
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const words = items.flatMap(item => 'str' in item && item.str.trim() ? [item] : []);
      expect(words.length).toBeGreaterThan(1);
      for (const item of words) {
        const [, , , , x, y] = item.transform;
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x + item.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y + item.height).toBeLessThanOrEqual(viewport.height + 1);
      }
      return words.map(item => item.str).join(' ').replace(/\s+/g, ' ');
    }));
    const text = pages.join('\n');
    expect(text).not.toMatch(forbidden);
    return { text, xml: xml.join('\n') };
  } finally {
    await task.destroy();
  }
}

describe('PPT Studio source-grounded generation', () => {
  it.each(['executive-report', 'project-review'] as const)('isolates %s from commercial and legacy reference data', async scenario => {
    const book = ports();
    const initial = outline(scenario, 4);
    const plan: PitchOutlinePlan = { ...initial, scenario: scenario === 'executive-report' ? undefined : scenario,
      prompt: scenario === 'executive-report' ? '做个季度汇报' : '项目复盘',
      projectId: '33333333-3333-4333-8333-333333333333',
      handoffFingerprint: 'a'.repeat(64),
      slides: [initial.slides[0], initial.slides[1], {
        id: 'old-cost', kind: 'cost-model', variant: 'executive-ledger', title: '租赁成本', purpose: '核对候选楼宇',
        customTopic: '成交与楼层销控', handoffEvidence: true,
        aiEvidence: { kind: 'ai-evidence', conversationId: 'ac809d86-09ed-46e0-ad47-5ad8df35542e', evidenceId: 'ev1-' + 'b'.repeat(64), digest: 'c'.repeat(64) },
      }, initial.slides[3]],
      candidates: [{ id: 'office', name: 'CBD 写字楼', submarket: 'CBD', effectiveRent: 987654, matchStatus: 'pinned', matchReason: '旧楼单' }],
      intake: { answers: [{ id: 'decision', value: '批准增配现场培训名额' }, { id: 'kpi-results', value: '已完成 27 场现场培训' }],
        materials: [{ name: '运营纪要', text: '营收：人民币 860 万元\n完成率：98.25%\n保密：客户底价 765432' }] },
    };
    const write = vi.fn<PitchWritingPort>();
    const deck = await generateDeckFromOutline(plan, book, { write });
    expectNoOfficeReads(book);
    const writing = write.mock.calls.map(([input]) => input);
    expect(writing.map(({ stage }) => stage)).toEqual(expect.arrayContaining(['pages', 'insights']));
    expect(writing.map(({ brief }) => brief).join(' ')).not.toMatch(forbidden);
    expect(deck.slides).toHaveLength(4);
    expect(deck.scenario).toBe(scenario);
    expect(deck.handoffFingerprint).toBeUndefined();
    expect(deck.restrictedSource).toBe(true);
    expect(JSON.stringify(deck)).toContain('批准增配现场培训名额');
    expect(JSON.stringify(deck)).not.toMatch(forbidden);
    expect(JSON.stringify(presentationFromDeck(deck))).not.toMatch(forbidden);
  });

  it('creates blank business layouts and keeps chat insertion out of the office templates', async () => {
    for (const kind of (Object.keys(pitchVariants) as SlideKind[]).filter(isBusinessSlideKind)) {
      const tile = createBusinessSlide(kind, kind, 'colliers-official', 'bilingual');
      expect(pitchSlideSchema.safeParse(tile).success, kind).toBe(true);
      expect(JSON.stringify(tile)).not.toMatch(forbidden);
    }
    const deck = await generateDeckFromOutline(outline('project-review', 4), ports());
    const write = vi.fn();
    const results = await Promise.all(['团队介绍', '选址租赁成本瀑布', '下一阶段资源安排'].map(topic => refinePitchDeck({
      deck, activeSlideId: deck.slides[0].id, scope: 'slide', instruction: `加一页${topic}`,
    }, { write })));
    expect(write).not.toHaveBeenCalled();
    expect(results.map(result => result.deck.slides[1].kind)).toEqual(['team-roster', 'freeform', 'freeform']);
    for (const result of results) {
      expect(result.deck.scenario).toBe('project-review');
      expect(JSON.stringify(result.deck.slides[1])).not.toMatch(/国贸|4,200|计划迁入|现场核验|向业主|默认装修/);
    }
  });

  it('keeps explicitly edited shell wording after removing contact details', async () => {
    const initial = outline('executive-report', 16);
    const edits = new Map([['opening', '先确认第二批交付'], ['agenda', '按地区查看进展'], ['basis', '核对所有验收记录'], ['close', '请提交下一期计划']]);
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [] });
    const deck = await generateDeckFromOutline({ ...initial, prompt: '经营汇报 reviewer.private@example.com',
      slides: initial.slides.map(draft => edits.has(draft.id) ? { ...draft, manualPurpose: true, purpose: `${edits.get(draft.id)} reviewer.private@example.com` } : draft),
      intake: { answers: [{ id: 'decision', value: '批准下阶段交付' }], materials: [] },
    }, ports(), { write });
    for (const [id, wording] of edits) expect(JSON.stringify(deck.slides.find(slide => slide.id === id))).toContain(wording);
    expect(JSON.stringify(deck)).not.toContain('reviewer.private@example.com');
    expect(write).toHaveBeenCalled();
    expect(JSON.stringify(write.mock.calls)).not.toContain('reviewer.private@example.com');
  });

  it.each([8, 16])('keeps all %d pages and source citations when the provider fails or requests fabricated evidence', async pageCount => {
    const book = ports();
    const plan = { ...outline('executive-report', pageCount), prompt: '经营汇报',
      intake: { answers: [{ id: 'decision', value: '批准增配现场培训名额' }],
        materials: [{ name: '运营纪要', text: '营收：人民币 860 万元\n完成率：98.25%' }] } };
    const pages = vi.fn<PitchWritingPort>().mockResolvedValueOnce({ pages: [{ pageId: 'summary', factIds: ['f9999'], body: '未经证实的 765432 元' }] })
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
    const write = vi.fn<PitchWritingPort>(input => input.stage === 'pages' ? pages(input) : Promise.resolve({ insights: {} }));
    const baseline = await generateDeckFromOutline(plan, book);
    await expect(generateDeckFromOutline(plan, book, { write })).resolves.toEqual({
      ...baseline, generation: { pageSources: expect.any(Object), engineMode: 'structured', fallback: true, fallbackPageIds: expect.arrayContaining(['summary']) },
    });
    await expect(generateDeckFromOutline(plan, book, { write })).resolves.toEqual({
      ...baseline, generation: { pageSources: expect.any(Object), engineMode: 'structured', fallback: true, fallbackPageIds: expect.arrayContaining(['summary']) },
    });
    const requests = write.mock.calls.map(([request]) => request);
    expect(requests.filter(request => request.stage === 'insights')).toHaveLength(2);
    const writing = requests.filter(request => request.stage === 'pages');
    expect(writing.length).toBeGreaterThanOrEqual(2);
    expect(writing.every(request => JSON.parse(request.brief).pages.length <= 4)).toBe(true);
    expectNoOfficeReads(book);
    expect(baseline.slides.map(slide => slide.id)).toEqual(plan.slides.map(slide => slide.id));
    expect(JSON.stringify(baseline)).toContain('98.25%');
  });

  it('does not turn a missing match, edited market snapshot or old cost assumption into a fact', async () => {
    const book = ports();
    const plan = { ...outline('site-selection', 4), prompt: '冷门商圈的办公选址', quarterLabel: '1999-Q1', slides: [
      ...outline('site-selection', 4).slides.slice(0, 3),
      { id: 'cost', kind: 'cost-model', variant: 'executive-ledger', title: '成本测算', purpose: '比较项目支出' } as const,
    ], marketSnapshot: { quarterLabel: '1999-Q1', series: [], headlineMetrics: [], sourceNote: '987654' } };
    const deck = await generateDeckFromOutline(plan, book);
    expectNoOfficeReads(book);
    expect(deck.slides).toHaveLength(4);
    expect(deck.slides.some(slide => slide.kind === 'cost-model')).toBe(false);
    expect(JSON.stringify(deck)).toContain('待补充');
    expect(JSON.stringify(deck)).not.toMatch(forbidden);
  });

  it('uses an explicitly requested market scope and refuses to substitute a different period', async () => {
    const book = ports();
    const initial = outline('quarterly-brief', 4);
    const plan: PitchOutlinePlan = { ...initial, quarterLabel: '1999-Q1', marketRequest: { submarkets: ['上地'], period: '2025-Q1' },
      slides: [...initial.slides.slice(0, 2), { id: 'trend', kind: 'chart-insight', variant: 'wide-chart', title: '季度租金趋势', purpose: '核对上地历史租金' }, initial.slides[3]],
    };
    const market = { quarterLabel: '2026-Q3', series: [{ name: '上地', categories: ['2026-Q3'], values: [765432] }], headlineMetrics: [], sourceNote: '最新季度' };
    book.getMarketTrends.mockResolvedValueOnce(market).mockResolvedValueOnce({ ...market, quarterLabel: '2025-Q1',
      series: [{ name: '上地', categories: ['2025-Q1'], values: [165.25] }], sourceNote: '2025-Q1 正式数据' });
    const withoutPeriod = await generateDeckFromOutline(plan, book);
    expect(JSON.stringify(withoutPeriod)).not.toMatch(forbidden);
    expect(withoutPeriod.slides[2].kind).toBe('freeform');
    const withPeriod = await generateDeckFromOutline(plan, book);
    expect(withPeriod.slides[2]).toMatchObject({ kind: 'chart-insight', chart: { categories: ['2025-Q1'], series: [{ values: [165.25] }] } });
    expect(book.getMarketTrends.mock.calls).toEqual([[['上地'], '2025-Q1'], [['上地'], '2025-Q1']]);
  });

  it('compacts prose into the existing page count and retains the complete sourced sentence in notes', () => {
    const body = `试点完成率达到 98.25%。${'各团队提交审批记录与验收清单，现场培训结束后逐项回看原始材料。'.repeat(32)}`;
    const deck: PitchDeck = { title: '运营回顾', themeId: 'colliers-official', slides: [
      { id: 'result', title: '试点结果', kind: 'freeform', variant: 'two-column-story', sections: [{ heading: '完成率', body }] },
    ] };
    expect(auditPitchDeck(deck).some(issue => issue.kind === 'text-overflow')).toBe(true);
    const result = fitGeneratedPitchDeck(deck);
    expect(auditPitchDeck(result).some(issue => issue.kind === 'text-overflow')).toBe(false);
    expect(result.slides[0]).toMatchObject({ id: 'result', speakerNotes: expect.stringContaining(body) });
    expect(JSON.stringify(result.slides[0])).toContain('98.25%');
  });

  it('retains exact trailing figures and units in visible PDF and PPTX text after compaction', async () => {
    const prose = '各团队逐项归档验收清单并交叉复核签字流程。'.repeat(38);
    const body = `${prose}核实累计收入为人民币 18,437.25 万元，实际完成率达到 97.125%。`;
    const deck: PitchDeck = { title: '运营数据说明', themeId: 'colliers-official', slides: [
      { id: 'values', title: '确认年度数据', kind: 'freeform', variant: 'two-column-story', sections: [{ heading: '已核实金额与完成率', body }] },
    ] };
    const result = fitGeneratedPitchDeck(deck);
    expect(result.slides).toHaveLength(1);
    expect(result.slides[0].speakerNotes).toContain(body);
    expect(auditPitchDeck(result).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
    const { text, xml } = await verifyFiles(result, 'visible-exact-figures');
    expect(text).toMatch(/18,437\.25\s*万元/);
    expect(text).toContain('97.125%');
    expect(xml).toContain('18,437.25');
    expect(xml).toContain('97.125%');
  });

  it.each([
    ['executive-report', 4, 'zh', 'internal-4'],
    ['project-review', 16, 'bilingual', 'bilingual-16'],
    ['project-review', 18, 'bilingual', 'bilingual-18'],
  ] as const)('exports a real %s deck with %d %s slides', async (scenario, pageCount, language, file) => {
    const pair = (zh: string, en: string) => language === 'bilingual' ? `${zh} / ${en}` : zh;
    const title = pair('区域培训二期计划', 'Regional training phase two');
    const book = ports();
    const plan = await planPitchOutline({ scenario, pageCount, language, authoring: 'guided', prompt: `标题：${title}`, intake: {
      answers: [{ id: 'decision', value: pair('批准第二阶段试点', 'Approve the second pilot phase') },
        { id: 'project-results', value: pair('27 场培训已完成', '27 workshops delivered') },
        { id: 'next-actions', value: pair('核对验收清单', 'Review the acceptance checklist') }],
      materials: [{ name: pair('运营纪要', 'Operations notes'), text: [
        `营收：${pair('人民币 860 万元', 'CNY 8.6 million')}`,
        '完成率：98.25%', '汇报期间：2026-Q3', '转化率：42.6%',
        `背景：${pair('核心课程已覆盖华东与华北两个片区', 'Core modules reached East and North China')}`,
        `卡点：${pair('跨区权限仍需分批审批', 'Cross-region permissions require staggered approvals')}`,
        `风险：${pair('晚班场地尚未落实，影响华北复测', 'Unconfirmed evening venues put North China retests at risk')}`,
        `应对：${pair('运营组提前登记晚班场地并核对负责人', 'Operations books evening venues and checks ownership in advance')}`,
        `经验：${pair('用统一演练清单复核现场交付', 'Use a shared checklist to review local delivery')}`,
        `经验：${pair('演练完成当晚归档，次日复核差异', 'File rehearsal records that evening and resolve discrepancies the next day')}`,
        `资源申请：${pair('每个片区安排一名现场协调员', 'Assign a coordinator to each region')}`,
        `资源申请：${pair('运营组指定备份审批人覆盖晚班', 'Name a backup approver for the Operations evening shift')}`,
        `范围：${pair('覆盖交付培训、现场演练与材料归档', 'Training, rehearsals and records')}`,
        `目标：${pair('推动培训记录与权限登记使用同一份验收表', 'Use one acceptance form for training records and permissions')}`,
        `关键事实：${pair('各片区提交带签字的培训记录', 'Each region submitted signed training records')}`,
        `后续行动：${pair('运营组复核名单后安排现场演练', 'Operations schedules rehearsals after checking the roster')}`,
        '',
        '备选方案 | 说明 | 指标 | 优势 | 取舍 | 实施时间',
        `${pair('分区试点', 'Regional pilot')} | ${pair('先以两组验收', 'Validate with two groups')} | 98.25% | ${pair('保留核对时间', 'Preserves review time')} | ${pair('交付范围较小', 'Smaller rollout')} | 2026-10-15`,
        `${pair('全区上线', 'Full rollout')} | ${pair('并行上线与支持', 'Launch and support in parallel')} | 27 | ${pair('尽快上线', 'Faster launch')} | ${pair('需要额外协调', 'More coordination')} | 2026-11-20`,
        '',
        '客户 | 项目挑战 | 采取措施 | 结果 | 地点 | 服务范围',
        `${pair('华东试点小组', 'East China pilot')} | ${pair('切换培训流程', 'Change training process')} | ${pair('逐环节复测', 'Repeat each checkpoint')} | ${pair('材料统一归档', 'Filed all records centrally')} | ${pair('上海', 'Shanghai')} | ${pair('现场演练', 'On-site rehearsals')}`,
        '',
        '工作流 | 任务 | 日期 | 截止',
        `${pair('交付', 'Delivery')} | ${pair('汇总培训记录', 'Compile training logs')} | 2026-10-15 | 2026-11-01`,
        `${pair('运营', 'Operations')} | ${pair('复核权限登记', 'Review permissions')} | 2026-11-01 | 2026-11-20`,
        `${pair('运营', 'Operations')} | ${pair('复盘现场反馈', 'Review field feedback')} | 2026-11-20 | 2026-12-04`,
        '',
        '姓名 | 职务 | 分工 | 履历 | 资质',
        `Lin | ${pair('项目统筹', 'Project lead')} | ${pair('协调各片区', 'Regional coordination')} | ${pair('组织第一期试点', 'Led the first pilot')} | PMP`,
        `Chen | ${pair('培训负责人', 'Training lead')} | ${pair('审核课件', 'Courseware review')} | ${pair('管理课程验收', 'Managed course acceptance')} | ${pair('内训讲师', 'Internal trainer')}`,
        `Wang | ${pair('运营协调', 'Operations lead')} | ${pair('复核权限', 'Permissions review')} | ${pair('主持现场演练', 'Ran field rehearsals')} | ${pair('运营审核', 'Operations reviewer')}`,
      ].join('\n') }],
    } }, book);
    expect(plan.title).toBe(title);
    expect(plan.slides).toHaveLength(pageCount);
    const generated = await generateDeckFromOutline(plan, book);
    expectNoOfficeReads(book);
    expect(generated.title).toBe(title);
    expect(generated.slides).toHaveLength(pageCount);
    expect(generated.slides[0]).toMatchObject({ kind: 'cover', variant: 'colliers-editorial', title });
    expect(generated.slides.at(-1)).toMatchObject({ kind: 'closing-contact', variant: 'colliers-signature' });
    expect(generated.slides.filter(slide => slide.kind === 'chapter-divider')).toHaveLength(pageCount === 4 ? 0 : 2);
    const { text, xml } = await verifyFiles(generated, file);
    expect(auditPitchDeck(generated).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
    expect(text).toContain('98.25%');
    expect(xml).toContain('98.25%');
    expect(text).toContain('区域培训二期计划');
    expect(text).toContain('批准第二阶段试点');
    expect(text).toContain('运营纪要');
    if (language === 'bilingual') {
      const artwork = new Map(generated.slides.flatMap(slide =>
        (slide.kind === 'cover' || slide.kind === 'agenda' || slide.kind === 'chapter-divider' || slide.kind === 'closing-contact') && slide.image
          ? [[slide.kind, slide.image.src] as const] : []));
      expect(artwork.size).toBe(4);
      expect(new Set(artwork.values()).size).toBe(4);
      expect(text).toMatch(/860\s*万元/);
      expect(text).toContain('CNY 8.6 million');
      expect(text).toContain('Approve the second pilot phase');
      expect(text).toContain('Regional training phase two');
      expect(text).toContain('晚班场地尚未落实');
      expect(text).toContain('Name a backup approver');
      expect(text).toContain('Lin');
      const metrics = generated.slides.find(slide => slide.kind === 'kpi-showcase');
      expect(metrics).toMatchObject({ conclusion: '2026-Q3', metrics: expect.arrayContaining([
        expect.objectContaining({ value: '人民币 860 万元 / CNY 8.6 million' }), expect.objectContaining({ value: '42.6%' }),
      ]) });
      expect(metrics?.metrics.every(metric => !/^2026-1\d-/.test(metric.value))).toBe(true);
      const roadmapIndex = generated.slides.findIndex(slide => slide.kind === 'workstream-roadmap');
      const roadmap = layoutPitchPage(generated, generated.slides[roadmapIndex], roadmapIndex);
      const overlap = roadmap.marks.flatMap(mark => mark.kind === 'text' && /Review permissions|Review field feedback/.test(mark.text) ? [mark.box] : []);
      expect(overlap).toHaveLength(2);
      expect(overlap[1].y).toBeGreaterThanOrEqual(overlap[0].y + overlap[0].h);
      expect(xml).toContain('en-US');
      expect(xml).toContain('zh-CN');
    }
  }, 45_000);
});
