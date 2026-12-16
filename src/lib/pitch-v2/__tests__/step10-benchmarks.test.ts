// @vitest-environment node
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Document, Packer, Paragraph } from 'docx';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SlideFrame } from '@/src/components/pitch-v2/SlideFrame';
import { safeTextWidth } from '@/src/lib/shared-intelligence/design/spec';
import frameStyles from '@/src/components/pitch-v2/presentation.module.css';
import { presentationFromDeck, presentationDeckSchema } from '../presentation';
import { SlideCanvas } from '@/src/components/pitch-v2/SlideCanvas';
import styles from '@/src/components/pitch-v2/pitch-v2.module.css';
import { expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { readPitchBriefDocument } from '../brief-files';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import { pitchMediaIdentity, pitchSlideImages } from '../image-source';
import { cleanPitchText } from '../intake';
import { planPitchOutline } from '../planner';
import { refinePitchDeck } from '../refine';
import type { PitchDataPort } from '../server-data';
import { bilingualBodyLines, estimatePitchTextWidth, pitchProtectedRanges, pitchTextLeading } from '../text-layout';
import { pitchCanvas } from '../themes';
import { applyPitchTheme } from '../theme-covers';
import { pitchDeckSchema, pitchThemeIds } from '../types';
import { auditPitchDeck, pitchGeometryRisks } from '../visual-audit';

// Reproducible fictional inputs. No credentials or live tenant data in CI.
const ports: PitchDataPort = {
  searchBuildings: async () => [], getMarketTrends: async () => undefined,
  readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
  readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }), searchBrochureHighlights: async () => [],
};
const owner = '过去一个季度，园区共接待86组客户，其中42组在第一次看房后没有继续沟通。访谈显示，来访者从地铁站出来后很难辨认主入口，接待台远离电梯，雨天需要绕行室外广场。大堂座位空置，楼上会议室却常常订不到，访客等候时无法快速接入网络。第二个问题是样板层只展示工位数量，客户看不到研发、销售和管理团队各自的协作方式。第三个问题是商务条款缺少统一口径，带看人员只报租金，没有说明公摊、空调延时和公共会议室如何收费，导致客户在预算审批时反复询价。建议先改造入口和样板层，把日常服务拆成可核算的套餐，带看时同步演示预订流程，离场前提供一张费用清单。四周后对比预约、到访和二次洽谈的转化率，再决定是否扩大施工范围。每周由运营负责人复核退订原因，并将反馈同步给招商团队。';
const lab = '电池测试团队与控制系统团队目前分散在两个园区，样件往返需要人工签收。每次切换测试工位都要复核条码、台账和预约记录，导致夜间测试经常延迟。研发负责人建议把两个团队放在相邻楼层，保留独立的样件交接窗口，并把共享会议室布置在公共走廊。首期入驻由项目办公室统一编排，先迁软件仿真和联合评审，再根据第三方验收结果迁入测试设备。新址启用之前保留旧址预约权限，以便遇到延期时继续开展既定课题。搬迁工作按周形成问题清单，逐项明确责任和完成期限。启用后按月度复核一次工位利用率、重复预约和样件流转时间，以此作为下一阶段扩充面积的依据之一。';
it('仅在整句能分行放下时调整双语正文，保留原有换行和数值', () => {
  const pair = '成本下降5.25%。 Costs fell 5.25%.';
  expect(bilingualBodyLines(pair, 160, 42, 14)).toBe('成本下降5.25%。\nCosts fell 5.25%.');
  expect(bilingualBodyLines(pair, 600, 42, 14)).toBeUndefined();
  expect(bilingualBodyLines(pair, 160, 22, 14)).toBeUndefined();
  expect(bilingualBodyLines(pair, 70, 80, 14)).toBeUndefined();
  expect(bilingualBodyLines(pair.replace('。 ', '。\n'), 160, 42, 14)).toBeUndefined();
  expect(bilingualBodyLines('Cap Rate 5.25% 与 Net Absorption 对比。', 160, 42, 14)).toBeUndefined();
});

it('双语正文的数量与单位不可拆行', () => {
  for (const phrase of ['12.6 万平方米', '3.2个百分点', 'USD 2.4 million', '12000 sqm', '5.25%']) {
    expect(pitchProtectedRanges(phrase)).toEqual([{ start: 0, end: phrase.length }]);
  }
});

