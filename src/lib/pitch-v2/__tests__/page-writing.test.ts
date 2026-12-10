import { describe, expect, it, vi } from 'vitest';
import { compactCatalogForScenario, isScenarioLayout } from '../layout-catalog';
import type { OutlineSlideDraft, PitchMarketSnapshot, PitchOutlinePlan } from '../outline-types';
import { preparePitchPageWriting, writePitchPage } from '../page-writing';
import { collectPitchPageFacts } from '../page-writing-evidence';
import type { PitchBuilding } from '../server-data';
import { pitchSlideSchema, pitchVariants } from '../types';

type Kind = OutlineSlideDraft['kind'];
const draft = (kind: Kind, id: string = kind): OutlineSlideDraft => ({
  id, kind, variant: pitchVariants[kind][0], title: kind, purpose: 'Review the relevant facts',
});
const building: PitchBuilding = {
  id: 'first', name: '源汇中心', submarket: '中关村', grade: 'A', completionYear: 2011,
  quarterLabel: '2026-Q3', totalArea: 15234, effectiveRent: 475.123456, vacancyRate: 0.075,
  photoSrc: 'https://photos.example/project.png',
};
const market: PitchMarketSnapshot = {
  quarterLabel: '2026-Q3',
  series: [
    { name: '望京', metric: 'rent', categories: ['2026-Q2', '2026-Q3'], values: [332, 312.28] },
    { name: '金融街', metric: 'vacancy', categories: ['2026-Q2', '2026-Q3'], values: [0.08, 0.093] },
    { name: '望京', metric: 'vacancy', categories: ['2026-Q2', '2026-Q3'], values: [0.105, 0.103] },
  ],
  headlineMetrics: [
    { label: '望京净有效租金', value: '312.28 元/㎡/月', detail: '2026-Q3' },
    { label: '金融街空置率', value: '9.3%', detail: '2026-Q3' },
    { label: '望京空置率', value: '10.3%', detail: '2026-Q3' },
  ],
  sourceNote: '正式统计',
};

function plan(slides: OutlineSlideDraft[], overrides: Partial<PitchOutlinePlan> = {}): PitchOutlinePlan {
  return {
    title: '业务资料', clientSummary: '汇报', prompt: '做个汇报', scenario: 'leasing-agency', authoring: 'guided',
    themeId: 'colliers-official', assumptions: { areaSqm: 5500, termMonths: 36, depositMonths: 0, fitOutPerSqm: 0 },
    candidates: [], slides, dataNotes: [], engineMode: 'structured', ...overrides,
  };
}

async function page(kind: Kind, text: string, extra: Partial<Parameters<typeof preparePitchPageWriting>[0]> = {}) {
  const slide = draft(kind);
  const input = plan([slide], { intake: { materials: [{ name: '原业务材料.md', text }], answers: [] } });
  const writing = await preparePitchPageWriting({ plan: input, buildings: [], highlights: [], ...extra });
  return pitchSlideSchema.parse(writePitchPage(slide, writing));
}

