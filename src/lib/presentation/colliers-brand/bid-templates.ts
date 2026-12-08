import { colliersDefaultMedia } from './assets';
import type { PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { pitchCopy } from '@/src/lib/pitch-v2/locale';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';

export const colliersBidKinds = [
  'scenario-options',
  'case-study',
  'fee-structure',
  'workstream-roadmap',
  'market-overview',
  'project-highlights',
  'team-roster',
  'value-proposition',
] as const;

export type ColliersBidKind = typeof colliersBidKinds[number];
export type ColliersBidSlide = Extract<PitchSlide, { kind: ColliersBidKind }>;

export function isColliersBidKind(kind: PitchSlide['kind']): kind is ColliersBidKind {
  return (colliersBidKinds as readonly string[]).includes(kind);
}

export function createColliersBidSlide<K extends ColliersBidKind>(
  kind: K,
  id: string,
  language?: PitchLanguage,
): Extract<ColliersBidSlide, { kind: K }>;
export function createColliersBidSlide(
  kind: ColliersBidKind,
  id: string,
  language?: PitchLanguage,
): ColliersBidSlide {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  switch (kind) {
    case 'scenario-options':
      return {
        id,
        kind,
        variant: 'three-columns',
        title: tr('三情景战略比选：以原址续租为基准，用异地备选锁定谈判杠杆', 'Three-scenario strategy: anchor on renewal while using relocation for leverage'),
        scenarios: [
          {
            name: tr('情景一 · 原址续租', 'Scenario 1 · Renew'),
            headline: tr('零搬迁中断，通过外部报价施压降租', 'Zero disruption with market-backed rent reset'),
            metric: tr('3–4 个月锁定 · 低 CAPEX', '3–4 mos · Minimal CAPEX'),
            benefits: [
              tr('避免搬迁停工与一次性装修改造支出', 'Avoids business disruption and relocation CAPEX'),
              tr('保留现有核心区位与员工通勤惯性', 'Retains prime address and staff commute patterns'),
            ],
            considerations: [
              tr('需引入外部真实报价以打破现业主议价惯性', 'Requires live market alternatives to create leverage'),
              tr('原址楼层效率与未来扩租弹性有限', 'Limited efficiency gains and expansion headroom'),
            ],
            timing: tr('到期前 6 个月启动', 'Start 6 mos prior'),
          },
          {
            name: tr('情景二 · 续租扩租', 'Scenario 2 · Renew & Expand'),
            recommended: true,
            headline: tr('兼顾运营连续性与未来三年人员增长', 'Balances continuity with 3-year headcount growth'),
            metric: tr('综合降本 12% · 预留相邻层', '12% saving · Contiguous growth'),
            benefits: [
              tr('以增租面积换取更长免租期与整体租金下调', 'Uses expansion area to unlock deeper rent-free'),
              tr('局部翻新替代整层重建，控制资本开支', 'Targeted refresh keeps upfront CAPEX disciplined'),
            ],
            considerations: [
              tr('需书面锁定相邻楼层交付窗口与优先续租权', 'Must secure adjacent floor handover dates in writing'),
              tr('分期施工需做好现有办公区噪音与动线隔离', 'Phased works require noise and access management'),
            ],
            timing: tr('到期前 9 个月锁定', 'Lock 9 mos prior'),
          },
          {
            name: tr('情景三 · 异地搬迁', 'Scenario 3 · Relocate'),
            headline: tr('重塑总部形象并一次性升级空间效率', 'Upgrades HQ brand and workplace efficiency'),
            metric: tr('月租降幅可达 18% · 需装修期', 'Up to 18% lower rent · Fit-out'),
            benefits: [
              tr('利用核心商圈空置窗口争取高额装修补贴', 'Captures high vacancy window for fit-out allowance'),
              tr('单层大面积整合提升协作效率并压缩人均面积', 'Larger floorplate improves space efficiency'),
            ],
            considerations: [
              tr('涉及原址恢复责任、新址装修及弱电迁移投入', 'Carries reinstatement, fit-out and IT move CAPEX'),
              tr('需前置评估核心团队通勤变化与审批周期', 'Requires early commute and board approval checks'),
            ],
            timing: tr('到期前 12 个月启动', 'Start 12 mos prior'),
          },
        ],
        criteria: [
          { label: tr('三年综合成本', '3-year total cost'), values: [tr('基准', 'Baseline'), tr('最优（−12%）', 'Optimal (−12%)'), tr('含装修略高', 'Higher upfront')] },
          { label: tr('前期资本开支', 'Upfront CAPEX'), values: [tr('极低', 'Minimal'), tr('可控', 'Moderate'), tr('较高', 'High')] },
          { label: tr('业务中断风险', 'Disruption risk'), values: [tr('无中断', 'None'), tr('低（分期翻新）', 'Low (phased)'), tr('中等', 'Moderate')] },
          { label: tr('空间与扩租弹性', 'Growth headroom'), values: [tr('有限', 'Limited'), tr('较强', 'Strong'), tr('最高', 'Highest')] },
        ],
      };
    case 'case-study':
      return {
        id,
        kind,
        variant: 'editorial-case',
        title: tr('同类总部选址与谈判案例：多楼比价压降综合租赁成本 18%', 'Comparable HQ mandate: competitive RFP delivered 18% total cost reduction'),
        client: tr('跨国智能制造中国区总部', 'Global Industrial Tech China HQ'),
        facts: [
          { label: tr('所在商圈', 'Submarket'), value: tr('北京国贸 CBD', 'Beijing CBD') },
          { label: tr('服务类型', 'Service'), value: tr('租户代表与空间整合', 'Tenant Rep & Consolidation') },
          { label: tr('项目规模', 'Scale'), value: '4,200 ㎡' },
          { label: tr('执行周期', 'Duration'), value: tr('8 个月', '8 months') },
        ],
        challenge: tr('原办公区分散在两栋楼三个不连续楼层，跨部门协作效率低，且面临租约到期涨租与高额恢复原状压力', 'Fragmented across non-contiguous floors in two buildings with looming rent hike and heavy reinstatement liability'),
        strategy: tr('同步向四栋超甲级写字楼发出标准 RFP 形成竞争格局，把免租期、业主装修补贴与原址恢复豁免打包谈判', 'Ran a four-building competitive RFP, bundling extended rent-free, landlord fit-out contribution and reinstatement relief'),
        outcome: tr('成功整合至国贸核心地标相邻两层，最终净有效租金较首轮报价下调 18%，额外争取 7 个月免租期并豁免原址恢复费', 'Consolidated onto two contiguous CBD floors at 18% below opening offer with 7 months rent-free and reinstatement waived'),
        image: colliersDefaultMedia('case-landmark'),
        records: [
          { client: tr('跨国智能制造总部', 'Global Industrial HQ'), location: tr('北京 CBD', 'Beijing CBD'), service: tr('整合搬迁', 'Relocation'), scale: '4,200 ㎡', highlight: tr('综合降本 18%，争取 7 个月免租', '18% saving, 7 mos rent-free') },
          { client: tr('国际律所北京分所', 'International Law Firm'), location: tr('国贸核心区', 'Guomao Core'), service: tr('原址续租降本', 'Renewal'), scale: '2,600 ㎡', highlight: tr('零搬迁中断，净有效租金压降 14%', 'Zero disruption, 14% rent reset') },
          { client: tr('头部生物医药企业', 'Leading Life Science'), location: tr('金融街 / 望京', 'Wangjing'), service: tr('扩租与选址', 'Expansion'), scale: '6,800 ㎡', highlight: tr('锁定相邻三层交付及专属车位配额', 'Secured 3 contiguous floors & parking') },
          { client: tr('外资资产管理机构', 'Global Asset Manager'), location: tr('金融街', 'Financial St.'), service: tr('新设总部', 'New Letting'), scale: '1,950 ㎡', highlight: tr('10 周内完成带看、技术核验与签约', 'Completed tour to lease in 10 weeks') },
        ],
      };
    case 'fee-structure':
      return {
        id,
        kind,
        variant: 'milestone-fees',
        title: tr('透明的里程碑收费与节费激励，深度绑定客户利益', 'Transparent milestone and savings-linked fee structure aligned with client outcomes'),
        basis: tr('以下为标准商业条款框架，具体费率与币种按最终委托范围确认', 'Standard commercial framework; final fee rates and currency confirmed upon mandate scope'),
        rows: [
          { stage: tr('第一阶段 · 需求与市场筛选', 'Phase 1 · Brief & Market'), deliverable: tr('空间需求诊断、市场扫描与短名单报告', 'Brief alignment, market scan & shortlist'), fee: tr('包含在总佣金内', 'Included in mandate'), trigger: tr('委托启动', 'On appointment') },
          { stage: tr('第二阶段 · 带看与 RFP 比价', 'Phase 2 · Tours & RFP'), deliverable: tr('全周期财务模型、技术核验与书面比价', 'Financial model, technical check & RFP'), fee: tr('包含在总佣金内', 'Included in mandate'), trigger: tr('短名单确认', 'On shortlist') },
          { stage: tr('第三阶段 · 条款谈判与签约', 'Phase 3 · Negotiation'), deliverable: tr('租约商业条款锁定、免租与补贴落地', 'Heads of Terms, incentives & lease execution'), fee: tr('按成交年租金或节费阶梯', 'Success / savings tier'), trigger: tr('租约正式签署', 'On lease signing') },
          { stage: tr('可选增值 · 空间与工程管理', 'Optional · Workplace & PM'), deliverable: tr('办公策略规划、装修招标与交付监理', 'Workplace strategy, tender & handover PM'), fee: tr('按面积单价另行报价', 'Separate sqm schedule'), trigger: tr('按设计及验收节点', 'By design & handover') },
        ],
        totalLabel: tr('核心利益绑定机制', 'Alignment principle'),
        totalValue: tr('纯租户代表立场，无业主冲突，结果导向结算', 'Pure occupier representation, conflict-free and outcome-driven'),
        commitments: [
          { heading: tr('无业主利益冲突', 'Conflict-free representation'), body: tr('坚持纯租户立场，书面披露全部报价与返佣口径，确保每一项推荐只服务客户利益', 'Independent occupier mandate with full commercial transparency across every shortlisted building') },
          { heading: tr('挂钩谈判节费成果', 'Savings-linked upside'), body: tr('可将部分服务费与“较首轮书面报价压降幅度”挂钩，与采购及财务目标保持一致', 'Supports tiered incentive linked to verified savings against landlord opening offers') },
          { heading: tr('明确包含与排除边界', 'Clear scope boundary'), body: tr('标准选址顾问覆盖需求、市场、带看、测算与商业条款谈判；法务与工程按需模块化叠加', 'Core advisory spans brief through lease execution; legal and fit-out PM add modularly') },
        ],
      };
    case 'workstream-roadmap':
      return {
        id,
        kind,
        variant: 'swimlane-gantt',
        title: tr('租户代表、办公策略与工程管理三线并行，16 周锁定按期交付', 'Integrated Tenant Rep, Workplace and PM workstreams secure 16-week delivery'),
        periods: [
          tr('第 1–3 周', 'W1–W3'),
          tr('第 4–6 周', 'W4–W6'),
          tr('第 7–10 周', 'W7–W10'),
          tr('第 11–13 周', 'W11–W13'),
          tr('第 14–16 周', 'W14–W16'),
        ],
        streams: [
          {
            name: tr('租户代表与谈判', 'Tenant Rep'),
            tasks: [
              { label: tr('需求与市场扫描', 'Brief & market'), start: 0, span: 1 },
              { label: tr('带看与 RFP 比价', 'Tours & RFP'), start: 1, span: 1 },
              { label: tr('商业条款与租约签署', 'Terms & lease sign'), start: 2, span: 2, milestone: true },
            ],
          },
          {
            name: tr('办公策略与规划', 'Workplace Strategy'),
            tasks: [
              { label: tr('面积与工位诊断', 'Space audit'), start: 0, span: 2 },
              { label: tr('试排与机电复核', 'Test-fit & MEP'), start: 2, span: 1 },
              { label: tr('深化设计确认', 'Design sign-off'), start: 3, span: 1 },
            ],
          },
          {
            name: tr('工程管理与交付', 'Project Management'),
            tasks: [
              { label: tr('交付标准与造价摸底', 'Handover & CAPEX'), start: 1, span: 2 },
              { label: tr('招标与进场筹备', 'Tender & pre-start'), start: 3, span: 1 },
              { label: tr('接房与启动装修', 'Handover & fit-out'), start: 4, span: 1, milestone: true },
            ],
          },
        ],
        checkpoint: { label: tr('关键决策里程碑', 'Key milestone'), value: tr('第 10 周锁定租约 · 第 16 周接房进场', 'Lease sign W10 · Site handover W16') },
      };
    case 'market-overview':
      return {
        id,
        kind,
        variant: 'pulse-submarkets',
        title: tr('北京甲级写字楼市场概览：租金筑底与高空置期形成租户议价窗口', 'Beijing Grade-A Office Overview: Bottoming Rents & Elevated Vacancy Create Occupier Leverage'),
        periodLabel: tr('2026 Q1 · 北京核心甲级写字楼', '2026 Q1 · Beijing Prime Grade-A Office'),
        metrics: [
          { label: tr('全市净有效租金', 'Avg. Net Effective Rent'), value: tr('248 元/㎡/月', 'RMB 248 /sqm/mo'), delta: tr('同比 −5.8%', '−5.8% YoY') },
          { label: tr('整体空置率', 'Overall Vacancy Rate'), value: '19.6%', delta: tr('环比 −0.4 pct', '−0.4 pct QoQ') },
          { label: tr('季度净吸纳量', 'Quarterly Net Absorption'), value: tr('+8.4 万㎡', '+84,000 sqm'), delta: tr('科技与专业服务领衔', 'Tech & Prof. Services') },
          { label: tr('未来 12 月新增', '12-Month New Supply'), value: tr('42 万㎡', '420,000 sqm'), delta: tr('集中于丽泽与 CBD 东扩', 'Lize & CBD East') },
        ],
        submarkets: [
          { name: tr('国贸 CBD', 'CBD'), rent: tr('295 元/㎡/月', 'RMB 295'), vacancy: '14.8%', supply: tr('低（核心稀缺）', 'Limited'), signal: tr('整层去化承压，免租期可争 4–6 个月', '4–6 mos rent-free negotiable on full floors') },
          { name: tr('金融街', 'Financial Street'), rent: tr('418 元/㎡/月', 'RMB 418'), vacancy: '9.2%', supply: tr('无新增', 'None'), signal: tr('持牌金融刚需稳固，续租议价为主', 'Resilient finance demand; renewal focus') },
          { name: tr('望京—酒仙桥', 'Wangjing'), rent: tr('182 元/㎡/月', 'RMB 182'), vacancy: '24.5%', supply: tr('中等', 'Moderate'), signal: tr('高性价比升级窗口，装修补贴空间大', 'Strong fit-out subsidy & upgrade value') },
          { name: tr('丽泽商务区', 'Lize'), rent: tr('168 元/㎡/月', 'RMB 168'), vacancy: '28.1%', supply: tr('集中放量', 'Heavy'), signal: tr('新楼品质高且条件灵活，适合大面积整合', 'Modern stock & flexible terms for HQs') },
        ],
        trends: [
          { trend: tr('业主策略从“守价”全面转向“保出租率”', 'Landlords shift from rent defence to occupancy protection'), impact: tr('针对 2,000㎡ 以上优质租户，免租期与现金装修补贴组合较去年显著放松', 'Longer rent-free and cash fit-out contributions available for 2,000+ sqm covenants') },
          { trend: tr('租户向高标准超甲与 ESG 认证楼宇集中', 'Flight-to-quality accelerates toward prime ESG-certified towers'), impact: tr('同预算下可跨级升级至核心区地标楼宇，建议同步比价“原址续租”与“核心升级”', 'Same budget now unlocks prime upgrades; benchmark renewal against core relocations') },
          { trend: tr('2026 下半年核心区新增供应逐步收窄', 'Core new supply tapers from H2 2026 onward'), impact: tr('建议在未来 6–9 个月内锁定长期租约与优先扩租权，规避后期优质整层收紧', 'Lock long-term leases and ROFO options within 6–9 months ahead of core tightening') },
        ],
        takeaway: tr('高力研判：当前处于 5 年来最有利的租户议价窗口，建议用多楼比价锁定长免租与装修补贴', 'Colliers View: Best occupier leverage in 5 years—run competitive RFPs to lock rent-free and fit-out allowances'),
      };
    case 'project-highlights':
      return {
        id,
        kind,
        variant: 'hero-pillars',
        title: tr('核心商圈双轨直连超甲地标：以高效柱网与 ESG 标准承接总部升级', 'Prime Dual-Metro Landmark: High-Efficiency Floorplates & ESG Excellence for HQ Upgrade'),
        projectName: tr('北京国贸核心超甲级地标大厦', 'Beijing CBD Prime Grade-A Landmark'),
        positioning: tr('国贸核心门户 · LEED 铂金与 WELL 双认证总部写字楼', 'CBD Gateway · LEED Platinum & WELL Dual-Certified HQ Tower'),
        specs: [
          { label: tr('总建筑面积', 'Total GFA'), value: tr('16.8 万㎡', '168,000 sqm') },
          { label: tr('标准层净高', 'Clear Ceiling'), value: tr('3.15 米', '3.15 m') },
          { label: tr('标准层面积', 'Typical Floor'), value: tr('2,450 ㎡', '2,450 sqm') },
          { label: tr('绿色与健康认证', 'ESG Credentials'), value: tr('LEED 铂金 / WELL 金', 'LEED Plat / WELL Gold') },
        ],
        highlights: [
          { heading: tr('双轨无缝直连与核心能见度', 'Dual-Metro Direct Access & Visibility'), metric: tr('步行 2 分钟进站', '2-min Direct Link'), body: tr('地下商业连廊直通地铁 1 号线与 10 号线换乘站，主干道昭示面显著提升总部品牌形象', 'Direct underground link to Lines 1 & 10 with flagship arterial frontage for HQ branding') },
          { heading: tr('无柱大空间与超高得房率', 'Column-Free Efficiency'), metric: tr('得房率 74%', '74% Efficiency'), body: tr('12 米大跨度无柱进深搭配 150mm 网络地板，较常规甲级楼宇可节省约 10% 租赁面积', '12m column-free depth with 150mm raised floor saves ~10% floor area versus peers') },
          { heading: tr('金融级机电与 ESG 节能表现', 'Institutional MEP & ESG Savings'), metric: tr('新风 40m³/h/人', '40m³/h Fresh Air'), body: tr('四管制空调与双回路供电保障全年稳定运行，智慧能耗系统降低日常运营成本', '4-pipe HVAC, dual power feed and smart BMS lower ongoing occupancy energy costs') },
          { heading: tr('灵活交付标准与装修补贴窗口', 'Flexible Handover & Incentives'), metric: tr('现房可即刻进场', 'Immediate Handover'), body: tr('支持整层毛坯或带精装隔断交付，业主对长期总部租户开放定制免租期与补贴方案', 'Bare-shell or fitted floor handover with tailored rent-free and capex packages for HQs') },
        ],
        image: colliersDefaultMedia('arch-curved-sky'),
      };
    case 'team-roster':
      return {
        id,
        kind,
        variant: 'advisory-grid',
        title: tr('专属跨条线项目团队：单一接口统筹，确保策略与落地无缝衔接', 'Dedicated Cross-Line Advisory Team: Single-Point Accountability from Strategy to Handover'),
        governanceNote: tr('由资深董事担任单一总对接人（SPOC），直接联动谈判、市场研究、办公策略与工程管理专家', 'Senior Director SPOC orchestrating negotiation, research, workplace strategy and project management'),
        members: [
          {
            name: tr('陈明远', 'Michael Chen'),
            title: tr('华北区租户代表部 董事总经理', 'Managing Director, Occupier Services'),
            roleTag: tr('项目总负责人 · SPOC', 'Mandate Lead · SPOC'),
            experience: tr('16 年超甲级写字楼选址与大宗谈判经验', '16 yrs prime office advisory'),
            credentials: [
              tr('累计主导超 45 万㎡ 跨国企业中国区总部搬迁与续租谈判', 'Led 450k+ sqm of MNC HQ relocations & renewals'),
              tr('直接负责业主高层沟通、商业条款锁定与决策汇报', 'Leads landlord C-suite talks & final commercial close'),
            ],
            lead: true,
          },
          {
            name: tr('林书瑶', 'Sophia Lin'),
            title: tr('企业客户服务部 执行董事', 'Executive Director, Corporate Solutions'),
            roleTag: tr('RFP 比价与财务建模', 'RFP & Financial Modeling'),
            experience: tr('12 年租约结构设计与全周期成本测算', '12 yrs lease structuring'),
            credentials: [
              tr('擅长复杂续租扩租、退租恢复谈判与净有效现金流拆解', 'Specialist in renewal/expansion & NPV cashflow models'),
              tr('全程牵头标准 RFP 发标、业主暗标比价与条款核验', 'Drives competitive RFP scoring & Heads of Terms audit'),
            ],
          },
          {
            name: tr('周致远', 'David Zhou'),
            title: tr('办公策略与工程 副董事', 'Associate Director, Workplace & PM'),
            roleTag: tr('空间试排与机电交付', 'Test-Fit & Technical DD'),
            experience: tr('11 年总部空间规划与装修造价控制经验', '11 yrs workplace & fit-out PM'),
            credentials: [
              tr('负责短名单楼宇机电核验、试排测算与资本开支评估', 'Leads MEP due diligence, test-fits & CAPEX budgeting'),
              tr('确保租约交付条件与后续装修工期及预算严格匹配', 'Aligns lease handover specs with fit-out schedule'),
            ],
          },
          {
            name: tr('顾嘉宁', 'Grace Gu'),
            title: tr('市场研究部 高级经理', 'Senior Manager, Research & Advisory'),
            roleTag: tr('市场数据与业主情报', 'Market Intel & Benchmarks'),
            experience: tr('9 年商办市场研究与成交数据库管理', '9 yrs commercial research'),
            credentials: [
              tr('提供核心商圈最新真实成交租金、免租期与空置基准', 'Delivers live submarket comps, rent-free & vacancy data'),
              tr('穿透分析目标业主出租率压力，精准支撑报价博弈策略', 'Tracks landlord vacancy pressure to sharpen leverage'),
            ],
          },
        ],
        supportNote: tr('后台支持：高力中国区研究部、估价与咨询服务及全国 16 城办公楼平台实时协同响应', 'Platform Backing: Colliers China Research, Valuation & 16-City Office Advisory Network'),
      };
    case 'value-proposition':
      return {
        id,
        kind,
        variant: 'brief-alignment',
        title: tr('深刻理解贵司核心诉求：以纯租户立场与真实成交数据锁定最优解', 'Aligned to Your Mandate: Pure Occupier Advocacy Backed by Live Transaction Data'),
        clientContext: tr('围绕贵司“控成本、零中断、留弹性”三大核心目标，高力定制端到端破局方案', 'Tailored execution built around 3-year cost discipline, zero disruption and expansion agility'),
        demands: [
          { need: tr('压缩三年综合租赁与装修总支出，避免隐性恢复与递增成本', 'Reduce 3-year occupancy & CAPEX total outlay without hidden reinstatement traps'), response: tr('以统一净有效现金流口径多楼暗标比价，将免租期、装修补贴与递增封顶打包锁定', 'Benchmark every building on matched NPV cashflow, bundling rent-free, fit-out capex and escalation caps') },
          { need: tr('在租约到期前平稳决策，杜绝核心团队搬迁中断风险', 'Ensure seamless decision timeline with zero disruption to core operations'), response: tr('租户代表、办公策略与工程管理三线并行，倒排 16 周关键节点并前置技术核验', 'Run Tenant Rep, Workplace and PM in parallel against a 16-week critical path with upfront MEP DD') },
          { need: tr('为未来 3–5 年人员增长预留空间弹性，避免短期二次搬迁', 'Build 3–5 year headcount headroom to avoid costly premature moves'), response: tr('在核心租约中书面锁定相邻楼层优先扩租权（ROFO）与灵活退租保护条款', 'Embed written adjacent-floor ROFO and flexible contraction options directly into Heads of Terms') },
          { need: tr('采购与财务审批需要透明、可追溯、可复核的客观决策依据', 'Deliver audit-ready commercial transparency for procurement and CFO sign-off'), response: tr('坚持纯租户立场并留存全流程书面报价记录，输出董事级比价与节费审计底稿', 'Pure occupier alignment with full audit trail of landlord offers and verified savings benchmarks') },
        ],
        pillars: [
          { stat: tr('68+ 国家', '68+ Countries'), heading: tr('全球网络与本地深耕', 'Global Reach, Local Mastery'), body: tr('同步连接全球企业房地产标准与北京核心商圈一线业主资源，兼顾总部合规与本地博弈深度', 'Pairs global corporate real estate governance with deep Beijing landlord market access') },
          { stat: tr('100% 租户立场', '100% Occupier'), heading: tr('无利益冲突与节费导向', 'Conflict-Free & Outcome-Driven'), body: tr('独立租户代表机制与可挂钩节费成果的弹性收费结构，确保每一项建议只为客户创造净价值', 'Independent occupier representation with optional savings-linked fees aligned with CFO goals') },
          { stat: tr('全周期一体化', 'End-to-End'), heading: tr('交易、空间与工程无缝闭环', 'Integrated Strategy to Handover'), body: tr('打通选址谈判、办公空间试排与装修交付管理，避免传统分包模式下的造价超支与工期脱节', 'Unites brokerage, workplace test-fits and fit-out PM under one accountable team') },
        ],
        commitment: tr('高力承诺：全程单一接口负责、每周固定进度复盘，以可量化节费与按期交付作为唯一衡量标准', 'Colliers Commitment: Single-point accountability, weekly governance reviews and measurable savings delivery'),
      };
  }
}
