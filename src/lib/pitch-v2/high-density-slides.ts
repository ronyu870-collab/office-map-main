import { colliersDefaultMedia } from '@/src/lib/presentation/colliers-brand';
import { pitchCopy } from './locale';
import { quarterlyPitchSource } from './provenance';
import type { OutlineSlideDraft, PitchMarketSnapshot, PitchOutlinePlan } from './outline-types';
import type { PitchBuilding } from './server-data';
import type { PitchMedia, PitchSlide } from './types';

type HighDensityContext = {
  draft: OutlineSlideDraft;
  plan: PitchOutlinePlan;
  buildings: PitchBuilding[];
  market?: PitchMarketSnapshot;
  row?: PitchBuilding;
  photo?: PitchMedia;
  insight: (slot: string) => string | undefined;
};

const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const fmtInt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const pct = (value?: number | null) => value == null ? '—' : `${Number((value * 100).toFixed(2))}%`;
const gradeLabel = (grade?: string) => !grade ? '甲级' : grade === 'P' ? '超甲级' : grade === 'A' ? '甲级' : grade === 'B' ? '乙级' : grade;

function latestSubmarketMetric(market: PitchMarketSnapshot | undefined, submarket: string | undefined, metric: 'rent' | 'vacancy') {
  if (!market?.series.length || !submarket) return undefined;
  const hit = market.series.find(s => (s.metric ?? 'rent') === metric && s.name === submarket);
  const val = hit?.values.at(-1);
  return val == null ? undefined : metric === 'vacancy' ? Number((val * 100).toFixed(2)) : val;
}

function sixMonthWindow(prompt: string) {
  return /6\s*个月|六个月|半年/.test(prompt);
}