describe('source-grounded pages', () => {
  it('renders market readings with their periods and units', async () => {
    const slide = await page('market-overview', '建议：金融街逐楼核对真实交付条件', { market });
    expect(slide).toMatchObject({
      kind: 'market-overview', periodLabel: '2026-Q3', takeaway: '金融街逐楼核对真实交付条件',
      submarkets: expect.arrayContaining([{ name: '望京', rent: '312.28 元/㎡/月', vacancy: '10.3%', signal: '—', supply: '—' }]),
      trends: expect.arrayContaining([expect.objectContaining({ trend: '2026-Q2 332 元/㎡/月 → 2026-Q3 312.28 元/㎡/月' })]),
    });
    const draftPage = { ...draft('market-overview'), variant: 'pulse-submarkets' };
    const writing = await preparePitchPageWriting({ plan: plan([draftPage]), buildings: [], highlights: [], market });
    const capture = vi.fn();
    expect(writePitchPage(draftPage, writing, [], capture)).toMatchObject({
      variant: 'pulse-submarkets', submarkets: expect.arrayContaining([expect.objectContaining({ name: '望京' })]),
    });
    expect(capture).toHaveBeenCalledWith({ name: '望京', metric: 'rent', periods: ['2026-Q3'] });
    expect(capture.mock.calls.flatMap(([use]) => use.periods)).not.toContain('2026-Q2');
  });

  it('uses the authorized project image and its actual highlights', async () => {
    const slide = await page('project-highlights', '项目：源汇中心\n定位：面向研发团队办公', {
      buildings: [building],
      highlights: [
        { buildingName: building.name, title: '客梯', excerpt: '客梯采用分组控制', source: '楼书.pdf' },
        { buildingName: building.name, title: '电力', excerpt: '预留独立机房', source: '楼书.pdf' },
        { buildingId: building.id, buildingName: building.name, title: '车位', excerpt: '有地下停车区', source: '楼书.pdf' },
        { buildingName: '另一个项目', title: '健身中心', excerpt: '该项目设有专门的健身中心', source: '另一份楼书.pdf' },
      ],
    });
    expect(slide).toMatchObject({
      kind: 'project-highlights', projectName: building.name, image: { src: building.photoSrc, alt: building.name },
      highlights: [{ heading: '客梯', body: '客梯采用分组控制' }, { heading: '电力', body: '预留独立机房' }, { heading: '车位', body: '有地下停车区' }],
    });
    expect(JSON.stringify(slide)).not.toContain('健身中心');
  });

  it('uses abstract brand artwork when project facts are available without a verified photo', async () => {
    const slide = await page('project-highlights', [
      '项目名为源汇中心', '定位：研发办公', '优势：独立接待', '优势：能耗分项计量', '优势：独立门禁',
    ].join('\n'), { buildings: [{ ...building, photoSrc: undefined }] });
    expect(slide).toMatchObject({ kind: 'project-highlights', projectName: '源汇中心', highlights: expect.any(Array),
      image: { src: expect.stringContaining('brand-rings') },
    });
  });

  it('uses only the bound project and its evidence on a single-property highlights page', async () => {
    const edited = { ...draft('project-highlights'), buildingId: building.id };
    const another = { ...building, id: 'second', name: '远潮中心', photoSrc: 'https://photos.example/unrelated.png' };
    const writing = await preparePitchPageWriting({
      plan: plan([edited], { prompt: '项目：远潮中心', intake: {
        answers: [],
        materials: [
          { name: '远潮楼书.md', text: '项目：远潮中心；定位：跨境贸易总部；亮点：远潮专属会务大厅' },
          { name: '源汇楼书.md', text: '项目：源汇中心；定位：面向研发团队' },
        ],
      } }),
      buildings: [another, building],
      highlights: ['装卸区', '交通', '电梯'].map(title =>
        ({ buildingId: building.id, buildingName: building.name, title, excerpt: `源汇的${title}可安排核验`, source: '源汇楼书.md' })),
    });
    const result = writePitchPage(edited, writing, [building]);
    expect(result).toMatchObject({ kind: 'project-highlights', projectName: building.name, positioning: '面向研发团队',
      image: { src: building.photoSrc, alt: building.name } });
    expect(JSON.stringify(result)).not.toMatch(/远潮|跨境贸易|会务大厅/);

    const sparse = await preparePitchPageWriting({ plan: writing.evidence.plan, buildings: [another, building], highlights: [] });
    const pending = writePitchPage(edited, sparse, [building]);
    expect(pending).toMatchObject({ kind: 'freeform' });
    expect(JSON.stringify(pending)).not.toMatch(/远潮|跨境贸易|会务大厅/);
  });

  it('assembles a team from member records', async () => {
    const slide = await page('team-roster', [
      '| 姓名 | 职务 | 分工 | 履历 | 资质 |',
      '| --- | --- | --- | --- | --- |',
      '| 方启明 | 项目经理 | 方案统筹 | 主持交割 | MRICS |',
      '| 许言 | 研究顾问 | 资料核验 | 研究支持 | — |',
      '| 吕庄 | 交付顾问 | 现场核验 | 楼宇尽调 | PMP |',
    ].join('\n'));
    expect(slide).toMatchObject({ kind: 'team-roster', members: [
      { name: '方启明', title: '项目经理', roleTag: '方案统筹', credentials: ['MRICS'] },
      { name: '许言', roleTag: '资料核验', credentials: ['—'] },
      { name: '吕庄', credentials: ['PMP'] },
    ] });
  });

  it('maps the demands and responses without inventing claims', async () => {
    const slide = await page('value-proposition', [
      '客户背景：业务分散运作', '服务承诺：交付投标条件对照表',
      '需求：压缩审批时间；响应：统一审批清单',
      '需求：规范书面回访；响应：采用同一回访记录',
      '需求：并行资料审阅；响应：提交短名单底稿',
      '优势：租户画像；说明：用既定政策筛选；指标：4 类租户',
      '优势：交付经验；说明：安排本地团队；指标：12 次评估',
      '优势：市场信息；说明：研究团队主导分析；指标：2 份报告',
    ].join('\n'));
    expect(slide).toMatchObject({ kind: 'value-proposition',
      demands: expect.arrayContaining([{ need: '压缩审批时间', response: '统一审批清单' }]),
      pillars: expect.arrayContaining([{ stat: '4 类租户', heading: '租户画像', body: '用既定政策筛选' }]),
      commitment: '交付投标条件对照表',
    });
  });

  it('renders explicit non-lease options and source-backed recommendations', async () => {
    const slide = await page('scenario-options', [
      '决策：先并行验证',
      '方案：先并行验证；说明：各团队留出安全余量；优势：便于复核；风险：协调成本；指标：USD 150,000',
      '方案：分期验证；说明：先接入少数场景；优势：人员较少；风险：周期较长；指标：CAD 95,000',
    ].join('\n'));
    expect(slide).toMatchObject({ kind: 'scenario-options', scenarios: [
      { name: '先并行验证', recommended: true, metric: 'USD 150,000', benefits: ['便于复核'], considerations: ['协调成本'] },
      { name: '分期验证', metric: 'CAD 95,000', benefits: ['人员较少'], considerations: ['周期较长'] },
    ] });
  });

  it('renders a single real case with no unrelated image', async () => {
    const slide = await page('case-study', '客户：晴川运营；区域：杭州；服务：合规服务；规模：35 家门店；结果：收回 EUR 174,352.50');
    expect(slide).toMatchObject({ kind: 'case-study', variant: 'track-record', client: '晴川运营', outcome: '收回 EUR 174,352.50',
      facts: [{ value: '杭州' }, { value: '合规服务' }, { value: '35 家门店' }],
    });
    expect(slide).not.toHaveProperty('image');
  });

  it('renders the requested editorial variant when the source supports a full single-case story', async () => {
    const slide = await page('case-study', [
      '客户：晴川运营；区域：杭州；服务：合规服务；规模：35 家门店；挑战：原始台账分散；做法：按门店归档凭证；结果：收回 EUR 174,352.50',
      '客户：清野科技；区域：苏州；服务：排期核对；结果：按期完成复盘',
    ].join('\n'));
    expect(slide).toMatchObject({
      kind: 'case-study', variant: 'editorial-case', client: '晴川运营', challenge: '原始台账分散',
      strategy: '按门店归档凭证', outcome: '收回 EUR 174,352.50', image: { src: expect.stringContaining('brand-rings') },
    });
    expect(slide).not.toHaveProperty('records');
  });

  it('offers the weighted decision chart only in scenarios where it can use comparable rents', () => {
    expect(compactCatalogForScenario('executive-report').find(({ kind }) => kind === 'decision-matrix')?.variants)
      .toEqual(['three-pillar-verdict']);
    expect(isScenarioLayout('project-review', 'decision-matrix', 'weighted-bars')).toBe(false);
    expect(isScenarioLayout('site-selection', 'decision-matrix', 'weighted-bars')).toBe(true);
  });

  it('preserves the fee units from headers and currencies as written', async () => {
    const slide = await page('fee-structure', [
      '收费口径：两笔费用独立核算', '服务承诺：由委托方验收',
      '| 阶段 | 金额 (USD) | 交付成果 | 结算节点 |',
      '| 资料审核 | 22000 | 审核清单 | 书面确认 |',
      '| 交割审查 | EUR 18,256.25 | 风险登记 | 签收时 |',
    ].join('\n'));
    expect(slide).toMatchObject({ kind: 'fee-structure', basis: '两笔费用独立核算', rows: [
      { stage: '资料审核', fee: '22000 USD', deliverable: '审核清单', trigger: '书面确认' },
      { stage: '交割审查', fee: 'EUR 18,256.25', deliverable: '风险登记', trigger: '签收时' },
    ] });
  });

  it('lays out stated workstream periods', async () => {
    const slide = await page('workstream-roadmap', [
      '工作流：运营；任务：完成材料整理；开始：2026-11-02；截止：2026-11-06',
      '工作流：交付；任务：核对报表；开始：2026-11-06',
      '工作流：交付；任务：主管验收；开始：2026-11-13',
      '里程碑：验收材料归档',
    ].join('\n'));
    expect(slide).toMatchObject({ kind: 'workstream-roadmap', periods: ['2026-11-02', '2026-11-06', '2026-11-13'],
      streams: [
        { name: '运营', tasks: [{ label: '完成材料整理', start: 0, span: 2 }] },
        { name: '交付', tasks: [{ label: '核对报表', start: 1, span: 1 }, { label: '主管验收', start: 2, span: 1 }] },
      ],
      checkpoint: { value: '验收材料归档' },
    });
  });
});

