// @vitest-environment node
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { expect, it, vi } from 'vitest';
import { cleanPitchText } from '../intake';
import { planPitchOutline } from '../planner';
import { generateDeckFromOutline } from '../generator';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { refinePitchDeck } from '../refine';
import { estimatePitchTextWidth, wrapPitchTitle } from '../text-layout';
import { layoutPitchPage, pitchThemes } from '../themes';
import type { PitchDataPort } from '../server-data';
import type { PitchDeck } from '../types';
import { auditPitchDeck } from '../visual-audit';

const ports: PitchDataPort = {
  searchBuildings: async () => [], getMarketTrends: async () => undefined,
  readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
  readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }),
  searchBrochureHighlights: async () => [],
};

// Representative sections and original figures from the three reported exports.
const source = `# 某科技企业北京总部 2,200 ㎡ 办公选址与 36 个月租赁决策提案

- **汇报对象**：公司管理层与财务决策委员会
- **项目背景**：现有燕莎办公区租约将于 2026 年 11 月到期，团队规模已扩至 180 人。
- **预算与约束**：36 个月全口径总预算上限 2,200 万元。

## 一、核心结论与推荐方案
在买方市场窗口期下，建议优先锁定「望京智汇中心」高区整层 2,200 ㎡，放弃原址跨层扩租方案，同时将「CBD 润嘉广场」保留为商务谈判比价筹码。

1. **成本优势显著**：按 36 个月全口径测算，望京智汇中心折后总支出 1,827.5 万元，较 2,200 万元预算结余 372.5 万元；通过追加免租期与装修补贴谈判，目标可进一步压降至 1,765.5 万元。
2. **空间与 ESG 一步到位**：单层 2,200 ㎡ 无柱方正格局，满足研发与管理团队同层协同，持有 LEED 金级认证与 24 小时研发机房配电预留。
3. **窗口期机会明确**：望京-酒仙桥空置率升至 21.4%，业主对优质科技整层租户让利意愿强，当前是锁定 5 个月免租与装补的最佳时点。

## 二、北京核心商圈近四个季度租金与空置走势
北京甲级写字楼仍处于以价换量周期，三大核心商圈净有效租金连续四个季度温和回调，空置率高位盘整。

| 季度 | CBD 净有效租金（元/㎡/月） | 望京-酒仙桥净有效租金（元/㎡/月） | 金融街净有效租金（元/㎡/月） | CBD 空置率（%） | 望京-酒仙桥空置率（%） | 金融街空置率（%） |
| --- | --- | --- | --- | --- | --- | --- |
| 2025 Q3 | 298 | 218 | 392 | 14.2 | 19.5 | 11.1 |
| 2025 Q4 | 292 | 212 | 388 | 14.8 | 20.1 | 11.4 |
| 2026 Q1 | 286 | 206 | 382 | 15.1 | 20.8 | 11.8 |
| 2026 Q2 | 280 | 198 | 376 | 15.6 | 21.4 | 12.0 |

市场洞察：望京-酒仙桥近四个季度租金累计回调 9.2%（由 218 降至 198 元/㎡/月），降幅大于 CBD 的 6.0% 与金融街的 4.1%，对 2,000 ㎡ 以上科技总部客户的综合条件最具性价比。

## 三、候选楼宇四轮筛选漏斗
顾问团队从 28 栋市场存量收敛至 1 栋首选签约项目。

1. 全市场初筛（28 栋）：覆盖 CBD、望京-酒仙桥、燕莎三大片区甲级写字楼存量与近期交付项目。
2. 面积与预算过滤（12 栋）：剔除无 2,000 ㎡ 以上连续整层或单价远超 2,200 万元总包上限的楼宇。
3. 实地带看与机电复尺（6 栋）：逐栋核验净层高、承重、新风与双路供电，淘汰老旧楼宇及梯控拥堵项目。
4. 商务报价与短名单比选（3 栋）：引入望京智汇中心、CBD 润嘉广场、燕莎星耀大厦进入同口径报价测算。
5. 推荐锁定签约（1 栋）：综合加权得分第一的望京智汇中心进入意向书谈判与法务审阅。

## 四、三栋短名单楼宇核心指标与 36 个月全口径成本对比
按统一 2,200 ㎡、36 个月租期及业主最新书面报价测算，三栋候选楼宇在总支出与空间体验上分化明显。

| 对比维度 | 望京智汇中心（推荐首选） | CBD 润嘉广场（形象备选） | 燕莎星耀大厦（原址参照） |
| --- | --- | --- | --- |
| 所属商圈 | 望京-酒仙桥 | CBD | 燕莎 |
| 报价租金（元/㎡/月） | 195 | 275 | 235 |
| 物业管理费（元/㎡/月） | 30 | 35 | 32 |
| 初步可谈免租期 | 5 个月 | 4 个月 | 3 个月 |
| 36 个月实付租金（万元） | 1,329.9 | 1,936.0 | 1,706.1 |
| 36 个月物业费（万元） | 237.6 | 277.2 | 253.4 |
| 预计净装修/改造投入（万元） | 260.0 | 300.0 | 150.0 |
| 36 个月全口径总成本（万元） | 1,827.5 | 2,513.2 | 2,109.5 |
| 与 2,200 万预算差额（万元） | 结余 372.5 | 超支 313.2 | 结余 90.5 |
| 交付形态与环保认证 | 整层无柱 · LEED 金级 | 整层高区 · LEED 铂金级 | 跨两层拼租 · 常规甲级 |

## 五、多维加权评估与四象限定位
### 1. 加权综合评分（满分 100 分）
| 评估维度（权重） | 望京智汇中心 | CBD 润嘉广场 | 燕莎星耀大厦 |
| --- | --- | --- | --- |
| 综合成本效率（35%） | 92 | 68 | 80 |
| 空间与机电品质（25%） | 88 | 94 | 74 |
| 员工通勤与周边配套（20%） | 84 | 90 | 86 |
| 品牌形象与 ESG（20%） | 86 | 96 | 76 |
| 加权总分 | 88.2 | 84.5 | 78.9 |

### 2. 战略四象限定位（横轴：综合成本效率；纵轴：空间品质与品牌形象）
- 高效率 × 高品质（优先锁定区）：望京智汇中心——预算结余 372.5 万元且整层交付、LEED 金级，兼具成本与成长弹性。
- 低效率 × 超高品质（形象溢价区）：CBD 润嘉广场——地标形象与客户接待体验最优，但超预算 313.2 万元，适合作为商务压价参照。
- 中效率 × 中低品质（过渡折中区）：燕莎星耀大厦——搬迁扰动小，但跨层割裂协作且无后续扩租余量。
- 低效率 × 低品质（直接淘汰区）：首轮淘汰的老旧乙级与散售写字楼——机电老化且缺乏统一物业运营。

## 六、战略路线权衡：升级搬迁（望京） vs 原址续租扩租（燕莎）
### 选择「升级搬迁至望京智汇中心」的优势与考量
- 核心优势：36 个月比原址净省 282.0 万元；180 人研发与职能团队实现整层同层办公，协作效率提升；贴近望京科技人才聚集区，降低核心研发招聘与流失成本；新增 LEED 金级与独立客户演示区，提升对外签约形象。
- 主要风险与对策：一次性装修投入 260 万元且需安排约 10 周施工期，可通过争取业主 44 万元装修补贴及提前 30 天免租进场消化。

### 选择「原址续租并跨层扩租」的优势与局限
- 核心优势：局部翻新仅需 150 万元，无全员搬迁切换风险，现有员工通勤习惯零变化。
- 核心局限：跨两层办公割裂团队沟通，未来两年扩至 210 人时同层无相邻可扩面积；原址业主免租仅给 3 个月，综合成本仍比望京高 282.0 万元。

## 七、首选项目「望京智汇中心」商务谈判降本桥
以挂牌标准条件（2 个月标准免租）为起点，通过引入 CBD 润嘉广场同步比价与整层长约承诺，预计可将 36 个月净支出再压降 190.7 万元（降幅 9.7%）。

- 起点｜标准口径 36 个月总支出：1,956.2 万元（含 34 个月租金 1,458.6 万元 + 物业费 237.6 万元 + 装修 260.0 万元）
- 调整项 1｜额外争取 3 个月免租期（合计 5 个月）：-128.7 万元
- 调整项 2｜业主现金装修补贴（200 元/㎡）：-44.0 万元
- 调整项 3｜加班空调费率折扣与高管车位配额折让：-18.0 万元
- 终点｜谈判目标 36 个月净总成本：1,765.5 万元（较 2,200 万元预算结余 434.5 万元）

## 八、16 周落地执行流程与项目治理架构
### 1. 五阶段落地流程（2026 年 7 月 – 11 月）
1. 第 1–2 周｜决策立项与发标：管理层批准首选方案，向望京与 CBD 两家业主发出正式条件征询函（RFP）。
2. 第 3–4 周｜条款谈判与锁定：围绕 5 个月免租、44 万元装补、提前进场及相邻半层优先承租权签署意向书（LOI）。
3. 第 5–6 周｜法务签约与设计定稿：完成租约审阅、消防与机电图纸审批，同步启动装修总包招标。
4. 第 7–14 周｜进场施工与验收：施工期 8 周，完成弱电、机房配电、环保空气检测及家具安装。
5. 第 15–16 周｜分批切换与入驻：周末完成 IT 割接与全员迁入，原址完成还原退租与押金回收。

### 2. 三层项目治理与协同架构
- 决策层（执委会与 CFO）：负责总预算红线、最终签约授权与重大条款拍板。
- 执行层（行政、IT、法务、财务联合小组）：把控装修进度、网络机房割接、合同风险审核与现金流排期。
- 外部协同层（高力国际顾问 + 设计施工总包 + 业主物业）：统筹商务谈判压价、楼宇工程对接、消防报审与退租还原。

## 九、本周待拍板的三项行动
1. **批准选址方向**：本周五前确认以「望京智汇中心」为首选谈判对象、「CBD 润嘉广场」为平行备选。
2. **授权谈判底线**：授权顾问团队以 1,765.5 万元净成本目标及 5 个月免租 + 44 万元装补口径启动正式报价拉锯。
3. **前置工程核验**：下周二安排 IT 与行政团队携设计方赴望京智汇中心做机房双路配电与消防点位复尺。`;

