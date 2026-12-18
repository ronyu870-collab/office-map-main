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
  switch (kind) {
    case 'cover': return {
      ...base, kind, variant: 'atelier-editorial',
      subtitle: '2026-Q3 · 商业地产顾问提案',
      recommendation: '围绕核心区位、租金性价比与落地节奏，给出可执行方案与关键决策依据。【待填：一句话核心建议】',
      image: pitchPhotos.dawn,
      meta: [
        { label: '委托项目', value: '【待填：项目或客户名称】' },
        { label: '目标面积', value: '【待填：面积范围 ㎡】' },
        { label: '对标商圈', value: '【待填：CBD / 金融街等】' },
        { label: '提案日期', value: '【待填：汇报日期】' },
      ],
    };
    case 'agenda': return {
      ...base, kind, variant: 'colliers-agenda',
      subtitle: '北京核心区商业地产提案', activeIndex: 0, image: colliersDefaultMedia('agenda'),
      items: [
        { title: '项目理解与核心诉求', summary: '对齐面积配置、预算上限、交付标准与核心决策条件' },
        { title: '市场洞察与议价窗口', summary: '拆解核心商圈租金走势、空置格局与新增供给趋势' },
        { title: '候选楼宇与空间比选', summary: '短名单硬件标准、通勤可达性、连层组合与交付核验' },
        { title: '全周期租赁成本测算', summary: '统一口径对比续租与搬迁三年总成本、免租与现金流' },
        { title: '谈判策略与推进计划', summary: '明确比价筹码、免租补贴诉求与 6 个月落地节点' },
      ],
    };
    case 'executive-summary': return {
      ...base, kind, variant: 'board-brief',
      verdict: '结合当期商圈高空置窗口与竞品价差，建议锁定优先推进路径并启动并行书面询价。【待填：核心决策建议】',
      metrics: [
        { label: '目标面积', value: '【待填：面积 ㎡】' },
        { label: '测算租期', value: '36 个月' },
        { label: '租金区间', value: '【待填：元/㎡/月】' },
      ],
      target: { label: '目标节点', value: '【待填：签约/迁入期】' },
      rationale: [
        { heading: '区位与市场窗口', body: '依托当期真实商圈租金与空置基准，评估核心区升级或稳价去化的最优时机。【待填：关键数据】' },
        { heading: '空间与全周期成本', body: '统一比较净有效租金、物业费、免租期与交付改造投入，锁定最高综合性价比方案。' },
      ],
      actions: [
        { heading: '锁定核验清单', body: '明确首轮带看楼层/楼宇名单，实地复尺并核验机电与绿建标准。' },
        { heading: '统一书面询价', body: '以标准化口径获取免租期、递增与装修补贴条件，形成真实竞价。' },
        { heading: '倒排审批进场', body: '对齐法务评审、平面深化与装修交付节点，确保按期切换入驻。' },
      ],
    };
    case 'dual-showcase': return {
      ...base, kind, variant: 'side-by-side',
      takeaway: '在统一租期与交付标准下横向对比两栋重点楼宇的形象、效率与净有效成本。【待填：取舍结论】',
      takeawayMetric: '【待填：核心差额】',
      properties: ['主推/首选楼宇', '备选对标楼宇'].map((name, index) => ({
        name, submarket: index === 0 ? '核心商圈（如 CBD）' : '备选商圈',
        tagline: index === 0 ? '核心地标形象与高效柱网标杆' : '高性价比大面积备选方案',
        recommended: index === 0,
        image: index === 0 ? pitchPhotos.facade : pitchPhotos.wangjing,
        specs: '超甲级 / 甲级 · 【待填：标准层与净高】',
        headlineMetric: '【待填：净有效租金】',
        facts: [
          { label: '可租面积', value: '【待填：㎡】', ratio: 0.72 },
          { label: '净有效租金', value: '【待填：元/㎡/月】', ratio: 0.65 },
          { label: '物业费', value: '【待填：元/㎡/月】', ratio: 0.5 },
          { label: '免租期', value: '【待填：个月】', ratio: 0.6 },
        ],
        strength: index === 0 ? '核心区门牌昭示性强、轨道直连且硬件与物业口碑成熟。' : '租金成本缓冲显著，大面积连层选择更充裕，可作为强力比价锚点。',
        watchout: index === 0 ? '需通过外部备选报价撬动更长免租期与定制交付让利。' : '需实地核验核心团队早晚高峰通勤时间与客户来访动线。',
      })),
    };
    case 'key-points': return {
      ...base, kind, variant: 'structured-grid',
      points: [
        { heading: '01 核心定位与破局抓手', body: '明确本页聚焦的商业命题与数据依据，锁定核心价值锚点。【待填：核心事实】' },
        { heading: '02 差异化竞争优势', body: '对标同商圈主流竞品，提炼在区位、硬件、交付或租金上的可验证优势。' },
        { heading: '03 风险边界与前置风控', body: '识别商务谈判、交付工期或存量租户影响中的关键风险，制定书面应对条款。' },
        { heading: '04 执行动作与责任节点', body: '拆解未来 2–4 周可执行动作、责任人与量化验收指标。【待填：节点与目标】' },
      ],
    };
    case 'chart-insight': return {
      ...base, kind, variant: 'kpi-band-chart',
      insights: [
        { heading: '趋势拐点研判', body: '对比连续四个季度走势，识别租金筑底企稳或空置分化信号。【待填：季度变化解读】' },
        { heading: '项目相对位次', body: '将本项目或候选楼宇与商圈均值直接对标，量化性价比缓冲或议价空间。' },
        { heading: '商务决策建议', body: '基于走势判断调整挂牌策略、免租期弹性或租户询价启动窗口。' },
      ],
      chart: {
        type: 'bar', unit: '净有效租金（元/㎡/月）',
        categories: ['CBD', '金融街', '中关村', '望京-酒仙桥'],
        series: [{ name: '示例基准（请替换为真实季度数据）', values: [218, 320, 210, 165] }],
      },
    };
    case 'spotlight': return {
      ...base, kind, variant: 'photo-left',
      buildingName: '【待填：楼宇全称】',
      image: pitchPhotos.facade,
      facts: [
        { label: '所属商圈', value: '【待填：商圈】' },
        { label: '楼宇等级', value: '超甲级 / 甲级' },
        { label: '净有效租金', value: '【待填：元/㎡/月】' },
        { label: '空置率/面积', value: '【待填：% / ㎡】' },
        { label: '标准层与净高', value: '【待填：㎡ / 米】' },
        { label: '轨道通勤', value: '【待填：地铁站步行】' },
      ],
      highlights: [
        { heading: '核心定位与产品亮点', body: '梳理楼宇区位能级、无柱柱网、绿建认证及主力租户口碑，突出总部级形象背书。' },
        { heading: '可租单元与交付条件', body: '【待业主核定：高/中/低区可租连层清单、遗留精装比例及最早进场交付时间】' },
        { heading: '商务条件与谈判重点', body: '统一核对挂牌租金、物业费、免租期及空调加班费率，锁定全租期净有效成本。' },
      ],
    };
    case 'comparison': return {
      ...base, kind, variant: 'matrix-table',
      subtitle: '围绕租金、空置、体量与交付标准横向对标核心楼宇，快速定位性价比与谈判锚点。',
      columns: [
        { key: 'rent', label: '净有效租金（元/㎡/月）', numeric: true },
        { key: 'vacancy', label: '空置率' },
        { key: 'availableArea', label: '可租面积（㎡）', numeric: true },
        { key: 'grade', label: '等级/楼龄' },
        { key: 'notes', label: '核心优劣势与谈判要点' },
      ],
      options: [
        { name: '【待填：主推/首选楼宇】', recommended: true, values: { rent: '【待填】', vacancy: '【待填】', availableArea: '【待填】', grade: '超甲级', notes: '核心性价比与区位均衡，建议优先推进' } },
        { name: '【待填：同圈对标楼宇 A】', values: { rent: '【待填】', vacancy: '【待填】', availableArea: '【待填】', grade: '超甲级', notes: '新楼品质领先，租金溢价较高' } },
        { name: '【待填：同圈对标楼宇 B】', values: { rent: '【待填】', vacancy: '【待填】', availableArea: '【待填】', grade: '甲级', notes: '高性价比备选，适合作为谈判锚点' } },
      ],
    };
    case 'cost-model': return {
      ...base, kind, variant: 'executive-ledger',
      assumptions: { areaSqm: 2500, termMonths: 36, fitOutPerSqm: 1200, depositMonths: 3 },
      candidates: [
        { buildingName: '首选核心楼宇', submarket: 'CBD', quoteRentPerSqmDay: 8.5, managementFeePerSqmMonth: 38, rentFreeMonths: 4, annualEscalationPct: 3 },
        { buildingName: '高性价比备选', submarket: '望京-酒仙桥', quoteRentPerSqmDay: 6.5, managementFeePerSqmMonth: 32, rentFreeMonths: 5, annualEscalationPct: 3 },
      ],
    };
    case 'timeline': return {
      ...base, kind, variant: 'milestone-track',
      milestones: [
        { period: '第 1 阶段 · 第 1–2 周', heading: '需求/定位对齐与底表核验', body: '锁定目标客群或候选短名单，核对可租连层、预算边界与统一对外口径。' },
        { period: '第 2 阶段 · 第 3–6 周', heading: '实地踏勘与多线触达比选', body: '组织高转化带看与现场复尺，收集书面报价或客户反馈并输出对比测算。' },
        { period: '第 3 阶段 · 第 7–10 周', heading: '核心商务谈判与条款锁定', body: '围绕免租期、定制交付与递增条款多轮博弈，推进 LOI 签署与内部审批。' },
        { period: '第 4 阶段 · 第 11–16 周', heading: '正式签约与交付落地复盘', body: '完成租约签署、进场装修或楼层销控更新，建立阶段 KPI 达标检核机制。' },
      ],
    };
    case 'freeform': return {
      ...base, kind, variant: 'gallery-strip',
      sections: [
        { heading: '核心洞察与背景梳理', body: '提炼来自正式研究报告或项目尽调的关键判断，用一句话明确对本项目的业务含义。【待填：核心发现】' },
        { heading: '落地建议与待核验项', body: '结合当期市场供需节奏，列出下一步须由业主/客户确认的重点事项与时间窗口。【待填：行动建议】' },
      ],
      images: [pitchPhotos.facade, pitchPhotos.lobby],
    };
    case 'chapter-divider': return {
      ...base, kind, variant: 'dark-split', chapter: 1,
      verdict: '用一句话概括本章节的核心商业结论与决策方向。【待填：本章核心主张】',
      agenda: ['核对真实市场与项目数据基准', '拆解核心差异化策略与分层方案', '明确下一阶段落地排期与责任人'],
    };
    case 'kpi-showcase': return {
      ...base, kind, variant: 'hero-four-up',
      conclusion: '围绕租金、空置、体量与去化/预算四项核心指标建立量化决策基线。【待填：指标核心结论】',
      metrics: [
        { label: '目标面积 / 体量', value: '【待填：㎡】', detail: '可租或需求面积' },
        { label: '当期净有效租金', value: '【待填：元】', detail: '元/㎡/月 · 正式口径' },
        { label: '当期空置率', value: '【待填：%】', detail: '对标商圈均值' },
        { label: '计划周期 / 节点', value: '【待填：个月】', detail: '去化或迁入窗口' },
      ],
    };
    case 'property-gallery': return {
      ...base, kind, variant: 'three-up-cards',
      properties: ['核心首选楼宇', '同圈品质对标', '高性价比备选'].map((name, i) => ({
        name, recommended: i === 0, image: pitchMediaCatalog[i],
        facts: [
          { label: '所在商圈', value: i === 2 ? '望京 / 燕莎' : '北京 CBD' },
          { label: '净有效租金', value: '【待填：元/㎡/月】' },
          { label: '空置与可租', value: '【待填：% · ㎡】' },
        ],
      })),
    };
    case 'decision-matrix': return {
      ...base, kind, variant: 'three-pillar-verdict',
      conclusion: '综合区位能级、空间效率与全周期净成本，建议优先推进核心方案并同步保留备选谈判锚点。',
      pillars: [
        { heading: '核心优势与匹配度', body: '区位昭示性、轨道可达性与标准层效率高度契合总部级办公与客户接待需求。' },
        { heading: '关键风控与短板对冲', body: '前置核验楼龄机电维护、原址恢复责任或新楼竞品分流风险，提前预案对冲。' },
        { heading: '谈判抓手与落地条件', body: '以多楼比价或分层激励包锁定免租期、定制交付与优先扩租权。【待填：目标条件】' },
      ],
      matrix: decisionScores(),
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