export function buildHighDensityOfficeSlide(ctx: HighDensityContext): PitchSlide | undefined {
  const { draft, plan, buildings, market, row, photo, insight } = ctx;
  const tr = (zh: string, en: string) => pitchCopy(plan.language, zh, en);
  const landlord = plan.scenario === 'landlord-leasing';
  const quarterly = plan.scenario === 'quarterly-brief';
  const project = row ?? buildings[0];
  const peers = buildings.filter(b => b.id !== project?.id);
  const base = { id: draft.id, title: draft.title, subtitle: draft.purpose !== draft.title ? draft.purpose : undefined };

  switch (draft.kind) {
    case 'project-highlights': {
      if (!project) return undefined;
      const mRent = latestSubmarketMetric(market, project.submarket, 'rent');
      const mVac = latestSubmarketMetric(market, project.submarket, 'vacancy');
      const rentGapPct = project.effectiveRent != null && mRent ? Math.round((project.effectiveRent - mRent) / mRent * 1000) / 10 : undefined;
      const vacGapPct = project.vacancyRate != null && mVac != null ? Number((project.vacancyRate * 100 - mVac).toFixed(1)) : undefined;
      const rentGapText = rentGapPct == null ? undefined
        : rentGapPct < 0 ? tr(`较${project.submarket}均值低 ${Math.abs(rentGapPct)}%`, `${Math.abs(rentGapPct)}% below ${project.submarket}`)
        : rentGapPct > 0 ? tr(`较${project.submarket}均值高 ${rentGapPct}%`, `${rentGapPct}% above ${project.submarket}`)
        : tr(`与${project.submarket}均值持平`, `In line with ${project.submarket}`);
      const vacGapText = vacGapPct == null ? undefined
        : vacGapPct > 0 ? tr(`高于商圈均值 +${vacGapPct} pct`, `+${vacGapPct} pct above avg`)
        : vacGapPct < 0 ? tr(`低于商圈均值 ${Math.abs(vacGapPct)} pct`, `${Math.abs(vacGapPct)} pct below avg`)
        : tr('与商圈均值持平', 'At market average');

      const specs = [
        { label: tr('当期净有效租金', 'Net Effective Rent'), value: project.effectiveRent != null ? `${fmt.format(project.effectiveRent)} 元/㎡/月` : tr('【待填：挂牌租金】', '[TBD: Asking Rent]') },
        { label: tr('当期空置率', 'Vacancy Rate'), value: project.vacancyRate != null ? pct(project.vacancyRate) : tr('【待填：空置率】', '[TBD: Vacancy]') },
        { label: tr('可租/空置体量', 'Vacant Area'), value: project.vacantArea != null ? `${fmtInt.format(project.vacantArea)} ㎡` : tr('【待填：可租面积】', '[TBD: Vacant Area]') },
        { label: tr('体量与楼龄', 'Scale & Vintage'), value: [project.totalArea != null ? `${fmtInt.format(project.totalArea)} ㎡` : undefined, project.completionYear ? `${project.completionYear} 年` : gradeLabel(project.grade)].filter(Boolean).join(' · ') || gradeLabel(project.grade) },
      ];

      const highlights = landlord ? [
        {
          heading: tr('租金性价比与区位优势', 'Value Positioning & Core Location'),
          metric: rentGapText ?? gradeLabel(project.grade),
          body: insight('0') ?? tr(
            `${project.name}位于 ${project.submarket} ${gradeLabel(project.grade)}核心梯队${project.effectiveRent != null ? `，当期净有效租金 ${fmt.format(project.effectiveRent)} 元/㎡/月` : ''}${rentGapText ? `（${rentGapText}）` : ''}，具备以高性价比承接区域内升级与整合客群的显著抓手。`,
            `${project.name} sits in ${project.submarket} (${gradeLabel(project.grade)})${rentGapText ? ` (${rentGapText})` : ''}, offering compelling value for upgrading and consolidating occupiers.`,
          ),
        },
        {
          heading: tr('去化压力与核心破局点', 'Leasing Pressure & Strategic Levers'),
          metric: vacGapText ?? (project.vacantArea != null ? `${fmtInt.format(project.vacantArea)} ㎡` : tr('重点去化', 'Priority')),
          body: insight('1') ?? tr(
            `当期空置体量${project.vacantArea != null ? `约 ${fmtInt.format(project.vacantArea)} ㎡（空置率 ${pct(project.vacancyRate)}）` : '待逐层核对'}，建议避免单纯降价竞争，通过「分楼层产品打包 + 定制交付/免租激励」对冲周边新楼分流。`,
            `Address vacancy pressure through floor-tiered packaging and tailored fit-out/rent-free incentives rather than straight face-rent cuts.`,
          ),
        },
        {
          heading: tr('可租楼层销控与连层组合', 'Contiguous Floors & Stack Availability'),
          metric: tr('待业主核定', 'Owner Input'),
          body: tr(
            '【待业主核定：高/中/低区可租楼层清单、整层/连层面积与最早可交付时间】优先锁定具备连续两层以上交付能力的区段作为主力大客户抓手。',
            '[Owner input: contiguous floor inventory, typical floorplate and handover window] Prioritize multi-floor blocks for anchor occupiers.',
          ),
        },
        {
          heading: tr('硬件规格与现状交付条件', 'Technical Specs & Handover Condition'),
          metric: tr('待现场复核', 'Tech Check'),
          body: tr(
            '【待填：标准层面积、净高、得房率、遗留精装比例及样板层配置】结合现状装修与机电配置，缩短大客户决策与进场周期。',
            '[TBD: typical floorplate, clear height, efficiency, fitted ratio & show-suite status] Align handover specs to shorten occupier decision cycles.',
          ),
        },
      ] : [
        {
          heading: tr('核心区位与规模优势', 'Core Location & Scale'),
          metric: `${project.submarket} · ${gradeLabel(project.grade)}`,
          body: insight('0') ?? tr(
            `${project.name}位于 ${project.submarket} 核心板块，总建面${project.totalArea != null ? ` ${fmtInt.format(project.totalArea)} ㎡` : '规整'}，兼顾企业形象展示与高频商务往来需求。`,
            `${project.name} offers prime ${project.submarket} positioning with institutional corporate visibility.`,
          ),
        },
        {
          heading: tr('当期租赁与成本基准', 'Current Rent & Cost Benchmark'),
          metric: project.effectiveRent != null ? `${fmt.format(project.effectiveRent)} 元/㎡/月` : tr('待书面询价', 'RFP Required'),
          body: insight('1') ?? tr(
            `当期净有效租金${project.effectiveRent != null ? ` ${fmt.format(project.effectiveRent)} 元/㎡/月` : '以书面报价为准'}，空置率 ${pct(project.vacancyRate)}，具备争取免租期与交付让利的谈判空间。`,
            `Current market benchmark creates leverage for rent-free and fit-out concessions during formal RFP.`,
          ),
        },
        {
          heading: tr('空间适配与连层核验', 'Floorplate & Contiguous Space'),
          metric: project.vacantArea != null ? `空置 ${fmtInt.format(project.vacantArea)} ㎡` : tr('带看核验', 'Tour Check'),
          body: tr(
            '【待填：意向楼层、单层面积、得房率及电梯候梯实测】带看时重点核对整层/连层组合效率与访客接待动线。',
            '[TBD: target floors, efficiency & lift wait time] Verify contiguous layout and visitor flow during tour.',
          ),
        },
        {
          heading: tr('机电标准与 ESG 交付项', 'MEP Specs & ESG Readiness'),
          metric: tr('现场尽调', 'Technical DD'),
          body: tr(
            '【待填：绿建认证等级、空调加班费率与交付免租窗口】将交付标准、提前进场日与恢复豁免条款同步纳入书面询价。',
            '[TBD: ESG rating, after-hours HVAC rate & early-access terms] Capture technical specs in formal RFP.',
          ),
        },
      ];

      return {
        ...base,
        kind: 'project-highlights',
        variant: (draft.variant === 'spec-cards' ? 'spec-cards' : 'hero-pillars'),
        projectName: project.name,
        positioning: tr(
          `${project.submarket} ${gradeLabel(project.grade)}标杆项目${rentGapText ? ` · ${rentGapText}` : ''}${vacGapText ? ` · ${vacGapText}` : ''}`,
          `${project.submarket} ${gradeLabel(project.grade)} Landmark`,
        ),
        specs,
        highlights,
        image: photo ?? colliersDefaultMedia('arch-curved-sky'),
        ...quarterlyPitchSource([project], plan.language, 'building'),
      };
    }

    case 'scenario-options': {
      const topic = draft.businessTopic;
      if (landlord && topic === 'pricing') {
        return {
          ...base,
          kind: 'scenario-options',
          variant: draft.variant === 'three-columns' ? 'three-columns' : 'decision-table',
          subtitle: tr(
            `以「守住账面挂牌价 + 分层免租与交付激励」替代直接降价，兼顾资产估值与 6 个月去化速度`,
            'Protect headline face rent via tiered rent-free and fit-out packages aligned to lease size',
          ),
          scenarios: [
            {
              name: tr('第一档 · 散租 / 半层单元', 'Tier 1 · Standard / Half-Floor'),
              headline: tr('守住面价基准，靠轻装修与快捷入驻加速周转', 'Defend face rent via turnkey speed'),
              metric: tr('【待填：面价区间与免租期】', '[TBD: Asking & Rent-Free]'),
              benefits: [
                tr('保留遗留精装或标准交付，降低租户前期装修投入与决策门槛', 'Leverage fitted units to cut occupier CAPEX and speed close'),
                tr('严格控制账面单价下探，维护全楼租金标尺与估价体系', 'Protects headline valuation benchmark across the building'),
              ],
              considerations: [
                tr('【待业主核定：标准单元挂牌价与免租期授权上限】', '[Owner input: standard unit asking rent & rent-free cap]'),
                tr('需提前备好可随时带看的精装/样板单元以缩短成交周期', 'Requires ready-to-tour fitted units to shorten conversion'),
              ],
              timing: tr('常规签约周期 4–8 周', 'Typical 4–8 wk close'),
            },
            {
              name: tr('第二档 · 整层主力租户', 'Tier 2 · Full-Floor Anchor'),
              recommended: true,
              headline: tr('「面价稳守 + 定制免租/装修补贴」抢夺核心升级客群', 'Hold face rent; unlock tailored rent-free & TI'),
              metric: tr('【待填：整层激励包与租期要求】', '[TBD: Full-Floor Package]'),
              benefits: [
                tr('以长租期换取阶梯免租与装修期，锁定稳定现金流并拉升出租率', 'Exchanges longer lease commitment for structured rent-free'),
                tr('优先匹配高区或主力空置层，对标竞品形成明显净有效性价比优势', 'Outcompetes higher-rent peers on net effective occupancy cost'),
              ],
              considerations: [
                tr('【待业主核定：整层免租月数、装修补贴及递增审批口径】', '[Owner input: full-floor rent-free, TI & escalation guardrails]'),
                tr('需在意向书中同步锁定提前进场、物业费起算与续租优先权', 'Lock early access, fee start date and ROFO in Heads of Terms'),
              ],
              timing: tr('核心主力去化抓手', 'Core absorption engine'),
            },
            {
              name: tr('第三档 · 多层大客户 / 总部基石', 'Tier 3 · Multi-Floor HQ Anchor'),
              headline: tr('特批一案一议组合包，撬动大面积连层快速去化', 'Bespoke HQ package for multi-floor absorption'),
              metric: tr('【待填：多层特批条件与大堂冠名权】', '[TBD: Bespoke Anchor Terms]'),
              benefits: [
                tr('单笔签约即可显著拉升整体出租率，快速形成市场信心示范效应', 'Single deal materially lifts occupancy and market momentum'),
                tr('可叠加专属车位、标识展示、扩租优先权等非租金高感知筹码', 'Uses signage, parking and expansion rights to protect rent'),
              ],
              considerations: [
                tr('【待业主核定：多层特批审批流程与净有效租金保护机制】', '[Owner input: multi-floor approval workflow & NER floor]'),
                tr('决策链路较长，须由业主高层与高力董事联合提前介入锁单', 'Requires early C-suite engagement from landlord and Colliers'),
              ],
              timing: tr('单笔撬动大面积去化', 'High-impact anchor close'),
            },
          ],
          criteria: [
            { label: tr('适用面积段', 'Target Area Band'), values: [tr('500–1,500 ㎡', '500–1,500 sqm'), tr('1,500–3,500 ㎡（整层）', '1,500–3,500 sqm'), tr('3,500 ㎡+（连续多层）', '3,500+ sqm')] },
            { label: tr('挂牌面价策略', 'Headline Rent'), values: [tr('严守标准面价', 'Strict headline'), tr('守面价·分楼层微调', 'Tiered by zone'), tr('面价稳守·一案一议', 'Bespoke package')] },
            { label: tr('激励组合工具', 'Incentive Mix'), values: [tr('遗留装修 + 快捷入驻', 'Fitted turnkey'), tr('阶梯免租 + 定制交付', 'Tiered rent-free + TI'), tr('长租免租 + 标识/车位', 'Full HQ package')] },
            { label: tr('待业主核定项', 'Owner Approval'), values: [tr('【待填：挂牌区间】', '[TBD: Asking]'), tr('【待填：免租上限】', '[TBD: Rent-free]'), tr('【待填：特批授权】', '[TBD: Approval]')] },
          ],
        };
      }

      if (landlord) {
        // Default landlord scenario-options: 3 Target Occupier Segments
        return {
          ...base,
          kind: 'scenario-options',
          variant: draft.variant === 'decision-table' ? 'decision-table' : 'three-columns',
          subtitle: tr(
            `围绕${project?.name ?? '项目'}核心性价比与大面积连层供给，定向狙击三类高转化主力客群`,
            'Target three high-conversion occupier segments aligned with building strengths',
          ),
          scenarios: [
            {
              name: tr('主力客群一 · 金融与资管机构', 'Segment 1 · Finance & Asset Mgmt'),
              recommended: true,
              headline: tr('追求核心 CBD 地标门牌与高性价比整合搬迁', 'Core CBD prestige with disciplined occupancy cost'),
              metric: tr('主力面积 1,500–5,000 ㎡', 'Target 1,500–5,000 sqm'),
              benefits: [
                tr('痛点：原核心高价楼宇续租承压，亟需同区位降本增效或合并多点办公', 'Pain point: high renewal rent in core peers; seeking consolidation'),
                tr(`抓手：${project?.name ?? '本项目'}同属核心超甲梯队且租金具备明显缓冲空间`, 'Edge: prime CBD address at compelling effective rent discount'),
              ],
              considerations: [
                tr('重点打法：主打高区形象层 + 金融级机电安防 + 专属接待动线包装', 'Pitch: high-zone views, institutional MEP and discreet arrival'),
                tr('【待团队填报：目标银行/券商/资管 20 家重点租约临期名单】', '[Team input: shortlist of 20 expiring finance occupiers]'),
              ],
              timing: tr('核心压舱客群', 'Primary anchor pool'),
            },
            {
              name: tr('主力客群二 · 外资律所与专业服务', 'Segment 2 · Law & Advisory'),
              headline: tr('看重形象门面、声学隐私与“零中断”平滑搬迁', 'Brand prestige, acoustic privacy & seamless move'),
              metric: tr('主力面积 1,000–3,000 ㎡', 'Target 1,000–3,000 sqm'),
              benefits: [
                tr('痛点：客户接待标准高、装修周期紧张，对交付确定性与成本敏感', 'Pain point: high client-facing standards and tight move schedule'),
                tr('抓手：优质遗留装修/定制交付 + 清晰免租装修期，缩短搬迁窗口', 'Edge: fitted handover options plus structured rent-free window'),
              ],
              considerations: [
                tr('重点打法：提供平面试排方案与同行入驻口碑背书，降低合伙人决策摩擦', 'Pitch: bespoke test-fits and peer occupancy credentials'),
                tr('【待团队填报：CBD/东二环律所与咨询机构重点触达清单】', '[Team input: target law & advisory firms in CBD/E2R]'),
              ],
              timing: tr('高溢价优质租户', 'High-covenant pool'),
            },
            {
              name: tr('主力客群三 · 头部科技与跨国总部', 'Segment 3 · Tech & MNC HQs'),
              headline: tr('跨区东移升级，看重大面积连层效率与灵活扩租', 'Eastward upgrade seeking contiguous plates & flexibility'),
              metric: tr('主力面积 2,500–8,000 ㎡', 'Target 2,500–8,000 sqm'),
              benefits: [
                tr('痛点：原产业园或次核心区形象不足，借低位窗口“平价升舱”至 CBD', 'Pain point: upgrading from non-core parks into CBD at cycle low'),
                tr('抓手：连层大空间供给 + 灵活分割 + 相邻楼层优先扩租权', 'Edge: multi-floor availability with contiguous growth options'),
              ],
              considerations: [
                tr('重点打法：以全周期净支出模型对比原址，突出“同预算升舱超甲”价值', 'Pitch: total occupancy cost model highlighting prime upgrade value'),
                tr('【待团队填报：望京/中关村/燕莎东移大面积企业重点线索】', '[Team input: large-plate tech/MNC leads from outer hubs]'),
              ],
              timing: tr('大面积去化突破口', 'Large-plate catalyst'),
            },
          ],
          criteria: [
            { label: tr('核心选址动机', 'Core Driver'), values: [tr('同区降本整合', 'Core cost optimization'), tr('形象升级与平稳换租', 'Image & smooth move'), tr('跨区平价升舱', 'Flight-to-quality HQ')] },
            { label: tr('典型需求面积', 'Area Band'), values: [tr('1,500–5,000 ㎡', '1,500–5,000 sqm'), tr('1,000–3,000 ㎡', '1,000–3,000 sqm'), tr('2,500–8,000 ㎡', '2,500–8,000 sqm')] },
            { label: tr('最敏感商务条件', 'Key Term'), values: [tr('净有效成本 + 高区形象', 'NER + prestige'), tr('带装交付 + 免租期', 'Fitted + rent-free'), tr('连层弹性 + 装修补贴', 'Contiguous + TI')] },
            { label: tr('待补充线索库', 'Target List'), values: [tr('【待填：金融客户清单】', '[TBD: Finance list]'), tr('【待填：专服客户清单】', '[TBD: Advisory list]'), tr('【待填：科技总部清单】', '[TBD: Tech list]')] },
          ],
        };
      }

      // Site-selection / general commercial 3-scenario strategic comparison
      return {
        ...base,
        kind: 'scenario-options',
        variant: draft.variant === 'decision-table' ? 'decision-table' : 'three-columns',
        subtitle: tr(
          `基于 ${fmtInt.format(plan.assumptions.areaSqm)} ㎡ · ${plan.assumptions.termMonths} 个月周期，横向权衡续租、升级与备选路径`,
          `Compare renewal, core upgrade and value-submarket relocation over ${plan.assumptions.termMonths} months`,
        ),
        scenarios: [
          {
            name: tr('路径一 · 原址续租压价', 'Option 1 · Renew & Reset'),
            headline: tr('零搬迁中断，以外部报价撬动现业主降租', 'Zero disruption with market-backed reset'),
            metric: tr('【待填：现业主续租首轮报价】', '[TBD: Renewal Quote]'),
            benefits: [
              tr('免去一次性搬迁、装修及 IT 弱电切换成本', 'Avoids relocation CAPEX and IT downtime'),
              tr('保留员工既有通勤惯性与核心办公地址', 'Maintains staff commute stability'),
            ],
            considerations: [
              tr('须引入真实外部替代方案，打破现业主议价惯性', 'Needs credible relocation alternatives for leverage'),
              tr('原有空间效率与未来扩租弹性受限于现楼层', 'Limited efficiency gain and expansion room'),
            ],
            timing: tr('审批链路最短', 'Fastest approval'),
          },
          {
            name: tr('路径二 · 核心区升级整合', 'Option 2 · Core Prime Upgrade'),
            recommended: true,
            headline: tr('把握核心商圈空置窗口，同预算升舱标杆楼宇', 'Capture core vacancy window for prime upgrade'),
            metric: project?.effectiveRent != null ? `${project.name} · ${fmt.format(project.effectiveRent)} 元/㎡/月` : tr('核心主选路径', 'Recommended Core'),
            benefits: [
              tr('核心地标形象、绿建标准与高效柱网一次到位', 'Upgrades brand visibility, ESG and floor efficiency'),
              tr('高空置窗口下可争取更长免租期与业主交付补贴', 'Strong leverage for rent-free and handover concessions'),
            ],
            considerations: [
              tr('需统筹原址恢复原状谈判与新址装修工期衔接', 'Coordinate reinstatement relief and fit-out timeline'),
              tr('【待填：目标楼层交付标准与资本开支预算】', '[TBD: Handover spec & CAPEX budget]'),
            ],
            timing: tr('建议优先推进 RFP', 'Priority RFP track'),
          },
          {
            name: tr('路径三 · 高性价比备选商圈', 'Option 3 · Value Submarket'),
            headline: tr('最大化压缩全周期租金支出，保留扩租冗余', 'Maximize total cost savings & growth space'),
            metric: peers.at(-1)?.effectiveRent != null ? `${peers.at(-1)!.name} · ${fmt.format(peers.at(-1)!.effectiveRent!)} 元/㎡/月` : tr('高性价比备选', 'Value Benchmark'),
            benefits: [
              tr('单价显著低于核心区，释放预算投入空间升级', 'Lower base rent frees budget for workplace quality'),
              tr('更易锁定大面积连层与未来弹性扩租权', 'Easier contiguous blocks and expansion rights'),
            ],
            considerations: [
              tr('需复核核心团队通勤热力与外部客户来访耗时', 'Validate employee commute and client access time'),
              tr('同步作为核心区谈判的高效比价筹码', 'Doubles as strong commercial anchor in core talks'),
            ],
            timing: tr('并行比价锚点', 'Parallel leverage'),
          },
        ],
        criteria: [
          { label: tr('三年总成本', '3-Yr Cost'), values: [tr('基准（无装修）', 'Low CAPEX'), tr('性价比均衡', 'Balanced value'), tr('租金支出最低', 'Lowest rent')] },
          { label: tr('形象与ESG能级', 'Brand & ESG'), values: [tr('维持现状', 'Status quo'), tr('显著升级', 'Prime upgrade'), tr('次核心较优', 'Modern value')] },
          { label: tr('谈判筹码价值', 'Leverage'), values: [tr('依赖外部报价', 'Needs comps'), tr('核心主战场', 'Primary target'), tr('强力压价锚点', 'Cost anchor')] },
        ],
      };
    }

    case 'layered-architecture': {
      return {
        ...base,
        kind: 'layered-architecture',
        variant: 'layer-stack',
        subtitle: tr(
          '整合经纪渠道全城动员、直客大客户定向触达与高转化现场看房闭环，放大项目市场声量',
          'Combine broker activation, direct corporate outreach and disciplined tour execution',
        ),
        diagram: {
          focusIndex: 0,
          nodes: landlord ? [
            {
              heading: tr('01 经纪渠道全城动员', '01 Broker Activation'),
              body: tr(
                '同步覆盖高力内部及北京主流五大行/本土头部经纪团队，每周定时推送最新可租楼层清单、精装实景包与统一对外口径；【待业主核定：大面积成交阶梯佣金激励与推介会排期】。',
                'Weekly floor availability briefings to Colliers and top Beijing broker networks; [Owner input: tiered broker incentive & open-house date].',
              ),
              output: tr('周度销控推送 + 渠道推介会', 'Weekly blast + Open house'),
            },
            {
              heading: tr('02 直客大客户定向狙击', '02 Direct Corporate Outreach'),
              body: tr(
                '依托高力租户到期数据库与跨区客户网络，对金融、律所及科技总部不动产负责人发起一对一定向拜访与专属测算提案；【待团队填报：首月重点直客拜访目标家数】。',
                'Targeted outreach to expiring finance, legal and tech corporate real estate leads; [Team input: Month-1 target call quota].',
              ),
              output: tr('专属提案 + 决策人直访', 'Tailored pitch + C-suite reach'),
            },
            {
              heading: tr('03 现场带看与样板层体验', '03 VIP Tour & Show Suite'),
              body: tr(
                '标准化“落客迎宾→核心大堂→主力空置层/样板层→竞品对比答疑”全流程动线，现场配发精装对比卡与试排参考；【待业主核定：样板层完工节点与物业配合专员】。',
                'Standardized VIP arrival-to-floor tour sequence with test-fit collateral; [Owner input: show-suite ready date & PM liaison].',
              ),
              output: tr('标准化带看 SOP + 样板层', 'Tour SOP + Show suite'),
            },
            {
              heading: tr('04 错峰接待与交易保密机制', '04 Discreet Hosting Protocol'),
              body: tr(
                '面向高敏感度金融与律所决策层，执行独立预约制、错峰梯控及专属会议室洽谈安排，保护客户搬迁动向与商业洽谈隐私；看房后 24 小时内回传结构化反馈表。',
                'Private booking, staggered lift access and dedicated briefing rooms for sensitive occupiers; structured 24-hour post-tour debrief.',
              ),
              output: tr('24h 带看复盘 + 专属预约', '24h debrief + Private booking'),
            },
          ] : [
            {
              heading: tr('01 需求诊断与标准锚定', '01 Brief & Criteria'),
              body: tr('对齐面积弹性、预算上限、通勤半径与绿建 ESG 硬约束，输出统一评分权重表。', 'Align area, budget, commute and ESG constraints into a weighted scorecard.'),
              output: tr('选址评分标准', 'Weighted scorecard'),
            },
            {
              heading: tr('02 市场扫描与实地踏勘', '02 Market Scan & Tours'),
              body: tr('基于真实季度底表筛选短名单，组织行政、IT 与工程同步踏勘并核验机电参数。', 'Shortlist from live quarterly data; run joint admin/IT/MEP tours.'),
              output: tr('短名单踏勘报告', 'Tour audit report'),
            },
            {
              heading: tr('03 多楼 RFP 并行竞价', '03 Competitive RFP'),
              body: tr('向入围楼宇及现业主发出统一询价函，以全租期净有效现金流模型穿透对比真实让利。', 'Issue standardized RFPs and benchmark net effective total occupancy cost.'),
              output: tr('全周期财务模型', 'NPV cost model'),
            },
            {
              heading: tr('04 商业谈判与进场交付', '04 Terms & Handover'),
              body: tr('书面锁定免租期、装修补贴、提前进场与原址恢复豁免，衔接设计施工按期入驻。', 'Lock incentives, early access and reinstatement relief through move-in.'),
              output: tr('意向书与交付清单', 'HoT & handover plan'),
            },
          ],
        },
      };
    }

    case 'funnel-stages': {
      return {
        ...base,
        kind: 'funnel-stages',
        variant: 'stage-taper',
        subtitle: tr(
          '五级周度漏斗管控：量化各环节转化目标并每周复盘纠偏',
          'Five-stage weekly leasing pipeline governance from lead to lease',
        ),
        diagram: {
          focusIndex: 4,
          nodes: [
            {
              heading: tr('L1 市场机会池', 'L1 Lead Pool'),
              body: tr('整合经纪报备与直客到期线索，按面积与紧迫度建档。【待填：月度建库】', 'Pool broker & direct leads by size/urgency. [TBD: monthly pool]'),
            },
            {
              heading: tr('L2 决策人接洽', 'L2 Qualification'),
              body: tr('48h 内核实面积、预算与到期日，完成楼层初配并邀约。【待填：有效触达】', 'Qualify size, budget & expiry within 48h. [TBD: monthly reach]'),
            },
            {
              heading: tr('L3 实地带看', 'L3 Site Tours'),
              body: tr('完成主力/样板层带看，24h 复盘顾虑。【待填：月度带看】', 'Run VIP tours with 24h debrief. [TBD: tour quota]'),
            },
            {
              heading: tr('L4 复看与 LOI', 'L4 Shortlist & LOI'),
              body: tr('输出试排与分层免租报价，协同审批快速响应书面还价。【待填：在谈 LOI】', 'Deliver test-fits and tiered offers for LOI. [TBD: LOI sqm]'),
            },
            {
              heading: tr('L5 签约复盘', 'L5 Signed & Review'),
              body: tr('锁定租约与进场节点，实时刷新销控并复盘渠道转化率。【待填：去化目标】', 'Execute lease, update stack & review conversion. [TBD: target]'),
            },
          ],
        },
      };
    }

    case 'workstream-roadmap': {
      const sixMo = sixMonthWindow(plan.prompt);
      if (landlord) {
        return {
          ...base,
          kind: 'workstream-roadmap',
          variant: draft.variant === 'phased-workstreams' ? 'phased-workstreams' : 'swimlane-gantt',
          subtitle: tr(
            sixMo
              ? '四条工作线 6 个月并行协同，围绕定位、渠道、直客与谈判设定月度检核点'
              : '四条工作线分阶段并行推进，周例会与月度复盘保障持续去化',
            'Four parallel workstreams with monthly KPI checkpoints',
          ),
          periods: sixMo
            ? [tr('第 1 月', 'M1'), tr('第 2 月', 'M2'), tr('第 3 月', 'M3'), tr('第 4 月', 'M4'), tr('第 5 月', 'M5'), tr('第 6 月', 'M6')]
            : [tr('第 1–2 周', 'W1–2'), tr('第 3–4 周', 'W3–4'), tr('第 2 月', 'M2'), tr('第 3 月', 'M3'), tr('持续推进', 'Ongoing')],
          streams: [
            {
              name: tr('定位定价', 'Pricing'),
              tasks: [
                { label: tr('销控与定价', 'Stack/Price'), start: 0, span: 1, milestone: true },
                { label: tr('样板层上线', 'Show Suite'), start: 1, span: 1 },
                { label: tr('半程复核', 'Mid Review'), start: sixMo ? 3 : 2, span: 1 },
              ],
            },
            {
              name: tr('经纪渠道', 'Brokers'),
              tasks: [
                { label: tr('全城渠道推介会', 'Broker Launch'), start: 0, span: 2 },
                { label: tr('周度销控推送与渠道激励', 'Weekly Blast & Incentives'), start: 2, span: sixMo ? 4 : 3 },
              ],
            },
            {
              name: tr('直客攻坚', 'Direct'),
              tasks: [
                { label: tr('目标建库', 'Lead Map'), start: 0, span: 1 },
                { label: tr('决策人直访与带看', 'Direct Outreach'), start: 1, span: sixMo ? 3 : 2 },
                { label: tr('大客户高层锁单', 'Anchor Close'), start: sixMo ? 3 : 2, span: sixMo ? 3 : 2, milestone: true },
              ],
            },
            {
              name: tr('谈判签约', 'Closing'),
              tasks: [
                { label: tr('带看复盘与 RFP', 'Tours & RFP'), start: 1, span: 2 },
                { label: tr('LOI 谈判与正式签约', 'LOI & Lease Sign'), start: 2, span: sixMo ? 4 : 3, milestone: true },
              ],
            },
          ],
          checkpoint: {
            label: tr('阶段考核', 'KPIs'),
            value: tr('M1 渠道启动 · M3 【待填：意向面积】 · M6 【待填：目标出租率】', 'M1 Launch · M3 [TBD: LOI] · M6 [TBD: Occupancy]'),
          },
        };
      }
      return {
        ...base,
        kind: 'workstream-roadmap',
        variant: draft.variant === 'phased-workstreams' ? 'phased-workstreams' : 'swimlane-gantt',
        subtitle: tr('选址谈判、空间规划与工程交付三线并行，倒排节点确保原租约到期前平稳迁入', 'Parallel Tenant Rep, Workplace and Project Management workstreams through move-in'),
        periods: sixMo
          ? [tr('第 1 月', 'M1'), tr('第 2 月', 'M2'), tr('第 3 月', 'M3'), tr('第 4 月', 'M4'), tr('第 5 月', 'M5'), tr('第 6 月', 'M6')]
          : [tr('第 1–2 周', 'W1–2'), tr('第 3–4 周', 'W3–4'), tr('第 5–8 周', 'W5–8'), tr('第 9–12 周', 'W9–12'), tr('签约进场', 'Handover')],
        streams: [
          {
            name: tr('选址与商务谈判', 'Tenant Rep & RFP'),
            tasks: [
              { label: tr('短名单带看与现场复尺', 'Shortlist tours'), start: 0, span: 1 },
              { label: tr('统一 RFP 询价与成本测算', 'RFP & NPV model'), start: 1, span: 1 },
              { label: tr('商业谈判与租约签署', 'Negotiation & sign'), start: 2, span: 1, milestone: true },
            ],
          },
          {
            name: tr('空间规划与机电', 'Workplace & MEP'),
            tasks: [
              { label: tr('工位诊断与平面试排', 'Space audit & test-fit'), start: 0, span: 2 },
              { label: tr('机电尽调与深化设计', 'MEP DD & design'), start: 2, span: sixMo ? 2 : 1 },
            ],
          },
          {
            name: tr('工程招标与搬迁', 'Fit-Out & Move'),
            tasks: [
              { label: tr('造价摸底与施工招标', 'CAPEX & tender'), start: 2, span: 1 },
              { label: tr('进场装修、验收与搬迁', 'Fit-out & move-in'), start: 3, span: sixMo ? 3 : 2, milestone: true },
            ],
          },
        ],
        checkpoint: {
          label: tr('关键决策节点', 'Key Milestones'),
          value: tr('【待填：目标签约日与最晚搬迁入驻日】', '[TBD: Target lease sign & move-in date]'),
        },
      };
    }

    case 'process-flow': {
      return {
        ...base,
        kind: 'process-flow',
        variant: draft.variant === 'method-cycle' ? 'method-cycle' : 'stage-sequence',
        diagram: {
          focusIndex: 2,
          nodes: landlord ? [
            { period: tr('第 1 步', 'Step 1'), heading: tr('产品与销控梳理', 'Inventory Audit'), body: tr('盘点连续可租楼层、交付标准与竞品价差，统一对外卖点。', 'Audit contiguous availability, handover specs and peer gaps.'), output: tr('项目定位与销控表', 'Stack & positioning') },
            { period: tr('第 2 步', 'Step 2'), heading: tr('多渠道同步触达', 'Multi-Channel Launch'), body: tr('经纪渠道推介会与大客户直访并行，快速建立市场声量。', 'Combine broker campaigns with direct occupier outreach.'), output: tr('目标客户线索池', 'Qualified lead pool') },
            { period: tr('第 3 步', 'Step 3'), heading: tr('高转化现场带看', 'VIP Tour Execution'), body: tr('标准化动线、样板层展示与 24h 复盘机制，提升复看率。', 'Standardized tours, show-suite showcase and 24h debrief.'), output: tr('意向复看与试排', 'Shortlist & test-fit') },
            { period: tr('第 4 步', 'Step 4'), heading: tr('分层谈判与签约', 'Tiered Closing'), body: tr('以分层免租和定制交付促成签约，实时更新去化进度。', 'Close via tiered incentives and track weekly absorption.'), output: tr('租约落地与复盘', 'Signed leases') },
          ] : [
            { period: tr('阶段 1', 'Phase 1'), heading: tr('需求与市场扫描', 'Brief & Scan'), body: tr('锁定面积、预算、区位与 ESG 硬条件，筛选真实可租楼宇。', 'Define area, budget and ESG criteria; screen live stock.'), output: tr('短名单楼宇', 'Shortlist') },
            { period: tr('阶段 2', 'Phase 2'), heading: tr('实地踏勘与尽调', 'Tours & Tech DD'), body: tr('核验连层效率、早高峰梯控、机电参数与交付现状。', 'Verify contiguous plates, lifts, MEP and handover status.'), output: tr('踏勘核验表', 'Technical scorecard') },
            { period: tr('阶段 3', 'Phase 3'), heading: tr('多楼 RFP 竞价', 'Competitive RFP'), body: tr('多栋并行询价并以全租期净有效成本模型穿透比选。', 'Run parallel RFPs benchmarked on total occupancy cost.'), output: tr('财务比选模型', 'NPV model') },
            { period: tr('阶段 4', 'Phase 4'), heading: tr('谈判签约与交付', 'Terms & Move-In'), body: tr('锁定免租、补贴与提前进场条款，衔接装修平稳迁入。', 'Lock incentives and handover dates through relocation.'), output: tr('签约落地', 'Executed lease') },
          ],
        },
      };
    }

    case 'matrix-2x2': {
      return {
        ...base,
        kind: 'matrix-2x2',
        variant: 'strategy-quadrants',
        diagram: {
          axes: { x: tr('面积体量与签约贡献 →', 'Lease Size & Impact →'), y: tr('决策紧迫度与转化效率', 'Urgency & Speed') },
          focusIndex: 1,
          nodes: [
            { heading: tr('快赢补位客群（中小面积·高紧迫）', 'Quick Wins (Mid-size · Urgent)'), body: tr('租约 3–6 个月内到期，优先以现房/遗留精装单元快速锁定去化，稳住基础出租率。', 'Expiring within 3–6 mos; close fast with fitted turnkey units.') },
            { heading: tr('核心主力攻坚（大面积·高紧迫）', 'Priority Anchors (Large · Urgent)'), body: tr('整层及以上升级或整合需求，投入高层联合谈判与定制免租/交付激励包，作为核心去化引擎。', 'Full/multi-floor moves; deploy executive engagement and tailored incentive packages.') },
            { heading: tr('常规渠道承接（中小面积·常规周期）', 'Broker Flow (Mid-size · Standard)'), body: tr('依托经纪渠道常规带看与标准化报价体系承接，严守账面挂牌价不轻易让利。', 'Handled via broker network under disciplined headline pricing.') },
            { heading: tr('中长期战略培育（大面积·远期到期）', 'Strategic Pipeline (Large · Future)'), body: tr('提前 9–12 个月建立总部不动产对接，输出定制试排与市场报告，锁定后续整层储备。', 'Engage 9–12 mos ahead with bespoke test-fits for future multi-floor blocks.') },
          ],
        },
      };
    }

    case 'pros-cons-split': {
      return {
        ...base,
        kind: 'pros-cons-split',
        variant: 'paired-columns',
        diagram: {
          focusIndex: 0,
          nodes: [
            {
              heading: tr(landlord ? '策略主路径：守面价 + 分层激励' : '首选方案优势与收益', landlord ? 'Recommended: Hold Face Rent + Tiered Incentives' : 'Primary Option Advantages'),
              body: tr(
                landlord
                  ? '通过免租期、定制交付与大客户专属权益释放真实让利，既能迅速抢占竞品客源，又完整守住项目账面租金标尺与长期资产估值。'
                  : '在核心商圈高空置窗口锁定标杆楼宇形象与长期免租优惠，一次解决空间效率、绿建 ESG 与未来扩租弹性。',
                landlord
                  ? 'Protects headline valuation while delivering competitive net effective terms to capture demand.'
                  : 'Captures prime address, ESG upgrade and extended incentives during the current market window.',
              ),
              output: tr(landlord ? '兼顾资产估值与去化速度' : '长期形象与综合性价比最优', 'Optimal balance of value & speed'),
            },
            {
              heading: tr(landlord ? '风险规避：避免单纯降面价内卷' : '执行关注点与风控措施', landlord ? 'Avoid: Straight Face-Rent Discounting' : 'Key Risks & Mitigations'),
              body: tr(
                landlord
                  ? '直接下调账面挂牌价易引发存量租户提前要求降租重签、压低项目资产评估值，且难以在市场回暖时快速修复报价体系。'
                  : '须前置把控原址恢复原状责任、新址机电改造预算及装修审批节点，建议以书面意向书锁定免租期与交付日。',
                landlord
                  ? 'Cutting face rent risks existing-tenant repricing and depresses asset valuation.'
                  : 'Manage reinstatement liability, MEP CAPEX and fit-out approval schedules upfront in HoT.',
              ),
              output: tr(landlord ? '严守账面租金保护底线' : '书面锁定交付与免租边界', 'Disciplined risk guardrail'),
            },
          ],
        },
      };
    }

    case 'team-roster': {
      return {
        ...base,
        kind: 'team-roster',
        variant: draft.variant === 'governance-split' ? 'governance-split' : 'advisory-grid',
        subtitle: tr('配置单一总对接人（SPOC）统筹招商策略、渠道动员、大客户直拓与研究支持', 'Single-point-of-contact (SPOC) governance across leasing, brokerage and research'),
        governanceNote: tr('由高力北京办公楼部资深负责人担任项目总控，建立周度例会与业主资管直报机制', 'Led by senior Beijing Office Services leadership with weekly landlord governance reporting'),
        members: [
          {
            name: tr('【待填：项目总负责人】', '[TBD: Mandate Lead]'),
            title: tr('北京办公楼服务部 · 董事/高级董事', 'Director, Beijing Office Services'),
            roleTag: tr('项目总控 · SPOC', 'Lead · SPOC'),
            experience: tr('【待填：核心甲级楼宇招商/选址实战年限与代表项目】', '[TBD: Years of prime office advisory & flagship mandates]'),
            credentials: [
              tr('统筹业主高层汇报、分层定价策略与大客户关键谈判', 'Leads landlord reporting, pricing strategy & anchor negotiations'),
              tr('直接把关月度去化 KPI 与跨条线资源调度', 'Owns monthly absorption KPIs and platform coordination'),
            ],
            lead: true,
          },
          {
            name: tr('【待填：现场招商负责人】', '[TBD: Leasing Lead]'),
            title: tr('业主服务与大客户部 · 副董事/高级经理', 'Associate Director, Landlord Rep'),
            roleTag: tr('驻场执行与渠道', 'On-Site & Channels'),
            experience: tr('【待填：CBD/核心商圈整层大单成交与渠道管理经验】', '[TBD: CBD full-floor leasing & broker channel track record]'),
            credentials: [
              tr('负责楼层销控维护、全城经纪渠道动员与 VIP 带看转化', 'Drives stack updates, broker briefings & VIP tour conversion'),
              tr('输出周度客户漏斗复盘与竞品动态监测周报', 'Produces weekly pipeline & competitor intelligence reports'),
            ],
          },
          {
            name: tr('【待填：大客户直拓专家】', '[TBD: Corporate Lead]'),
            title: tr('企业客户服务部 · 资深顾问', 'Senior Advisor, Corporate Solutions'),
            roleTag: tr('直客大客户攻坚', 'Direct Occupiers'),
            experience: tr('【待填：金融/律所/科技总部客群覆盖资源】', '[TBD: Finance/Legal/Tech occupier network coverage]'),
            credentials: [
              tr('依托租户到期库定向触达扩租及搬迁决策层', 'Targets expiring finance, legal and tech decision makers'),
              tr('牵头大面积客户定制试排与全周期成本对比测算', 'Prepares tailored test-fits and occupancy cost comparisons'),
            ],
          },
          {
            name: tr('【待填：研究与策略支持】', '[TBD: Research Lead]'),
            title: tr('华北区市场研究部 · 研究顾问', 'Consultant, Research & Advisory'),
            roleTag: tr('市场数据与研判', 'Market Research'),
            experience: tr('依托高力北京正式季度数据库与成交情报平台', 'Backed by Colliers Beijing quarterly research platform'),
            credentials: [
              tr('持续跟踪商圈租金、空置率与未来供应变动趋势', 'Tracks submarket rent, vacancy and supply pipeline shifts'),
              tr('为业主资管委提供季度市场对标与定价校准依据', 'Supports quarterly asset committee pricing calibrations'),
            ],
          },
        ],
        supportNote: tr('平台背书：高力国际中国区研究部、估价与咨询及办公楼服务全网实时协同支持', 'Backed by Colliers China Research, Valuation & national office platform'),
      };
    }

    case 'value-proposition': {
      return {
        ...base,
        kind: 'value-proposition',
        variant: draft.variant === 'colliers-difference' ? 'colliers-difference' : 'brief-alignment',
        clientContext: tr(
          landlord
            ? `针对${project?.name ?? '本项目'}当前集中去化与租金保卫双重挑战，高力以「数据定价 + 渠道直客双引擎 + 周度漏斗管控」提供闭环代理服务`
            : `围绕本次 ${fmtInt.format(plan.assumptions.areaSqm)} ㎡ 办公选址与谈判目标，高力提供全周期数据支持、多楼竞价与工程落地闭环`,
          'Integrated data-led advisory delivering disciplined pricing, execution and measurable outcomes',
        ),
        demands: landlord ? [
          { need: tr('守住租金估值，拒绝低价内卷', 'Protect asset valuation'), response: tr('以「面价稳守 + 分层免租/交付激励」组合替代直接降价', 'Defend headline rent via tiered rent-free & fit-out packages') },
          { need: tr('破解高空置压力，加速大面积去化', 'Accelerate large-plate absorption'), response: tr('精准锁客金融/律所/科技三大主力客群，连层打包定向狙击', 'Target finance, legal & tech anchors with multi-floor packages') },
          { need: tr('过程透明可控，月度考核可量化', 'Transparent weekly accountability'), response: tr('五级周度漏斗看板 + 24h 带看复盘 + 月度 KPI 节点检核', '5-stage weekly funnel + 24h tour debrief + monthly KPI reviews') },
        ] : [
          { need: tr('穿透真实市场行情与谈判窗口', 'Verify live market leverage'), response: tr('依托高力正式季度数据库量化商圈租金、空置与竞品价差', 'Ground strategy in verified quarterly submarket rent & vacancy data') },
          { need: tr('全周期成本透明比选，防止隐性支出', 'Full-term cost transparency'), response: tr('统一口径测算租金、物业、免租、装修与递增净有效总支出', 'Standardized NPV model covering rent, fees, incentives & CAPEX') },
          { need: tr('严控搬迁与装修工期，零中断切换', 'Zero-disruption handover'), response: tr('选址、办公策略与工程管理三线并行，倒排审批与入驻节点', 'Parallel Tenant Rep, Workplace & PM delivery through move-in') },
        ],
        pillars: [
          { stat: tr('真实底表', 'Live Data'), heading: tr('数据驱动定价与选址', 'Data-Led Strategy'), body: tr('基于高力正式季度楼宇及商圈统计，杜绝拍脑袋报价与盲目筛选。', 'Grounded in verified quarterly building and submarket datasets.') },
          { stat: tr('双引擎触达', 'Dual Engine'), heading: tr('全城渠道 + 直客深耕', 'Broker + Direct Reach'), body: tr('联动北京主流经纪网络与大客户到期数据库，最大化有效带看。', 'Combines citywide broker mobilization with direct occupier coverage.') },
          { stat: tr('单一接口', 'SPOC'), heading: tr('资深团队闭环交付', 'Senior Accountability'), body: tr('资深董事牵头全流程谈判与周度复盘，对最终签约结果负责。', 'Senior director SPOC accountable from launch through lease close.') },
        ],
        commitment: tr('以可量化的周度带看、意向转化与签约面积为唯一检验标准', 'Measured strictly by weekly tours, LOI conversion and executed area'),
      };
    }

    case 'market-overview': {
      if (!market?.series.length && !market?.headlineMetrics.length) return undefined;
      const rentSeries = market.series.filter(s => (s.metric ?? 'rent') === 'rent');
      const vacSeries = market.series.filter(s => s.metric === 'vacancy');
      const subNames = [...new Set([...rentSeries.map(s => s.name), ...vacSeries.map(s => s.name)])].slice(0, 4);
      const metrics = market.headlineMetrics.slice(0, 4).map(m => ({ label: m.label, value: m.value, delta: m.detail }));
      while (metrics.length < 3) {
        const s = rentSeries[metrics.length] ?? vacSeries[0];
        if (!s) break;
        const isV = s.metric === 'vacancy';
        const val = s.values.at(-1);
        metrics.push({ label: `${s.name}${isV ? '空置率' : '净有效租金'}`, value: val != null ? (isV ? `${Number((val * 100).toFixed(2))}%` : `${fmt.format(val)} 元/㎡/月`) : '—', delta: market.quarterLabel });
      }
      if (metrics.length < 3) return undefined;
      const submarkets = subNames.map(name => {
        const r = rentSeries.find(s => s.name === name)?.values.at(-1);
        const v = vacSeries.find(s => s.name === name)?.values.at(-1);
        return {
          name,
          rent: r != null ? `${fmt.format(r)} 元/㎡/月` : '—',
          vacancy: v != null ? `${Number((v * 100).toFixed(2))}%` : '—',
          supply: tr('【待填：未来供应口径】', '[TBD: Supply]'),
          signal: v != null && v >= 0.15 ? tr('高空置窗口，免租与交付弹性充足', 'Elevated vacancy; strong incentive window') : tr('优质楼层紧俏，注重差异化定位', 'Resilient occupancy; focus on quality'),
        };
      });
      if (submarkets.length < 2) return undefined;
      return {
        ...base,
        kind: 'market-overview',
        variant: draft.variant === 'trend-implications' ? 'trend-implications' : 'pulse-submarkets',
        periodLabel: `${market.quarterLabel} · ${tr('北京核心甲级写字楼', 'Beijing Prime Grade-A Office')}`,
        metrics: metrics.slice(0, 4),
        submarkets,
        trends: [
          { trend: tr('核心商圈分化加剧，性价比与交付体验成为决胜点', 'Submarket divergence sharpens focus on value and handover'), impact: tr('同等预算下租户优先流向高性价比超甲级及带装修交付项目', 'Occupiers gravitate toward value-priced prime stock with fitted options') },
          { trend: tr('业主从单纯降价转向“稳面价 + 定制激励”组合策略', 'Landlords pivot from face-rent cuts to tailored incentives'), impact: tr('针对整层及大面积租户，免租期与装修补贴成为核心成交抓手', 'Rent-free and fit-out allowances drive full-floor conversion') },
        ],
        takeaway: tr(quarterly ? '把握各商圈租金筑底与空置分化窗口，同步校准续租与搬迁策略' : '以最新季度真实数据校准定价区间与谈判节奏，锁定核心窗口期', 'Calibrate pricing and timing against verified quarterly market benchmarks'),
        ...quarterlyPitchSource([market], plan.language, 'market', market.sourceNote),
      };
    }

    case 'case-study': {
      return {
        ...base,
        kind: 'case-study',
        variant: draft.variant === 'track-record' ? 'track-record' : 'editorial-case',
        client: tr('【待填：高力同类成功案例项目名称】', '[TBD: Comparable Colliers Mandate]'),
        facts: [
          { label: tr('所在商圈', 'Submarket'), value: project?.submarket ?? tr('北京 CBD', 'Beijing CBD') },
          { label: tr('服务类型', 'Mandate'), value: tr(landlord ? '独家/联合招商代理' : '总部租户代表', landlord ? 'Leasing Agency' : 'Tenant Rep') },
          { label: tr('项目规模', 'Scale'), value: tr('【待填：成交/去化面积】', '[TBD: Area]') },
          { label: tr('执行周期', 'Timeline'), value: tr('【待填：达成周期】', '[TBD: Duration]') },
        ],
        challenge: tr('【待填：案例项目面临的空置/竞品分流或选址核心难点】', '[TBD: Key vacancy, competitive or relocation challenge]'),
        strategy: tr('【待填：高力团队采用的分层定价、渠道动员或竞价谈判关键打法】', '[TBD: Colliers pricing, channel or RFP strategy executed]'),
        outcome: tr('【待填：最终达成的出租率提升、租金保卫或成本压降成果】', '[TBD: Verified occupancy, rent defence or cost saving outcome]'),
        image: colliersDefaultMedia('case-landmark'),
        records: [
          { client: tr('【待填：代表项目一】', '[TBD: Case 1]'), location: project?.submarket ?? 'CBD', service: tr(landlord ? '招商代理' : '选址谈判', 'Advisory'), scale: tr('【待填：面积】', '[TBD]'), highlight: tr('【待填：核心去化或降本成果】', '[TBD: Outcome]') },
          { client: tr('【待填：代表项目二】', '[TBD: Case 2]'), location: tr('北京核心商圈', 'Beijing Core'), service: tr(landlord ? '大宗去化' : '续租整合', 'Advisory'), scale: tr('【待填：面积】', '[TBD]'), highlight: tr('【待填：核心去化或降本成果】', '[TBD: Outcome]') },
        ],
      };
    }

    case 'fee-structure': {
      return {
        ...base,
        kind: 'fee-structure',
        variant: draft.variant === 'incentive-tiers' ? 'incentive-tiers' : 'milestone-fees',
        basis: tr('以下为标准商业代理合作框架，具体佣金比例与考核阶梯待与业主书面确认', 'Standard commercial mandate framework; final fee tiers confirmed upon appointment'),
        rows: [
          { stage: tr('第一阶段 · 筹备与启动', 'Phase 1 · Launch'), deliverable: tr('项目定位诊断、分层定价模型、销控整理与推广物料', 'Positioning, tiered pricing, stack & launch pack'), fee: tr('包含在代理服务内', 'Included in mandate'), trigger: tr('委托启动', 'On appointment') },
          { stage: tr('第二阶段 · 渠道与带看攻坚', 'Phase 2 · Campaigns'), deliverable: tr('全城经纪推介会、大客户直访、VIP 带看及周度漏斗复盘', 'Broker launch, direct push, tours & weekly funnel'), fee: tr('包含在代理服务内', 'Included in mandate'), trigger: tr('月度里程碑复盘', 'Monthly reviews') },
          { stage: tr('第三阶段 · 签约去化结算', 'Phase 3 · Execution'), deliverable: tr('意向书及正式租约签署，协助交付衔接', 'LOI, lease execution & handover coordination'), fee: tr('【待业主核定：基础佣金比例】', '[Owner input: Base fee %]'), trigger: tr('正式租约签署', 'On lease signing') },
          { stage: tr('可选机制 · 超额去化激励', 'Optional · Performance Upside'), deliverable: tr('6 个月内超额达成目标出租率与租金保卫考核', 'Exceeding 6-month occupancy & rent-defence KPIs'), fee: tr('【待业主核定：阶梯激励比例】', '[Owner input: Bonus tier]'), trigger: tr('阶段考核达标', 'On KPI achievement') },
        ],
        totalLabel: tr('核心利益绑定', 'Alignment'),
        totalValue: tr('以真实成交面积与租金保卫双指标挂钩，结果导向结算', 'Outcome-driven structure tied to absorption and rent defence'),
        commitments: [
          { heading: tr('全过程透明汇报', 'Full Transparency'), body: tr('逐周提交带看台账、客户反馈与竞品动态，确保资管委实时掌握进展。', 'Weekly tour logs, client feedback and peer tracking for full visibility.') },
          { heading: tr('无隐性附加费', 'No Hidden Fees'), body: tr('所有常规市场调研、渠道推送与谈判顾问均纳入标准代理范围。', 'Research, broker briefings and negotiation support included in scope.') },
          { heading: tr('结果导向考核', 'Outcome Linked'), body: tr('支持与阶段出租率及净有效租金保卫双维度考核挂钩。', 'Supports dual KPI alignment on occupancy lift and rent protection.') },
        ],
      };
    }

    default:
      return undefined;
  }
}
