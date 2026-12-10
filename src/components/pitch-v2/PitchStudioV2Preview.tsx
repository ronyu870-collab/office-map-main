'use client';

import { colliersDefaultMedia, createColliersBidSlide, isColliersBidKind } from '@/src/lib/presentation/colliers-brand';
import { pitchCopy, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { bidPageNames, createBidPage, isBidKind } from '@/src/lib/pitch-v2/bid-pages';
import { createBusinessSlide, isBusinessPitchDeck, isBusinessSlideKind } from '@/src/lib/pitch-v2/business-slides';
import { ArrowDown, ArrowUp, Building2, Check, ChevronDown, Copy, Grid2X2, LayoutTemplate, Play, Plus, Star, Redo2, Sparkles, StickyNote, Trash2, Undo2, Wand2, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { pitchFallbackPageIds, type PitchGenerationOutline, type PitchSlideReady } from '@/src/lib/pitch-v2/generation-stream';
import type { OutlineBuildingCandidate, PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';
import { refinePitchDeck, type RefinePitchRequest, type RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import { collectPitchGaps, isRefineSourcePage, type PitchGap } from '@/src/lib/pitch-v2/refine-gaps';
import { cleanRefineHistoryText, MAX_REFINE_CONTEXT_TURNS, MAX_SAVED_REFINE_TURNS, sanitizeRefineTurn, type PersistedRefineTurn } from '@/src/lib/pitch-v2/refine-history';
import { pitchPhotos } from '@/src/lib/pitch-v2/media-catalog';
import { isPlausiblePitchImage, pitchBrowserImageSource, pitchImageProbeKey, pitchMediaFallback, pitchSlideImageUrls, pitchSlideImages } from '@/src/lib/pitch-v2/image-source';
import { createCommercialTemplate, isCommercialKind } from '@/src/lib/pitch-v2/commercial-templates';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import { copyPitchPages, movePitchPage, removePitchPages } from '@/src/lib/pitch-v2/page-order';
import { presentationFromDeck, presentationPageFromSlide } from '@/src/lib/pitch-v2/presentation';
import { isFlagshipTheme, pitchThemes } from '@/src/lib/pitch-v2/themes';
import {
  MAX_LEASE_TERM_MONTHS, pitchDeckSchema, pitchSlideSchema, pitchThemeIds, pitchVariants,
  type LeaseCostAssumptions, type LeaseCostCandidate, type PitchDeck, type PitchSlide, type PitchThemeId, type SlideKind,
} from '@/src/lib/pitch-v2/types';
import { auditPitchDeck, autoFixPitchDeck, hasPitchVisualRegression, splitPitchDeckPage, type VisualAuditIssue } from '@/src/lib/pitch-v2/visual-audit';
import { samplePhotos, SlideCanvas, type AuthorizedBuildingPhoto } from './SlideCanvas';
import { DeckOverview } from './DeckOverview';
import { LayoutThumbnail } from './LayoutThumbnail';
import { checkPitchBeforeSend, type CriticIssue } from '@/src/lib/pitch-v2/executive-critic';
import { canInsertTeamSlide, reusablePitchSlide, type TeamSlide } from '@/src/lib/pitch-v2/team-slides';
import { ExecutiveCritic } from './ExecutiveCritic';
import { SlideFrame } from './SlideFrame';
import { useTeamSlides } from './useTeamSlides';
import { ClientShareMenu } from './ClientShareMenu';
import { PitchPresentation } from './PitchPresentation';
import { pitchDownload, pitchRequest, pitchStream, usePitchRequestLifetime } from './client';
import type { PitchInterviewProgress } from '@/src/lib/pitch-v2/interview-contract';
import { InterviewNotices } from './GuidedInterview';
import styles from './pitch-v2.module.css';

import { themeNames, slideNames } from './labels';

const slideGroups = [
  { name: '开篇与结构', kinds: ['cover', 'agenda', 'chapter-divider', 'value-proposition', 'key-points', 'timeline', 'workstream-roadmap', 'team-roster', 'credentials-team', 'closing-contact'] },
  { name: '数据与决策', kinds: ['executive-summary', 'market-overview', 'scenario-options', 'chart-insight', 'kpi-showcase', 'decision-matrix', 'positioning-matrix'] },
  { name: '项目展示', kinds: ['project-highlights', 'spotlight', 'dual-showcase', 'case-study', 'property-gallery', 'comparison', 'location-schematic', 'stacking-plan', 'mep-esg', 'monograph-spread'] },
  { name: '财务与自由', kinds: ['cost-model', 'fee-structure', 'freeform', 'cost-waterfall', 'renewal-relocation'] },
] satisfies { name: string; kinds: SlideKind[] }[];

const layoutNames: Record<PitchSlide['variant'], string> = {
  'colliers-editorial': '高力画册封面', 'colliers-midnight': '高力深蓝权威', 'colliers-horizon': '高力通幅视界',
  'colliers-agenda': '高力图文目录', 'clean-index': '极简纯排目录',
  'colliers-light': '高力留白章节',
  'colliers-signature': '高力品牌封底', 'colliers-advisory': '高力商务封底',
  'three-columns': '三情景并列', 'decision-table': '维度对照矩阵',
  'editorial-case': '画册单案例', 'track-record': '多案例履历墙',
  'milestone-fees': '分阶段节点报价', 'incentive-tiers': '节费阶梯激励',
  'swimlane-gantt': '多条线并行甘特', 'phased-workstreams': '分阶段协同矩阵',
  'pulse-submarkets': '核心指标与商圈快照', 'trend-implications': '趋势洞察与策略',
  'hero-pillars': '画册主图与核心亮点', 'spec-cards': '四维价值与规格总览',
  'advisory-grid': '顾问团队名录', 'governance-split': '团队架构与分工',
  'brief-alignment': '需求理解与破局路径', 'colliers-difference': '高力平台与差异化优势',
  'atelier-editorial': '画册暖奢封面',
  'board-brief': '一页决策', 'decision-split': '侧重行动',
  'side-by-side': '画册并置', 'building-compare': '楼宇对标', 'editorial-feature': '首选在前',
  bridge: '租金变动桥接', quadrants: '四象限', transit: '轨道交通示意', vertical: '竖向叠楼',
  'method-team': '方法与顾问', contact: '联系封底',
  'cash-columns': '现金流纵柱', 'cash-bars': '现金流横条',
  specification: '规格对照', 'specification-focus': '首选在前',
  'detail-pair': '建筑双拼', 'detail-pair-tall': '高幅细节双拼',
  'editorial-split': '杂志分屏', 'full-bleed-hero': '全幅封面', 'architectural-frame': '建筑画框', 'minimal-center': '居中封面',
  'structured-grid': '要点网格', 'anchor-split': '左侧主张', 'numbered-cards': '编号卡片', 'numbered-brief': '编号清单',
  'dual-split': '图表与洞察', 'kpi-band-chart': '指标与趋势', 'wide-chart': '全宽图表',
  'photo-left': '左图右文', 'banner-trio': '全景横幅', 'data-only': '核心参数', 'photo-top': '上图下文',
  'cards-2-3': '楼宇卡片', 'matrix-table': '对照表', 'score-cards': '评分卡片', 'matrix-transposed': '横纵互换对照表',
  'summary-breakdown': '费用构成', 'executive-ledger': '成本摘要', 'assumption-ledger': '楼宇条款',
  'horizontal-milestones': '横向纪要', 'milestone-track': '里程碑轨道', 'phased-roadmap': '阶段卡片',
  'two-column-story': '双栏图文', 'gallery-strip': '横向画廊', 'dark-quote-split': '金句分屏',
  'photo-notes': '照片笔记', 'dark-quote-wide': '宽幅金句', 'open-story': '分段阐述',
  'dark-split': '深色章节', 'oversized-numeral': '大号章码',
  'hero-four-up': '并列指标', 'featured-metric': '突出主指标',
  'three-up-cards': '并列楼宇', 'featured-plus-two': '突出首选',
  'three-pillar-verdict': '三项权衡', 'weighted-bars': '加权评分',
};
const bidLayoutEnglish: Partial<Record<PitchSlide['variant'], string>> = {
  'colliers-editorial': 'Colliers Editorial', 'colliers-midnight': 'Colliers Midnight', 'colliers-horizon': 'Colliers Horizon',
  'colliers-agenda': 'Colliers Agenda', 'clean-index': 'Clean Index',
  'colliers-light': 'Colliers Light',
  'colliers-signature': 'Colliers Signature', 'colliers-advisory': 'Colliers Advisory',
  'three-columns': 'Three Scenarios', 'decision-table': 'Criteria Matrix',
  'editorial-case': 'Case Study Spread', 'track-record': 'Track Record',
  'milestone-fees': 'Milestone Fees', 'incentive-tiers': 'Incentive Tiers',
  'swimlane-gantt': 'Workstream Gantt', 'phased-workstreams': 'Phased Matrix',
  'pulse-submarkets': 'Market Pulse & Submarkets', 'trend-implications': 'Trends & Implications',
  'hero-pillars': 'Hero & Value Pillars', 'spec-cards': 'Highlights & Specs',
  'advisory-grid': 'Advisory Team Grid', 'governance-split': 'SPOC & Specialist Split',
  'brief-alignment': 'Brief Alignment', 'colliers-difference': 'The Colliers Difference',
  'cash-columns': 'Cash flow columns', 'cash-bars': 'Cash flow bars',
  specification: 'Specification matrix', 'specification-focus': 'Preferred building first',
  'detail-pair': 'Architecture spread', 'detail-pair-tall': 'Tall detail photographs',
};

type DecisionSlide = Extract<PitchSlide, { kind: 'decision-matrix' }>;
const decisionPillars = () => ['核心优势', '潜在风险', '谈判重点'].map(heading => ({ heading, body: '填写判断依据' }));
const decisionScores = () => ({
  dimensions: [{ label: '空间适配', weight: 60 }, { label: '租赁成本', weight: 40 }],
  options: ['方案一', '方案二'].map(name => ({ name, scores: [0, 0] })),
});
type CostSlide = Extract<PitchSlide, { kind: 'cost-model' }>;
type ExportFormat = 'pptx' | 'pdf';

function slideSummary(slide: PitchSlide) {
  if (slide.subtitle?.trim()) return slide.subtitle;
  if (isCommercialKind(slide.kind) || isBidKind(slide.kind) || isColliersBidKind(slide.kind)) return slideNames[slide.kind];
  switch (slide.kind) {
    case 'cover': return slide.recommendation;
    case 'agenda': return `${slide.items.length} 个章节`;
    case 'executive-summary': return slide.verdict;
    case 'dual-showcase': return slide.properties.map(({ name }) => name).join(' · ');
    case 'key-points': return slide.points[0].heading;
    case 'chart-insight': return slide.chart.unit;
    case 'spotlight': return slide.buildingName;
    case 'comparison': return slide.options.map(({ name }) => name).join(' · ');
    case 'cost-model': return `${slide.candidates.length} 个方案 · ${slide.assumptions.termMonths} 个月`;
    case 'timeline': return `${slide.milestones.length} 个关键节点`;
    case 'freeform': return slide.sections[0].heading;
    case 'chapter-divider': return slide.verdict;
    case 'kpi-showcase': return slide.conclusion;
    case 'property-gallery': return slide.properties.map(({ name }) => name).join(' · ');
    case 'decision-matrix': return slide.conclusion;
  }
}

function createSlide(kind: SlideKind, id: string, examples: PitchSlide[], language?: PitchLanguage): PitchSlide {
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
        name, recommended: i === 0, image: samplePhotos[i], facts: [{ label: '商圈', value: '—' }, { label: '面积', value: '—' }],
      })),
    };
    case 'decision-matrix': return {
      ...base, kind, variant: 'three-pillar-verdict', conclusion: '填写优先推进的方向',
      pillars: decisionPillars(), matrix: decisionScores(),
    };
  }
}