describe('source-grounded page boundaries', () => {
  it('carries structured legacy attachment terms with units only into commercial writing', () => {
    const input = { plan: plan([draft('project-highlights')], { briefMaterial: {
      markets: [], quotes: [{ name: '源汇中心', dailyRent: 4.25, managementFee: 18, rentFreeMonths: 0 }],
      termMonths: 30,
    } }), buildings: [], highlights: [] };
    const office = collectPitchPageFacts(input, true);
    expect(office).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'asking', value: '4.25 元/㎡/天' }),
      expect.objectContaining({ field: 'spec', value: '0 个月' }),
      expect.objectContaining({ field: 'lease', value: '30 个月' }),
    ]));
    expect(collectPitchPageFacts(input, false)).toEqual([]);
  });

  it('ignores stale office sources and publishes only English copy in an English internal report', async () => {
    const slide = draft('freeform', 'outcomes');
    const writing = await preparePitchPageWriting({
      plan: plan([slide], { scenario: 'executive-report', language: 'en', prompt: '成果：部署手册已按期交付',
        intake: { materials: [{ name: 'Results.txt', text: 'Revenue: USD 894,632.55' }], answers: [{ id: 'kpi-results', value: 'Closed 62 renewals' }] } }),
      buildings: [building], market, highlights: [{ buildingName: building.name, title: '公交', excerpt: '步行即达', source: '楼书' }],
    });
    const rendered = writePitchPage(slide, writing);
    expect(rendered).toMatchObject({ kind: 'freeform', sections: expect.arrayContaining([
      { heading: 'Closed renewals', body: '62' },
      { heading: 'Revenue', body: 'USD 894,632.55' },
    ]) });
    expect(writing.facts.some(fact => fact.value === '部署手册已按期交付')).toBe(true);
    expect(JSON.stringify(rendered)).not.toMatch(/\p{Script=Han}|312\.28|5500/u);
  });

  it('reports conflicting budget sources in their original currency and time unit', async () => {
    const slide = draft('fee-structure');
    const writing = await preparePitchPageWriting({ plan: plan([slide], {
      prompt: '预算：CAD 18,000 / month',
      intake: { answers: [{ id: 'budget', value: 'USD 12,500 / month' }], materials: [] },
    }), buildings: [], highlights: [] });
    expect(writePitchPage(slide, writing)).toMatchObject({
      kind: 'freeform',
      sourceNote: expect.stringMatching(/引导回答 USD 12,500 \/ month \/ 用户说明 CAD 18,000 \/ month/),
    });
  });

  it('ignores model-added values and inaccessible IDs and tolerates provider failure', async () => {
    const slide = draft('freeform', 'outcomes');
    const write = vi.fn().mockResolvedValue({ pages: [{ pageId: slide.id, factIds: ['f999'] }], figures: ['USD 200,000'] });
    const input = { plan: plan([slide], { prompt: '成果：订单通过财务核验' }), buildings: [], highlights: [], write };
    const writing = await preparePitchPageWriting(input);
    const rejected = writePitchPage(slide, writing);
    expect(writing).toMatchObject({ engineMode: 'structured', fallback: true });
    expect(write).toHaveBeenCalledOnce();
    expect(JSON.stringify(rejected)).not.toContain('200,000');
    expect(rejected).toMatchObject({ sections: [{ heading: '成果', body: '订单通过财务核验' }] });
    const timedOut = await preparePitchPageWriting({ ...input, write: vi.fn().mockRejectedValue(new Error('timeout')) });
    expect(writePitchPage(slide, timedOut)).toEqual(rejected);
  });

  it('lets the model reorder supplied facts on the page', async () => {
    const slide = draft('key-points', 'outcomes');
    const writing = await preparePitchPageWriting({
      plan: plan([slide], { prompt: '成果：签收验收材料\n成果：完成付款' }), buildings: [], highlights: [],
      write: async ({ brief }) => {
        const payload = JSON.parse(brief) as { facts: { id: string; text: string }[] };
        return { pages: [{ pageId: slide.id, factIds: [payload.facts[1].id, payload.facts[0].id] }] };
      },
    });
    expect(writing).toMatchObject({ engineMode: 'ai' });
    expect(writePitchPage(slide, writing)).toMatchObject({ points: [{ body: '完成付款' }, { body: '签收验收材料' }] });
  });

  it('keeps interview preferences separate from actual results and quotes', async () => {
    const slide = draft('freeform', 'outcomes');
    const writing = await preparePitchPageWriting({
      plan: plan([slide], { intake: { materials: [], answers: [{ id: 'focus:kpi-results', value: '收入与利润' }] } }),
      buildings: [], highlights: [],
    });
    expect(writePitchPage(slide, writing)).toMatchObject({ sections: [
      { heading: '关注事项', body: '收入与利润' }, { heading: '成果', body: '待补充' },
    ] });
  });

  it('only presents a bilingual result once when also supplied separately', async () => {
    const slide = draft('freeform', 'outcomes');
    const writing = await preparePitchPageWriting({
      plan: plan([slide], { language: 'bilingual', prompt: '成果：完成 27 场培训', intake: { materials: [],
        answers: [{ id: 'kpi-results', value: '完成 27 场培训 / Delivered 27 workshops' }],
      } }), buildings: [], highlights: [],
    });
    expect(writePitchPage(slide, writing)).toMatchObject({ sections: [
      { body: '完成 27 场培训 / Delivered 27 workshops' },
    ] });
  });

  it('keeps prose outcomes out of large metric cells in an executive summary', async () => {
    const slide = await page('executive-summary', [
      '决策：确认下季度培训安排', '收入：EUR 73,900', '完成率：86%',
      '成果：材料统一归档 / Filed all records centrally', '卡点：现场讲师仍需候选人', '下一步：确认排期',
    ].join('\n'));
    expect(slide).toMatchObject({ kind: 'executive-summary', metrics: [
      { value: 'EUR 73,900' }, { value: '86%' },
    ], rationale: expect.arrayContaining([{ body: '材料统一归档 / Filed all records centrally' }].map(note => expect.objectContaining(note))) });
  });

  it('filters confidential content and only marks the missing information once', async () => {
    const slide = await page('team-roster', '姓名：方启明；分工：方案统筹\n## 内部备注\n姓名：高私密\n底价：88 万美元');
    expect(slide).toMatchObject({ kind: 'freeform', sections: [
      { heading: '方启明', body: '方案统筹' }, { heading: '姓名', body: '待补充' },
    ] });
    expect(JSON.stringify(slide)).not.toMatch(/88|高私密|内部备注/);
  });

  it('returns a single confirmation field when all questions are skipped', async () => {
    const slide = await page('fee-structure', ' ');
    expect(slide).toMatchObject({ kind: 'freeform', sections: [{ heading: '费用', body: '待补充' }] });
  });
});