it('retains public authorization and price limits while masking explicitly internal limits', () => {
  expect(cleanPitchText(source)).toMatchObject({ privateMaterial: false, text: expect.stringContaining('授权谈判底线') });
  expect(cleanPitchText('## 内部底线\n每月 77 万元\n## 公开信息\n启动谈判').text).not.toContain('77');
  expect(cleanPitchText('谈判底线每月 80 万元').text).toContain('80 万元');
  expect(cleanPitchText('**授权谈判底线**：每月 80 万元').text).toContain('80 万元');
  expect(cleanPitchText('## 授权谈判底线\n每月 80 万元\n## 公开信息\n启动谈判').text).toContain('80 万元');
});

it('generates and exports grounded Markdown visuals, action copy and one themed agenda', async () => {
  const plan = await planPitchOutline({ prompt: source, commercialSources: false, documentMode: 'enrich', authoring: 'guided' }, ports);
  expect(plan.scenario).toBe('general-business');
  expect(plan.modelWithheld).toBeUndefined();
  // An unavailable model must still leave a usable source-based deck.
  const write = vi.fn(async () => undefined);
  const original = await generateDeckFromOutline(plan, ports, { write });
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ stage: 'document-enrich' }));
  const agenda = original.slides.filter(slide => slide.kind === 'agenda');
  expect(agenda).toHaveLength(1);
  expect(agenda[0].items).toHaveLength(9);
  expect(agenda[0].items.map(item => item.title)).not.toContain(original.title);
  expect(original.slides.filter(slide => slide.kind === 'scenario-options')).toEqual([]);
  const chartSlides = original.slides.filter(slide => slide.kind === 'chart-insight');
  expect(chartSlides.map(slide => slide.chart.type)).toEqual(['combo', 'line', 'waterfall']);
  expect(chartSlides[0].chart.series[1].values).toEqual([218, 212, 206, 198]);
  expect(chartSlides[1].chart.series[0].values).toEqual([19.5, 20.1, 20.8, 21.4]);
  expect(chartSlides[2].chart.series[0].values).toEqual([1956.2, -128.7, -44, -18, 1765.5]);
  expect(original.slides.find(slide => slide.kind === 'funnel-stages')).toMatchObject({
    diagram: { measure: { unit: '栋', values: [28, 12, 6, 3, 1] } },
  });
  expect(original.slides.map(slide => slide.kind)).toEqual(expect.arrayContaining([
    'decision-matrix', 'matrix-2x2', 'pros-cons-split', 'process-flow', 'layered-architecture',
  ]));
  expect(original.slides.filter(slide => slide.kind === 'comparison').map(slide => slide.columns.length)).toEqual([5, 5]);
  const warm: PitchDeck = { ...original, themeId: 'warm-atelier' };
  expect(auditPitchDeck(warm).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
  for (const kind of ['cover', 'agenda', 'closing-contact']) {
    const slide = warm.slides.find(page => page.kind === kind)!;
    const marks = layoutPitchPage(warm, slide, 0).marks;
    const palette = pitchThemes['warm-atelier'];
    expect(marks.filter(mark => mark.kind === 'surface').map(mark => mark.color)).toContain(
      slide.variant === 'colliers-signature' ? palette.darkSurface : palette.canvas,
    );
    expect(marks.some(mark => mark.kind === 'surface' && mark.color === '#0B1C42')).toBe(false);
    expect(marks.filter(mark => mark.kind === 'image' && !mark.logo)).toEqual([
      expect.objectContaining({ media: expect.objectContaining({ src: expect.stringMatching(/\/(brand-3d-blue|brand-rings|closing-waves)\.jpg$/) }) }),
    ]);
  }
  const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(warm), exportPitchV2Pdf(warm)]);
  const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
  expect(Object.keys(zip.files).filter(name => /^ppt\/charts\/chart\d+\.xml$/.test(name))).toHaveLength(2);
  for (const page of chartSlides.slice(0, 2)) {
    const part = await zip.file(`ppt/slides/slide${warm.slides.findIndex(item => item.id === page.id) + 1}.xml`)!.async('string');
    expect(part).toContain('<p:grpSp>');
    expect(page.insights.every(note => note.body !== '—')).toBe(true);
  }
  expect((await PDFDocument.load(pdf)).getPageCount()).toBe(warm.slides.length);
  const displayed = await Promise.all(warm.slides.map((_, index) => zip.file(`ppt/slides/slide${index + 1}.xml`)!.async('string')));
  const text = displayed.join('').replace(/<[^>]+>/g, '').replace(/\u00a0/g, ' ');
  expect(text).toContain('授权谈判底线');
  expect(text).toContain('372.5');
  expect(text).toContain('1,765.5');
  expect(text).toContain('交付形态与环保认证');
  if (process.env.PITCH_QUALITY_OUTPUT_DIR) await Promise.all([
    writeFile(join(process.env.PITCH_QUALITY_OUTPUT_DIR, 'ppt-studio-quality.pptx'), pptx),
    writeFile(join(process.env.PITCH_QUALITY_OUTPUT_DIR, 'ppt-studio-quality.pdf'), pdf),
  ]);
}, 30_000);