const assumptionFields: { key: keyof LeaseCostAssumptions; label: string; positive?: boolean; max?: number }[] = [
  { key: 'areaSqm', label: '面积 ㎡', positive: true },
  { key: 'termMonths', label: '租期 月', positive: true, max: MAX_LEASE_TERM_MONTHS },
  { key: 'fitOutPerSqm', label: '默认装修 元/㎡' },
  { key: 'depositMonths', label: '押金 月' },
];

type CandidateRate = Exclude<keyof LeaseCostCandidate, 'buildingName' | 'submarket' | 'fitOutPerSqm'>;
const candidateFields: { key: CandidateRate; label: string; min?: number }[] = [
  { key: 'quoteRentPerSqmDay', label: '租金 元/㎡/天' },
  { key: 'managementFeePerSqmMonth', label: '物业 元/㎡/月' },
  { key: 'rentFreeMonths', label: '免租 月' },
  { key: 'annualEscalationPct', label: '递增 %/年', min: -100 },
];

function NumberField({ label, name, value, min = 0, positive, max, placeholder, onChange }: {
  label: string;
  name?: string;
  value?: number;
  min?: number;
  positive?: boolean;
  max?: number;
  placeholder?: string;
  onChange: (value: number | undefined) => void;
}) {
  const [draft, setDraft] = useState(() => ({ value, text: String(value ?? '') }));
  if (draft.value !== value) setDraft({ value, text: String(value ?? '') });
  return <label className={styles.numberField}>
    <span>{label}</span>
    <input type="number" inputMode={min < 0 ? undefined : 'decimal'}
      aria-label={name ?? label} value={draft.text} min={min} max={max} step="any" placeholder={placeholder}
      onChange={event => {
        const input = event.currentTarget;
        if (!input.value && !input.validity.badInput && placeholder) {
          setDraft({ value: undefined, text: '' });
          onChange(undefined);
          return;
        }
        const next = input.valueAsNumber;
        const valid = Number.isFinite(next) && input.validity.valid && (!positive || next > 0);
        setDraft({ value: valid ? next : value, text: input.value });
        if (valid) onChange(next);
      }}
      onBlur={() => setDraft({ value, text: String(value ?? '') })}
    />
  </label>;
}

function CostParameters({ slide, onChange }: { slide: CostSlide; onChange: (slide: CostSlide) => void }) {
  function editCandidate(index: number, patch: Partial<LeaseCostCandidate>) {
    onChange({ ...slide, candidates: slide.candidates.map((candidate, i) => i === index ? { ...candidate, ...patch } : candidate) });
  }

  return <div className={styles.costControls}>
    <div className={styles.parameters} role="group" aria-label="成本测算参数">
      {assumptionFields.map(({ key, label, positive, max }) => (
        <NumberField key={key} label={label} positive={positive} max={max} value={slide.assumptions[key]}
          onChange={value => {
            if (value !== undefined) onChange({ ...slide, assumptions: { ...slide.assumptions, [key]: value } });
          }} />
      ))}
      {slide.budget !== undefined && <NumberField label="全期预算 元" value={slide.budget}
        onChange={budget => onChange({ ...slide, budget })} />}
    </div>
    <details className={styles.candidateEditor} data-pitch-layer>
      <summary className={styles.textButton}>调整楼宇条款<ChevronDown size={15} aria-hidden="true" /></summary>
      <div className={styles.candidateFields}>
        {slide.candidates.map((candidate, index) => <fieldset key={index}>
          <legend>{candidate.buildingName || `方案 ${index + 1}`}</legend>
          <label className={styles.numberField}>
            <span>楼宇名称</span>
            <input aria-label={`测算楼宇 ${index + 1} 名称`} defaultValue={candidate.buildingName}
              onChange={event => {
                if (event.target.value.trim()) editCandidate(index, { buildingName: event.target.value });
              }}
              onBlur={event => { event.currentTarget.value = candidate.buildingName; }} />
          </label>
          {candidateFields.map(({ key, label, min }) => <NumberField key={key} label={label}
            name={`${candidate.buildingName} ${label}`} min={min} value={candidate[key]}
            onChange={value => {
              if (value !== undefined) editCandidate(index, { [key]: value });
            }} />)}
          <NumberField label="装修 元/㎡" name={`${candidate.buildingName} 装修 元/㎡`}
            value={candidate.fitOutPerSqm} placeholder={String(slide.assumptions.fitOutPerSqm)}
            onChange={fitOutPerSqm => editCandidate(index, { fitOutPerSqm })} />
        </fieldset>)}
      </div>
    </details>
  </div>;
}

function ToolbarMenu({ label, children }: {
  label: ReactNode;
  children: ReactNode;
}) {
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) {
        menu.current.open = false;
      }
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  function close() {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector('summary')?.focus();
  }

  return <details ref={menu} name="pitch-studio-toolbar" className={styles.toolbarMenu} data-pitch-layer>
    <summary className={styles.button}>{label}</summary>
    <div className={styles.toolbarOptions} onClick={event => {
      if (event.target instanceof Element && event.target.closest('button')) close();
    }}>{children}</div>
  </details>;
}

function ThemeMenu({ themeId, onChange }: { themeId: PitchThemeId; onChange: (id: PitchThemeId) => void }) {
  return <ToolbarMenu label={<>
    <span className={styles.swatch} style={{ background: pitchThemes[themeId].accent }} aria-hidden="true" />
    {themeNames[themeId]}<ChevronDown size={14} aria-hidden="true" />
  </>}><div role="group" aria-label="方案配色">
    {pitchThemeIds.map(id => {
      const { accent, darkSurface, darkAccent } = pitchThemes[id];
      return <button type="button" key={id} aria-pressed={themeId === id} onClick={() => onChange(id)}>
        <span className={styles.swatches} aria-hidden="true">
          {[darkSurface, accent, darkAccent].map(color => <span key={color} className={styles.swatch} style={{ background: color }} />)}
        </span>
        {themeNames[id]}
        {themeId === id && <Check size={16} aria-hidden="true" />}
      </button>;
    })}
  </div></ToolbarMenu>;
}

