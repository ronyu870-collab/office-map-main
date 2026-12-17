import { layoutLimits, studioLayoutKinds, type ClassicLayout, type StudioLayout } from '../shared-intelligence/design/spec';
import { isNonOfficePitchScenario, type PitchScenario } from './scenarios';
import { pitchVariants, type SlideKind } from './types';

type LayoutScope = 'office' | 'general' | 'all';
type VisualWeight = 'light' | 'medium' | 'dense';
type NarrativeRole = 'opening' | 'navigation' | 'answer' | 'evidence' | 'comparison' | 'action' | 'closing';

type LayoutGuide = readonly [NarrativeRole, LayoutScope, VisualWeight, string, number];

// Body capacities are editorial targets per text slot. The slide schema owns structural limits.
const guidance = {
  cover: ['opening', 'all', 'light', '1 主张 · 0–4 元信息 · 0–1 主图', 45],
  agenda: ['navigation', 'all', 'light', '2–12 章节', 20],
  'chapter-divider': ['navigation', 'all', 'light', '1 章节主张 · 1–3 小节', 28],
  'executive-summary': ['answer', 'all', 'medium', '1 决策 · 2–4 指标 · 2–3 依据 · 1–4 动作', 42],
  'key-points': ['evidence', 'all', 'medium', '1–6 并列要点', 48],
  'dual-showcase': ['comparison', 'office', 'dense', '1–3 楼宇图文 · 每栋 3–4 指标', 32],
  'cost-waterfall': ['evidence', 'office', 'dense', '起值/终值 · 1–5 增减项 · 1–4 动作', 32],
  'positioning-matrix': ['comparison', 'office', 'medium', '2 个比较轴 · 最多 6 楼宇 · 1–3 要点', 33],
  'location-schematic': ['evidence', 'office', 'medium', '区位图 · 最多 4 路线/6 楼宇 · 1–3 核验', 32],
  'renewal-relocation': ['comparison', 'office', 'dense', '2 方案 · 占用/装修/中断/优惠成本', 32],
  'mep-esg': ['comparison', 'office', 'dense', '2–3 楼宇 · 1–6 机电认证指标', 26],
  'monograph-spread': ['evidence', 'office', 'light', '1 张获权建筑实景 · 4 项楼宇指标', 42],
  'stacking-plan': ['evidence', 'office', 'dense', '最多 14 楼层 · 5 规格 · 1 交付要点', 24],
  'credentials-team': ['action', 'office', 'medium', '4 方法步骤 · 最多 4 团队成员/4 案例指标', 34],
  'closing-contact': ['closing', 'all', 'light', '1 后续沟通动作 · 最多 4 业务联系项', 38],
  'chart-insight': ['evidence', 'all', 'dense', '1 图 · 最多 8 组/4 系列 · 1–3 数据判断', 40],
  spotlight: ['evidence', 'office', 'medium', '1 楼宇 · 1–6 指标 · 1–3 现场核验', 38],
  comparison: ['comparison', 'office', 'dense', '2–4 楼宇 · 共享比较轴 · 最多 4 取舍', 28],
  'cost-model': ['comparison', 'office', 'dense', '统一租期/面积 · 1–6 候选成本', 28],
  timeline: ['action', 'all', 'medium', '1–6 里程碑 · 每项时间/动作', 37],
  freeform: ['evidence', 'all', 'light', '1–4 段短文 · 最多 4 张照片', 55],
  'kpi-showcase': ['evidence', 'all', 'light', '1–4 指标 · 1 结论', 30],
  'property-gallery': ['evidence', 'office', 'medium', '2–4 楼宇照片 · 每栋 2–3 事实', 24],
  'decision-matrix': ['comparison', 'all', 'medium', '1 判断 · 3 决策依据或 2–4 加权方案', 38],
  'scenario-options': ['comparison', 'all', 'dense', '2–3 方案 · 最多 5 共享比较维度', 30],
  'case-study': ['evidence', 'all', 'medium', '单案例：挑战/做法/成果 · 多案例：2–4 条经核验记录', 40],
  'fee-structure': ['comparison', 'office', 'dense', '2–5 收费阶段 · 1–3 交付承诺', 28],
  'workstream-roadmap': ['action', 'all', 'dense', '3–6 时间单位 · 2–4 工作流', 25],
  'market-overview': ['evidence', 'office', 'dense', '3–4 指标 · 2–5 商圈 · 2–4 趋势', 32],
  'project-highlights': ['evidence', 'office', 'medium', '1 项目 · 3–4 规格 · 3–4 亮点', 34],
  'team-roster': ['action', 'all', 'medium', '1–4 团队职责与对接分工', 35],
  'value-proposition': ['answer', 'office', 'medium', '3–4 需求/响应 · 3 服务依据 · 1 承诺', 36],
  'process-flow': ['action', 'all', 'light', '2–6 个步骤，闭环方法可回到首步 · 每步一项行动', 24],
  'funnel-stages': ['evidence', 'all', 'medium', '2–5 层 · 从总体到子集 · 有数据时用同口径原值', 22],
  'matrix-2x2': ['comparison', 'all', 'medium', '两个独立判断维度 · 每象限一项建议', 30],
  'layered-architecture': ['action', 'all', 'medium', '2–5 层 · 角色、权责与机制 · 每层一项职责', 30],
  'pros-cons-split': ['comparison', 'all', 'light', '两面取舍 · 每侧一项主张和简短依据', 35],
} as const satisfies Record<SlideKind, LayoutGuide>;

