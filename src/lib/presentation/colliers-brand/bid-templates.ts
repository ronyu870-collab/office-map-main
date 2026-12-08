import { colliersDefaultMedia } from './assets';
import type { PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { pitchCopy } from '@/src/lib/pitch-v2/locale';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';

export const colliersBidKinds = [
  'scenario-options',
  'case-study',
  'fee-structure',
  'workstream-roadmap',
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
  }
}
