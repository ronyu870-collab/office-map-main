import { colliersDefaultMedia, type ColliersAssetRole } from '@/src/lib/presentation/colliers-brand';
import { pitchCopy, type PitchLanguage } from './locale';
import { isNonOfficePitchScenario, resolvePitchScenario } from './scenarios';
import type { PitchDeck, PitchSlide, PitchThemeId, SlideKind } from './types';

const shellArtwork = {
  cover: 'brand-3d-blue', agenda: 'agenda', 'chapter-divider': 'brand-rings', 'closing-contact': 'closing-signature',
} as const satisfies Partial<Record<SlideKind, ColliersAssetRole>>;

export function businessShellMedia(kind: keyof typeof shellArtwork, language?: PitchLanguage) {
  return colliersDefaultMedia(shellArtwork[kind], language);
}

export const pitchTeamLeadRole = /(?:^|[ /·])(?:团队负责人|本?项目负责人|总负责人|项目总监|团队主管|team lead|project lead|project director|engagement lead)(?=$|[ /·])/i;

export function isBusinessPitchDeck(deck: Pick<PitchDeck, 'scenario' | 'title'>) {
  return deck.scenario ? isNonOfficePitchScenario(deck.scenario)
    : /^商务汇报(?:\s|$)/.test(deck.title) || isNonOfficePitchScenario(resolvePitchScenario(deck.title));
}

const businessTitles = {
  cover: ['封面', 'Cover'], agenda: ['目录', 'Agenda'], 'chapter-divider': ['章节', 'Section divider'],
  'executive-summary': ['执行摘要', 'Executive summary'], 'key-points': ['要点', 'Key points'],
  'kpi-showcase': ['关键指标', 'Key metrics'], 'decision-matrix': ['决策与取舍', 'Decision and trade-offs'],
  'scenario-options': ['备选方案', 'Options'], timeline: ['时间安排', 'Timeline'],
  'workstream-roadmap': ['工作安排', 'Workstream plan'], 'team-roster': ['团队分工', 'Roles and responsibilities'],
  'case-study': ['复盘案例', 'Case study'], 'closing-contact': ['封底', 'Closing slide'], freeform: ['自由内容页', 'Blank content slide'],
} as const satisfies Partial<Record<SlideKind, readonly [string, string]>>;

type BusinessKind = keyof typeof businessTitles;
export function isBusinessSlideKind(kind: SlideKind): kind is BusinessKind {
  return Object.hasOwn(businessTitles, kind);
}

export function createBusinessSlide(kind: BusinessKind, id: string, theme: PitchThemeId, language?: PitchLanguage, title?: string): PitchSlide {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const [zhTitle, enTitle] = businessTitles[kind];
  const base = { id, title: title || tr(zhTitle, enTitle) };
  const missing = '—';
  const pending = { heading: tr('待补充', 'To add'), body: missing };
  const official = theme === 'colliers-official';
  const metric = (zh: string, en: string) => ({ label: tr(zh, en), value: missing });
  switch (kind) {
    case 'cover': return { ...base, kind, variant: official ? 'colliers-editorial' : 'atelier-editorial', image: businessShellMedia(kind, language), recommendation: missing };
    case 'agenda': return { ...base, kind, variant: official ? 'colliers-agenda' : 'clean-index', image: businessShellMedia(kind, language),
      items: [{ title: tr('主要结论', 'Findings') }, { title: tr('后续安排', 'Next steps') }] };
    case 'chapter-divider': return { ...base, kind, variant: official ? 'colliers-midnight' : 'dark-split', image: businessShellMedia(kind, language),
      chapter: 1, verdict: missing, agenda: [missing] };
    case 'closing-contact': return { ...base, kind, variant: official ? 'colliers-signature' : 'contact', image: businessShellMedia(kind, language), contacts: [] };
    case 'executive-summary': return { ...base, kind, variant: 'board-brief', verdict: missing,
      metrics: [metric('指标', 'Metric'), metric('结果', 'Result')],
      rationale: [{ ...pending, heading: tr('主要依据', 'Evidence') }, { ...pending, heading: tr('当前风险', 'Risk') }], actions: [pending] };
    case 'key-points': return { ...base, kind, variant: 'structured-grid', points: [pending] };
    case 'kpi-showcase': return { ...base, kind, variant: 'featured-metric', metrics: [metric('指标', 'Metric')], conclusion: missing };
    case 'decision-matrix': return { ...base, kind, variant: 'three-pillar-verdict', conclusion: missing,
      pillars: [{ ...pending, heading: tr('依据', 'Evidence') }, { ...pending, heading: tr('风险', 'Risk') }, { ...pending, heading: tr('行动', 'Action') }] };
    case 'scenario-options': return { ...base, kind, variant: 'decision-table', scenarios: [tr('方案甲', 'Option A'), tr('方案乙', 'Option B')]
      .map(name => ({ name, headline: missing, metric: missing, benefits: [missing], considerations: [missing] })) };
    case 'timeline': return { ...base, kind, variant: 'milestone-track', milestones: [{ ...pending, period: missing }] };
    case 'workstream-roadmap': return { ...base, kind, variant: 'swimlane-gantt',
      periods: [tr('准备', 'Preparation'), tr('实施', 'Delivery'), tr('复盘', 'Review')],
      streams: [tr('工作安排', 'Work plan'), tr('验收安排', 'Acceptance')].map(name => ({ name, tasks: [{ label: missing, start: 0, span: 1 }] })) };
    case 'team-roster': return { ...base, kind, variant: 'advisory-grid', members: Array.from({ length: 3 }, () => ({
      name: missing, title: missing, roleTag: missing, experience: missing, credentials: [missing],
    })) };
    case 'case-study': return { ...base, kind, variant: 'editorial-case', image: businessShellMedia('chapter-divider', language),
      client: missing, challenge: missing, strategy: missing, outcome: missing, facts: [metric('范围', 'Scope'), metric('结果', 'Result')] };
    case 'freeform': return { ...base, kind, variant: 'two-column-story', sections: [pending] };
  }
}
