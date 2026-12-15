import { localizePitchDeck } from './localized-copy';
import type { PitchLanguage, PitchTone } from './locale';
import { pitchDeckSchema, type LeaseCostCandidate, type PitchDeck, type PitchMedia, type PitchSlide } from './types';
import { pitchOutlinePlanSchema, type PitchScenario } from './outline-types';

import { computeLeaseCostModel } from './cost-model';
import { pitchPhotos } from './media-catalog';
import { createCommercialTemplate } from './commercial-templates';
import type { MediaAsset } from '@/src/lib/media-library/catalog';
import { assignDeckMedia } from './deck-media';

// Lease terms are illustrative scenario inputs. The market series comes from the
// Q4 2025 to Q2 2026 Beijing reports (market table, printed p. 9).
const candidates: LeaseCostCandidate[] = [
  { buildingName: '正大中心', submarket: 'CBD', quoteRentPerSqmDay: 7.9, managementFeePerSqmMonth: 38, rentFreeMonths: 5, annualEscalationPct: 2 },
  { buildingName: '财富金融中心', submarket: 'CBD', quoteRentPerSqmDay: 7.2, managementFeePerSqmMonth: 35, rentFreeMonths: 4, annualEscalationPct: 2, fitOutPerSqm: 3600 },
  { buildingName: '望京浦项中心', submarket: '望京', quoteRentPerSqmDay: 5.4, managementFeePerSqmMonth: 30, rentFreeMonths: 5, annualEscalationPct: 2, fitOutPerSqm: 3300 },
];

const dimensions = [
  { label: '客户到访', weight: 35 }, { label: '空间适配', weight: 25 },
  { label: '租赁成本', weight: 25 }, { label: '交付把握', weight: 15 },
];
const evaluations = [[95, 88, 70, 82], [88, 83, 80, 76], [64, 76, 97, 83]];
const tourArea = '1,400–1,600 ㎡';
const monthlyBudget = '40–47 万元';
const targetArea = 1500;
const formattedArea = `${targetArea.toLocaleString('en-US')} ㎡`;

const costAssumptions = { areaSqm: targetArea, termMonths: 36, fitOutPerSqm: 4200, depositMonths: 3 };
const costRows = computeLeaseCostModel(costAssumptions, candidates).rows;
const costFor = (buildingName: string) => costRows.find(row => row.buildingName === buildingName)!;
const byWan = (amount: number) => (amount / 10_000).toLocaleString('en-US', { maximumFractionDigits: 0 });
const cbdCost = costFor(candidates[0].buildingName).totalCost;
const wangjingCost = costFor(candidates[2].buildingName).totalCost;
const savings = cbdCost - wangjingCost;
const discount = Math.round(savings / cbdCost * 100);

