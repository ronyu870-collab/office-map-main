// @vitest-environment node
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { createPitchPreset } from '../sample-deck';
import { generateDeckFromOutline } from '../generator';
import { buildStructuredPage } from '../structured-page';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { planPitchOutline } from '../planner';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { layoutPitchPage } from '../themes';
import { auditPitchDeck, pitchGeometryRisks } from '../visual-audit';
import { documentVisuals } from '../document-visuals';
import { parseDocumentBlocks } from '../markdown-deck';
import { compactCatalogForScenario } from '../layout-catalog';
import type { PitchDataPort } from '../server-data';

const ports: PitchDataPort = {
  searchBuildings: async () => [], getMarketTrends: async () => undefined,
  readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
  readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }), searchBrochureHighlights: async () => [],
};

const prompt = `# 研发人才计划与交付方案
## 把培养资源优先投向高价值岗位
### 候选路径评分
| 维度 | 权重 | 联合培养 | 独立培养 |
| --- | --- | --- | --- |
| 岗位匹配 | 60% | 9 | 8 |
| 成本效率 | 40% | 8 | 7 |
### 人才项目战略四象限
- 高投入 × 高价值：联合实验室，分期评审投入
- 低投入 × 低价值：基础讲座列入共享课表
- 高投入 × 低价值：暂缓低匹配项目
- 低投入 × 高价值（首选）：优先落地导师联合培养

## 五阶段推进与分层治理
### 1. 五阶段推进计划
- 第1周｜明确岗位：用岗位画像界定能力要求；交付：岗位清单
- 第2周｜筛选伙伴：复核培养资源与师资；交付：合作名单
- 第3周｜开展试点：用真实课题组织训练；交付：试点记录
- 第4周｜评估成效：评审课题交付与反馈；交付：评估报告
- 第5周｜推广课程：根据反馈安排新班；交付：正式课表
### 2. 三层项目治理机制
- 决策层：审定年度人才计划；机制：季度评审
- 协调层：协调师资与算力；机制：双周联席会
- 执行层：交付训练课题；机制：逐周验收

## 技术分层架构
| 层级 | 核心能力 | SLA 与交付 |
| --- | --- | --- |
| 接入层 | 校验访问请求 | 访问审计 |
| 编排层 | 调度训练任务 | 任务回执 |
| 模型层 | 提供推理服务 | 评测报告 |
| 数据层 | 维护数据版本 | 版本记录 |
| 基础层 | 管理计算资源 | 资源监测 |

## 校园招聘转化
| 阶段 | 人数 | 筛选条件 |
| --- | --- | --- |
| 投递 | 240 | 完成基本信息登记 |
| 初试 | 120 | 达到岗位要求 |
| 复试 | 60 | 通过课题答辩 |
| 录用 | 30 | 完成双向确认 |

## 人才培养的现状与目标
- 现状：各团队单独设计课题，评估口径不同；机制：先统一评分维度
- 目标：导师共同评审真实业务成果；机制：以岗位标准校准反馈

## 标杆客户 STAR 案例
- 客户：示范研发团队
- 情境：新员工需要更快参与研发课题
- 任务：缩短首项交付周期
- 行动：导师陪同完成首轮代码评审
- 结果：培养周期缩短21%，提前9天
- 周期降幅：21%
- 提前交付：9天

## 用反馈闭环改进课程
- 观察：采集面试反馈
- 诊断：归纳岗位差距
- 调整：更新培养课题
- 验证：将复试结果反馈给下一轮观察

## 并行工作流与审批节点
| 工作流 | 责任方 | 第1月 | 第2月 | 第3月 |
| --- | --- | --- | --- | --- |
| 课程设计 | 培训组 | 需求访谈 | 课题设计 | 课程审批 |
| 资源准备 | 技术组 | 环境配置 | 环境配置 | 联合验收 |
`;

