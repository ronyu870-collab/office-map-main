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
  if (slide.kind === 'spotlight' && !slide.image && variant !== 'data-only') {
    return { ...slide, variant: variant as Extract<PitchSlide, { kind: 'spotlight' }>['variant'], image: pitchPhotos.facade };
  }
  // Choices come from this slide kind's variant list.
  return { ...slide, variant } as PitchSlide;
}

/** Convert between compatible slide kinds while preserving structured facts, notes, and media. */
export function classicSlideChoice(slide: PitchSlide, kind: SlideKind): PitchSlide | undefined {
  if (kind === slide.kind) return slide;
  const { id, title, subtitle, sourceNote, sourceRecordId, speakerNotes } = slide;
  const base = { id, title, subtitle, sourceNote, sourceRecordId, speakerNotes };
  const tryParse = (shape: Record<string, unknown>) => pitchSlideSchema.safeParse({ ...base, kind, ...shape }).data;

  // 1. Single-building family: spotlight <-> monograph-spread <-> project-highlights
  if (slide.kind === 'spotlight') {
    if (kind === 'monograph-spread') {
      return tryParse({
        variant: 'detail-pair',
        positioning: slide.facts.find(f => f.label.includes('商圈'))?.value ?? slide.buildingName,
        facts: slide.facts.slice(0, 4).length >= 4 ? slide.facts.slice(0, 4)
          : [...slide.facts, ...Array.from({ length: Math.max(0, 4 - slide.facts.length) }, () => ({ label: '待核验', value: '—' }))],
        image: slide.image ?? pitchPhotos.facade,
      });
    }
    if (kind === 'project-highlights') {
      const specs = [...slide.facts.slice(0, 4)];
      while (specs.length < 3) specs.push({ label: '核心配置', value: slide.buildingName });
      const highlights = [...slide.highlights.slice(0, 4)];
      while (highlights.length < 3) {
        const extra = highlights.length === 1
          ? { heading: '商务条件与报价', body: '结合当期租金、物业费与免租期统一测算全周期成本。' }
          : { heading: '交付与现场核验', body: '带看时核对连续可租楼层、电梯等候与绿建资质。' };
        highlights.push(extra);
      }
      return tryParse({
        variant: 'hero-pillars',
        projectName: slide.buildingName,
        positioning: slide.subtitle ?? `${slide.buildingName} 核心亮点与硬件规格`,
        specs,
        highlights,
        image: slide.image ?? pitchPhotos.facade,
      });
    }
    if (kind === 'freeform') {
      return tryParse({
        variant: slide.image ? 'photo-essay' : 'two-column-story',
        sections: [
          { heading: `${slide.buildingName}核心参数`, body: slide.facts.map(f => `${f.label}：${f.value}`).join(' · ') },
          ...slide.highlights,
        ].slice(0, 4),
        ...(slide.image && { images: [slide.image] }),
      });
    }
  }
  if (slide.kind === 'monograph-spread' && kind === 'spotlight') {
    return tryParse({
      variant: slide.image ? 'photo-left' : 'data-only',
      buildingName: slide.title,
      facts: slide.facts.slice(0, 6),
      highlights: [{ heading: '项目定位', body: slide.positioning || slide.title }],
      image: slide.image,
    });
  }
  if (slide.kind === 'project-highlights' && kind === 'spotlight') {
    return tryParse({
      variant: slide.image ? 'photo-left' : 'data-only',
      buildingName: slide.projectName,
      facts: slide.specs.slice(0, 6),
      highlights: slide.highlights.slice(0, 3).map(({ heading, body }) => ({ heading, body })),
      image: slide.image,
    });
  }

  // 2. Multi-building comparison family: comparison <-> dual-showcase <-> property-gallery
  if (slide.kind === 'comparison' && (kind === 'dual-showcase' || kind === 'property-gallery')) {
    const shortlist = slide.options.slice(0, 3);
    if (shortlist.length >= 2) {
      const toFacts = (opt: typeof shortlist[number]) => slide.columns.slice(0, 4).map(col => ({
        label: col.label, value: String(opt.values[col.key] ?? '—'),
      }));
      if (kind === 'property-gallery') {
        return tryParse({
          variant: 'three-up-cards',
          properties: shortlist.map((opt, idx) => ({
            name: opt.name, recommended: opt.recommended,
            image: pitchMediaCatalog[idx % pitchMediaCatalog.length],
            facts: toFacts(opt).slice(0, 3),
          })),
        });
      }
      return tryParse({
        variant: 'building-compare',
        takeaway: slide.subtitle ?? '基于统一口径横向对标候选楼宇核心条件。',
        properties: shortlist.map((opt, idx) => ({
          name: opt.name,
          submarket: String(opt.values.submarket ?? opt.values.location ?? '核心商圈'),
          tagline: opt.recommended ? '优先推荐方案' : '备选对标方案',
          recommended: opt.recommended,
          image: pitchMediaCatalog[idx % pitchMediaCatalog.length],
          facts: toFacts(opt).slice(0, 4),
          note: '带看时核对连续可租面积、免租期与交付标准。',
        })),
      });
    }
  }
  if ((slide.kind === 'dual-showcase' || slide.kind === 'property-gallery') && kind === 'comparison') {
    const props = slide.properties;
    const keys = [...new Set(props.flatMap(p => p.facts.map(f => f.label)))].slice(0, 5);
    return tryParse({
      variant: 'matrix-table',
      columns: keys.map((label, i) => ({ key: `c${i}`, label })),
      options: props.map(p => ({
        name: p.name, recommended: p.recommended,
        values: Object.fromEntries(keys.map((label, i) => [`c${i}`, p.facts.find(f => f.label === label)?.value ?? '—'])),
      })),
    });
  }
  if (slide.kind === 'dual-showcase' && kind === 'property-gallery') {
    return tryParse({
      variant: 'three-up-cards',
      properties: slide.properties.slice(0, 4).map((p, idx) => ({
        name: p.name, recommended: p.recommended,
        image: p.image ?? pitchMediaCatalog[idx % pitchMediaCatalog.length],
        facts: p.facts.slice(0, 3).map(({ label, value }) => ({ label, value })),
      })),
    });
  }
  if (slide.kind === 'property-gallery' && kind === 'dual-showcase') {
    return tryParse({
      variant: 'building-compare',
      takeaway: slide.subtitle ?? '重点候选楼宇图文对标。',
      properties: slide.properties.slice(0, 3).map(p => ({
        name: p.name, submarket: p.facts[0]?.value ?? '核心商圈',
        tagline: p.recommended ? '优先推荐方案' : '候选对标楼宇',
        recommended: p.recommended, image: p.image,
        facts: p.facts.slice(0, 4), note: '现场核验可租楼层与交付条件。',
      })),
    });
  }

  // 3. Executive summary <-> KPI showcase <-> Decision matrix
  if (slide.kind === 'executive-summary') {
    if (kind === 'kpi-showcase') {
      return tryParse({
        variant: 'hero-four-up',
        metrics: slide.metrics.slice(0, 4),
        conclusion: slide.verdict,
      });
    }
    if (kind === 'decision-matrix') {
      const pillars = [...slide.rationale, ...slide.actions].slice(0, 3).map(({ heading, body }) => ({ heading, body }));
      if (pillars.length >= 2) return tryParse({ variant: 'three-pillar-verdict', conclusion: slide.verdict, pillars });
    }
  }
  if (slide.kind === 'kpi-showcase' && kind === 'executive-summary') {
    return tryParse({
      variant: 'board-brief',
      verdict: slide.conclusion,
      metrics: slide.metrics.slice(0, 4),
      rationale: [{ heading: '核心数据结论', body: slide.conclusion }],
      actions: [{ heading: '下一步确认', body: '基于以上关键指标推进后续比选与审批。' }],
      partialEvidence: true,
    });
  }

  // 4. Timeline <-> Process flow <-> Workstream roadmap
  if (slide.kind === 'timeline') {
    if (kind === 'process-flow') {
      return tryParse({
        variant: 'stage-sequence',
        diagram: {
          nodes: slide.milestones.slice(0, 6).map(m => ({ heading: m.heading.slice(0, 62), body: m.body.slice(0, 132), period: m.period.slice(0, 62) })),
        },
      });
    }
    if (kind === 'workstream-roadmap') {
      const periods = slide.milestones.slice(0, 6).map(m => m.period);
      return tryParse({
        variant: 'swimlane-gantt',
        periods: periods.length >= 3 ? periods : ['第 1 阶段', '第 2 阶段', '第 3 阶段'],
        streams: [{
          name: '主推进条线',
          tasks: slide.milestones.slice(0, 3).map((m, idx) => ({ label: m.heading, start: idx, span: 1 })),
        }, {
          name: '协同支持',
          tasks: [{ label: '商务条款与交付核验', start: 0, span: Math.min(2, Math.max(1, periods.length - 1)) }],
        }],
      });
    }
  }

  // 5. Narrative / points / consulting diagrams family
  const notes = slide.kind === 'key-points' ? slide.points
    : slide.kind === 'freeform' ? slide.sections
    : slide.kind === 'agenda' && slide.items.every(item => item.summary)
      ? slide.items.map(item => ({ heading: item.title, body: item.summary! }))
    : slide.kind === 'decision-matrix' && slide.pillars?.length ? slide.pillars.map(({ heading, body }) => ({ heading, body }))
    : slide.kind === 'timeline' ? slide.milestones.map(({ heading, body }) => ({ heading, body }))
    : slide.kind === 'chart-insight' ? slide.insights
    : slide.kind === 'process-flow' || slide.kind === 'pros-cons-split' || slide.kind === 'layered-architecture' || slide.kind === 'funnel-stages' || slide.kind === 'matrix-2x2'
      ? slide.diagram.nodes.map(n => ({ heading: n.heading, body: n.body }))
    : undefined;
  if (!notes?.length) return;

  const shape = kind === 'key-points' ? { variant: notes.length >= 4 ? 'structured-grid' : 'anchor-split', points: notes.slice(0, 6) }
    : kind === 'freeform' ? { variant: 'two-column-story', sections: notes.slice(0, 4) }
    : kind === 'agenda' ? { variant: 'clean-index', items: notes.slice(0, 6).map(item => ({ title: item.heading, summary: item.body })) }
    : kind === 'decision-matrix' && notes.length >= 2 ? { variant: 'three-pillar-verdict', conclusion: slide.subtitle ?? notes[0].body, pillars: notes.slice(0, 3) }
    : kind === 'timeline' && notes.length >= 2 ? { variant: 'milestone-track', milestones: notes.slice(0, 6).map((item, i) => ({ period: `阶段 ${i + 1}`, heading: item.heading, body: item.body })) }
    : kind === 'process-flow' && notes.length >= 2 ? { variant: 'stage-sequence', diagram: { nodes: notes.slice(0, 6).map(item => ({ heading: item.heading.slice(0, 62), body: item.body.slice(0, 132) })) } }
    : kind === 'pros-cons-split' && notes.length >= 2 ? {
      variant: 'paired-columns',
      diagram: {
        nodes: [
          { heading: notes[0].heading.slice(0, 62), body: notes[0].body.slice(0, 240) },
          { heading: notes[1].heading.slice(0, 62), body: notes[1].body.slice(0, 240) },
        ],
      },
    }
    : undefined;
  return shape ? tryParse(shape) : undefined;
}