export function createSampleSiteSelectionDeck(): PitchDeck {
  return pitchDeckSchema.parse({
    title: '北京办公室升级选址',
    themeId: 'warm-atelier',
    slides: [
      {
        id: 'recommendation', kind: 'cover', variant: 'atelier-editorial',
        title: '国际律所北京\n办公室升级选址',
        subtitle: '2026 年第二季度',
        recommendation: '先推进 CBD，用望京校准成本',
        image: { ...pitchPhotos.dawn, position: 'top' },
        meta: [
          { label: '提案类型', value: '租户选址咨询' },
          { label: '目标面积', value: formattedArea },
          { label: '对标区位', value: 'CBD / 望京' },
          { label: '计划迁入', value: '2027 Q1' },
        ],
      },
      {
        id: 'strategy', kind: 'executive-summary', variant: 'board-brief',
        title: '首轮推进正大中心，用望京校准成本',
        verdict: '财富金融中心保留为交付备选',
        metrics: [
          { label: '望京三年成本差', value: `${byWan(savings)} 万元`, detail: '较正大中心', delta: `−${discount}%` },
          { label: '目标面积', value: formattedArea, detail: `带看范围 ${tourArea}` },
          { label: '月度预算', value: monthlyBudget, detail: '租金及物业费' },
          { label: '目标迁入', value: '2027 Q1', detail: '倒排交付及装修工期' },
        ],
        rationale: [
          { heading: '保留 CBD 客户到访效率', body: '优先锁定 CBD 交付日，以望京成本差争取装修免租。' },
          { heading: '用望京报价校准议价目标', body: '统一折算租金、免租及装修，比较三年总支出。' },
        ],
        image: pitchPhotos.boardroom,
        target: { label: '目标迁入', value: '2027 Q1' },
        barsHeading: '三年总成本对比',
        barsLegend: ['租金物业', '装修投入'],
        bars: candidates.map(({ buildingName, submarket }, i) => {
          const row = costFor(buildingName);
          return { name: buildingName, sub: submarket, primary: row.recurringCost, secondary: row.fitOutCost,
            totalLabel: `${byWan(row.totalCost)} 万元`, muted: i === 2 };
        }),
        actions: [
          { tag: 'W1–W2', heading: '同日带看两栋 CBD 楼宇', body: '核对可租面积与访客动线' },
          { tag: 'W3–W4', heading: '索取三栋楼宇书面报价', body: '统一起租日与免租口径' },
          { tag: 'W5–W6', heading: '复核装修与进场边界', body: '核验机电与提前进场' },
        ],
        sourceNote: '成本按 1,500 ㎡、36 个月及装修投入测算。',
      },
      {
        id: 'requirements', kind: 'dual-showcase', variant: 'side-by-side',
        title: '正大中心优先，望京保留为成本参照',
        properties: [
          { candidate: candidates[0], tagline: '优先验证客户到访与接待动线', recommended: true,
            image: pitchPhotos.facade, specs: 'CBD · 国贸站', strength: '客户到访便利，便于布置独立接待区',
            watchout: '用交付日倒排装修与进场' },
          { candidate: candidates[1], tagline: 'CBD 交付备选', recommended: false, role: '交付备选',
            image: pitchPhotos.lobby, specs: 'CBD · 金台夕照', strength: '维持 CBD 到访效率',
            watchout: '比较现状交付与改造投入' },
          { candidate: candidates[2], tagline: '为三年总成本提供对照', recommended: false, role: '成本参照',
            image: pitchPhotos.wangjing, specs: '望京 · 科技园区', strength: '租赁与装修支出较低',
            watchout: '实测团队通勤及客户到访' },
        ].map(({ candidate, ...property }) => ({
          ...property, name: candidate.buildingName, submarket: candidate.submarket,
          headlineMetric: `¥${candidate.quoteRentPerSqmDay.toFixed(2)}/㎡/天`,
          facts: [
            { label: '面积', value: formattedArea },
            { label: '日租金', value: `¥${candidate.quoteRentPerSqmDay.toFixed(2)}/㎡/天` },
            { label: '物业费', value: `¥${candidate.managementFeePerSqmMonth}/㎡/月` },
            { label: '免租期', value: `${candidate.rentFreeMonths} 个月` },
          ],
        })),
        takeaway: '正大中心优先谈交付与免租，望京浦项中心保留为成本参照。',
        takeawayMetric: `年均成本差 ¥${byWan(savings / 3)} 万`,
        sourceNote: '租赁条款为测算假设，图片为办公环境参考。',
      },
      {
        id: 'mandate', kind: 'kpi-showcase', variant: 'hero-four-up',
        title: '用一套指标筛选首轮房源',
        metrics: [
          { label: '测算面积（㎡）', value: targetArea.toLocaleString('en-US'), detail: `带看范围 ${tourArea}` },
          { label: '月度预算', value: monthlyBudget, detail: '租金及物业费，人民币' },
          { label: '测算租期', value: '36 个月', detail: '装修支出计入总成本' },
          { label: '目标搬迁', value: '2027 Q1', detail: '从迁入日倒排交付' },
        ],
        conclusion: '首轮只比较可交付单元，同步核对保密会谈、机电与提前进场条件。',
      },
      {
        id: 'market', kind: 'chart-insight', variant: 'kpi-band-chart',
        title: 'CBD 与望京都有议价空间',
        subtitle: '2025Q3–2026Q2 北京甲级写字楼',
        chart: {
          type: 'line', unit: '净有效租金（元/㎡/月）',
          categories: ['2025Q3', '2025Q4', '2026Q1', '2026Q2'],
          series: [
            { name: 'CBD', values: [257.8, 254.2, 243.6, 237.6] },
            { name: '望京—酒仙桥', values: [157.3, 153.2, 148.2, 145.4] },
          ],
        },
        metrics: [
          { label: 'CBD 净有效租金', value: '237.6 元/㎡/月', detail: '2026 年第二季度' },
          { label: '望京—酒仙桥净有效租金', value: '145.4 元/㎡/月', detail: '2026 年第二季度' },
          { label: 'CBD 较上季', value: '−2.5%', detail: '按季度租金计算' },
        ],
        insights: [
          { heading: 'CBD 先锁两套可交付单元', body: '净有效租金连续回落。用同一交付标准向两家业主索取书面方案。' },
          { heading: '望京给出成本参照', body: '把免租、递增及交付条件一起谈，按三年净有效租金比较。' },
        ],
        sourceNote: '来源：高力国际北京写字楼季报。2025Q3 依据 Q4 已披露环比倒推，取近似值。',
      },
      {
        id: 'tour', kind: 'property-gallery', variant: 'three-up-cards',
        title: '首轮并看两栋 CBD 楼宇与一栋望京楼宇',
        properties: [
          {
            name: '正大中心', recommended: true,
            image: pitchPhotos.cbd,
            facts: [{ label: '商圈', value: 'CBD' }, { label: '带看重点', value: '访客动线' }, { label: '首轮谈判', value: '交付与免租' }],
          },
          {
            name: '财富金融中心', image: pitchPhotos.headquarters,
            facts: [{ label: '商圈', value: 'CBD' }, { label: '带看重点', value: '装修复用' }, { label: '首轮谈判', value: '提前进场' }],
          },
          {
            name: '望京浦项中心', image: pitchPhotos.wangjing,
            facts: [{ label: '商圈', value: '望京' }, { label: '带看重点', value: '地铁步行' }, { label: '方案角色', value: '成本参照' }],
          },
        ],
        sourceNote: '图片为办公环境参考。',
      },
      {
        id: 'first-choice', kind: 'spotlight', variant: 'banner-trio',
        title: '首选推荐｜正大中心',
        subtitle: '适合优先验证客户接待与总部形象',
        buildingName: '正大中心',
        image: pitchPhotos.lobby,
        facts: [
          { label: '区位', value: 'CBD 核心区' },
          { label: '目标单元', value: `约 ${formattedArea}` },
          { label: '轨道通勤', value: '国贸站' },
          { label: '首轮重点', value: '交付条件与免租' },
        ],
        highlights: [
          { heading: '客户从大堂到会议室', body: '首轮走完整段访客动线，观察早高峰候梯和访客登记。' },
          { heading: '看开间，也看声学', body: '让设计团队带平面图复尺，优先验证保密会谈室与疏散距离。' },
        ],
        sourceNote: '图为商圈环境参考。',
      },
      {
        id: 'fallback', kind: 'spotlight', variant: 'data-only',
        title: '稳健备选｜财富金融中心 FFC',
        subtitle: '保持 CBD 区位，重点验证交付与装修复用',
        buildingName: '财富金融中心',
        facts: [
          { label: '区位', value: '东三环中路 · CBD' },
          { label: '目标单元', value: tourArea },
          { label: '轨道通勤', value: '金台夕照站 · 10 号线' },
          { label: '首轮重点', value: '现状交付与复用' },
        ],
        highlights: [
          { heading: '先算清保留现状的价值', body: '核对空调、照明及隔断的复用条件。\n确认修复责任后重算装修费。' },
          { heading: '独立核对访客路径', body: '从地铁口实走至拟租楼层。\n观察大堂登记、分区电梯与高峰候梯。' },
          { heading: '用交付日期倒推签约', body: '要求业主书面明确退租、施工报批及提前进场条件。' },
        ],
      },
      {
        id: 'trade-offs', kind: 'decision-matrix', variant: 'weighted-bars',
        title: '正大中心优先，财富金融中心保留交付备选',
        subtitle: '到访效率权重最高，租赁成本与交付条件共同决定谈判排序',
        conclusion: '首轮带看后更新空间与交付评分。两家业主按同一进场日期报价。',
        matrix: {
          dimensions,
          options: candidates.map(({ buildingName }, i) => ({ name: buildingName, scores: evaluations[i] })),
        },
        pillars: [
          { heading: '核心优势', body: '正大中心位于客户到访优先区，首轮核实访客大堂与楼层分流。' },
          { heading: '潜在风险', body: '交付日和提前进场尚待书面确认，装修审批可能压缩搬迁窗口。' },
          { heading: '谈判破局点', body: '两栋 CBD 楼宇按相同起租日和交付标准报价，统一折算免租与递增。' },
        ],
        sourceNote: '评分为首轮筛选假设，满分 100。',
      },
      {
        id: 'shortlist', kind: 'comparison', variant: 'matrix-table',
        title: '三栋候选楼宇，首轮各有验证重点',
        subtitle: `统一按约 ${formattedArea} 的可交付单元向业主询盘`,
        columns: [
          { key: 'submarket', label: '商圈' },
          { key: 'rent', label: '测算租金\n元/㎡/天', numeric: true },
          { key: 'management', label: '测算物业费\n元/㎡/月', numeric: true },
          { key: 'landlord', label: '业主免租态度' },
          { key: 'visit', label: '现场看房体感' },
        ],
        options: candidates.map((candidate, index) => ({
          name: candidate.buildingName,
          recommended: index === 0,
          score: evaluations[index].reduce((sum, value, i) => sum + value * dimensions[i].weight / 100, 0),
          values: {
            submarket: candidate.submarket, rent: candidate.quoteRentPerSqmDay,
            management: candidate.managementFeePerSqmMonth,
            landlord: ['先争取足额装修期', '争取提前进场', '询超额免租空间'][index],
            visit: ['看大堂及高峰候梯', '看现状交付与采光', '实测地铁及餐饮距离'][index],
          },
        })),
        sourceNote: '租金、物业费为测算情景。免租态度与现场体验在首轮带看后补录。',
      },
      {
        id: 'cost', kind: 'cost-model', variant: 'executive-ledger',
        title: '三年期租金与装修总成本',
        assumptions: costAssumptions,
        candidates,
      },
      {
        id: 'roadmap', kind: 'timeline', variant: 'milestone-track',
        title: '用六周完成签约准备',
        subtitle: '并行核对交付与装修条件，倒排 2027 年第一季度搬迁',
        milestones: [
          { period: '第 1 周', heading: '确认需求', body: '冻结面积、预算和访客需求，约定带看名单。' },
          { period: '第 2 周', heading: '集中带看', body: 'CBD 与望京分组看楼，记录通勤和空间体验。' },
          { period: '第 3 周', heading: '统一询价', body: '书面确认免租、递增、交付及空调加时。' },
          { period: '第 4 周', heading: '设计复尺', body: '核对机电与声学条件，更新装修预算。' },
          { period: '第 5 周', heading: '首轮谈判', body: '锁定首选与备选，收敛押金和交付条款。' },
          { period: '第 6 周', heading: '签约准备', body: '完成合同审批，定下进场和搬迁日期。' },
        ],
      },
      {
        id: 'law-firm-brief', kind: 'freeform', variant: 'gallery-strip',
        title: '律所专题｜通勤、客户到访与谈判',
        subtitle: '用同一套核对项走完 CBD 与望京的首轮带看',
        images: [
          pitchPhotos.yansha,
          pitchPhotos.lounge,
          pitchPhotos.law,
        ],
        sections: [
          { heading: '地铁通勤', body: '按团队常用路线测试早高峰换乘。分别实走国贸、金台夕照和望京候选楼路线。' },
          { heading: '周边律所生态', body: 'CBD 优先验证客户总部、同业及专业服务机构的往来效率。望京着重看科技客户覆盖。' },
          { heading: '首轮谈判建议', body: '先锁交付日期与空调时段，再换算免租、递增和复原责任，避免把成本转移到装修阶段。' },
        ],
      },
      {
        ...createCommercialTemplate('cost-waterfall', 'negotiation-bridge', '以免租和补贴争取压降 105 万元'),
        start: { label: '原方案', value: 1980 },
        adjustments: [{ label: '增加免租', value: -68 }, { label: '装修补贴', value: -52 }, { label: '机电改造', value: 15 }],
        endLabel: '谈判目标', budget: 1900,
        actions: [
          { heading: '换取额外免租', body: '在确定提前进场后将装修期计入免租' },
          { heading: '锁定装修补贴', body: '在条款中明确补贴金额和支付节点' },
          { heading: '复核机电差额', body: '在交付清单中明确业主承担范围' },
        ], sourceNote: '谈判情景测算 · 金额为三年总支出',
      },
      {
        ...createCommercialTemplate('positioning-matrix', 'positioning', '正大中心优先验证到访效率'),
        axes: { xLow: '成本偏高', xHigh: '成本更优', yLow: '到访适配较低', yHigh: '到访适配较高' },
        points: [{ name: '正大中心', x: 38, y: 79 }, { name: '财富金融中心', x: 61, y: 70 }, { name: '望京浦项中心', x: 83, y: 27 }],
        insights: [{ heading: '优先正大中心', body: '重点核实访客动线和总部形象' },
          { heading: '保留财富金融中心', body: '保持 CBD 区位并比较交付成本' },
          { heading: '望京作为成本参照', body: '在客户到访与团队通勤都达标时推进' }],
        sourceNote: '相对定位为本轮候选方案的情景比较',
      },
      {
        ...createCommercialTemplate('location-schematic', 'commutes', '把地铁出站到访路径纳入同日核验'),
        routes: [
          { name: '地铁 10 号线', points: [{ x: 38, y: 83, station: '国贸' }, { x: 38, y: 51, station: '金台夕照' }, { x: 38, y: 14 }] },
          { name: '地铁 14 号线', points: [{ x: 62, y: 84 }, { x: 75, y: 57 }, { x: 75, y: 24, station: '望京' }] },
        ],
        properties: [{ name: '正大中心', x: 29, y: 71 }, { name: '财富金融中心', x: 42, y: 43 },
          { name: '望京浦项中心', x: 80, y: 18 }],
        insights: [{ heading: '两栋 CBD 楼同日实走', body: '记录地铁出入口、大堂登记和候梯' },
          { heading: '望京增加高峰通勤测试', body: '同一时段比较团队到达与客户往返' }],
        commutes: [{ label: '近站步行目标', value: '≤ 10 分钟' }, { label: '高峰通勤目标', value: '≤ 45 分钟' }],
        sourceNote: '路线示意 · 非地理比例 · 时长为核验目标',
      },
      {
        ...createCommercialTemplate('stacking-plan', 'availability', '先验证相邻楼层能否成片交付'),
        floors: [{ label: '24F', area: 810, status: 'leased' }, { label: '23F', area: 810, status: 'leased' },
          { label: '22F', area: 810, status: 'negotiation' }, { label: '21F', area: 780, status: 'target' },
          { label: '20F', area: 760, status: 'available' }, { label: '19F', area: 780, status: 'leased' },
          { label: '18F', area: 780, status: 'available' }],
        specs: [{ label: '相邻目标范围', value: '20–21 层' }, { label: '合计示意面积', value: '1,540 ㎡' },
          { label: '优先核验', value: '电梯分区与跨层动线' }],
        delivery: { label: '交付窗口', value: '等待业主书面确认' },
        sourceNote: '楼层、面积及状态为租赁情景示意',
      },
      {
        ...createCommercialTemplate('credentials-team', 'team', '顾问团队从需求到交付分四步推进'),
        team: [{ name: '办公租赁顾问', role: '统筹选址', experience: '组织带看、方案比价与交付协调' },
          { name: '项目研究支持', role: '复核口径', experience: '统一季度行情与租赁测算口径' }],
        commitment: { label: '交付承诺', value: '每周更新带看、报价与交付排期' },
      },
      {
        ...createCommercialTemplate('closing-contact', 'contact', '预约首轮带看'),
        message: '请把带看时段、面积需求与交付窗口发给项目顾问',
        contacts: [{ label: '团队', value: '高力国际 · 北京办公租赁' }, { label: '联系', value: '通过本项目对接顾问预约' }],
        image: pitchPhotos.closing,
      },
    ],
  });
}

