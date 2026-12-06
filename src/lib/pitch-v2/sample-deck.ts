import { pitchDeckSchema, type LeaseCostCandidate, type PitchDeck } from './types';

const asset = (filename: string, alt: string) => ({ src: `/occupier-insights/${filename}.webp`, alt });

// Lease terms are anonymized scenario inputs. The market series comes from the
// Q4 2025 to Q2 2026 Beijing reports (market table, printed p. 9).
const candidates: LeaseCostCandidate[] = [
  { buildingName: '正大中心', submarket: 'CBD', quoteRentPerSqmDay: 7.9, managementFeePerSqmMonth: 38, rentFreeMonths: 5, annualEscalationPct: 2 },
  { buildingName: '财富金融中心', submarket: 'CBD', quoteRentPerSqmDay: 7.2, managementFeePerSqmMonth: 35, rentFreeMonths: 4, annualEscalationPct: 2, fitOutPerSqm: 3600 },
  { buildingName: '国贸大厦 A 座', submarket: 'CBD', quoteRentPerSqmDay: 8.5, managementFeePerSqmMonth: 40, rentFreeMonths: 3, annualEscalationPct: 3 },
  { buildingName: '望京浦项中心', submarket: '望京', quoteRentPerSqmDay: 5.4, managementFeePerSqmMonth: 30, rentFreeMonths: 5, annualEscalationPct: 2, fitOutPerSqm: 3300 },
];

const dimensions = [
  { label: '客户到访', weight: 35 }, { label: '空间适配', weight: 25 },
  { label: '租赁成本', weight: 25 }, { label: '交付把握', weight: 15 },
];
const evaluations = [[95, 88, 70, 82], [88, 83, 80, 76], [93, 78, 61, 73], [64, 76, 97, 83]];

export function createSampleSiteSelectionDeck(): PitchDeck {
  return pitchDeckSchema.parse({
    title: '北京办公室升级选址',
    themeId: 'warm-editorial',
    slides: [
      {
        id: 'recommendation', kind: 'cover', variant: 'full-bleed-hero',
        title: '某国际律所北京办公室\n升级选址与成本决策方案',
        subtitle: '北京办公选址  /  2027 年第一季度迁入',
        recommendation: '先推进正大中心与财富金融中心。\n保留望京浦项中心作成本参照。',
        image: asset('office-cover', '办公楼建筑环境参考'),
      },
      {
        id: 'strategy', kind: 'chapter-divider', variant: 'dark-split',
        chapter: 1, title: '选址主张',
        verdict: '把客户到访效率作为首要条件，优先推进 CBD 两栋楼。',
        agenda: ['确认空间、预算与交付要求', '用近期租金走势设定议价目标', '筛出首轮带看及成本参照楼宇'],
      },
      {
        id: 'requirements', kind: 'key-points', variant: 'anchor-split',
        title: '把访客体验与团队协作放在选址首位',
        subtitle: '客户需求与空间策略',
        points: [
          { heading: '访客与办公分流', body: '将接待、会议布置在入口侧，办公与档案区独立管控，保障保密会谈。' },
          { heading: '850–1,000 ㎡', body: '按 900 ㎡比较，预留团队扩容和保密会谈室。' },
          { heading: '月度预算 24–28 万元', body: '预算覆盖租金及物业费。装修单独立项，按三年总成本比较。' },
          { heading: 'CBD 与望京并行', body: 'CBD 优先满足客户到访，望京作为通勤结构与成本的对照。' },
          { heading: '2027 年第一季度搬迁', body: '优先看交付日明确的单元，同步索取楼栋认证文件。' },
        ],
      },
      {
        id: 'mandate', kind: 'kpi-showcase', variant: 'hero-four-up',
        title: '用一套指标筛选首轮房源',
        metrics: [
          { label: '测算面积', value: '900 ㎡', detail: '带看范围 850–1,000 ㎡' },
          { label: '月度预算', value: '24–28 万', detail: '租金及物业费，人民币' },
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
            image: asset('office-skyline', '北京 CBD 天际线参考'),
            facts: [{ label: '商圈', value: 'CBD' }, { label: '带看重点', value: '访客动线' }, { label: '首轮谈判', value: '交付与免租' }],
          },
          {
            name: '财富金融中心', image: asset('office-district', '办公街区参考'),
            facts: [{ label: '商圈', value: 'CBD' }, { label: '带看重点', value: '装修复用' }, { label: '首轮谈判', value: '提前进场' }],
          },
          {
            name: '望京浦项中心', image: asset('office-ecosystem-panorama', '办公园区参考'),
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
        image: asset('office-ecosystem-panorama', '办公园区全景参考'),
        facts: [
          { label: '区位', value: 'CBD 核心区' },
          { label: '目标单元', value: '约 900 ㎡' },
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
          { label: '目标单元', value: '850–1,000 ㎡' },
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
        title: '四栋候选楼宇，首轮各有验证重点',
        subtitle: '统一按约 900 ㎡的可交付单元向业主询盘',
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
            landlord: ['先争取足额装修期', '争取提前进场', '以年限换免租', '询超额免租空间'][index],
            visit: ['看大堂及高峰候梯', '看现状交付与采光', '看访客到达及分流', '实测地铁及餐饮距离'][index],
          },
        })),
        sourceNote: '租金、物业费为测算情景。免租态度与现场体验在首轮带看后补录。',
      },
      {
        id: 'cost', kind: 'cost-model', variant: 'executive-ledger',
        title: '三年期租金与装修总成本',
        assumptions: { areaSqm: 900, termMonths: 36, fitOutPerSqm: 4200, depositMonths: 3 },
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
          asset('office-district', '商圈街区参考'),
          asset('office-interior', '办公空间参考'),
          asset('office-workplace', '接待空间参考'),
        ],
        sections: [
          { heading: '地铁通勤', body: '按团队常用路线测试早高峰换乘。分别实走国贸、金台夕照和望京候选楼路线。' },
          { heading: '周边律所生态', body: 'CBD 优先验证客户总部、同业及专业服务机构的往来效率。望京着重看科技客户覆盖。' },
          { heading: '首轮谈判建议', body: '先锁交付日期与空调时段，再换算免租、递增和复原责任，避免把成本转移到装修阶段。' },
        ],
      },
    ],
  });
}