function variantSlide(slide: PitchSlide, variant: PitchSlide['variant']): PitchSlide {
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

function LayoutMenu({ slide, themeId, language, onChange }: { slide: PitchSlide; themeId: PitchThemeId; language?: PitchLanguage; onChange: (slide: PitchSlide) => void }) {
  const variants: readonly PitchSlide['variant'][] = pitchVariants[slide.kind];
  return <ToolbarMenu label={<><LayoutTemplate size={17} aria-hidden="true" />换一种排法</>}>
    <div role="group" aria-label="页面排法" className={styles.layoutOptions}>
      {variants.map(variant => <button type="button" key={variant} aria-pressed={slide.variant === variant}
        onClick={() => { if (variant !== slide.variant) onChange(variantSlide(slide, variant)); }}>
        <LayoutThumbnail slide={variantSlide(slide, variant)} themeId={themeId} language={language} />
        {pitchCopy(language, layoutNames[variant], bidLayoutEnglish[variant] ?? layoutNames[variant])}{slide.variant === variant && <Check size={16} aria-hidden="true" />}
      </button>)}
    </div>
  </ToolbarMenu>;
}

function TemplateGallery({ themeId, language, business, onInsert, team, onOpen, onDelete, pending }: {
  themeId: PitchThemeId; language?: PitchLanguage; business: boolean; onInsert: (slide: PitchSlide, fromCatalog?: boolean) => void;
  team: TeamSlide[]; onOpen: () => void; onDelete: (id: string) => void; pending: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const examples = useMemo(() => business ? [] : createSampleSiteSelectionDeck().slides, [business]);
  const showcase = useMemo(() => examples.filter(slide => slide.kind === 'dual-showcase' || slide.kind === 'credentials-team')
    .flatMap(slide => {
      const clean = reusablePitchSlide(slide);
      return clean ? [{ id: slide.id, slide: clean, canDelete: false }] : [];
    }).slice(0, 2), [examples]);
  const tiles = useMemo(() => slideGroups.map(group => ({
    name: business && group.name === '财务与自由' ? '自由内容' : group.name,
    slides: business ? group.kinds.filter(isBusinessSlideKind).map(kind => createBusinessSlide(kind, kind, themeId, language))
      : group.kinds.map(kind => createSlide(kind, kind, examples, language)),
  })).filter(group => group.slides.length), [business, examples, language, themeId]);
  const eligible = team.filter(({ slide }) => canInsertTeamSlide(slide, business));
  const saved = eligible.length ? eligible : showcase;
  useEffect(() => { if (open) closeButton.current?.focus(); }, [open]);

  function dismiss() {
    const panel = dialog.current;
    if (panel?.open) {
      if (typeof panel.close === 'function') panel.close();
      else panel.open = false;
    }
    setOpen(false);
    trigger.current?.focus();
  }

  return <div className={styles.addPage}>
    <button ref={trigger} type="button" className={styles.button} aria-haspopup="dialog" onClick={() => {
      const panel = dialog.current;
      if (!panel || panel.open) return;
      if (typeof panel.showModal === 'function') panel.showModal();
      else panel.open = true;
      setOpen(true);
      onOpen();
    }}><Plus size={18} aria-hidden="true" />加一页</button>
    <dialog ref={dialog} className={styles.templateDialog} aria-labelledby={labelId}
      onCancel={event => { event.preventDefault(); dismiss(); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); dismiss(); } }}
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
      {open && <div className={styles.templatePanel}>
        <div className={styles.templateHeading}>
          <h2 id={labelId}>选择页面模板</h2>
          <button ref={closeButton} type="button" className={styles.button} aria-label="关闭模板画廊" onClick={dismiss}><X size={18} aria-hidden="true" /></button>
        </div>
        <div className={styles.templateGroups}>{(!business || saved.length > 0) && <section className={styles.templateGroup}>
          <h3>团队收藏</h3>
          <div className={styles.templateGrid}>
            {saved.map(({ id, slide, canDelete }) => <div key={id} className={styles.teamTile}>
              <button type="button" className={styles.templateTile} aria-label={slide.title}
                onClick={() => { onInsert({ ...slide, id: crypto.randomUUID() }); dismiss(); }}>
                <SlideFrame page={presentationFromDeck({ title: slide.title, themeId, language, slides: [slide] }).slides[0]} thumbnail />
                <span>{slide.title}</span>
              </button>
              {canDelete && <button type="button" className={styles.teamDelete} aria-label={`删除收藏 ${slide.title}`}
                title="删除收藏" disabled={pending} onClick={() => onDelete(id)}><Trash2 size={16} aria-hidden="true" /></button>}
            </div>)}
          </div>
        </section>}{tiles.map(group => <section key={group.name} className={styles.templateGroup}>
          <h3>{group.name}</h3>
          <div className={styles.templateGrid}>
            {group.slides.map(slide => <button key={slide.kind} type="button" className={styles.templateTile}
              onClick={() => {
                const id = crypto.randomUUID();
                onInsert(slide.kind === 'location-schematic' ? createCommercialTemplate(slide.kind, id, slide.title) : { ...slide, id }, true);
                dismiss();
              }}>
              <LayoutThumbnail slide={slide} themeId={themeId} language={language} />
              <span>{isBidKind(slide.kind) ? pitchCopy(language, bidPageNames[slide.kind][0], bidPageNames[slide.kind][1]) : slide.title}</span>
            </button>)}
          </div>
        </section>)}</div>
      </div>}
    </dialog>
  </div>;
}

function filenameFrom(disposition: string | null, format: ExportFormat) {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { /* Use the fallback filename. */ }
  }
  return `客户提案.${format}`;
}

const MAX_HISTORY = 40;
type RefineTurn = PersistedRefineTurn & { refinedDeck?: PitchDeck };
type PendingRefine = Pick<RefinePitchResult, 'deck' | 'focusSlideId'> & {
  sourceSlideId: string; revision: number; input: string; turn: RefineTurn; gapId?: string; previewPageIds?: string[];
};

function countAffectedPages(before: PitchDeck, after: PitchDeck) {
  const pages = new Map(before.slides.map(page => [page.id, JSON.stringify(page)]));
  let count = 0;
  for (const page of after.slides) {
    if (pages.get(page.id) !== JSON.stringify(page)) count++;
    pages.delete(page.id);
  }
  return count + pages.size;
}

const serializedRefinePage = (slide: PitchSlide) => JSON.stringify(pitchSlideSchema.safeParse(slide).data ?? slide);

function changedRefinePages(before: PitchDeck, after: PitchDeck) {
  const originals = new Map(before.slides.map(page => [page.id, serializedRefinePage(page)]));
  return after.slides.filter(page => originals.get(page.id) !== serializedRefinePage(page)).map(page => page.id);
}

function RefinePagePreview({ deck, ids, focusSlideId }: { deck: PitchDeck; ids: string[]; focusSlideId?: string }) {
  const [selected, setSelected] = useState(ids.find(id => id === focusSlideId) ?? ids[0]);
  const pages = deck.slides.flatMap((slide, index) => ids.includes(slide.id) ? [{ index, slide }] : []);
  const active = pages.find(({ slide }) => slide.id === selected) ?? pages[0];
  if (!active) return null;
  return <details className={styles.refinePagePreview}>
    <summary>{pages.length === 1 ? `预览第 ${active.index + 1} 页` : `预览 ${pages.length} 张改动页`}</summary>
    {pages.length > 1 && <div className={styles.refinePreviewPages} role="group" aria-label="切换改动页">
      {pages.map(({ slide, index }) => <button key={slide.id} type="button" className={styles.button}
        aria-pressed={active.slide.id === slide.id} onClick={() => setSelected(slide.id)}>
        第 {index + 1} 页 · {plainPitchText(slide.title)}
      </button>)}
    </div>}
    <SlideFrame page={presentationPageFromSlide(deck, active.index)} />
  </details>;
}

function pageChanges(before: PitchDeck, after: PitchDeck) {
  const positions = new Map(before.slides.map((page, index) => [page.id, { index, page }]));
  const current = new Set(after.slides.map(page => page.id));
  if (before.slides.length === after.slides.length && after.slides.every((page, index) => before.slides[index].id === page.id)) return [];
  const edits = after.slides.flatMap((page, index) => {
    const old = positions.get(page.id);
    const caption = `第 ${index + 1} 页「${page.title}」`;
    if (!old) return [{ id: page.id, text: `新增${caption}` }];
    if (serializedRefinePage(old.page) !== serializedRefinePage(page)) return [{ id: page.id, text: `调整${caption}` }];
    return old.index !== index ? [{ id: page.id, text: `原第 ${old.index + 1} 页移至第 ${index + 1} 页「${page.title}」` }] : [];
  });
  return edits.concat(before.slides.flatMap((page, index) => current.has(page.id) ? []
    : [{ id: page.id, text: `移除原第 ${index + 1} 页「${page.title}」` }]));
}

const quickRefinePrompts = [
  ['精简文字', '精简文字'],
  ['收紧语气', '语气更克制'],
  ['加配套页', '加一页讲周边配套'],
] as const;

function VisualAuditMenu({ issues, onJump, onAutoFix }: {
  issues: VisualAuditIssue[];
  onJump: (slideId: string) => void;
  onAutoFix: () => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) {
        menu.current.open = false;
      }
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  if (!issues.length) return null;
  const fixableCount = issues.filter(i => i.autoFixable).length;
  return <details ref={menu} name="pitch-studio-toolbar" className={styles.toolbarMenu} data-pitch-layer>
    <summary className={`${styles.button} ${styles.auditPill}`}>
      <Wand2 size={15} aria-hidden="true" />{issues.length} 处排版可优化
    </summary>
    <div className={styles.auditPopover}>
      <div className={styles.auditHeader}>
        <strong>排版体检</strong>
        {fixableCount > 0 && <button type="button" className={`${styles.button} ${styles.primary} ${styles.compactBtn}`}
          onClick={() => { onAutoFix(); if (menu.current) menu.current.open = false; }}>一键优化</button>}
      </div>
      <ul className={styles.auditList}>
        {issues.map(item => <li key={item.id}>
          <button type="button" onClick={() => { onJump(item.slideId); if (menu.current) menu.current.open = false; }}>
            <span>{item.message}</span>
            <small>{item.suggestion}</small>
          </button>
        </li>)}
      </ul>
    </div>
  </details>;
}