export const pitchPresets = [
  { id: 'law-firm', title: '国际律所 CBD 升级选址', description: '三楼对标 · 谈判与交付', scenario: 'site-selection', photo: pitchPhotos.law },
  { id: 'tech-relocation', title: '科技企业降本搬迁', description: '三年总成本 · 搬迁时间表', scenario: 'site-selection', photo: pitchPhotos.tech },
  { id: 'leasing-agency', title: '业主大宗招商代理', description: '资产定位 · 去化与销控', scenario: 'landlord-leasing', photo: pitchPhotos.headquarters },
  { id: 'quarterly-brief', title: '北京甲级写字楼季报', description: '租金与空置 · 商圈对比', scenario: 'quarterly-brief', photo: pitchPhotos.twilight },
] as const satisfies readonly { id: string; title: string; description: string; scenario: PitchScenario; photo: PitchMedia }[];

export type PitchPresetId = typeof pitchPresets[number]['id'];

const presetSpeakerNotes: Record<PitchPresetId, Record<string, string>> = {
  'law-firm': {
    strategy: '先说为什么正大中心进首轮：接待动线和到访效率更贴近律所需求。\n540 万元是同面积、同租期的测算差额；现在先确认交付日与免租起点。',
    'negotiation-bridge': '三项条款必须写进同一份报价。确认免租从起租还是进场算，再核实装修补贴何时支付。',
    availability: '20–21 层为测算情景。现场核对电梯分区、楼梯连通和业主能否同时交付。',
  },
  'tech-relocation': {
    strategy: '同口径比较三年租金、物业与装修。建议先问望京和丽泽的交付标准，再复核员工高峰通勤。',
    move: '搬迁倒排留出网络、门禁和机房联调。先迁测试组，通过验收后再切换其余团队。',
  },
  'leasing-agency': {
    positioning: '整层主推给有总部需求的租户。零散单元单独询价，避免把两种交付条件当作可直接比价的库存。',
    team: '周报只看带看、书面报价和阻塞原因。关键调整要写清负责人和复核日期。',
  },
  'quarterly-brief': {
    'rent-vacancy': '先分别读左右轴，租金为元/㎡/月，空置为比例。租金沿用季报；空置率为演示情景，正式汇报前换成确认值。',
    'demand-mix': '圆环展示询盘结构。先说明样本，再讲专业服务和科技租户对楼层与接待动线的要求。',
  },
};

