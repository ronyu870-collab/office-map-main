import { colliersDefaultMedia, createColliersBidSlide, isColliersBidKind } from '@/src/lib/presentation/colliers-brand';
import { createBidPage, isBidKind } from '@/src/lib/pitch-v2/bid-pages';
import { createCommercialTemplate, isCommercialKind } from '@/src/lib/pitch-v2/commercial-templates';
import { consultingDiagramPreview } from '@/src/lib/pitch-v2/consulting-diagram';
import type { MediaAsset } from '@/src/lib/media-library/catalog';
import { assignDeckMedia } from '@/src/lib/pitch-v2/deck-media';
import { pitchSlideImageUrls } from '@/src/lib/pitch-v2/image-source';
import type { PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { pitchMediaCatalog, pitchPhotos } from '@/src/lib/pitch-v2/media-catalog';
import { pitchSlideSchema, isConsultingDiagramKind, type PitchDeck, type PitchSlide, type SlideKind } from '@/src/lib/pitch-v2/types';
import { slideNames } from './labels';

type DecisionSlide = Extract<PitchSlide, { kind: 'decision-matrix' }>;
const decisionPillars = () => ['核心优势', '潜在风险', '谈判重点'].map(heading => ({ heading, body: '填写判断依据' }));
const decisionScores = () => ({
  dimensions: [{ label: '空间适配', weight: 60 }, { label: '租赁成本', weight: 40 }],
  options: ['方案一', '方案二'].map(name => ({ name, scores: [0, 0] })),
});

export function illustrateSlideTemplates(deck: PitchDeck, assets: readonly MediaAsset[], existing: readonly PitchSlide[] = [],
  topics?: ReadonlyMap<string, string>) {
  return assignDeckMedia(deck, { assets, title: deck.title, topics, templateFallbacks: true,
    excludeUrls: existing.flatMap(pitchSlideImageUrls) }).slides;
}

export function createSlide(kind: SlideKind, id: string, examples: PitchSlide[], language?: PitchLanguage): PitchSlide {
  if (isConsultingDiagramKind(kind)) return { ...consultingDiagramPreview(kind, language), id };
  if (isBidKind(kind)) return createBidPage(kind, id, language);
  if (isColliersBidKind(kind)) return { ...createColliersBidSlide(kind, id, language), title: slideNames[kind] };
  const base = { id, title: slideNames[kind] };
  const example = examples.find(slide => slide.kind === kind);
  if (example) return { ...example, ...base, subtitle: undefined };
  if (isCommercialKind(kind)) return createCommercialTemplate(kind, base.id, base.title);
  const note = { heading: '要点标题', body: '在此填写内容。' };
  switch (kind) {
    case 'cover': return {
      ...base, kind, variant: 'atelier-editorial',
      subtitle: '提案期次', recommendation: '填写本次提案的核心建议。', image: pitchPhotos.dawn,
      meta: ['提案类型', '目标面积', '对标区位', '计划迁入'].map(label => ({ label, value: '—' })),
    };
    case 'agenda': return {
      ...base, kind, variant: 'colliers-agenda',
      subtitle: '北京核心区商业地产提案', activeIndex: 0, image: colliersDefaultMedia('agenda'),
      items: [
        { title: '项目理解与核心诉求', summary: '对齐面积配置、预算与核心决策条件' },
        { title: '市场洞察与议价窗口', summary: '拆解核心商圈租金走势、空置格局与新增供给' },
        { title: '候选楼宇与空间比选', summary: '短名单硬件标准、通勤可达性与交付核验' },
        { title: '全周期租赁成本测算', summary: '统一口径对比续租与搬迁三年总成本及现金流' },
        { title: '谈判策略与推进计划', summary: '明确比价筹码、免租补贴诉求与落地节点' },
      ],
    };
    case 'executive-summary': return {
      ...base, kind, variant: 'board-brief', verdict: '填写本轮决策建议。',
      metrics: ['面积', '月度预算'].map(label => ({ label, value: '—' })), target: { label: '目标迁入', value: '待确认' },
      rationale: ['区位与来访', '空间与成本'].map(heading => ({ heading, body: '填写推荐依据。' })),
      actions: ['确认带看名单', '统一询价', '核对交付'].map(heading => ({ heading, body: '填写行动要求。' })),
    };
    case 'dual-showcase': return {
      ...base, kind, variant: 'side-by-side', takeaway: '填写两栋楼宇的取舍建议。', takeawayMetric: '—',
      properties: ['楼宇一', '楼宇二'].map((name, index) => ({
        name, submarket: '商圈', tagline: '填写楼宇定位', recommended: index === 0,
        image: index === 0 ? pitchPhotos.facade : pitchPhotos.wangjing, specs: '商圈 · 楼宇规格', headlineMetric: '—',
        facts: ['面积', '租金', '物业费', '免租期'].map(label => ({ label, value: '—', ratio: 0 })),
        strength: '填写核心优势。', watchout: '填写谈判重点。',
      })),
    };
    case 'key-points': return { ...base, kind, variant: 'structured-grid', points: [note, { ...note }] };
    case 'chart-insight': return {
      ...base, kind, variant: 'kpi-band-chart', insights: [note],
      chart: { type: 'bar', unit: '数量', categories: ['项目一'], series: [{ name: '数量', values: [0] }] },
    };
    case 'spotlight': return {
      ...base, kind, variant: 'data-only', buildingName: '楼宇名称',
      facts: [{ label: '区位', value: '—' }, { label: '目标单元', value: '—' }], highlights: [note],
    };
    case 'comparison': return {
      ...base, kind, variant: 'matrix-table',
      columns: [{ key: 'location', label: '商圈' }, { key: 'notes', label: '现场重点' }],
      options: [{ name: '楼宇一', values: {} }, { name: '楼宇二', values: {} }],
    };
    case 'cost-model': return {
      ...base, kind, variant: 'executive-ledger',
      assumptions: { areaSqm: 900, termMonths: 36, fitOutPerSqm: 0, depositMonths: 3 },
      candidates: ['方案一', '方案二'].map(buildingName => ({
        buildingName, submarket: '—', quoteRentPerSqmDay: 0, managementFeePerSqmMonth: 0, rentFreeMonths: 0, annualEscalationPct: 0,
      })),
    };
    case 'timeline': return {
      ...base, kind, variant: 'milestone-track',
      milestones: [{ period: '第 1 周', ...note }, { period: '第 2 周', ...note }],
    };
    case 'freeform': return { ...base, kind, variant: 'gallery-strip', sections: [note, { ...note }] };
    case 'chapter-divider': return {
      ...base, kind, variant: 'dark-split', chapter: 1, verdict: '填写本章主张', agenda: ['填写下一步关注重点'],
    };
    case 'kpi-showcase': return {
      ...base, kind, variant: 'hero-four-up', conclusion: '填写指标结论',
      metrics: ['面积', '租期', '月度预算', '交付日期'].map(label => ({ label, value: '—' })),
    };
    case 'property-gallery': return {
      ...base, kind, variant: 'three-up-cards', properties: ['楼宇一', '楼宇二', '楼宇三'].map((name, i) => ({
        name, recommended: i === 0, image: pitchMediaCatalog[i], facts: [{ label: '商圈', value: '—' }, { label: '面积', value: '—' }],
      })),
    };
    case 'decision-matrix': return {
      ...base, kind, variant: 'three-pillar-verdict', conclusion: '填写优先推进的方向',
      pillars: decisionPillars(), matrix: decisionScores(),
    };
  }
}

export function variantSlide(slide: PitchSlide, variant: PitchSlide['variant']): PitchSlide {
  if (slide.kind === 'decision-matrix') return {
    ...slide, variant: variant as DecisionSlide['variant'],
    pillars: variant === 'three-pillar-verdict' ? slide.pillars ?? decisionPillars() : slide.pillars,
    matrix: variant === 'weighted-bars' ? slide.matrix ?? decisionScores() : slide.matrix,
  };
  if (slide.kind === 'cover' && !slide.image) {
    if (variant === 'colliers-editorial') return { ...slide, variant, image: colliersDefaultMedia('cover-editorial') };
    if (variant === 'colliers-midnight') return { ...slide, variant, image: colliersDefaultMedia('cover-midnight') };
    if (variant === 'colliers-horizon') return { ...slide, variant, image: colliersDefaultMedia('cover-horizon') };
  }
  if (slide.kind === 'agenda' && variant === 'colliers-agenda' && !slide.image) {
    return { ...slide, variant, image: colliersDefaultMedia('agenda') };
  }
  if (slide.kind === 'chapter-divider' && !slide.image) {
    if (variant === 'colliers-midnight') return { ...slide, variant, image: colliersDefaultMedia('divider-midnight') };
    if (variant === 'colliers-light') return { ...slide, variant, image: colliersDefaultMedia('divider-light') };
  }
  if (slide.kind === 'closing-contact' && !slide.image) {
    if (variant === 'colliers-signature') return { ...slide, variant, image: colliersDefaultMedia('closing-signature') };
    if (variant === 'colliers-advisory') return { ...slide, variant, image: colliersDefaultMedia('closing-advisory') };
  }
  // Choices come from this slide kind's variant list.
  return { ...slide, variant } as PitchSlide;
}


/** Convert only lossless narrative layouts. Tables, figures and source media retain their typed slots. */
export function classicSlideChoice(slide: PitchSlide, kind: SlideKind) {
  if (kind === slide.kind) return slide;
  const { id, title, subtitle, sourceNote, sourceRecordId, speakerNotes } = slide;
  const base = { id, title, subtitle, sourceNote, sourceRecordId, speakerNotes };
  const notes = slide.kind === 'key-points' && !slide.image ? slide.points
    : slide.kind === 'freeform' && !slide.images?.length ? slide.sections
    : slide.kind === 'agenda' && !slide.image && slide.items.every(item => item.summary)
      ? slide.items.map(item => ({ heading: item.title, body: item.summary })) : undefined;
  if (!notes) return;
  const shape = kind === 'key-points' ? { variant: 'anchor-split', points: notes }
    : kind === 'freeform' ? { variant: 'two-column-story', sections: notes }
    : kind === 'agenda' ? { variant: 'clean-index', items: notes.map(item => ({ title: item.heading, summary: item.body })) }
    : undefined;
  return shape ? pitchSlideSchema.safeParse({ ...base, kind, ...shape }).data : undefined;
}