it('generates separate sourced consulting pages and exports editable diagrams and searchable PDF text', async () => {
  const plan = await planPitchOutline({ prompt, scenario: 'general-document', documentMode: 'enrich', themeId: 'pine-editorial', commercialSources: false }, ports);
  const transition = plan.slides.findIndex(page => page.kind === 'process-flow');
  expect(transition).toBeGreaterThan(0);
  plan.slides.splice(transition, 0, { id: 'delivery-chapter', title: '五阶段推进与分层治理', kind: 'chapter-divider',
    variant: 'chapter-progress', purpose: '先确定岗位与责任，再验证课题交付', manualPurpose: true });
  const deck = await generateDeckFromOutline(plan, ports);
  const first = (kind: string) => deck.slides.find(page => page.kind === kind);
  const kinds = deck.slides.map(page => page.kind);
  expect(kinds).toEqual(expect.arrayContaining(['decision-matrix', 'matrix-2x2', 'pros-cons-split', 'case-study', 'workstream-roadmap', 'funnel-stages']));
  const matrix = first('matrix-2x2');
  expect(matrix).toMatchObject({ diagram: { axes: { x: '投入', y: '价值' }, focusIndex: 0 } });
  expect(first('decision-matrix')?.subtitle ?? '').not.toMatch(/象限|实验室/);
  expect(kinds.indexOf('matrix-2x2')).toBe(kinds.indexOf('decision-matrix') + 1);
  const workflow = deck.slides.find(page => page.variant === 'stage-sequence');
  expect(workflow).toMatchObject({ diagram: { nodes: expect.arrayContaining([{ period: '第5周', heading: '推广课程', body: '根据反馈安排新班', output: '交付：正式课表' }]) } });
  expect(workflow?.speakerNotes).toContain('交付：正式课表');
  expect(deck.slides[deck.slides.indexOf(workflow!) + 1]).toMatchObject({ kind: 'layered-architecture', speakerNotes: expect.stringContaining('双周联席会') });
  expect(deck.slides.find(page => page.kind === 'layered-architecture' && page.diagram.nodes.length === 5)).toBeTruthy();
  expect(deck.slides.find(page => page.variant === 'method-cycle')).toBeTruthy();
  expect(first('case-study')).toMatchObject({ client: '示范研发团队', facts: expect.arrayContaining([{ label: '周期降幅', value: '21%' }]) });
  expect(first('workstream-roadmap')).toMatchObject({ streams: [
    { owner: '培训组', tasks: expect.arrayContaining([{ label: '课程审批', start: 2, span: 1, milestone: true }]) },
    { owner: '技术组', tasks: expect.arrayContaining([expect.objectContaining({ label: '环境配置', start: 0, span: 2 })]) },
  ] });
  const agenda = deck.slides.filter(page => page.kind === 'agenda');
  expect(agenda).toHaveLength(1);
  expect(agenda[0].items.map(item => item.title)).not.toContain(deck.title);
  expect(agenda[0].items).toHaveLength(8);
  expect(agenda[0].items.every(item => Boolean(item.summary))).toBe(true);
  expect(first('chapter-divider')).toMatchObject({ chapter: 2, progress: agenda[0].items.map(item => item.title) });
  const layout = deck.slides.map((page,i) => layoutPitchPage(deck, page, i));
  expect(layout[kinds.indexOf('funnel-stages')].marks).toContainEqual(expect.objectContaining({ kind: 'text', text: '转化率 50%' }));
  expect(layout[kinds.indexOf('workstream-roadmap')].marks.filter(mark => mark.kind === 'polygon')).toHaveLength(2);
  expect(auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
  const risks = deck.slides.flatMap((page, i) => pitchGeometryRisks(deck, page, i).map(issue => [i + 1, issue]));
  expect(risks).toEqual([]);
  const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
  const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
  expect((await PDFDocument.load(pdf)).getPageCount()).toBe(deck.slides.length);
  for (const [i, page] of deck.slides.entries()) {
    if (!('diagram' in page)) continue;
    const slide = await zip.file(`ppt/slides/slide${i + 1}.xml`)!.async('string');
    expect(slide).toContain('<p:grpSp>');
    expect(slide).toContain('txBox="1"');
    expect(slide.replace(/<[^>]+>/g, '').replaceAll('\u00a0', ' ')).toContain(page.diagram.nodes[0].heading);
    expect(slide).not.toContain('<p:pic>');
    const notes = await zip.file(`ppt/notesSlides/notesSlide${i + 1}.xml`)!.async('string');
    expect(notes).toContain(page.diagram.nodes[0].body);
  }
  // Count business layouts by variant, never by the number of slides or decorations.
  const editable = new Set<string>();
  for (const [i, page] of deck.slides.entries()) {
    if (!('diagram' in page) && !['decision-matrix', 'workstream-roadmap', 'case-study'].includes(page.kind)) continue;
    const xml = await zip.file(`ppt/slides/slide${i + 1}.xml`)!.async('string');
    expect(xml).toContain('<p:sp>');
    expect(xml).toContain('<a:t>');
    editable.add(page.variant);
  }
  const office = createPitchPreset('law-firm', 'bilingual').deck;
  const native = await JSZip.loadAsync(await exportPitchV2Pptx(office));
  for (const [i, page] of office.slides.entries()) {
    if (!['cost-waterfall', 'positioning-matrix', 'location-schematic', 'stacking-plan', 'credentials-team'].includes(page.kind)) continue;
    const xml = await native.file(`ppt/slides/slide${i + 1}.xml`)!.async('string');
    expect(xml).toContain('<p:sp>');
    expect(xml).toContain('<a:t>');
    expect(xml).not.toContain('<p:pic>');
    editable.add(page.variant);
  }
  expect(editable.size).toBeGreaterThanOrEqual(14);
  if (process.env.PITCH_CONSULTING_OUTPUT) {
    for (const [filename, buffer] of [['consulting.pptx', pptx], ['consulting.pdf', pdf], ['deck.json', JSON.stringify(deck)]] as const)
      await writeFile(join(process.env.PITCH_CONSULTING_OUTPUT, filename), buffer);
  }
}, 60_000);

it('fits six authored stages and does not infer funnel conversions from increasing counts', () => {
  const blocks = parseDocumentBlocks(Array.from({ length: 6 }, (_, i) => `- 第${i + 1}周｜阶段${i + 1}：核对各团队交付；交付：工作记录`));
  const [flow] = documentVisuals('推进计划', blocks, 'zh');
  expect(flow).toMatchObject({ kind: 'process-flow', diagram: { nodes: expect.arrayContaining([expect.objectContaining({ period: '第6周' })]) } });
  expect(auditPitchDeck({ title: '交付', themeId: 'warm-atelier', slides: [flow] })).toEqual([]);
  expect(documentVisuals('销售转化', parseDocumentBlocks(['- 初筛（2家）：基本条件', '- 入围（4家）：核验需求']), 'zh')).toEqual([]);
  const choices = compactCatalogForScenario('project-review').flatMap(item => item.variants);
  for (const variant of ['strategy-quadrants', 'stage-taper', 'paired-columns', 'stage-sequence', 'method-cycle',
    'swimlane-gantt', 'layer-stack', 'editorial-case', 'narrative-index', 'board-brief', 'weighted-bars',
    'decision-table', 'horizontal-milestones', 'governance-split']) expect(choices).toContain(variant);
});


it('recognizes numbered plain-text subheads and keeps a quadrant outside an unheaded scoring table', async () => {
  const raw = prompt.replace('### 1. 五阶段推进计划', '1. 五阶段推进计划')
    .replace('### 2. 三层项目治理机制', '2. 三层项目治理机制').replace('### 候选路径评分', '')
    .replace('### 人才项目战略四象限', '');
  const outline = await planPitchOutline({ prompt: raw, scenario: 'general-document', documentMode: 'enrich', commercialSources: false }, ports);
  const deck = await generateDeckFromOutline(outline, ports);
  const kinds = deck.slides.map(page => page.kind);
  expect(kinds.indexOf('decision-matrix')).toBeGreaterThan(0);
  expect(kinds.indexOf('matrix-2x2')).toBe(kinds.indexOf('decision-matrix') + 1);
  expect(kinds.indexOf('layered-architecture')).toBe(kinds.indexOf('process-flow') + 1);
  const matrix = deck.slides[kinds.indexOf('decision-matrix')];
  expect(matrix.subtitle ?? '').not.toContain('象限');
  expect(matrix.speakerNotes).not.toContain('低投入');
});

it('keeps the original actions, outputs and stage numbering across a dense six-stage sequence', () => {
  const action = '逐项复核交付记录与负责人意见，保留原始资料并对照约定核查工作结果。'.repeat(2);
  const blocks = parseDocumentBlocks(Array.from({ length: 6 }, (_, i) =>
    `- 第${i + 1}周｜评审环节${i + 1}：${action}；交付：评审报告`));
  const flows = documentVisuals('评审流程', blocks, 'zh').filter(page => page.kind === 'process-flow');
  expect(flows.map(page => page.diagram.nodes.length)).toEqual([3, 3]);
  expect(flows.map(page => page.diagram.startAt)).toEqual([1, 4]);
  expect(flows.every(page => page.diagram.nodes.every(node => node.body === action) && page.speakerNotes?.includes(action))).toBe(true);
  for (const page of flows) expect(auditPitchDeck({ title: '评审', themeId: 'warm-atelier', slides: [page] })).toEqual([]);
});

it('checks the owner, span and approval against the same workstream in a period matrix', () => {
  const raw = prompt.slice(prompt.indexOf('| 工作流 |'));
  const pages = documentVisuals('并行计划', parseDocumentBlocks(raw.split('\n')), 'zh');
  const page = pages.find(slide => slide.kind === 'workstream-roadmap')!;
  const boundary = { sources: [raw], ledger: buildVerifiedFactLedger({ sourceText: raw }) };
  const { id, kind, variant, title } = page;
  const base = { id, kind, variant, title };
  const copy = { periods: page.periods, streams: page.streams };
  expect(buildStructuredPage(copy, base, boundary)).toBeDefined();
  const [first, second] = page.streams;
  expect(buildStructuredPage({ ...copy, streams: [{ ...first, owner: second.owner }, second] }, base, boundary)).toBeUndefined();
  expect(buildStructuredPage({ ...copy, streams: [first, { ...second, tasks: [{ ...second.tasks[0], span: 3 }] }] }, base, boundary)).toBeUndefined();
});

it('infers the axes from descriptions even when each heading is a strategy and the dimensions switch order', () => {
  const pages = documentVisuals('资源配置', parseDocumentBlocks([
    '- 集中投入：高成本、高增长；按月评审',
    '- 优先锁定：高增长、低成本；先行推广',
    '- 维持运转：低成本、低增长；持续跟踪',
    '- 控制投入：低增长、高成本；阶段退出',
  ]), 'zh');
  expect(pages[0]).toMatchObject({ kind: 'matrix-2x2', diagram: { axes: { x: '成本', y: '增长' }, focusIndex: 0 } });
});