const featuredVariants: Partial<Record<SlideKind, readonly string[]>> = {
  cover: ['colliers-editorial', 'colliers-midnight', 'colliers-horizon', 'atelier-editorial', 'editorial-split', 'full-bleed-hero', 'architectural-frame', 'minimal-center'],
  'closing-contact': ['colliers-signature', 'colliers-advisory', 'contact'],
  'chapter-divider': ['colliers-midnight', 'dark-split', 'chapter-progress', 'colliers-light', 'oversized-numeral'],
  'key-points': ['structured-grid', 'anchor-split', 'numbered-brief', 'numbered-cards', 'open-columns'],
  freeform: ['two-column-story', 'open-story', 'dark-quote-split', 'decision-hero', 'photo-essay', 'photo-comparison'],
};

export const storedLayoutCatalog = Object.fromEntries((Object.keys(guidance) as SlideKind[]).map(kind => {
  const [narrativeRole, scope, visualWeight, slots, charsPerSlot] = guidance[kind];
  return [kind, { kind, variants: featuredVariants[kind] ?? pitchVariants[kind], narrativeRole, scope, visualWeight, slots, charsPerSlot }];
})) as Record<SlideKind, {
  kind: SlideKind; variants: readonly string[]; narrativeRole: NarrativeRole; scope: LayoutScope;
  visualWeight: VisualWeight; slots: string; charsPerSlot: number;
}>;

export const pitchLayoutCatalog = Object.fromEntries(studioLayoutKinds.map(kind => {
  const base = storedLayoutCatalog[kind];
  const classic = Object.hasOwn(layoutLimits, kind) ? layoutLimits[kind as ClassicLayout] : undefined;
  const limits = classic ?? { title: 32, points: 4, pointChars: base.charsPerSlot, rows: 0, columns: 0 };
  return [kind, { ...base, limits, charsPerSlot: limits.pointChars,
    variants: base.variants,
    slots: classic
      ? '标题最多 ' + classic.title + ' 字，最多 ' + classic.points + ' 项，每项 ' + classic.pointChars
        + ' 字以内' + (classic.rows ? '，表格最多 ' + classic.rows + ' 行 ' + classic.columns + ' 列' : '')
      : base.slots }];
})) as unknown as Record<StudioLayout, typeof storedLayoutCatalog[SlideKind] & { limits: { title: number; points: number; pointChars: number; rows: number; columns: number } }>;

// Compatibility for authored, pinned and imported pages outside the creation catalogue.
export const layoutGuide = (kind: SlideKind) => Object.hasOwn(pitchLayoutCatalog, kind)
  ? pitchLayoutCatalog[kind as StudioLayout] : storedLayoutCatalog[kind];

function inScenario(scope: LayoutScope, scenario: PitchScenario) {
  return scope === 'all' || scope === (isNonOfficePitchScenario(scenario) ? 'general' : 'office');
}

function canGenerateVariant(kind: SlideKind, variant: string) {
  // These studio templates need structured fields only available when the user fills the canvas.
  if (kind === 'renewal-relocation' || kind === 'mep-esg') return false;
  if (kind === 'freeform' && (variant === 'gallery-strip' || variant === 'photo-notes')) return false;
  return true;
}

export function compactCatalogForScenario(scenario: PitchScenario) {
  return Object.values(pitchLayoutCatalog).flatMap(layout => {
    if (!inScenario(layout.scope, scenario)) return [];
    const variants = layout.variants.filter(variant => canGenerateVariant(layout.kind, variant));
    return variants.length ? [{
      ...layout, variants,
    }] : [];
  });
}

export function isScenarioLayout(scenario: PitchScenario, kind: string, variant: string) {
  if (!Object.hasOwn(pitchVariants, kind)) return false;
  const registered = kind as SlideKind;
  return inScenario(storedLayoutCatalog[registered].scope, scenario)
    && canGenerateVariant(registered, variant)
    && (pitchVariants[registered] as readonly string[]).includes(variant);
}

export function hasRepeatedPitchLayout(slides: readonly { kind: SlideKind; variant: string }[]) {
  return slides.some(({ kind, variant }, index) => {
    if (['cover', 'agenda', 'chapter-divider', 'closing-contact'].includes(kind) || index < 2) return false;
    return slides.slice(index - 2, index).every(page => page.kind === kind && page.variant === variant);
  });
}