function BuildingSyncMenu({ candidates, busy, onSync }: {
  candidates: OutlineBuildingCandidate[];
  busy: boolean;
  onSync: (buildingIds: string[]) => Promise<void>;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [draft, setDraft] = useState<OutlineBuildingCandidate[]>(candidates);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<OutlineBuildingCandidate[]>([]);
  const [status, setStatus] = useState('');

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) {
        menu.current.open = false;
      }
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus('正在查找…');
      try {
        const result = await pitchRequest<{ buildings: OutlineBuildingCandidate[] }>(
          'buildings?q=' + encodeURIComponent(query.trim()), undefined, controller.signal,
        );
        if (!controller.signal.aborted) {
          setRows(result.buildings);
          setStatus(result.buildings.length ? '' : '没有找到可加入的楼宇。');
        }
      } catch (err) {
        if (!controller.signal.aborted) setStatus(err instanceof Error ? err.message : '查找失败。');
      }
    }, 240);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  const changed = draft.length !== candidates.length || draft.some((item, i) => item.id !== candidates[i]?.id);

  async function applySync() {
    if (!draft.length || busy) return;
    await onSync(draft.map(item => item.id));
    if (menu.current) menu.current.open = false;
  }

  return <details ref={menu} name="pitch-studio-toolbar" className={styles.toolbarMenu} data-pitch-layer>
    <summary className={styles.button}>
      <Building2 size={16} aria-hidden="true" />候选楼宇 ({candidates.length})<ChevronDown size={14} aria-hidden="true" />
    </summary>
    <div className={styles.buildingPopover}>
      <div className={styles.auditHeader}>
        <strong>更换或增删楼宇</strong>
        <button type="button" className={`${styles.button} ${styles.primary} ${styles.compactBtn}`}
          disabled={!changed || !draft.length || busy} onClick={() => void applySync()}>
          {busy ? '同步中…' : '同步方案'}
        </button>
      </div>
      <ul className={styles.buildingDraftList}>
        {draft.map(row => <li key={row.id}>
          <div><strong>{row.name}</strong><small>{row.submarket}</small></div>
          <button type="button" aria-label={`移除候选 ${row.name}`} disabled={draft.length <= 1 || busy}
            onClick={() => setDraft(list => list.filter(item => item.id !== row.id))}><X size={15} /></button>
        </li>)}
      </ul>
      <label className={styles.buildingSearchLabel}>
        <span>添加楼宇</span>
        <input type="search" value={query} maxLength={100} placeholder="搜楼名或商圈"
          onChange={event => { setQuery(event.target.value); setRows([]); setStatus(''); }} />
      </label>
      {status && <p role="status" className={styles.buildingSearchStatus}>{status}</p>}
      {rows.length > 0 && <ul className={styles.buildingSearchResults} aria-label="工作台楼宇搜索结果">
        {rows.slice(0, 6).map(row => {
          const added = draft.some(item => item.id === row.id);
          return <li key={row.id}>
            <span>{row.name}<small>{row.submarket}</small></span>
            <button type="button" disabled={added || draft.length >= MAX_PITCH_CANDIDATES}
              onClick={() => setDraft(list => [...list, row])}>{added ? '已加入' : '加入'}</button>
          </li>;
        })}
      </ul>}
    </div>
  </details>;
}