describe('guided source allocation', () => {
  it('keeps records in two independently uploaded files with the same name separate', async () => {
    const slide = draft('case-study');
    const writing = await preparePitchPageWriting({ plan: plan([slide], { intake: {
      answers: [],
      materials: [
        { name: '交付纪要.txt', text: '客户：华光；区域：沈阳；服务：流程梳理；结果：提前 12 天完成' },
        { name: '交付纪要.txt', text: '客户：潮信；区域：苏州；服务：人员培训；结果：完成 7 场复训' },
      ],
    } }), buildings: [], highlights: [] });
    expect(writePitchPage(slide, writing)).toMatchObject({ variant: 'track-record', records: [
      { client: '华光', location: '沈阳', service: '流程梳理', highlight: '提前 12 天完成' },
      { client: '潮信', location: '苏州', service: '人员培训', highlight: '完成 7 场复训' },
    ] });
  });

  it('prioritizes named, quantitative KPIs and assigns results and decisions to separate pages', async () => {
    const summary = draft('executive-summary', 'summary');
    const outcomes = draft('key-points', 'outcomes');
    const metrics = { ...draft('kpi-showcase', 'metrics'), title: '关键指标与实际达成', purpose: '关键指标与实际达成' };
    const writing = await preparePitchPageWriting({
      plan: plan([summary, outcomes, metrics], { scenario: 'executive-report', prompt: [
        '建议：批准第二阶段试点',
        '季度营收8,320万元，同比增长12.4%',
        '成果：交付手册已通过区域验收',
        '汇报期间：2026-Q3',
      ].join('\n'), intake: { materials: [{ name: '指标.csv', text: '指标名称,实际值\n巡检通过率,96.2%' }], answers: [] } }),
      buildings: [], highlights: [],
    });
    const rendered = [summary, outcomes, metrics].map(item => writePitchPage(item, writing));
    expect(rendered[2]).toMatchObject({
      kind: 'kpi-showcase', title: '季度营收与同比增长', metrics: [
        { label: '季度营收', value: '8,320万元' }, { label: '同比增长', value: '12.4%' }, { label: '巡检通过率', value: '96.2%' },
      ],
    });
    expect(JSON.stringify(rendered[0])).toContain('批准第二阶段试点');
    expect(JSON.stringify(rendered[1])).toContain('交付手册已通过区域验收');
    expect(JSON.stringify(rendered.slice(0, 2))).not.toMatch(/8,320万元|12\.4%|96\.2%/);
    expect(JSON.stringify(rendered.slice(1))).not.toContain('批准第二阶段试点');
  });

  it('pairs sourced blockers and corrective actions in a compact format', async () => {
    const constraint = { ...draft('value-proposition', 'constraints'), title: '主要卡点与应对', purpose: '主要卡点与应对' };
    const other = draft('key-points', 'risks');
    const writing = await preparePitchPageWriting({
      plan: plan([constraint, other], { scenario: 'project-review', prompt: [
        '卡点：数据交付未通过集成测试',
        '应对措施：回放接口日志并安排联合复测',
        '改进项：权限复核遗漏西区团队；改进措施：上线审批前加入属地核对环节',
      ].join('\n') }), buildings: [], highlights: [],
    });
    expect(writePitchPage(constraint, writing)).toMatchObject({ kind: 'key-points', points: [
      { heading: '数据交付', body: expect.stringContaining('回放接口日志并安排联合复测') },
      { body: expect.stringContaining('上线审批前加入属地核对环节') },
    ] });
    expect(JSON.stringify(writePitchPage(other, writing))).not.toMatch(/联合复测|属地核对环节/);
  });

  it('retains a manually entered purpose and prefers factual support for its custom topic', async () => {
    const manual = { ...draft('freeform', 'custom'), title: '现场复核', customTopic: '消防验收', manualPurpose: true as const,
      purpose: '先说明消防验收的参加单位，再核对复测安排。' };
    const writing = await preparePitchPageWriting({
      plan: plan([manual], { prompt: '成果：交付课程完成复核\n资料要点：消防验收由物业和总包双方参加' }), buildings: [], highlights: [],
    });
    expect(writePitchPage(manual, writing)).toMatchObject({ title: '现场复核', sections: [
      { body: manual.purpose },
      { body: '消防验收由物业和总包双方参加' },
      { body: '交付课程完成复核' },
    ] });
  });

  it('keeps explicitly long reviews useful when the only nearby fact is already on another page', async () => {
    const owners = draft('key-points', 'constraints');
    const followUp = draft('key-points', 'risks');
    const writing = await preparePitchPageWriting({
      plan: plan([owners, followUp, ...Array.from({ length: 6 }, (_, index) => draft('cover', `shell-${index}`))], {
        scenario: 'project-review', pageCount: 8,
        prompt: '卡点：审批权限尚未统一；应对：联合核对两地审批流程',
      }),
      buildings: [], highlights: [],
    });
    const second = writePitchPage(followUp, writing);
    expect(second).toMatchObject({ kind: 'key-points', points: expect.arrayContaining([
      { heading: '影响范围', body: '确认受阻的交付和受影响团队' },
      { heading: '处置与跟进', body: '确定处置负责人和复核节点' },
    ]) });
    expect(JSON.stringify(second)).not.toMatch(/审批权限尚未统一|联合核对两地审批流程/);
  });
});