const firstPages = ['cover', 'executive-summary', 'dual-showcase', 'cost-waterfall', 'positioning-matrix', 'location-schematic',
  'stacking-plan', 'credentials-team', 'closing-contact'] as const;

export function createPitchPreset(id: PitchPresetId, language?: PitchLanguage, tone?: PitchTone, assets?: readonly MediaAsset[]) {
  const defaultTone: Record<PitchPresetId, PitchTone> = { 'law-firm': 'professional-services', 'tech-relocation': 'technology', 'leasing-agency': 'owner-capital', 'quarterly-brief': 'corporate-finance' };
  tone ??= defaultTone[id];
  const meta = pitchPresets.find(preset => preset.id === id)!;
  const sample = createSampleSiteSelectionDeck();
  const slide = <K extends PitchSlide['kind']>(kind: K) =>
    sample.slides.find(page => page.kind === kind) as Extract<PitchSlide, { kind: K }>;
  const makeCover = (title: string, recommendation: string, image: PitchMedia, details: { label: string; value: string }[]): PitchSlide =>
    ({ id: 'cover', kind: 'cover', variant: 'atelier-editorial', title, recommendation, image, meta: details });
  const combo = (title: string): PitchSlide => ({
    id: 'rent-vacancy', kind: 'chart-insight', variant: 'dual-split', title,
    chart: { type: 'combo', unit: '净有效租金 · 元/㎡/月', secondaryUnit: '空置率 · %',
      categories: ['2025Q4', '2026Q1', '2026Q2'], focusIndex: 2,
      series: [{ name: '净有效租金', values: [254.2, 243.6, 237.6] }, { name: '空置率', values: [12.8, 13.5, 14] }] },
    insights: [{ heading: '统一比较净有效租金', body: '将免租与租期成本放在同一口径' },
      { heading: '逐栋核对空置结构', body: '区分零散单元与可连片交付的面积' }],
    sourceNote: '租金沿用高力国际北京写字楼季报，空置率为情景示意',
  });
  const closing = slide('closing-contact');
  const team = slide('credentials-team');
  let deck: PitchDeck;
  if (id === 'law-firm') {
    deck = { ...sample, title: meta.title, slides: firstPages.map(slide) };
  } else if (id === 'tech-relocation') {
    const assumptions = { ...costAssumptions, areaSqm: 2400, fitOutPerSqm: 3200 };
    const options = [candidates[0], candidates[2], {
      buildingName: '丽泽平安金融中心', submarket: '丽泽', quoteRentPerSqmDay: 5.9,
      managementFeePerSqmMonth: 33, rentFreeMonths: 6, annualEscalationPct: 2, fitOutPerSqm: 3100,
    }];
    const rows = options.map(option => computeLeaseCostModel(assumptions, [option]).rows[0]);
    const preferred = rows[1];
    const dataNote = '报价与装修为三年租赁测算假设';
    deck = { title: meta.title, themeId: 'pine-editorial', slides: [
      makeCover('科技企业\n降本搬迁方案', '先验证望京交付，丽泽作为成本对照', pitchPhotos.tech,
        [{ label: '目标面积', value: '2,400 ㎡' }, { label: '测算租期', value: '36 个月' }]),
      { ...slide('executive-summary'), title: '先验证望京交付与三年成本',
        verdict: '丽泽纳入并行询价，CBD 保留为通勤参照', image: pitchPhotos.tech,
        metrics: [{ label: '较 CBD 三年节省', value: `${byWan(rows[0].totalCost - preferred.totalCost)} 万元` },
          { label: '目标面积', value: '2,400 ㎡' }],
        bars: rows.map((row, i) => ({ name: row.buildingName, primary: row.recurringCost, secondary: row.fitOutCost,
          totalLabel: `${byWan(row.totalCost)} 万元`, muted: i !== 1 })),
        target: { label: '搬迁窗口', value: '第 12 周' }, sourceNote: dataNote },
      { id: 'cost-compare', kind: 'chart-insight', variant: 'wide-chart', title: '望京方案压低三年总支出',
        chart: { type: 'horizontal-bar', unit: '三年总支出 · 万元', categories: rows.map(row => row.buildingName), focusIndex: 1,
          series: [{ name: '三年总支出', values: rows.map(row => Math.round(row.totalCost / 10000)) }] },
        insights: [{ heading: '询价先统一交付口径', body: '按同一面积、装修和起租时间重算' }], sourceNote: dataNote },
      { id: 'move', kind: 'timeline', variant: 'milestone-track', title: '十二周倒排搬迁与机房切换',
        milestones: [{ period: '第 1–3 周', heading: '实测双向通勤', body: '带看候选楼，核验网络与用电' },
          { period: '第 4–6 周', heading: '签约及报审', body: '锁定免租、进场日与工程范围' },
          { period: '第 7–10 周', heading: '联调办公区', body: '完成网络、门禁、装修验收' },
          { period: '第 11–12 周', heading: '分批切换', body: '先迁测试组，再迁其余团队' }] },
      { ...closing, title: '确认搬迁窗口', message: '请与项目顾问确认网络切换日和搬迁清单' },
    ] };
  } else if (id === 'leasing-agency') {
    deck = { title: meta.title, themeId: 'obsidian-bronze', slides: [
      makeCover('业主招商\n代理提案', '先释放目标整层，再以在谈客户验证报价', pitchPhotos.headquarters,
        [{ label: '项目区位', value: '北京 CBD' }, { label: '代理范围', value: '整层及组合' }]),
      { ...slide('positioning-matrix'), title: '用整层交付区别于零散单元',
        axes: { xLow: '租金门槛高', xHigh: '租金门槛低', yLow: '交付适配低', yHigh: '交付适配高' },
        points: [{ name: '标的楼宇', x: 62, y: 79 }, { name: '同区竞品 A', x: 40, y: 66 }, { name: '同区竞品 B', x: 77, y: 28 }],
        insights: [{ heading: '整层优先触达总部客户', body: '聚焦需要相邻楼层的专业服务机构' },
          { heading: '零散单元单独比价', body: '区分现状交付与装修复用的成本' }], sourceNote: '资产与竞品为招商策略示意' },
      combo('结合 CBD 租金与空置确定报价'),
      slide('stacking-plan'),
      { ...team, title: '四步代理服务从入市走到签约', method: [
        { heading: '核验资产', body: '逐层复核可租面积与交付条件' },
        { heading: '建立租户名单', body: '按行业、面积和交付日期筛选' },
        { heading: '比价与复盘', body: '逐周汇总带看、报价和流失原因' },
        { heading: '协调签约交付', body: '确认交付边界与合同节点' },
      ], commitment: { label: '服务承诺', value: '每周提交带看、报价与去化进展' } },
      { ...closing, title: '确认首批入市单元', message: '请项目业主确认销控清单与首轮报价' },
    ] };
  } else {
    deck = { title: meta.title, themeId: 'swiss-slate', slides: [
      makeCover('北京甲级\n写字楼季报', '以租金、空置和询盘结构比较核心商圈', pitchPhotos.twilight,
        [{ label: '报告期次', value: '2026 年二季度' }, { label: '口径', value: '甲级写字楼' }]),
      combo('CBD 租金走低，空置走势须同看'),
      { id: 'demand-mix', kind: 'chart-insight', variant: 'dual-split', title: '专业服务是重点询盘来源',
        chart: { type: 'donut', unit: '行业询盘占比', categories: ['专业服务', '科技与研发', '金融服务', '其他行业'],
          focusIndex: 0, series: [{ name: '行业询盘', values: [35, 29, 22, 14] }] },
        insights: [{ heading: '专业服务重视访客动线', body: '优先核验到访效率和接待空间' },
          { heading: '科技租户倾向整层', body: '带看时核对连片面积和机电条件' }], sourceNote: '询盘占比为简报示例，并非市场成交统计' },
      { id: 'district-rent', kind: 'chart-insight', variant: 'wide-chart', title: 'CBD 与望京租金差约 92 元',
        chart: { type: 'horizontal-bar', unit: '净有效租金 · 元/㎡/月', categories: ['CBD', '望京—酒仙桥'], focusIndex: 0,
          series: [{ name: '净有效租金', values: [237.6, 145.4] }] },
        insights: [{ heading: '两区适合并行询价', body: '用同一交付标准和租期比较最终条件' }],
        sourceNote: '来源：高力国际北京写字楼季报，2026 年第二季度' },
      { ...closing, title: '研判下季办公策略', message: '欢迎与研究团队核对区域口径与关注项目' },
    ] };
  }
  deck = { ...deck, slides: deck.slides.map(page => {
    const speakerNotes = presetSpeakerNotes[id][page.id];
    return speakerNotes ? { ...page, speakerNotes } : page;
  }) };
  deck = localizePitchDeck({ ...deck, ...(tone && { tone }) }, language);
  if (assets) deck = assignDeckMedia({ ...deck, scenario: meta.scenario }, { assets, title: meta.title });
  const plan = pitchOutlinePlanSchema.parse({
    title: deck.title, prompt: deck.title, language, tone, clientSummary: meta.description, scenario: meta.scenario, themeId: deck.themeId,
    assumptions: id === 'tech-relocation' ? { ...costAssumptions, areaSqm: 2400, fitOutPerSqm: 3200 } : costAssumptions,
    candidates: [], slides: deck.slides.map(({ id, kind, variant, title }) => ({ id, kind, variant, title, purpose: title.replace(/\s+/g, ' ') })),
    dataNotes: [], engineMode: 'structured',
  });
  return { deck: pitchDeckSchema.parse(deck), plan };
}