const cases = [
  ['selection', '1765.5', `# 研发总部选址与财务决策
## 望京在通勤和成本之间更均衡
### 候选方案评分
| 维度 | 权重 | 望京 | 国贸 |
| --- | --- | --- | --- |
| 空间适配 | 60% | 9 | 8 |
| 租赁成本 | 40% | 8 | 7 |
### 选址战略四象限
- 高投入 × 高价值：国贸保留比价
- 低投入 × 低价值：远郊暂缓考察
- 高投入 × 低价值：淘汰老旧楼宇
- 低投入 × 高价值（首选）：优先谈判望京
## 望京商务谈判降本桥
- 起点｜标准口径总支出：1956.2 万元
- 调整项 1｜额外免租：-128.7 万元
- 调整项 2｜装修补贴：-44.0 万元
- 调整项 3｜空调折扣：-18.0 万元
- 终点｜谈判目标净总成本：1765.5 万元
## 逐级缩小选址范围
| 阶段 | 数量 | 筛选条件 |
| --- | --- | --- |
| 初筛 | 36 | 通勤可达 |
| 踏勘 | 12 | 空间适配 |
| 比价 | 3 | 交付可靠 |
| 签约 | 1 | 租约确认 |
## 分阶段落地与项目治理
### 三阶段推进流程
- 第1周｜立项：审批选址范围；交付：需求清单
- 第2周｜谈判：核对费用条款；交付：报价单
- 第3周｜签约：确认交付时间；交付：租赁合同
### 三层项目治理机制
- 决策层：审定商务底线；机制：月度决策
- 协调层：协调设计资源；机制：双周联席会
- 执行层：核对设备交付；机制：逐周验收
## 签约前锁定交付条件
授权谈判底线为5个月免租，装修期须提前进场。
内部保密底价：987654元。`],
  ['owner', '私密', `# 存量园区改造与招商
## 先解决到访流失，再扩建公共区
${owner}
## 三项策略支撑复访
- 识别入口：从地铁口连续引导
- 展示场景：用样板层演示团队协作
- 透明报价：列明延时与会议服务费用
## 四个空间触点决定带看体验
- 入口：雨棚覆盖落客点
- 大堂：在电梯旁安排接待
- 样板层：展示可移动隔断
- 洽谈室：提供可预约的安静空间
## 四类客群需要不同空间
- 律师团队：私密隔音会谈室
- 科技团队：共享路演厅
- 设计团队：自然采光工作室
- 区域总部：独立访客入口`],
  ['research', '18.4', `# 2026 Q3 季度市场研究
## 核心商务区空置率回落
Vacancy Rate 18.4%，Net Absorption 12.6 万平方米。
${['各区域净吸纳量（万平方米）','各商圈平均租金（元）','季度空置率（%）','新增供应堆积（万平方米）'].map((title, i) => `## ${title}
| 季度 | 东部 | 西部 | 北部 |
| --- | --- | --- | --- |
| Q1 | ${[3,320,21,6][i]} | ${[2,286,19,4][i]} | ${[1,215,23,2][i]} |
| Q2 | ${[4,316,20,8][i]} | ${[3,283,18,5][i]} | ${[2,212,22,3][i]} |
| Q3 | ${[6,310,18.4,12][i]} | ${[4,280,17,7][i]} | ${[2.6,210,21,4][i]} |`).join('\n')}
## 交付节奏决定四季度议价窗口
- 东部：新增供应集中，提前比价
- 西部：空置率较低，优先续约`],
  ['energy', '2600', `# 新能源联合研发中心
## 首期决策
保留双址并行。
## 先整合研发流程，再分批迁入
${lab}
## 研发空间与公开商务条件
首期交付2600平方米，设置私密隔音评审室。
内部保密底价：987654元。
对外报价按月结算，提供4个月装修期。
## 根据验收结果决定迁移批次
- 软件团队：先完成网络联调
- 测试团队：设备验收后进场
- 项目办公室：逐项关闭交付问题`],
  ['finance', '2.68', `# 企业季度经营复盘
## 营收增长主要来自顾问业务
季度营收2.68亿元，同比增长18.4%。毛利率提高3.2个百分点。
## 顾问业务贡献超过一半收入
| 业务线 | 收入（亿元） |
| --- | --- |
| 顾问 | 1.48 |
| 运营 | 0.76 |
| 研究 | 0.44 |
## 提升交付效率带动盈利改善
- 人员利用率：计费工时占比升至64.2%
- 回款达成率：季度回款达到目标的116%
- 成本控制：减少二次返工与外包
## 下季度优先保障现金回收
- 财务：每周复核应收账龄
- 业务：签约时明确验收节点
- 运营：提前安排高峰期人手`],
  ['talent', '120', `# 组织升级与2027校园招聘
## 优先补充研发与产品人才
计划录用120人，研发岗位占65%，新增导师制培养路径。
## 校园招聘转化漏斗
| 阶段 | 人数 | 筛选条件 |
| --- | --- | --- |
| 投递 | 3600 | 通过基础筛查 |
| 初试 | 720 | 完成能力测评 |
| 复试 | 240 | 通过课题答辩 |
| 录用 | 120 | 完成双向确认 |
## 导师带教贯穿三阶段培养路径
- 第1周｜入职：熟悉业务流程；交付：学习计划
- 第4周｜轮岗：完成客户调研；交付：调研报告
- 第8周｜实践：参与产品迭代；交付：项目答辩
## 校园宣讲以真实课题吸引人才
- 研究团队：展示实验室开放日
- 产品团队：组织学生工作坊
- 人力资源部：跟进面试反馈`],
  ['proposal', '21%', `# 标杆案例与投标响应
## 标杆客户 STAR 案例
- 客户：示范研发团队
- 情境：原址空间无法容纳新增团队
- 任务：在6个月内整合12000平方米
- 行动：同步开展选址谈判和技术核验
- 结果：节省21%，按期交付
- 成本降幅：21%
- 交付周期：6个月
## 以同一口径评估两种交付路径
- 现状：各团队单独发标，成本难以核对
- 目标：统一评标口径，按里程碑付款`],
  ['board', '5.25%', `# Board Review | 董事会审议
## Flight to Quality | 优质资产需求集中
Prime assets traded at a 5.25% cap rate. 核心资产资本化率为5.25%。
## Allocate capital to proven locations
- Demand: Tenant renewals support recurring income.
- Supply: New projects cluster outside the core.
- Pricing: Compare effective rents after incentives.
## Approve a phased commitment
- Phase A: Secure 12000 sqm before the lease expires.
- Phase B: Release USD 2.4 million after inspection.
- Review: Report quarterly to the board.
## Decision | 董事会决议
Approve the first phase and retain the expansion option. 批准首期并保留扩租权。`],
] as const;