it('reflows an old empty scenario slide through one-click optimization and preserves a locked copy', async () => {
  const page = {
    id: 'recommendation', title: '核心结论与推荐方案', kind: 'scenario-options', variant: 'three-columns',
    scenarios: [
      { name: '成本优势', headline: '全口径支出 1,827.5 万元，低于预算 372.5 万元', metric: '—', benefits: ['—'], considerations: ['—'] },
      { name: '交付条件', headline: '连续整层 2,200 ㎡，具备 LEED 金级认证', metric: '—', benefits: ['—'], considerations: ['—'] },
    ],
  } as const;
  const deck: PitchDeck = { title: page.title, themeId: 'colliers-official', scenario: 'general-document',
    slides: [{ ...page, scenarios: page.scenarios.map(scenario => ({ ...scenario, benefits: [...scenario.benefits], considerations: [...scenario.considerations] })) }] };
  const locked = { ...deck.slides[0], id: 'locked', locked: true };
  deck.slides.push(locked);
  const result = await refinePitchDeck({ deck, activeSlideId: page.id, instruction: '优化排版', scope: 'deck', visualRepair: true });
  expect(result.rejected).toBeUndefined();
  expect(result.deck.slides[0]).toMatchObject({ kind: 'key-points', points: page.scenarios.map(({ name, headline }) => ({ heading: name, body: headline })) });
  expect(result.deck.slides[1]).toEqual(locked);
});

it('keeps size and term units on the same line in a narrow cover', () => {
  const title = '某科技企业北京总部 2,200 ㎡ 办公选址与 36 个月租赁决策提案';
  for (const width of [285, 310, 340]) {
    const lines = wrapPitchTitle(title, width, text => estimatePitchTextWidth(text, 27));
    expect(lines.some(line => line.includes('2,200 ㎡'))).toBe(true);
    expect(lines.some(line => line.includes('36 个月'))).toBe(true);
  }
});