export function PitchGenerationPreview({ outline, pages, navigation, onCancel, onSelect }: {
  outline: PitchGenerationOutline;
  pages: ReadonlyMap<string, PitchSlideReady>;
  navigation: ReactNode;
  onCancel: () => void;
  onSelect?: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string>();
  const [directoryOpen, setDirectoryOpen] = useState(true);
  const directoryId = useId();
  const consumed = new Set([...pages.values()].flatMap(page => page.slide.sourcePageIds?.filter(id => id !== page.slideId) ?? []));
  const entries = [...outline.slides.filter(({ id }) => !consumed.has(id) || pages.has(id)),
    ...[...pages.values()].filter(page => !outline.slides.some(({ id }) => id === page.slideId))
      .map(page => ({ id: page.slideId, title: page.slide.title }))];
  const outlineIndex = new Map(outline.slides.map(({ id }, index) => [id, index]));
  const indexOf = (id: string) => pages.get(id)?.index ?? outlineIndex.get(id) ?? 0;
  entries.sort((a, b) => indexOf(a.id) - indexOf(b.id) || Number(pages.has(b.id)) - Number(pages.has(a.id)));
  const active = entries.find(({ id }) => id === selected)?.id ?? entries.find(({ id }) => pages.has(id))?.id ?? entries[0]?.id;
  const current = active && pages.get(active);
  const total = Math.max(entries.length, ...[...pages.values()].map(page => page.total));
  const theme = pitchThemes[outline.themeId];
  const colors = {
    '--work-bg': theme.canvas, '--work-surface': theme.surface, '--work-ink': theme.ink,
    '--work-muted': theme.secondary, '--work-line': theme.line, '--brand': theme.accent, '--selected': theme.highlightSoft,
  } as CSSProperties;
  return <main className={styles.studio} style={colors} data-editorial="true">
    <div className={styles.workspace} data-draft>
      <div className={styles.workspaceTools}>
        {navigation}
        <header className={`${styles.toolbar} ${styles.streamingHeader}`}>
          <div>
            <h1>{plainPitchText(outline.title)}</h1>
            <p role="status">已生成 {pages.size}/{total} 页</p>
          </div>
          <button type="button" className={styles.button} onClick={onCancel}>取消生成</button>
        </header>
      </div>
      <div className={styles.editor}>
        <aside className={styles.sidebar}>
          <div className={styles.directoryHeading}>
            <h2>方案目录</h2>
            <button type="button" className={`${styles.button} ${styles.directoryToggle}`} aria-expanded={directoryOpen}
              aria-controls={directoryId} onClick={() => setDirectoryOpen(open => !open)}>
              方案目录 <ChevronDown size={15} aria-hidden="true" />
            </button>
          </div>
          <nav id={directoryId} className={styles.directory} data-open={directoryOpen} aria-label="生成进度">
            <ol>{entries.map(({ id, title }) => {
              const ready = pages.get(id);
              return <li key={id} data-active={id === active} data-ready={Boolean(ready)}>
                <button type="button" className={styles.pageLink} aria-current={id === active ? 'page' : undefined}
                  onClick={() => { setSelected(id); setDirectoryOpen(false); onSelect?.(id); }}>
                  <span className={styles.pageIndex}>{indexOf(id) + 1}</span>
                  <span className={styles.pageDescription}>
                    <strong>{plainPitchText(ready?.slide.title ?? title)}</strong>
                    <span>{ready ? ready.fallback ? '可重试' : '已生成' : '生成中'}</span>
                  </span>
                </button>
              </li>;
            })}</ol>
          </nav>
        </aside>
        <section className={`${styles.stage} ${styles.streamingStage}`} aria-label="页面预览">
          {current ? <SlideFrame page={presentationPageFromSlide({ ...outline, slides: [current.slide] }, current.index, current.slide)} />
            : <p>正在撰写此页</p>}
        </section>
      </div>
    </div>
  </main>;
}

export function PitchStudioV2Preview({
  initialDeck, navigation, downloadPlan, targetPageCount, onOpenBrief, candidates, onSyncBuildings, onRefine, loadBuildingPhotos, onDeckChange, intakeNotices, approvedProjectHref, teamAccount, teamProjectSource,
  initialRefineHistory, onRefineHistoryChange, useModelRefinement, initialActiveSlideId, onActiveSlideChange, workspaceVisible = true,
}: {
  initialDeck: PitchDeck;
  navigation?: ReactNode;
  initialActiveSlideId?: string;
  onActiveSlideChange?: (id: string) => void;
  workspaceVisible?: boolean;
  onDeckChange?: (deck: PitchDeck) => void;
  initialRefineHistory?: PersistedRefineTurn[];
  onRefineHistoryChange?: (turns: PersistedRefineTurn[]) => void;
  intakeNotices?: PitchInterviewProgress['notices'];
  approvedProjectHref?: string;
  teamAccount?: string;
  teamProjectSource?: true;
  downloadPlan?: PitchOutlinePlan | null;
  targetPageCount?: number;
  onOpenBrief?: () => void;
  candidates?: OutlineBuildingCandidate[];
  onSyncBuildings?: (deck: PitchDeck, buildingIds: string[], signal: AbortSignal) => Promise<{ deck: PitchDeck; summary: string }>;
  useModelRefinement?: boolean;
  onRefine?: (input: RefinePitchRequest, signal: AbortSignal) => Promise<RefinePitchResult>;
  loadBuildingPhotos?: (buildingIds: string[], signal: AbortSignal) => Promise<AuthorizedBuildingPhoto[]>;
}) {
  const lifetime = usePitchRequestLifetime();
  const [{ deck, past, future, revision, turns }, setHistory] = useState(() => {
    const privateNotes = initialDeck.slides.flatMap(slide => slide.speakerNotes?.trim() || []);
    return {
      deck: initialDeck.scenario || !downloadPlan?.scenario ? initialDeck : { ...initialDeck, scenario: downloadPlan.scenario },
      past: [] as PitchDeck[], future: [] as PitchDeck[], revision: 0,
      turns: (initialRefineHistory ?? []).slice(-MAX_SAVED_REFINE_TURNS)
        .map<RefineTurn>(turn => sanitizeRefineTurn(turn, privateNotes)),
    };
  });
  const business = isBusinessPitchDeck(deck);
  useEffect(() => { onDeckChange?.(deck); }, [deck, onDeckChange]);
  useEffect(() => {
    onRefineHistoryChange?.(turns.map(({ instruction, summary, scope, slideId, affectedPages, undone }) => ({
      instruction, summary, scope, slideId, affectedPages, undone,
    })));
  }, [onRefineHistoryChange, turns]);
  const [activePage, setActivePage] = useState(() => {
    const index = Math.max(0, initialDeck.slides.findIndex(slide => slide.id === initialActiveSlideId));
    return { id: initialDeck.slides[index].id, index };
  });
  const [presenting, setPresenting] = useState(false);
  const presentationButton = useRef<HTMLButtonElement>(null);
  const returningFromPresentation = useRef(false);
  const [busy, setBusy] = useState<ExportFormat | 'sync' | 'refine' | 'retry' | null>(null);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const retryRequest = useRef<AbortController | null>(null);
  const currentDeck = useRef(deck);
  useEffect(() => { currentDeck.current = deck; }, [deck]);
  const [refineScope, setRefineScope] = useState<'slide' | 'deck'>(() =>
    initialDeck.slides.length <= 3 && (targetPageCount ?? downloadPlan?.pageCount ?? 0) > initialDeck.slides.length ? 'deck' : 'slide');
  const [refineInput, setRefineInput] = useState('');
  const refineField = useRef<HTMLInputElement>(null);
  const refineRequest = useRef<AbortController | null>(null);
  const [gapTarget, setGapTarget] = useState<PitchGap>();
  const [gapDrafts, setGapDrafts] = useState(() => new Map<string, string>());
  const [refinePreview, setPendingRefine] = useState<PendingRefine | null>(null);
  const [refineFeedback, setRefineFeedback] = useState<{ text: string; error?: boolean }>();
  const [showRefineHistory, setShowRefineHistory] = useState(false);
  const refineHistoryId = useId();
  const [checkSource, setCheckSource] = useState<'refine' | 'share'>();
  const team = useTeamSlides(teamAccount);
  const critic = useMemo(() => checkSource ? checkPitchBeforeSend(deck) : [], [checkSource, deck]);
  const gaps = useMemo(() => collectPitchGaps(deck), [deck]);
  const [buildingPhotos, setBuildingPhotos] = useState<AuthorizedBuildingPhoto[]>([]);
  const [showOverview, setShowOverview] = useState(false);
  const overviewButton = useRef<HTMLButtonElement>(null);
  const [showDirectory, setShowDirectory] = useState(false);
  const directoryButton = useRef<HTMLButtonElement>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'after' }>();
  const [draggedId, setDraggedId] = useState<string>();
  const dragging = useRef<string | undefined>(undefined);
  const studio = useRef<HTMLElement>(null);
  const found = deck.slides.findIndex(({ id }) => id === activePage.id);
  const activeIndex = found >= 0 ? found : Math.max(0, Math.min(activePage.index - 1, deck.slides.length - 1));
  const active = deck.slides[activeIndex];
  useEffect(() => { onActiveSlideChange?.(active.id); }, [active.id, onActiveSlideChange]);
  const pendingRefine = refinePreview?.sourceSlideId === active.id ? refinePreview : null;
  const structuralPreview = pendingRefine && pageChanges(deck, pendingRefine.deck);

  const staleRefine = pendingRefine !== null && pendingRefine.revision !== revision;
  if (active.id !== activePage.id || activeIndex !== activePage.index) {
    setActivePage({ id: active.id, index: activeIndex });
  }
  const selectedPage = useRef<HTMLButtonElement>(null);
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(() => new Set());
  const imageSources = useMemo(() => JSON.stringify([...new Map(
    [...deck.slides.flatMap(pitchSlideImages), deck.clientLogo].flatMap(image => image && isPlausiblePitchImage(image.src)
      && (/^data:/i.test(image.src) || /\.(?:png|jpe?g|webp|avif)$/i.test(image.src))
      ? [[pitchImageProbeKey(image), { src: pitchBrowserImageSource(image.src), fallback: pitchMediaFallback(image) }] as const] : []),
  )]), [deck.slides, deck.clientLogo]);
  useEffect(() => {
    const images = (JSON.parse(imageSources) as [string, { src: string; fallback?: string }][]).map(([key, { src, fallback }]) => {
      const image = new Image();
      let retried = false;
      image.onload = () => setFailedImages(current => {
        if (!current.has(key)) return current;
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      image.onerror = () => {
        if (fallback && !retried) {
          retried = true;
          image.src = fallback;
          return;
        }
        setFailedImages(current => current.has(key) ? current : new Set([...current, key]));
      };
      image.src = src;
      return image;
    });
    return () => images.forEach(image => { image.onload = image.onerror = null; });
  }, [imageSources]);
  const auditIssues = useMemo(() => auditPitchDeck(deck, failedImages), [deck, failedImages]);
  const [showFormatPreview, setShowFormatPreview] = useState(false);
  const formatPreview = useMemo(() => showFormatPreview ? presentationPageFromSlide(deck, activeIndex) : undefined,
    [showFormatPreview, activeIndex, deck]);
  const staticDeck = useMemo(() => presenting || showOverview ? presentationFromDeck(deck) : undefined, [deck, presenting, showOverview]);
  const splitDeck = useMemo(() => splitPitchDeckPage(deck, active.id), [active.id, deck]);
  const activeGap = refineScope === 'slide' && gapTarget?.slideId === active.id
    ? gaps.find(gap => !gap.blocked && gap.id === gapTarget.id && gap.label === gapTarget.label && gap.value === gapTarget.value)
    : undefined;
  const currentRefineInput = activeGap ? gapDrafts.get(activeGap.id) ?? activeGap.instruction : refineInput;
  const isGapPrefill = activeGap && currentRefineInput.trim() === activeGap.instruction.trim();
  const latestTurn = turns.at(-1);
  const canUndoRefine = past.length > 0 && latestTurn?.refinedDeck === deck && !latestTurn.undone;

  const stopRefine = useCallback(() => {
    const controller = refineRequest.current;
    if (!controller) return false;
    refineRequest.current = null;
    controller.abort();
    setBusy(null);
    return true;
  }, []);

  useEffect(() => {
    if (!workspaceVisible) stopRefine();
  }, [workspaceVisible, stopRefine]);

  const setActiveId = useCallback((id: string) => {
    if (id === active.id) return;
    stopRefine();
    setPendingRefine(null);
    setGapTarget(undefined);
    setRefineFeedback(undefined);
    setActivePage(page => ({ ...page, id }));
  }, [active.id, stopRefine]);

  const discardRefine = useCallback(() => {
    setPendingRefine(null);
    refineField.current?.focus();
  }, []);

  const cancelRefine = useCallback(() => {
    if (!stopRefine()) return;
    setRefineFeedback({ text: '改稿已取消。' });
    refineField.current?.focus();
  }, [stopRefine]);

  useEffect(() => {
    if (gapTarget) refineField.current?.focus();
  }, [gapTarget]);

  useEffect(() => {
    if (!presenting && returningFromPresentation.current) {
      presentationButton.current?.focus();
      returningFromPresentation.current = false;
    }
  }, [presenting]);

  const commitDeck = useCallback((updater: PitchDeck | ((current: PitchDeck) => PitchDeck), expectedRevision?: number, turn?: RefineTurn) => {
    if (stopRefine()) setRefineFeedback({ text: '稿件已更新，请重新生成预览' });
    setHistory(current => {
      if (expectedRevision !== undefined && current.revision !== expectedRevision) return current;
      const next = typeof updater === 'function' ? updater(current.deck) : updater;
      if (next === current.deck) return current;
      return { ...current, deck: next, past: [...current.past.slice(-(MAX_HISTORY - 1)), current.deck], future: [], revision: current.revision + 1,
        turns: turn ? [...current.turns.slice(-(MAX_SAVED_REFINE_TURNS - 1)), turn] : current.turns };
    });
  }, [stopRefine]);

  const undo = useCallback(() => {
    stopRefine();
    setHistory(current => {
      const prior = current.past.at(-1);
      return prior ? { ...current, deck: prior, past: current.past.slice(0, -1), future: [current.deck, ...current.future.slice(0, MAX_HISTORY - 1)],
        revision: current.revision + 1, turns: current.turns.map(turn => turn.refinedDeck === current.deck ? { ...turn, undone: true } : turn) } : current;
    });
    setPendingRefine(null);
  }, [stopRefine]);

  const redo = useCallback(() => {
    stopRefine();
    setHistory(current => {
      const [next, ...rest] = current.future;
      return next ? { ...current, deck: next, past: [...current.past.slice(-(MAX_HISTORY - 1)), current.deck], future: rest,
        revision: current.revision + 1, turns: current.turns.map(turn => turn.refinedDeck === next ? { ...turn, undone: false } : turn) } : current;
    });
    setPendingRefine(null);
  }, [stopRefine]);

  const duplicate = useCallback((source: PitchSlide) => {
    const copy = { ...structuredClone(source), id: crypto.randomUUID() };
    commitDeck(current => {
      const index = current.slides.findIndex(slide => slide.id === source.id);
      if (index < 0) return current;
      return { ...current, slides: [...current.slides.slice(0, index + 1), copy, ...current.slides.slice(index + 1)] };
    });
    setActiveId(copy.id);
  }, [commitDeck, setActiveId]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const root = studio.current;
      if (!root || root.closest('[hidden]') || event.defaultPrevented || event.isComposing || event.altKey) return;
      const target = event.target instanceof Element ? event.target : undefined;
      if (root.querySelector('dialog[open]')) return;
      const layers = Array.from(root.querySelectorAll<HTMLDetailsElement>('details[data-pitch-layer][open]'));
      const layer = target?.closest<HTMLDetailsElement>('details[data-pitch-layer][open]') ??
        layers.findLast(item => !item.classList.contains(styles.speakerNotes)) ?? layers.at(-1);
      if (event.key === 'Escape') {
        if (showOverview) {
          event.preventDefault();
          setShowOverview(false);
          overviewButton.current?.focus();
        } else if (layer) {
          event.preventDefault();
          layer.open = false;
          layer.querySelector('summary')?.focus();
        } else if (showDirectory) {
          event.preventDefault();
          setShowDirectory(false);
          directoryButton.current?.focus();
        } else if (pendingRefine) discardRefine();
        else if (refineRequest.current) cancelRefine();
        return;
      }
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (target?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')
        && !(target.closest('[data-pitch-undo]') && command && (key === 'z' || key === 'y'))) return;
      if (!event.shiftKey && ((!command && key === 'f') || (command && key === 'enter'))) {
        event.preventDefault();
        setPresenting(true);
      } else if (command && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
      else if (command && key === 'y') { event.preventDefault(); redo(); }
      else if (command && key === 'd' && !event.shiftKey) { event.preventDefault(); duplicate(active); }
      else if (!command && !event.shiftKey && !layer && ['arrowup', 'arrowdown', 'pageup', 'pagedown'].includes(key)) {
        const offset = key.endsWith('up') ? -1 : 1;
        const next = deck.slides[activeIndex + offset];
        if (!next) return;
        event.preventDefault();
        setActiveId(next.id);
        if (target === selectedPage.current) {
          const buttons = root.querySelectorAll<HTMLButtonElement>(`.${styles.pageLink}`);
          buttons[activeIndex + offset]?.focus();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, activeIndex, cancelRefine, deck.slides, discardRefine, duplicate, pendingRefine, redo, setActiveId, showDirectory, showOverview, undo]);

  const candidateIdsKey = (candidates ?? []).map(c => c.id).join(',');
  useEffect(() => {
    if (!loadBuildingPhotos || !candidateIdsKey) return;
    const controller = new AbortController();
    void loadBuildingPhotos(candidateIdsKey.split(','), controller.signal).then(photos => {
      if (!controller.signal.aborted) setBuildingPhotos(photos);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [candidateIdsKey, loadBuildingPhotos]);

  useEffect(() => {
    if (typeof selectedPage.current?.scrollIntoView === 'function') {
      selectedPage.current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [active.id, activeIndex]);

  function updateSlide(next: PitchSlide) {
    commitDeck(current => ({ ...current, slides: current.slides.map(slide => slide.id === next.id ? next : slide) }));
  }

  function move(index: number, by: -1 | 1) {
    const target = index + by;
    if (target < 0 || target >= deck.slides.length) return;
    commitDeck(current => {
      const slides = [...current.slides];
      [slides[index], slides[target]] = [slides[target], slides[index]];
      return { ...current, slides };
    });
  }

  function dropPosition(event: DragEvent<HTMLElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
  }

  function clearDrag() {
    dragging.current = undefined;
    setDraggedId(undefined);
    setDropTarget(undefined);
  }

  function dropPage(event: DragEvent<HTMLElement>, targetId: string) {
    const sourceId = dragging.current;
    if (!sourceId || sourceId === targetId) return;
    event.preventDefault();
    movePage(sourceId, targetId, dropPosition(event) === 'after');
    clearDrag();
  }

  function movePage(source: string, target: string, after: boolean) {
    commitDeck(current => {
      const slides = movePitchPage(current.slides, source, target, after);
      return slides === current.slides ? current : { ...current, slides };
    });
  }

  function copyPages(ids: ReadonlySet<string>) {
    const copies = new Map([...ids].map(id => [id, crypto.randomUUID()]));
    commitDeck(current => ({ ...current, slides: copyPitchPages(current.slides, copies) }));
  }

  function removePages(ids: ReadonlySet<string>) {
    commitDeck(current => {
      const slides = removePitchPages(current.slides, ids);
      return slides === current.slides ? current : { ...current, slides };
    });
  }

  function toggleOverview() {
    setShowDirectory(false);
    setShowOverview(open => !open);
  }

  function remove(index: number) {
    if (deck.slides.length <= 1) return;
    if (deck.slides[index].id === active.id) setActiveId((deck.slides[index + 1] ?? deck.slides[index - 1]).id);
    commitDeck(current => ({ ...current, slides: current.slides.filter((_, i) => i !== index) }));
  }

  function insert(slide: PitchSlide, fromCatalog = false) {
    if (!fromCatalog && !canInsertTeamSlide(slide, business)) return;
    commitDeck(current => ({ ...current, slides: [...current.slides, slide] }));
    setActiveId(slide.id);
    if (fromCatalog && slide.kind === 'location-schematic' && candidates?.some(row => row.lat !== undefined && row.lng !== undefined)) {
      void import('@/src/lib/pitch-v2/location-catalog').then(async ({ isEmptyPitchLocation, pitchLocationFromCandidates, refreshPitchLocation }) => {
        if (!isEmptyPitchLocation(slide)) return;
        const location = await pitchLocationFromCandidates(candidates, deck.language);
        commitDeck(current => current.slides.includes(slide)
          ? { ...current, slides: current.slides.map(page => page === slide ? refreshPitchLocation(slide, location, deck.language) : page) }
          : current);
      }).catch(() => setNotice('地图目录暂不可用，可在画布输入点位坐标。'));
    }
  }

  function runAutoFix() {
    const result = autoFixPitchDeck(deck);
    if (!result.fixes.length) return;
    commitDeck(result.deck);
    setNotice(`已完成排版优化：${result.fixes.join('；')}。`);
  }

  const mayRetry = Boolean(downloadPlan?.slides.some(page => page.id === active.id && !page.aiEvidence && !page.handoffEvidence)
    && !isRefineSourcePage(active) && pitchFallbackPageIds(deck).includes(active.id));
  async function retryPage() {
    if (busy || !mayRetry || !downloadPlan || retryRequest.current) return;
    const controller = new AbortController();
    retryRequest.current = controller;
    const signal = AbortSignal.any([lifetime.current.signal, controller.signal]);
    setBusy('retry'); setMessage(''); setNotice('');
    try {
      const result = pitchDeckSchema.parse(await pitchStream('generate', { plan: downloadPlan, deck, retrySlideId: active.id }, () => undefined, signal));
      signal.throwIfAborted();
      if (result.generation?.pageSources?.[active.id] !== 'ai' || pitchFallbackPageIds(result).includes(active.id)) {
        setNotice('重试未获得新的 AI 稿件，当前编辑已保留。');
        return;
      }
      const updated = result.slides.find(page => page.id === active.id);
      const canApply = (current: PitchDeck) => current.sourceReceipt === deck.sourceReceipt
        && current.slides.find(page => page.id === active.id) === active;
      if (!updated || !canApply(currentDeck.current)) {
        setMessage('此页已更新，可重新发起重试。');
        return;
      }
      commitDeck(current => {
        if (!canApply(current)) return current;
        return { ...current, restrictedSource: result.restrictedSource, privateBrief: result.privateBrief,
          sourceReceipt: result.sourceReceipt, sourceRecordId: result.sourceRecordId, generation: result.generation,
          slides: current.slides.map(page => page.id === updated.id ? updated : page) };
      });
      setNotice('此页已重新生成。');
    } catch (error) {
      if (!signal.aborted) setMessage(error instanceof Error ? error.message : '此页未能重新生成，请再试一次。');
    } finally {
      retryRequest.current = null;
      if (!lifetime.current.signal.aborted) setBusy(null);
    }
  }

  async function handleSyncBuildings(buildingIds: string[]) {
    if (!onSyncBuildings || busy) return;
    const { signal } = lifetime.current;
    setBusy('sync'); setMessage(''); setNotice('');
    try {
      const synced = await onSyncBuildings(deck, buildingIds, signal);
      signal.throwIfAborted();
      commitDeck(synced.deck);
      setNotice(synced.summary);
    } catch (err) {
      if (!signal.aborted) setMessage(err instanceof Error ? err.message : '同步楼宇失败，请重试。');
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  }

  async function submitRefine(customInstruction?: string) {
    const text = (customInstruction ?? currentRefineInput).trim();
    if (text.length < 2 || (busy && busy !== 'refine') || refineRequest.current || (!customInstruction && isGapPrefill)) return;
    const controller = new AbortController();
    refineRequest.current = controller;
    const signal = AbortSignal.any([lifetime.current.signal, controller.signal]);
    const scope = refineScope;
    const requestGap = customInstruction ? undefined : activeGap;
    if (customInstruction) { setRefineInput(text); setGapTarget(undefined); }
    setBusy('refine'); setRefineFeedback(undefined); setPendingRefine(null);
    const privateNotes = deck.slides.flatMap(slide => slide.speakerNotes?.trim() || []);
    try {
      const history = turns.filter(turn => !turn.undone).slice(-MAX_REFINE_CONTEXT_TURNS)
        .map(({ instruction, summary, scope, slideId }) => sanitizeRefineTurn({ instruction, summary, scope, slideId }, privateNotes));
      const payload = { deck, activeSlideId: active.id, scope, instruction: text, scenario: deck.scenario, history, gapPath: requestGap?.path };
      const result = onRefine ? await onRefine(payload, signal)
        : useModelRefinement ? await pitchRequest<RefinePitchResult>('refine', payload, signal)
          : await refinePitchDeck(payload, { signal });
      if (signal.aborted || refineRequest.current !== controller) return;
      const { instruction: safeInstruction, summary } = sanitizeRefineTurn({ instruction: text, summary: result.summary }, privateNotes);
      if (result.rejected) { setRefineFeedback({ text: summary, error: true }); return; }
      const turn: RefineTurn = {
        instruction: safeInstruction.slice(0, 600), summary: summary.slice(0, 400),
        scope: result.appliedScope ?? scope, slideId: result.focusSlideId ?? active.id,
        affectedPages: 0,
      };
      if (result.changes.length) {
        if (hasPitchVisualRegression(deck, result.deck)) {
          setRefineFeedback({ text: '本次修改会引起排版问题，已保留原稿。', error: true });
          return;
        }
        const affectedPages = result.affectedSlideIds?.length ?? countAffectedPages(deck, result.deck);
        setPendingRefine({ deck: result.deck, focusSlideId: result.focusSlideId, sourceSlideId: active.id, revision, input: text, gapId: requestGap?.id,
          previewPageIds: result.patches?.length ? changedRefinePages(deck, result.deck) : undefined, turn: { ...turn, affectedPages, refinedDeck: result.deck } });
      } else {
        setHistory(current => ({ ...current, turns: [...current.turns.slice(-(MAX_SAVED_REFINE_TURNS - 1)), turn] }));
      }
    } catch (err) {
      if (!signal.aborted && refineRequest.current === controller) setRefineFeedback({ text: err instanceof Error && err.name === 'TimeoutError'
        ? `改稿超时。当前 ${deck.slides.length} 页已保留${targetPageCount ? `，目标 ${targetPageCount} 页` : ''}。可重试或返回原稿。`
        : (err instanceof Error && cleanRefineHistoryText(err.message, privateNotes, text)) || '改稿未能完成，请重试。', error: true });
    } finally {
      if (refineRequest.current === controller) {
        refineRequest.current = null;
        if (!signal.aborted) setBusy(null);
      }
    }
  }

  function applyPendingRefine() {
    if (!pendingRefine || staleRefine) return;
    commitDeck(pendingRefine.deck, pendingRefine.revision, pendingRefine.turn);
    if (pendingRefine.focusSlideId) setActiveId(pendingRefine.focusSlideId);
    const { gapId, input } = pendingRefine;
    if (gapId) {
      if (gapDrafts.get(gapId)?.trim() === input) {
        setGapDrafts(drafts => {
          const remaining = new Map(drafts);
          remaining.delete(gapId);
          return remaining;
        });
        if (gapTarget?.id === gapId) setGapTarget(undefined);
      }
    } else if (refineInput.trim() === input) {
      setRefineInput('');
    }
    discardRefine();
  }

  function fillGap(gap: PitchGap) {
    stopRefine();
    setCheckSource(undefined);
    const shareMenu = studio.current?.querySelector<HTMLDetailsElement>(`details.${styles.shareMenu}[open]`);
    if (shareMenu) shareMenu.open = false;
    setActiveId(gap.slideId);
    setShowOverview(false);
    setShowDirectory(false);
    setPendingRefine(null);
    setRefineFeedback(undefined);
    setRefineScope('slide');
    setGapTarget({ ...gap });
  }

  function locateCritic(issue: CriticIssue) {
    if (!issue.slideId) return;
    stopRefine();
    setCheckSource(undefined);
    const shareMenu = studio.current?.querySelector<HTMLDetailsElement>(`details.${styles.shareMenu}[open]`);
    if (shareMenu) shareMenu.open = false;
    setActiveId(issue.slideId);
    setShowOverview(false);
    setShowDirectory(false);
    requestAnimationFrame(() => {
      if (issue.field === 'notes') {
        const panel = studio.current?.querySelector<HTMLDetailsElement>(`details.${styles.speakerNotes}`);
        if (panel) panel.open = true;
        panel?.querySelector('textarea')?.focus();
      } else {
        studio.current?.querySelector('article')?.scrollIntoView?.({ block: 'nearest' });
      }
    });
  }

  function repairCritic(issue: CriticIssue) {
    commitDeck(issue.apply);
    if (issue.slideId) setActiveId(issue.slideId);
  }

  function pageActions(index: number) {
    return <div className={styles.pageActions}>
      <button type="button" aria-label={`上移第 ${index + 1} 页`} title="上移" disabled={index === 0} onClick={() => move(index, -1)}>
        <ArrowUp size={16} aria-hidden="true" />
      </button>
      <button type="button" aria-label={`下移第 ${index + 1} 页`} title="下移" disabled={index === deck.slides.length - 1} onClick={() => move(index, 1)}>
        <ArrowDown size={16} aria-hidden="true" />
      </button>
      <button type="button" aria-label={`复制第 ${index + 1} 页`} title="复制页面" onClick={() => duplicate(deck.slides[index])}>
        <Copy size={16} aria-hidden="true" />
      </button>
      {index === activeIndex && <button type="button" aria-label="收藏到团队页" title="收藏到团队页" disabled={team.busy}
        onClick={() => { void team.save(deck.slides[index], { restrictedSource: deck.restrictedSource ?? (deck.handoffFingerprint ? true : undefined), projectSource: teamProjectSource }).then(result => { if (result) setNotice(result); }); }}>
        <Star size={16} aria-hidden="true" />
      </button>}
      <button type="button" aria-label={`删除第 ${index + 1} 页`} title="删除" className={styles.danger}
        disabled={deck.slides.length === 1} onClick={() => remove(index)}>
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>;
  }

  async function download(format: ExportFormat) {
    if (busy) return;
    setMessage('');
    const result = pitchDeckSchema.safeParse(deck);
    if (!result.success) {
      const path = result.error.issues[0]?.path;
      if (path?.[0] === 'slides' && typeof path[1] === 'number') {
        const index = path[1];
        setActiveId(deck.slides[index].id);
        setMessage(`请补全第 ${index + 1} 页内容后再下载。`);
      } else setMessage('请填写方案标题后再下载。');
      return;
    }

    const { signal } = lifetime.current;
    setBusy(format);
    try {
      const { blob, disposition } = await pitchDownload(downloadPlan === undefined ? 'export' : 'download', {
        deck: result.data, format, ...(downloadPlan === undefined ? {} : { plan: downloadPlan }),
      }, signal);
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filenameFrom(disposition, format);
      document.body.appendChild(link);
      try { link.click(); } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) {
      if (!signal.aborted) setMessage(error instanceof Error ? error.message : '下载失败，请重试。');
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  }

  const editorial = isFlagshipTheme(deck.themeId);
  const theme = pitchThemes[deck.themeId];
  const workspaceColors = editorial ? {
    '--work-bg': theme.canvas, '--work-surface': theme.surface, '--work-ink': theme.ink,
    '--work-muted': theme.secondary, '--work-line': theme.line, '--brand': theme.accent, '--selected': theme.highlightSoft,
  } as CSSProperties : undefined;

  if (presenting && staticDeck) return <PitchPresentation mode="present" deck={staticDeck} initialIndex={activeIndex}
    notes={deck.slides.map(slide => slide.speakerNotes)} onExit={index => {
      returningFromPresentation.current = true;
      setActiveId(deck.slides[index]?.id ?? active.id);
      setPresenting(false);
    }} />;

  return <main ref={studio} className={styles.studio} style={workspaceColors} data-editorial={editorial}>
    <div className={styles.workspace} data-draft={Boolean(navigation) || undefined}>
      <div className={styles.workspaceTools}>
        {navigation}
        <header className={styles.toolbar}>
          <input className={styles.deckTitle} aria-label="方案标题" value={plainPitchText(deck.title)} spellCheck={false}
            onChange={event => commitDeck(current => ({ ...current, title: event.target.value }))} />
          <div className={styles.topActions} role="group" aria-label="排版与下载">
            <div className={styles.historyGroup}>
              <button type="button" className={styles.button} aria-label="撤销" title="撤销" disabled={!past.length || busy !== null} onClick={undo}>
                <Undo2 size={16} aria-hidden="true" />
              </button>
              <button type="button" className={styles.button} aria-label="重做" title="重做" disabled={!future.length || busy !== null} onClick={redo}>
                <Redo2 size={16} aria-hidden="true" />
              </button>
            </div>
            {!business && candidates && onSyncBuildings && <BuildingSyncMenu key={candidateIdsKey} candidates={candidates} busy={busy !== null} onSync={handleSyncBuildings} />}
            <VisualAuditMenu issues={auditIssues} onJump={setActiveId} onAutoFix={runAutoFix} />
            <ThemeMenu themeId={deck.themeId} onChange={themeId => commitDeck(current => ({ ...current, themeId }))} />
            <LayoutMenu slide={active} themeId={deck.themeId} language={deck.language} onChange={updateSlide} />
            <button ref={presentationButton} type="button" className={styles.button} aria-keyshortcuts="F Control+Enter Meta+Enter"
              onClick={() => setPresenting(true)}><Play size={16} aria-hidden="true" />演示</button>
            <ClientShareMenu projectHref={approvedProjectHref} onCheck={() => setCheckSource('share')}
              checkResult={checkSource === 'share' && <ExecutiveCritic issues={critic} onApply={repairCritic} onJump={locateCritic} slides={deck.slides} gaps={gaps} onFillGap={fillGap} busy={busy !== null} />} />
            <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => void download('pptx')} disabled={busy !== null}>
              {busy === 'pptx' ? '生成中…' : '下载 PPT'}
            </button>
            <button type="button" className={styles.button} onClick={() => void download('pdf')} disabled={busy !== null}>
              {busy === 'pdf' ? '生成中…' : '下载 PDF'}
            </button>
          </div>
        </header>
      </div>
      <InterviewNotices notices={intakeNotices} />
      {deck.generation?.fallback && <p role="status" className={styles.generationNotice}>
        {deck.language === 'bilingual' && deck.scenario === 'general-document'
          ? '部分译文暂不可用，相关页面已保留原文。'
          : deck.scenario === 'general-document'
            ? pitchCopy(deck.language, 'AI 未能完成全部处理，相关页面已保留原稿。可回「需求」重试，也可继续编辑当前成稿。',
              'Original content was kept wherever AI editing did not complete. Retry from the brief or continue editing this deck.')
            : pitchCopy(deck.language, '部分内容已根据现有资料整理，AI 未能完成全部处理。',
              'Some content was prepared from the supplied material because AI editing did not complete.')}
      </p>}
      {(mayRetry || busy === 'retry') && <div className={styles.retryPage}>
        {busy === 'retry' ? <><span role="status">正在重新生成页面…</span>
          <button type="button" className={styles.button} onClick={() => retryRequest.current?.abort()}>取消重试</button></>
          : <button type="button" className={styles.button} disabled={busy !== null} onClick={() => void retryPage()}>重试本页</button>}
      </div>}
      {message && <p role="alert" className={styles.error}>{message}</p>}
      {notice && <p role="status" className={styles.notice}><span>{notice}</span>
        <button type="button" aria-label="关闭提示" onClick={() => setNotice('')}><X size={14} /></button></p>}
      <div className={styles.editor}>
        <aside className={styles.sidebar} aria-label="方案页码">
          <div className={styles.directoryHeading}>
            <h1>方案目录</h1><span>{deck.slides.length} 页</span>
            <button ref={directoryButton} type="button" className={`${styles.button} ${styles.directoryToggle}`} aria-expanded={showDirectory}
              onClick={() => { setShowOverview(false); setShowDirectory(open => !open); }}>目录 · {activeIndex + 1}/{deck.slides.length}<ChevronDown size={15} aria-hidden="true" /></button>
            <button ref={overviewButton} type="button" className={`${styles.button} ${styles.overviewToggle}`} aria-label="鸟瞰" aria-pressed={showOverview}
              onClick={toggleOverview}><Grid2X2 size={16} aria-hidden="true" /></button>
          </div>
          <nav className={styles.directory} data-open={showDirectory} data-drag-active={Boolean(draggedId)} aria-label="切换页面">
            <ol>
              {deck.slides.map((slide, index) => <li key={slide.id} draggable data-active={slide.id === active.id}
                data-dragging={slide.id === draggedId} data-drop={dropTarget?.id === slide.id ? dropTarget.position : undefined}
                onDragStart={event => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', slide.id);
                  dragging.current = slide.id;
                  setDraggedId(slide.id);
                }}
                onDragOver={event => {
                  if (!dragging.current || dragging.current === slide.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  const position = dropPosition(event);
                  setDropTarget(current => current?.id === slide.id && current.position === position ? current : { id: slide.id, position });
                }}
                onDragLeave={event => {
                  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                  setDropTarget(current => current?.id === slide.id ? undefined : current);
                }}
                onDrop={event => dropPage(event, slide.id)} onDragEnd={clearDrag}>
                <button type="button" className={styles.pageLink} aria-current={slide.id === active.id ? 'page' : undefined}
                  ref={slide.id === active.id ? selectedPage : undefined}
                  onClick={() => {
                    setActiveId(slide.id);
                    if (showDirectory) directoryButton.current?.focus();
                    setShowDirectory(false);
                    setShowOverview(false);
                  }}>
                  <span className={styles.pageIndex}>{String(index + 1).padStart(2, '0')}</span>
                  <span className={styles.pageDescription}>
                    <strong>{plainPitchText(slide.title).replace(/\s+/g, ' ') || '未命名页面'}</strong>
                    <span>{plainPitchText(slideSummary(slide) ?? '')}</span>
                  </span>
                </button>
                <div className={styles.directoryActions}>{pageActions(index)}</div>
              </li>)}
            </ol>
          </nav>
          <TemplateGallery themeId={deck.themeId} language={deck.language} business={business} onInsert={insert} team={team.items}
            pending={team.busy} onOpen={() => void team.refresh()} onDelete={id => {
              void team.remove(id).then(result => { if (result) setNotice(result); });
            }} />
        </aside>
        <div className={styles.stage}>
          {showOverview && staticDeck ? <DeckOverview slides={staticDeck.slides} activeId={active.id} onMove={movePage}
            onCopy={copyPages} onRemove={removePages} onOpen={id => { setActiveId(id); setShowOverview(false); overviewButton.current?.focus(); }} /> : <>
          <section key={active.id} className={styles.sheet} aria-label={`第 ${activeIndex + 1} 页`}>
            <div className={styles.mobileActions}>{pageActions(activeIndex)}</div>
            <div className={styles.mobileFormatPreview}>
              <button type="button" className={styles.button} aria-expanded={showFormatPreview}
                onClick={() => setShowFormatPreview(value => !value)}>
                {showFormatPreview ? '收起横版预览' : '横版预览'}
              </button>
              {formatPreview && <div role="region" aria-label="横版预览">
                <SlideFrame page={formatPreview} />
              </div>}
            </div>
            {active.kind === 'cost-model' && <CostParameters slide={active} onChange={updateSlide} />}
            <SlideCanvas slide={active} scenario={deck.scenario} language={deck.language} themeId={deck.themeId} deckTitle={deck.title} pageNumber={activeIndex + 1}
              buildingPhotos={buildingPhotos} onChange={updateSlide} clientLogo={deck.clientLogo}
              otherPhotoUrls={deck.slides.filter(slide => slide.id !== active.id)
                .flatMap(pitchSlideImageUrls)}
              onLogoChange={clientLogo => commitDeck(current => ({ ...current, clientLogo }))} />
            {splitDeck !== deck && <div className={styles.splitAction}>
              <button type="button" className={styles.button}
                onClick={() => commitDeck(current => splitPitchDeckPage(current, active.id))}>拆成两页</button>
            </div>}
            <details className={styles.speakerNotes} data-pitch-layer>
              <summary><StickyNote size={16} aria-hidden="true" />演讲备注</summary>
              <textarea aria-label="当前页演讲备注" rows={3} value={plainPitchText(active.speakerNotes ?? '')}
                placeholder="输入备注"
                onChange={event => updateSlide({ ...active, speakerNotes: event.target.value || undefined })} />
            </details>
          </section>
          <section className={styles.refineBar} aria-label="一句话 AI 改稿">
            {latestTurn && <div className={styles.refineConversation}>
              <button type="button" className={`${styles.textButton} ${styles.refineHistoryToggle}`} aria-expanded={showRefineHistory}
                aria-controls={refineHistoryId} onClick={() => setShowRefineHistory(value => !value)}>
                <ChevronDown size={15} aria-hidden="true" />改稿记录 <span>{turns.length} 轮</span>
              </button>
              <ol className={styles.refineHistory} id={refineHistoryId} aria-label="改稿对话" hidden={!showRefineHistory}>
                  {turns.slice().reverse().map((turn, index) => <li key={index}>
                    <strong>{turn.instruction}</strong>
                    <p>{turn.summary}</p>
                    <span>{turn.scope === 'deck' ? '整套' : '单页'} · 影响 {turn.affectedPages} 页{turn.undone ? ' · 已撤销' : ''}</span>
                  </li>)}
              </ol>
              <div className={styles.refineLatest}>
                <span role="status">{latestTurn.undone ? '上次改稿已撤销' : `上次影响 ${latestTurn.affectedPages} 页`}</span>
                {canUndoRefine && <button type="button" className={styles.textButton} disabled={busy !== null} onClick={undo}>
                  <Undo2 size={15} aria-hidden="true" />撤销本次改稿
                </button>}
              </div>
            </div>}
            {pendingRefine && <div className={styles.refinePreview} role="region" aria-label="改稿预览">
              <div>
                {staleRefine ? <strong role="status">稿件已更新，请重新生成预览</strong> : <>
                  <strong>影响 {pendingRefine.turn.affectedPages} 页</strong>
                  <p role="status">{pendingRefine.turn.summary}</p>
                  {Boolean(structuralPreview?.length) && <details>
                    <summary>查看页码与标题 · {deck.slides.length} → {pendingRefine.deck.slides.length} 页</summary>
                    <ul>{structuralPreview?.map(change => <li key={change.id}>{change.text}</li>)}</ul>
                  </details>}
                  {pendingRefine.previewPageIds?.length ? <RefinePagePreview deck={pendingRefine.deck}
                    ids={pendingRefine.previewPageIds} focusSlideId={pendingRefine.focusSlideId} /> : null}
                </>}
              </div>
              <div className={styles.refinePreviewActions}>
                <button type="button" className={`${styles.button} ${styles.primary} ${styles.compactBtn}`} disabled={staleRefine} onClick={applyPendingRefine}>应用改动</button>
                <button type="button" className={`${styles.button} ${styles.compactBtn}`} onClick={discardRefine}>放弃</button>
              </div>
            </div>}
            <form className={styles.refineForm} onSubmit={event => { event.preventDefault(); void submitRefine(); }}>
              <div className={styles.scopeToggle} role="group" aria-label="改稿范围">
                <button type="button" disabled={busy !== null} aria-pressed={refineScope === 'slide'} onClick={() => setRefineScope('slide')}>改当前页</button>
                <button type="button" disabled={busy !== null} aria-pressed={refineScope === 'deck'} onClick={() => setRefineScope('deck')}>改整套</button>
              </div>
              <input ref={refineField} type="text" value={currentRefineInput} maxLength={600} readOnly={busy !== null}
                aria-label="一句话改稿要求"
                placeholder="输入改稿要求"
                onChange={event => {
                  const value = event.target.value;
                  if (activeGap) setGapDrafts(drafts => new Map(drafts).set(activeGap.id, value));
                  else setRefineInput(value);
                }} />
              {busy === 'refine' ? <button type="button" className={styles.button} onClick={cancelRefine}>
                <X size={15} aria-hidden="true" />取消改稿
              </button> : <button type="submit" className={`${styles.button} ${styles.primary}`} disabled={busy !== null || currentRefineInput.trim().length < 2 || isGapPrefill}>
                <Sparkles size={15} aria-hidden="true" />{refineFeedback?.error ? '重试' : '调整'}
              </button>}
            </form>
            {busy === 'refine' && <p className={styles.refineFeedback} role="status">正在改稿…</p>}
            {refineFeedback && <div className={styles.refineFeedback}>
              <p role={refineFeedback.error ? 'alert' : 'status'}>{refineFeedback.text}</p>
              {refineFeedback.error && /当前\s*\d+\s*页|超时/.test(refineFeedback.text) && <>
                {onOpenBrief && <button type="button" className={styles.textButton} onClick={onOpenBrief}>返回原稿与资料</button>}
                <button type="button" className={styles.textButton} onClick={() => { setRefineFeedback(undefined); setRefineInput(''); }}>
                  保留当前 {deck.slides.length} 页
                </button>
              </>}
            </div>}
            {!refineFeedback && !busy && !pendingRefine && latestTurn && !latestTurn.refinedDeck && !latestTurn.affectedPages &&
              <p className={styles.refineFeedback} role="status">{latestTurn.summary}</p>}
            <div className={styles.refineChips} aria-label="常用改稿指令">
              {(business ? [...quickRefinePrompts.slice(0, 2), ['加要点页', '加一页要点']] : quickRefinePrompts).map(([label, instruction]) => <button key={label} type="button" disabled={busy !== null}
                onClick={() => void submitRefine(instruction)}>{label}</button>)}
              <button className={styles.refineCheck} type="button" aria-expanded={checkSource === 'refine'}
                onClick={() => setCheckSource(source => source === 'refine' ? undefined : 'refine')}>
                发前检查{gaps.length > 0 && ` · ${gaps.length} 项待补充`}
              </button>
            </div>
            {checkSource === 'refine' && <ExecutiveCritic issues={critic} onApply={repairCritic} onJump={locateCritic} slides={deck.slides} gaps={gaps} onFillGap={fillGap} busy={busy !== null} />}
          </section>
          </>}
        </div>
      </div>
    </div>
  </main>;
}
