import type { SlideKind } from './types';
import { pitchCopy, type PitchLanguage } from './locale';

const copy: Record<SlideKind, [string, string | undefined, string]> = {
  cover: ['办公租赁提案', 'Beijing office proposal', 'Confirm the shortlist and the decision at hand.'],
  agenda: ['方案目录', 'Agenda', 'Outline the structure and key sections of the proposal.'],
  'chapter-divider': ['选址条件与取舍', 'Selection criteria', 'Apply a common basis across the shortlist.'],
  'key-points': ['核对选址需求', 'Confirm the brief', 'Confirm location, area, budget and move-in.'],
  'executive-summary': ['决策与推进建议', 'Decision and next steps', 'Agree priorities, cost and decision dates.'],
  'dual-showcase': ['候选楼宇对比', 'Building comparison', 'Compare space and terms across the shortlist.'],
  'cost-waterfall': ['谈判成本桥接', 'Negotiation cost bridge', 'Reconcile rent, incentives and fit-out.'],
  'positioning-matrix': ['候选楼宇定位', 'Shortlist positioning', 'Compare cost and occupier fit.'],
  'renewal-relocation': ['续租与搬迁现金流', 'Renewal vs relocation', 'Compare three-year cash outlay.'],
  'mep-esg': ['工程机电与 ESG 核验', 'MEP & ESG due diligence', 'Check specifications and certifications.'],
  'monograph-spread': ['建筑画册双拼', 'Architecture spread', 'Show the building and key specifications.'],
  'location-schematic': ['区位与通勤核验', 'Location and commute', 'Verify routes, entrances and travel times.'],
  'stacking-plan': ['楼层面积与交付', 'Floor availability and handover', 'Verify contiguous area and delivery.'],
  'credentials-team': ['顾问团队与服务', 'Advisory team and scope', 'Confirm roles, milestones and reporting.'],
  'closing-contact': ['联系项目顾问', 'Contact your advisor', 'Confirm tours and next steps.'],
  'chart-insight': ['商圈季度走势', 'Quarterly market trends', 'Compare effective rent and vacancy.'],
  'kpi-showcase': ['关键核验指标', 'Key metrics', 'Confirm market and availability benchmarks.'],
  'property-gallery': ['安排首轮带看', 'First-round tours', 'Review options and plan the first tours.'],
  spotlight: ['楼宇核验要点', 'Building due diligence', 'Check handover, availability and access.'],
  comparison: ['候选楼宇横向对比', 'Shortlist comparison', 'Compare buildings on matched terms.'],
  'decision-matrix': ['首轮带看与取舍', 'Shortlist trade-offs', 'Weigh space, access, cost and delivery.'],
  'cost-model': ['按统一租期比较租赁成本', 'Occupancy cost comparison', 'Compare costs on one lease term.'],
  timeline: ['推进安排', 'Delivery roadmap', 'Schedule tours, offers and move-in.'],
  'scenario-options': ['三情景战略比选', 'Three-scenario strategy', 'Compare renewal, expansion and relocation side by side.'],
  'case-study': ['标杆业绩案例', 'Selected case study', 'Demonstrate comparable mandate execution and measurable savings.'],
  'fee-structure': ['服务收费与激励方案', 'Proposed fee structure', 'Align milestones and savings-linked remuneration.'],
  'workstream-roadmap': ['跨条线协同路线图', 'Integrated workstreams', 'Coordinate Tenant Rep, Workplace and PM delivery milestones.'],
  'market-overview': ['市场概览与洞察', 'Market overview', 'Summarize headline office rent, vacancy, submarket pulse and occupier strategy.'],
  'project-highlights': ['项目与楼宇亮点', 'Project highlights', 'Showcase architectural positioning, core building specs and value pillars.'],
  'team-roster': ['专属服务团队', 'Dedicated project team', 'Present SPOC leadership governance and specialist credentials.'],
  'value-proposition': ['项目理解与高力优势', 'Project understanding & Colliers advantage', 'Align client priorities with tailored execution and Colliers platform strengths.'],
  freeform: ['专题核验', 'Focused due diligence', 'Review the evidence and open items.'],
};

export function outlineCopy(kind: SlideKind, language?: PitchLanguage, title?: string, purpose?: string, id?: string) {
  const [zh, english, enPurpose] = copy[kind];
  const enTitle = id === 'vacancy-trend' ? 'Vacancy trends' : id === 'rent-trend' ? 'Effective rent trends' : english ?? zh;
  return { title: pitchCopy(language, title ?? zh, enTitle),
    purpose: pitchCopy(language, purpose ?? zh, enPurpose) };
}