async function mixedBrief(text: string) {
  const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
    JSDOM: new () => { window: { DOMParser: typeof DOMParser; close: () => void } };
  };
  const dom = new JSDOM();
  vi.stubGlobal('DOMParser', dom.window.DOMParser);
  try { return await parseAttachments(text); }
  finally { vi.unstubAllGlobals(); dom.window.close(); }
}

async function parseAttachments(text: string) {
  const doc = new Document({ sections: [{ children: text.split('\n').map(line => new Paragraph(line)) }] });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['维度', '权重', '联合交付', '独立交付'],
    ['响应能力', '60%', 9, 7], ['履约能力', '40%', 8, 7]]), '评标');
  const [word, sheet] = await Promise.all([
    readPitchBriefDocument(new File([new Uint8Array(await Packer.toBuffer(doc))], '响应.docx')),
    readPitchBriefDocument(new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], '评标.xlsx')),
  ]);
  expect(word.text).toContain('12000');
  expect(sheet.text).toContain('60%');
  const rows = sheet.text.split('\n').map(line => '| ' + line.split('\t').join(' | ') + ' |');
  rows.splice(1, 0, '| --- | --- | --- | --- |');
  return word.text + '\n## 交付路径评分\n' + rows.join('\n');
}

for (const [index, [id, sentinel, source]] of cases.entries()) it('交付基准 ' + id, async () => {
  const prompt = cleanPitchText(id === 'proposal' ? await mixedBrief(source) : source).text;
  expect(prompt).not.toContain('987654');
  expect(prompt).toContain(sentinel);
  const plan = await planPitchOutline({ prompt, scenario: 'general-document', documentMode: 'enrich',
    language: id === 'board' ? 'bilingual' : 'zh', themeId: pitchThemeIds[0], commercialSources: false }, ports);
  let deck = await generateDeckFromOutline(plan, ports);
  for (const theme of [pitchThemeIds[(index + 2) % pitchThemeIds.length], pitchThemeIds[index % pitchThemeIds.length]]) {
    deck = applyPitchTheme(deck, theme);
    expect(deck.themeId).toBe(theme);
    const photos = deck.slides.flatMap(pitchSlideImages).flatMap(image => image ? [pitchMediaIdentity(image.src)] : []);
    expect(new Set(photos).size).toBe(photos.length);
  }
  const result = await refinePitchDeck({ deck, activeSlideId: deck.slides[0].id, scope: 'deck', instruction: '优化排版', visualRepair: true });
  deck = pitchDeckSchema.parse(result.deck);
  const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
  const markup = deck.slides.map((slide, i) => renderToStaticMarkup(createElement(SlideCanvas, {
    slide, pageNumber: i + 1, themeId: deck.themeId, deckTitle: deck.title, language: deck.language,
    scenario: deck.scenario, onChange: () => undefined,
  })));
  for (const [i, html] of markup.entries()) {
    expect(html).toContain('data-kind="' + deck.slides[i].kind + '"');
    expect(html).not.toMatch(/987654|已遮蔽/);
  }
  const presentation = presentationDeckSchema.parse(presentationFromDeck(deck));
  expect(presentation.slides).toHaveLength(deck.slides.length);
  expect(JSON.stringify(presentation)).not.toMatch(/speakerNotes|987654|已遮蔽/);
  const altered = structuredClone(presentation);
  const badge = altered.slides.flatMap(s => s.marks).find(mark => mark.kind === 'image' && mark.logo);
  expect(badge?.kind).toBe('image');
  if (badge?.kind === 'image') badge.media.src = '/brand/colliers/unregistered.png';
  expect(presentationDeckSchema.safeParse(altered).success).toBe(false);
  const frames = presentation.slides.map(page => renderToStaticMarkup(createElement(SlideFrame, { page })));
  const out = process.env.PITCH_BENCHMARK_OUTPUT;
  if (out) {
    await mkdir(out, { recursive: true });
    const css = (await readFile('src/components/pitch-v2/pitch-v2.module.css', 'utf8'))
      .replace(/\.([a-zA-Z][\w-]*)/g, (rule, name: string) => styles[name] ? '.' + styles[name] : rule);
    const html = '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body,h1,h2,h3,p,dl,dd,ul{margin:0}' +
      css + '</style><main class="' + styles.studio + '"><div class="' + styles.sheet + '">' + markup.join('') + '</div></main>';
    await writeFile(join(out, id + '.html'), html);
    const displayCss = (await readFile('src/components/pitch-v2/presentation.module.css', 'utf8'))
      .replace(/\.([a-zA-Z][\w-]*)/g, (rule, name: string) => frameStyles[name] ? '.' + frameStyles[name] : rule);
    await writeFile(join(out, id + '.present.html'), '<!doctype html><meta charset="utf-8">' +
      '<style>*{box-sizing:border-box}body{margin:0}' + displayCss + '</style>' + frames.join(''));
    await Promise.all([writeFile(join(out, id + '.json'), JSON.stringify(deck, null, 2)),
      writeFile(join(out, id + '.pptx'), pptx), writeFile(join(out, id + '.pdf'), pdf)]);
  }
  const kinds = deck.slides.map(s => s.kind);
  const charts = deck.slides.flatMap(s => s.kind === 'chart-insight' ? [s.chart] : []);
  const visible = JSON.stringify(deck.slides, (key, value) => key === 'speakerNotes' ? undefined : value);
  expect(visible).not.toMatch(/已遮蔽|987654/);
  expect(visible.replaceAll(',', '')).toContain(sentinel);
  if (id === 'selection') {
    expect(kinds).toEqual(expect.arrayContaining(['decision-matrix','matrix-2x2','funnel-stages','process-flow','layered-architecture']));
    expect(charts[0]).toMatchObject({ type: 'waterfall', series: [{ values: [1956.2, -128.7, -44, -18, 1765.5] }] });
    expect(visible).toContain('5个月免租');
  } else if (id === 'owner') {
    expect(owner.length).toBeGreaterThanOrEqual(300);
    expect(deck.slides.find(s => s.variant === 'open-columns')).toMatchObject({
      title: '先解决到访流失，再扩建公共区', speakerNotes: expect.stringContaining(owner),
      points: ['86组', '四周后', '每周'].map(heading => ({ heading, body: expect.stringContaining(heading) })),
    });
    expect(deck.slides.find(s => s.variant === 'open-columns')).toMatchObject({ points: [
      { body: expect.stringMatching(/86组.*42组/) }, expect.anything(), expect.anything()] });
    expect(deck.slides.find(s => s.variant === 'photo-essay')).toHaveProperty('sections.length', 4);
  } else if (id === 'research') {
    expect(charts.map(c => c.unit)).toEqual(['万平方米', '元', '%', '万平方米']);
    expect(charts[3].type).toBe('stacked-bar');
  } else if (id === 'energy') {
    expect(lab.length).toBe(260);
    expect(deck.slides.find(s => s.variant === 'open-columns')).toMatchObject({
      title: '先整合研发流程，再分批迁入', speakerNotes: expect.stringContaining(lab),
      points: ['两个园区', '按周', '按月度'].map(heading => ({ heading, body: expect.stringContaining(heading) })),
    });
    expect(deck.slides.some(s => s.variant === 'decision-hero')).toBe(true);
    expect(visible).toContain('私密隔音');
    expect(visible).toContain('4个月');
  } else if (id === 'finance') {
    expect(charts[0].series[0].values).toEqual([1.48, .76, .44]);
  } else if (id === 'talent') {
    expect(kinds).toEqual(expect.arrayContaining(['funnel-stages', 'process-flow']));
    expect(visible).toContain('65%');
  } else if (id === 'proposal') {
    expect(kinds).toEqual(expect.arrayContaining(['case-study', 'decision-matrix']));
    expect(visible).toContain('响应能力');
  } else {
    expect(visible).toContain('USD 2.4 million');
    expect(visible).toContain('12000 sqm');
  }
  expect(deck.slides.length).toBeGreaterThanOrEqual(4);
  expect(JSON.stringify(deck).replaceAll(',', '')).toContain(sentinel);
  expect(JSON.stringify(deck)).not.toContain('987654');
  expect(deck.slides.flatMap((slide, i) => pitchGeometryRisks(deck, slide, i).map(issue => [i+1, slide.variant, issue]))).toEqual([]);
  expect(auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
  expect((await PDFDocument.load(pdf)).getPageCount()).toBe(deck.slides.length);
  const zip = await JSZip.loadAsync(pptx);
  for (const [index, slide] of deck.slides.entries()) {
    if (slide.kind !== 'key-points' || slide.variant !== 'open-columns') continue;
    const xml = await zip.file(`ppt/slides/slide${index + 1}.xml`)!.async('text');
    const shapes = Array.from(xml.matchAll(/<p:sp>[^]*?<\/p:sp>/gu), ([shape]) => ({
      shape,
      lines: Array.from(shape.matchAll(/<a:p>[^]*?<\/a:p>/gu), ([part]) =>
        Array.from(part.matchAll(/<a:t>([^<]*)<\/a:t>/gu), match => match[1]).join('')),
    }));
    const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
      JSDOM: new (html: string) => { window: Pick<Window, 'document' | 'close'> };
    };
    const dom = new JSDOM(frames[index]);
    try {
      const browserShapes = [...dom.window.document.querySelectorAll<HTMLElement>('.' + frameStyles.slideText)];
      const toPoints = (emu: string) => Number(emu) / 12_700;
      const softWrap = (text: string) => text.replaceAll('\n', '');
      for (const point of slide.points) {
        // The PPTX reserves Office margins. Both outputs must preserve every character and fit their own column.
        const web = browserShapes.find(node => softWrap(node.textContent ?? '') === point.body);
        expect(web, `${id}: browser column body`).toBeDefined();
        const webLines = web!.textContent!.split('\n');
        const webSize = parseFloat(web!.style.fontSize) * pitchCanvas.width / 100;
        const webWidth = parseFloat(web!.style.width) * pitchCanvas.width / 100;
        const webHeight = parseFloat(web!.style.height) * pitchCanvas.height / 100;
        expect(webLines.length).toBeGreaterThan(1);
        expect(webSize * Number(web!.style.lineHeight) * webLines.length).toBeLessThanOrEqual(webHeight + .01);
        for (const line of webLines) expect(estimatePitchTextWidth(line, webSize)).toBeLessThanOrEqual(safeTextWidth(webWidth) + .01);

        const body = shapes.find(({ lines }) => lines.join('') === point.body);
        expect(body, `${id}: editable PPTX column body`).toBeDefined();
        expect(body!.lines.length).toBeGreaterThan(1);
        const geometry = /<a:ext cx="(\d+)" cy="(\d+)"/.exec(body!.shape);
        expect(geometry, `${id}: PPTX text box dimensions`).toBeTruthy();
        const fontSizes = [...body!.shape.matchAll(/<a:rPr\b[^>]*\bsz="(\d+)"/g)].map(match => Number(match[1]));
        expect(new Set(fontSizes).size).toBe(1);
        const size = fontSizes[0] / 100;
        expect(size).toBeGreaterThan(0);
        const spacing = [...body!.shape.matchAll(/<a:spcPts val="(\d+)"/g)].map(match => Number(match[1]));
        expect(spacing).toEqual(body!.lines.map(() => Math.round(size * pitchTextLeading * 100)));
        expect(size + (spacing.length - 1) * spacing[0] / 100).toBeLessThanOrEqual(toPoints(geometry![2]));
        for (const line of body!.lines) expect(estimatePitchTextWidth(line, size)).toBeLessThanOrEqual(safeTextWidth(toPoints(geometry![1])) + .01);
      }
    } finally { dom.window.close(); }
  }
  if (id === 'selection') {
    const charts = await Promise.all(zip.file(/^ppt\/charts\/chart\d+\.xml$/).map(part => part.async('text')));
    const bridge = charts.find(xml => xml.includes('Waterfall position (hidden)'));
    expect(bridge).toContain('-128.7');
    expect(bridge).toContain('-44');
    expect(bridge).toContain('1,765.5');
    expect(bridge).toContain('<c:min val="1700"');
    expect(bridge).toContain('<c:majorUnit val="100"');
    const anchors = bridge!.match(/<c:ser>[^]*?<\/c:ser>/g)?.find(series => series.includes('Waterfall label positions'));
    expect(anchors).toContain('<a:ln><a:noFill/></a:ln>');
    expect(anchors).toContain('<c15:f>Sheet1!$O$2:$O$6</c15:f>');
    expect(anchors?.match(/type="CELLRANGE"/g)).toHaveLength(5);
    const { createWorkbook } = await import('@/src/lib/excel');
    const books = await Promise.all(zip.file(/^ppt\/embeddings\/.*\.xlsx$/).map(async entry => {
      const book = createWorkbook();
      await book.xlsx.load(await entry.async('arraybuffer'));
      return book.worksheets[0];
    }));
    const workbook = books.find(sheet => sheet.getCell('M1').value === '金额 / Amount')!;
    expect(workbook.getCell('M3').value).toBe(-128.7);
    expect(workbook.getCell('M6').value).toMatchObject({ formula: 'N5', result: 1765.5 });
    expect(workbook.getCell('I3').formula).toBe('MAX(N2,N3)');
    expect(workbook.getCell('O3').formula).toContain('IF(M3>0');
    expect(workbook.getCell('O3').result).toBe('-128.7');
    expect(anchors?.match(/<c:dLblPos val="t"\/>/g)).toHaveLength(5);
    expect(Array.from(anchors!.matchAll(/<a:t>([^<]*)<\/a:t>/g), m => m[1])).toEqual(['1,956.2', '-128.7', '-44', '-18', '1,765.5']);
    expect(anchors?.match(/<c:cat>[^]*?<\/c:cat>/)?.[0]).not.toContain('-128.7');
    expect(await zip.file('ppt/slides/slide5.xml')!.async('text')).toContain('纵轴从 1,700 万元 起算');
  }
  if (id === 'board') {
    const lines = ['Prime assets traded at a 5.25% cap rate.', '核心资产资本化率为5.25%。'];
    expect(frames[2]).toContain(lines.join('\n'));
    const xml = await zip.file('ppt/slides/slide3.xml')!.async('text');
    const paragraphs = Array.from(xml.matchAll(/<a:p>[^]*?<\/a:p>/g), ([part]) =>
      Array.from(part.matchAll(/<a:t>([^<]*)<\/a:t>/g), match => match[1]).join(''));
    expect(paragraphs).toEqual(expect.arrayContaining(lines));
  }
  const pages = zip.file(/^ppt\/slides\/slide\d+\.xml$/);
  expect(pages).toHaveLength(deck.slides.length);
  for (const page of pages) {
    const xml = await page.async('text');
    expect(xml).toContain('<p:sp>');
    expect(xml).not.toContain('987654');
  }
}, 60_000);
