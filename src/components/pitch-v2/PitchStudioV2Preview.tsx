'use client';

import ui from './studio.module.css';
import { describeResearchView, quarterlyReadingHref } from '@/src/lib/quarterly-research/readingView';
import { layoutGuide, pitchLayoutCatalog } from '@/src/lib/pitch-v2/layout-catalog';
import { designSpec, themeIds } from '@/src/lib/shared-intelligence/design/spec';
import { visionReadinessMessage, visionSetupMessage } from '@/src/lib/intelligence/control/visionReadiness';

import { isColliersBidKind } from '@/src/lib/presentation/colliers-brand';
import { normalizePitchSlideSource } from '@/src/lib/pitch-v2/provenance';
import { pitchCopy, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { bidPageNames, isBidKind } from '@/src/lib/pitch-v2/bid-pages';
import { createBusinessSlide, isBusinessPitchDeck, isBusinessSlideKind } from '@/src/lib/pitch-v2/business-slides';
import { ArrowDown, ArrowUp, Building2, Check, ChevronDown, Copy, Grid2X2, ImagePlus, LayoutTemplate, Lock, LockOpen, PenLine, Play, Plus, Star, Redo2, RotateCcw, Sparkles, StickyNote, Trash2, Undo2, Upload, Wand2, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { pitchFallbackPageIds, type PitchGenerationOutline, type PitchSlideReady } from '@/src/lib/pitch-v2/generation-stream';
import { PITCH_EVIDENCE_PAGE_ID } from '@/src/lib/pitch-v2/evidence-contract';
import type { OutlineBuildingCandidate, PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';
import { refinePitchDeck, type RefinePitchRequest, type RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchRefineProgress } from '@/src/lib/pitch-v2/refine-stream';
import { collectPitchGaps, isRefineSourcePage, type PitchGap } from '@/src/lib/pitch-v2/refine-gaps';
import { cleanRefineHistoryText, MAX_REFINE_CONTEXT_TURNS, MAX_SAVED_REFINE_TURNS, sanitizeRefineTurn, type PersistedRefineTurn } from '@/src/lib/pitch-v2/refine-history';
import { pitchPhotoFocus } from '@/src/lib/pitch-v2/photo-framing';
import { isPlausiblePitchImage, pitchBrowserImageSource, pitchImageProbeKey, pitchMediaFallback, pitchSlideImageUrls, pitchSlideImages } from '@/src/lib/pitch-v2/image-source';
import { isPinnedPitchSourcePage, requiresPitchSourceReplay } from '@/src/lib/pitch-v2/source-replay';
import { createCommercialTemplate, isCommercialKind } from '@/src/lib/pitch-v2/commercial-templates';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import type { MediaAsset } from '@/src/lib/media-library/catalog';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import { retainsRegeneratedPitchSource, retryPropertyCleanup } from '@/src/lib/pitch-v2/regenerate';
import { retryPlannedPitchPage } from '@/src/lib/pitch-v2/per-slide-runner';
import { pitchMediaBlock, pitchMediaBlockPaths } from '@/src/lib/pitch-v2/deck-media';
import { currentLeaseCostAssumptions } from '@/src/lib/pitch-v2/cost-model';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import { copyPitchPages, movePitchPage, removePitchPages } from '@/src/lib/pitch-v2/page-order';
import { presentationFromDeck, presentationPageFromSlide } from '@/src/lib/pitch-v2/presentation';
import { isFlagshipTheme, pitchThemes } from '@/src/lib/pitch-v2/themes';
import {
  isConsultingDiagramKind, MAX_LEASE_COST_SCENARIO, MAX_LEASE_TERM_MONTHS, pitchDeckSchema, pitchSlideSchema, pitchThemeIds, pitchVariants,
  type LeaseCostAssumptions, type LeaseCostCandidate, type PitchDeck, type PitchMedia, type PitchSlide, type PitchThemeId, type SlideKind,
} from '@/src/lib/pitch-v2/types';
import { auditPitchDeck, hasPitchVisualRegression, healPitchDeckSync, splitPitchDeckPage, type VisualAuditIssue } from '@/src/lib/pitch-v2/visual-audit';
import { SlideCanvas, type AuthorizedBuildingPhoto } from './SlideCanvas';
import { CanvasIntelligence, type CanvasBlock, type CanvasBlockAction } from './CanvasIntelligence';
import { DeckOverview } from './DeckOverview';
import { classicSlideChoice, createSlide, illustrateSlideTemplates, variantSlide } from './slide-templates';
import { LayoutThumbnail } from './LayoutThumbnail';
import { deliveryComparison, applyPitchCriticPatch, inspectPitchDelivery, inspectPitchBeforeSend, type PitchCriticResult } from '@/src/lib/pitch-v2/executive-critic';
import { pitchVisualInspectionLabel, pitchVisualInspectionResultSchema, type PitchVisualInspectionFinding, type PitchVisualInspectionResult } from '@/src/lib/pitch-v2/visual-inspection-contract';
import { canInsertTeamSlide, reusablePitchSlide, type TeamSlide } from '@/src/lib/pitch-v2/team-slides';
import { ExecutiveCritic } from './ExecutiveCritic';
import { SlideFrame } from './SlideFrame';
import { StudioSlidePreview } from './StudioSlidePreview';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { useCanvasInput } from './CanvasDraft';
import { useTeamSlides } from './useTeamSlides';
import { ClientShareMenu } from './ClientShareMenu';
import { PitchPresentation } from './PitchPresentation';
import { pitchDownload, pitchRefineStream, pitchRequest, PitchRequestError, pitchStream, usePitchRequestLifetime, type PitchPdfDownloadSession } from './client';
import type { PitchPdfProgress } from '@/src/lib/pitch-v2/pdf-export-protocol';
import type { PitchInterviewProgress } from '@/src/lib/pitch-v2/interview-contract';
import { InterviewNotices } from './GuidedInterview';
import styles from './pitch-v2.module.css';

import { applyPitchTheme } from '@/src/lib/pitch-v2/theme-covers';
import { themeNames, slideNames } from './labels';

const imageEditableKinds = new Set<SlideKind>([
  'cover', 'agenda', 'chapter-divider', 'closing-contact',
  'spotlight', 'monograph-spread', 'project-highlights', 'executive-summary', 'freeform',
]);

async function readLocalImageFile(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('请上传 PNG、JPG 或 WebP 图片。');
  if (file.size > 12 * 1024 * 1024) throw new Error('图片超过 12MB，请压缩后再试。');
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('无法读取本地图片。'));
    reader.readAsDataURL(file);
  });
  if (typeof window === 'undefined' || file.size <= 1.2 * 1024 * 1024) return raw;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode'));
      el.src = raw;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return raw;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const compressed = canvas.toDataURL('image/jpeg', 0.86);
    return compressed.startsWith('data:image/') && compressed.length < raw.length ? compressed : raw;
  } catch {
    return raw;
  }
}

function SlideImagePanel({ slide, disabled, onOpenLibrary, onChange }: {
  slide: PitchSlide; disabled: boolean; onOpenLibrary: () => void; onChange: (slide: PitchSlide) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  if (!imageEditableKinds.has(slide.kind)) return null;
  const media = slide.kind === 'freeform' ? slide.images?.[0] : 'image' in slide ? slide.image : undefined;
  const focus = media ? pitchPhotoFocus(media) : { x: 50, y: 50 };
  const fit = media?.fit ?? 'cover';

  function applyMedia(next?: PitchMedia) {
    if (slide.kind === 'freeform') {
      const rest = slide.images?.slice(1) ?? [];
      onChange({ ...slide, images: next ? [next, ...rest] : rest.length ? rest : undefined });
      return;
    }
    if (slide.kind === 'spotlight') {
      onChange({ ...slide, image: next, variant: !next ? 'data-only' : slide.variant === 'data-only' ? 'photo-left' : slide.variant });
      return;
    }
    if ('image' in slide || imageEditableKinds.has(slide.kind)) {
      onChange({ ...slide, image: next } as PitchSlide);
    }
  }

  async function onUpload(file?: File) {
    if (!file) return;
    setError('');
    try {
      const src = await readLocalImageFile(file);
      const alt = file.name.replace(/\.[^.]+$/, '').trim() || '本地实景图';
      applyMedia({ src, alt, fit: 'cover', focalX: 50, focalY: 50, origin: 'client-upload' });
    } catch (err) {
      setError(err instanceof Error ? err.message : '图片上传失败');
    }
  }

  return <section className={ui.panelCard} aria-label="配图与构图">
    <div className={ui.panelCardHead}>
      <strong>配图与构图</strong>
      <span>画布可直接拖拽或拖入图片</span>
    </div>
    {media && <div className={ui.panelMediaPreview}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={pitchBrowserImageSource(media.src)} alt={media.alt}
        style={{ objectFit: fit, objectPosition: `${focus.x}% ${focus.y}%` }} />
    </div>}
    <div className={ui.panelBtnRow}>
      <button type="button" className={ui.outlineBtn} disabled={disabled} onClick={onOpenLibrary}>
        <ImagePlus size={14} aria-hidden="true" />素材库换图
      </button>
      <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="上传配图"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void onUpload(f); }} />
      <button type="button" className={ui.outlineBtn} disabled={disabled} onClick={() => inputRef.current?.click()}>
        <Upload size={14} aria-hidden="true" />上传本地图
      </button>
    </div>
    {error && <p role="alert" className={ui.panelError}>{error}</p>}
    {media && <>
      <div className={ui.panelFitRow} role="group" aria-label="图片适应方式">
        <button type="button" aria-pressed={fit === 'cover'} disabled={disabled}
          onClick={() => applyMedia({ ...media, fit: 'cover' })}>裁切铺满</button>
        <button type="button" aria-pressed={fit === 'contain'} disabled={disabled}
          onClick={() => applyMedia({ ...media, fit: 'contain' })}>完整显示</button>
      </div>
      <div className={ui.panelSliders}>
        <label><span>左右构图 · {Math.round(focus.x)}%</span>
          <input type="range" min={0} max={100} value={Math.round(focus.x)} disabled={disabled}
            onChange={e => applyMedia({ ...media, focalX: Number(e.target.value), focalY: focus.y })} />
        </label>
        <label><span>上下构图 · {Math.round(focus.y)}%</span>
          <input type="range" min={0} max={100} value={Math.round(focus.y)} disabled={disabled}
            onChange={e => applyMedia({ ...media, focalX: focus.x, focalY: Number(e.target.value) })} />
        </label>
      </div>
      <div className={ui.panelBtnRow}>
        <button type="button" className={ui.ghostBtn} disabled={disabled}
          onClick={() => applyMedia({ ...media, focalX: 50, focalY: 50 })}>
          <RotateCcw size={13} aria-hidden="true" />居中复位
        </button>
        <button type="button" className={ui.dangerGhostBtn} disabled={disabled} onClick={() => applyMedia(undefined)}>
          <Trash2 size={13} aria-hidden="true" />移除配图
        </button>
      </div>
    </>}
  </section>;
}

const slideGroups = [
  { name: '开篇与结构', kinds: ['cover', 'agenda', 'chapter-divider', 'executive-summary', 'closing-contact'] },
  { name: '数据与定位', kinds: ['chart-insight', 'kpi-showcase', 'positioning-matrix', 'location-schematic', 'market-overview'] },
  { name: '楼宇与成本', kinds: ['dual-showcase', 'comparison', 'spotlight', 'monograph-spread', 'property-gallery', 'project-highlights', 'cost-model', 'cost-waterfall'] },
  { name: '咨询图示与决策', kinds: ['decision-matrix', 'scenario-options', 'key-points', 'process-flow', 'funnel-stages', 'matrix-2x2', 'layered-architecture', 'pros-cons-split'] },
  { name: '推进与自由', kinds: ['timeline', 'workstream-roadmap', 'value-proposition', 'case-study', 'team-roster', 'freeform'] },
] satisfies { name: string; kinds: SlideKind[] }[];

const isRetrievedPage = (id: string) => id.startsWith(PITCH_EVIDENCE_PAGE_ID);
const visualStatus: Record<Exclude<PitchVisualInspectionResult['status'], 'reviewed'>, string> = {
  unavailable: visionSetupMessage,
  withheld: '这份稿件的资料范围不支持视觉体检。',
  'no-eligible-slides': '当前没有可供视觉体检的页面。',
  failed: '视觉体检未完成，可以重试。',
};

function RetrievedEvidenceView({ slide }: { slide: Extract<PitchSlide, { kind: 'freeform' }> }) {
  return <article className={styles.retrievedEvidence} aria-label={slide.title}>
    <h2>{plainPitchText(slide.title)}</h2>
    {slide.sections.map((section, index) => <section key={index}>
      <h3>{plainPitchText(section.heading)}</h3>
      <p>{plainPitchText(section.body)}</p>
    </section>)}
    {slide.sourceNote && <p>{plainPitchText(slide.sourceNote)}</p>}
  </article>;
}

const layoutNames: Record<PitchSlide['variant'], string> = {
  'stage-sequence': '阶段流程', 'method-cycle': '闭环方法论', 'narrative-index': '叙事目录', 'chapter-progress': '章节进度', 'stage-taper': '转化漏斗', 'strategy-quadrants': '战略四象限',
  'layer-stack': '分层架构', 'paired-columns': '双面对照',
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
  'two-column-story': '双栏图文', 'gallery-strip': '横向画廊', 'photo-essay': '主题画册', 'photo-comparison': '画册对标', 'decision-hero': '决策大字页', 'open-columns': '开放分析列', 'photo-points': '实景与要点', 'dark-quote-split': '金句分屏',
  'photo-notes': '照片笔记', 'dark-quote-wide': '宽幅金句', 'open-story': '分段阐述',
  'dark-split': '深色章节', 'oversized-numeral': '大号章码',
  'hero-four-up': '并列指标', 'featured-metric': '突出主指标',
  'three-up-cards': '并列楼宇', 'featured-plus-two': '突出首选',
  'three-pillar-verdict': '三项权衡', 'weighted-bars': '加权评分',
};
const bidLayoutEnglish: Partial<Record<PitchSlide['variant'], string>> = {
  'stage-sequence': 'Process flow', 'method-cycle': 'Method cycle', 'narrative-index': 'Narrative agenda', 'chapter-progress': 'Chapter progress', 'stage-taper': 'Conversion funnel', 'strategy-quadrants': 'Strategy matrix',
  'layer-stack': 'Layered architecture', 'paired-columns': 'Trade-offs',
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

type CostSlide = Extract<PitchSlide, { kind: 'cost-model' }>;
type ExportFormat = 'pptx' | 'pdf';
type ReviewIssue = PitchCriticResult['issues'][number];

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
    case 'cost-model': return `${slide.candidates.length} 个方案 · ${currentLeaseCostAssumptions(slide).termMonths} 个月`;
    case 'timeline': return `${slide.milestones.length} 个关键节点`;
    case 'freeform': return slide.sections[0].heading;
    case 'chapter-divider': return slide.verdict;
    case 'kpi-showcase': return slide.conclusion;
    case 'property-gallery': return slide.properties.map(({ name }) => name).join(' · ');
    case 'decision-matrix': return slide.conclusion;
    case 'process-flow': case 'funnel-stages': case 'matrix-2x2': case 'layered-architecture': case 'pros-cons-split':
      return slide.diagram.nodes[slide.diagram.focusIndex ?? 0]?.heading;
  }
}

function insertTemplate(slide: PitchSlide, id: string, language?: PitchLanguage): PitchSlide {
  if (slide.kind === 'location-schematic') return createCommercialTemplate(slide.kind, id, slide.title);
  if (!isConsultingDiagramKind(slide.kind) || !('diagram' in slide)) return { ...slide, id };
  const draft = structuredClone({ ...slide, id, title: pitchCopy(language, slideNames[slide.kind], bidLayoutEnglish[slide.variant] ?? slideNames[slide.kind]) });
  draft.diagram.nodes = draft.diagram.nodes.map((_node, index) => ({
    heading: pitchCopy(language, `要点 ${index + 1}`, `Point ${index + 1}`),
    body: pitchCopy(language, '待补充', 'To add'),
  }));
  delete draft.diagram.focusIndex;
  if (draft.kind === 'matrix-2x2') draft.diagram.axes = {
    x: pitchCopy(language, '横轴', 'Horizontal axis'), y: pitchCopy(language, '纵轴', 'Vertical axis'),
  };
  return draft;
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

function NumberField({ label, name, slot, value, min = 0, positive, max, placeholder, onChange }: {
  label: string;
  name?: string;
  slot?: string;
  value?: number;
  min?: number;
  positive?: boolean;
  max?: number;
  placeholder?: string;
  onChange: (value: number | undefined) => void;
}) {
  const field = useCanvasInput(slot ?? name ?? label, value);
  const [draft, setDraft] = useState(() => ({ value, text: field.input?.text ?? String(value ?? '') }));
  if (draft.value !== value) setDraft({ value, text: String(value ?? '') });
  return <label className={styles.numberField}>
    <span>{label}</span>
    <input type="number" inputMode={min < 0 ? undefined : 'decimal'}
      aria-label={name ?? label} value={draft.text} min={min} max={max} step="any" placeholder={placeholder}
      onChange={event => {
        const input = event.currentTarget;
        if (!input.value && !input.validity.badInput && placeholder) {
          field.set();
          setDraft({ value: undefined, text: '' });
          onChange(undefined);
          return;
        }
        const next = input.valueAsNumber;
        const valid = Number.isFinite(next) && input.validity.valid && (!positive || next > 0);
        field.set(valid ? undefined : { text: input.value });
        setDraft({ value: valid ? next : value, text: input.value });
        if (valid) onChange(next);
      }}
      onBlur={() => setDraft({ value, text: field.input?.text ?? String(value ?? '') })}
    />
  </label>;
}

function CostCandidateName({ index, value, onChange }: { index: number; value: string; onChange: (value: string) => void }) {
  const field = useCanvasInput('cost-name-' + index, value);
  const [draft, setDraft] = useState(() => ({ value, text: field.input?.text ?? value }));
  if (draft.value !== value) setDraft({ value, text: value });
  return <label className={styles.numberField}>
    <span>楼宇名称</span>
    <input aria-label={`测算楼宇 ${index + 1} 名称`} value={draft.text} onChange={event => {
      const text = event.currentTarget.value;
      const name = text.trim();
      field.set(name ? undefined : { text });
      setDraft({ value: name || value, text });
      if (name && name !== value) onChange(name);
    }} onBlur={() => setDraft({ value, text: field.input?.text ?? value })} />
  </label>;
}

function CostParameters({ slide, onChange }: { slide: CostSlide; onChange: (slide: CostSlide) => void }) {
  const hasScenario = Boolean(slide.scenarioAssumptions);
  const effective = currentLeaseCostAssumptions(slide);
  function editCandidate(index: number, patch: Partial<LeaseCostCandidate>) {
    const recommendedBuilding = patch.buildingName !== undefined && slide.recommendedBuilding === slide.candidates[index].buildingName
      ? patch.buildingName : slide.recommendedBuilding;
    onChange({ ...slide, recommendedBuilding,
      candidates: slide.candidates.map((candidate, i) => i === index ? { ...candidate, ...patch } : candidate) });
  }

  function parameters(scenario: boolean, label: string, includeBudget: boolean) {
    const assumptions = scenario ? effective : slide.assumptions;
    return <div className={styles.parameters} role="group" aria-label={label}>
      {assumptionFields.map(({ key, label, positive, max }) => <NumberField key={key} label={label}
        slot={(scenario ? 'scenario/' : 'base/') + key} positive={positive} max={scenario ? MAX_LEASE_COST_SCENARIO[key] : max} value={assumptions[key]}
        onChange={value => {
          if (value === undefined) return;
          if (scenario) onChange({ ...slide, scenarioAssumptions: { ...slide.scenarioAssumptions, [key]: value } });
          else onChange({ ...slide, assumptions: { ...slide.assumptions, [key]: value } });
        }} />)}
      {includeBudget && slide.budget !== undefined && <NumberField label="全期预算 元" value={slide.budget}
        onChange={budget => onChange({ ...slide, budget })} />}
    </div>;
  }

  return <div className={styles.costControls}>
    {hasScenario ? <div className={styles.costScenario}>
      <div className={styles.costScenarioHeading}>
        <strong>当前情景</strong>
        <button type="button" className={styles.textButton}
          onClick={() => onChange({ ...slide, scenarioAssumptions: undefined })}>恢复基准</button>
      </div>
      {parameters(true, '当前情景参数', true)}
      <details>
        <summary className={styles.textButton}>基准参数<ChevronDown size={15} aria-hidden="true" /></summary>
        {parameters(false, '基准参数', false)}
      </details>
    </div> : parameters(false, '成本测算参数', true)}
    <details className={styles.candidateEditor} data-pitch-layer>
      <summary className={styles.textButton}>调整楼宇条款<ChevronDown size={15} aria-hidden="true" /></summary>
      <div className={styles.candidateFields}>
        {slide.candidates.map((candidate, index) => <fieldset key={index}>
          <legend>{candidate.buildingName || `方案 ${index + 1}`}</legend>
          <CostCandidateName index={index} value={candidate.buildingName} onChange={buildingName => editCandidate(index, { buildingName })} />
          {candidateFields.map(({ key, label, min }) => <NumberField key={key} slot={'candidate/' + index + '/' + key} label={label}
            name={`${candidate.buildingName} ${label}`} min={min} value={candidate[key]}
            onChange={value => {
              if (value !== undefined) editCandidate(index, { [key]: value });
            }} />)}
          <NumberField slot={'candidate/' + index + '/fitOutPerSqm'} label="装修 元/㎡" name={`${candidate.buildingName} 装修 元/㎡`}
            value={candidate.fitOutPerSqm} placeholder={String(effective.fitOutPerSqm)}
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
      const { accent, soft, canvas } = pitchThemes[id];
      return <button type="button" key={id} aria-pressed={themeId === id} onClick={() => onChange(id)}>
        <span className={styles.swatches} aria-hidden="true">
          {[canvas, soft, accent].map(color => <span key={color} className={styles.swatch} style={{ background: color }} />)}
        </span>
        {themeNames[id]}
        {themeId === id && <Check size={16} aria-hidden="true" />}
      </button>;
    })}
  </div></ToolbarMenu>;
}

function LayoutMenu({ slide, deck, assets, onChange }: { slide: PitchSlide; deck: PitchDeck; assets: readonly MediaAsset[]; onChange: (slide: PitchSlide) => void }) {
  const variants: readonly PitchSlide['variant'][] = pitchVariants[slide.kind];
  const { themeId, language } = deck;
  const select = (variant: PitchSlide['variant']) => {
    const next = variantSlide(slide, variant);
    return pitchSlideImageUrls(slide).length ? next : illustrateSlideTemplates({ ...deck, slides: [next] }, assets, deck.slides)[0];
  };
  return <ToolbarMenu label={<><LayoutTemplate size={17} aria-hidden="true" />换一种排法</>}>
    <div role="group" aria-label="页面排法" className={styles.layoutOptions}>
      {variants.map(variant => {
        const preview = variant === slide.variant ? slide : select(variant);
        return <button type="button" key={variant} aria-pressed={slide.variant === variant}
          onClick={() => { if (variant !== slide.variant) onChange(preview); }}>
          <LayoutThumbnail slide={preview} themeId={themeId} language={language} />
          {pitchCopy(language, layoutNames[variant], bidLayoutEnglish[variant] ?? layoutNames[variant])}{slide.variant === variant && <Check size={16} aria-hidden="true" />}
        </button>;
      })}
    </div>
  </ToolbarMenu>;
}

function TemplateGallery({ personal, deck, assets, business, onInsert, team, onOpen, onDelete, pending, localIds, onSync }: {
  deck: PitchDeck; assets: readonly MediaAsset[]; business: boolean; onInsert: (slide: PitchSlide, fromCatalog?: boolean) => void;
  localIds: string[]; onSync?: (id: string) => void;
  personal?: boolean; team: TeamSlide[]; onOpen: () => void; onDelete: (id: string) => void; pending: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const [teamQuery, setTeamQuery] = useState('');
  const [teamKind, setTeamKind] = useState('');
  const { themeId, language, title, scenario, slides } = deck;
  const examples = useMemo(() => business ? [] : createSampleSiteSelectionDeck().slides, [business]);
  const { showcase, tiles } = useMemo(() => {
    if (!open) return { showcase: [], tiles: [] };
    const sampleSlides = examples.filter(slide => slide.kind === 'dual-showcase' || slide.kind === 'credentials-team');
    const groups = slideGroups.map(group => ({
      name: business && group.name === '财务与自由' ? '自由内容' : group.name,
      slides: business ? group.kinds.flatMap(kind => isBusinessSlideKind(kind) ? [createBusinessSlide(kind, kind, themeId, language)]
        : isConsultingDiagramKind(kind) ? [createSlide(kind, kind, examples, language)] : [])
        : group.kinds.map(kind => createSlide(kind, kind, examples, language)),
    })).filter(group => group.slides.length);
    const illustrated = illustrateSlideTemplates({ title, scenario, themeId, language,
      slides: [...sampleSlides, ...groups.flatMap(group => group.slides)],
    }, assets, slides);
    const showcase = illustrated.slice(0, sampleSlides.length).flatMap(slide => {
      const clean = reusablePitchSlide(slide);
      return clean ? [{ id: slide.id, slide: clean, canDelete: false }] : [];
    });
    const byId = new Map(illustrated.slice(sampleSlides.length).map(slide => [slide.id, slide]));
    const tiles = groups.map(group => ({ ...group, slides: group.slides.map(slide => byId.get(slide.id) ?? slide) }));
    return { showcase, tiles };
  }, [assets, business, examples, language, open, scenario, slides, themeId, title]);
  const eligible = team.filter(({ slide }) => canInsertTeamSlide(slide, business));
  const saved = eligible.length ? [...new Map(eligible.map(item => [JSON.stringify(item.slide), item])).values()] : showcase;
  const kinds = [...new Set(saved.map(item => item.slide.kind))];
  const matches = saved.filter(({ slide }) => (!teamKind || teamKind === slide.kind)
    && [slide.title, slideNames[slide.kind], slide.variant].join(' ').toLowerCase().includes(teamQuery.trim().toLowerCase()));
  useEffect(() => { if (open) closeButton.current?.focus(); }, [open]);

  function dismiss() {
    const panel = dialog.current;
    if (panel?.open) {
      if (typeof panel.close === 'function') panel.close();
      else panel.open = false;
    }
    setOpen(false);
    setTeamQuery(''); setTeamKind('');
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
        <div className={styles.templateGroups}>{!personal && (!business || saved.length > 0) && <section className={styles.templateGroup}>
          <h3>团队收藏</h3>
          {!eligible.length && <p className={styles.criticClear}>暂无可用收藏，以下为示例版式。</p>}
          {eligible.length > 0 && <div className={styles.teamFilters}>
            <input type="search" aria-label="搜索团队收藏" placeholder="搜索名称或页型" value={teamQuery}
              onChange={event => setTeamQuery(event.target.value)} />
            <select value={teamKind} aria-label="按页型筛选" onChange={event => setTeamKind(event.target.value)}>
              <option value="">全部页型</option>
              {kinds.map(kind => <option key={kind} value={kind}>{slideNames[kind]}</option>)}
            </select>
            {!matches.length && <button type="button" className={styles.button} onClick={() => { setTeamQuery(''); setTeamKind(''); }}>
              无匹配，清除筛选</button>}
          </div>}
          <div className={styles.templateGrid}>
            {matches.map(({ id, slide, canDelete }) => <div key={id} className={styles.teamTile}>
              <button type="button" className={styles.templateTile} aria-label={slide.title}
                onClick={() => { onInsert({ ...slide, id: crypto.randomUUID() }); dismiss(); }}>
                <SlideFrame page={presentationFromDeck({ title: slide.title, themeId, language, slides: [slide] }).slides[0]} thumbnail />
                <span>{slide.title}</span>
              </button>
              {onSync && localIds.includes(id) && <button className={styles.teamSync} type="button" disabled={pending}
                onClick={() => onSync(id)}>同步到团队</button>}
              {canDelete && <button type="button" className={styles.teamDelete} aria-label={`删除收藏 ${slide.title}`}
                title="删除收藏" disabled={pending} onClick={() => onDelete(id)}><Trash2 size={16} aria-hidden="true" /></button>}
            </div>)}
          </div>
        </section>}{tiles.map(group => <section key={group.name} className={styles.templateGroup}>
          <h3>{group.name}</h3>
          <div className={styles.templateGrid}>
            {group.slides.map(slide => <button key={slide.kind} type="button" className={styles.templateTile}
              onClick={() => {
                onInsert(insertTemplate(slide, crypto.randomUUID(), language), true);
                dismiss();
              }}>
              <LayoutThumbnail slide={slide} themeId={themeId} language={language} />
              <span>{isBidKind(slide.kind) ? pitchCopy(language, bidPageNames[slide.kind][0], bidPageNames[slide.kind][1])
                : isConsultingDiagramKind(slide.kind) ? pitchCopy(language, slideNames[slide.kind], bidLayoutEnglish[slide.variant] ?? slideNames[slide.kind])
                  : slide.title}</span>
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

function refineProgressText(progress?: PitchRefineProgress, label = '正在改稿…') {
  if (!progress) return label;
  if (progress.type === 'progress') return `已处理 ${progress.completed} / ${progress.total} 页`;
  return { coordinator: '正在梳理整套提案…', editing: '正在逐页调整…', validation: '正在核对改动…' }[progress.stage];
}
type PendingRefine = Pick<RefinePitchResult, 'deck' | 'focusSlideId'> & {
  sourceSlideId: string; revision: number; input: string; turn: RefineTurn; gapId?: string; previewPageIds?: string[];
  criticIssue?: ReviewIssue;
  showPagePreview?: boolean; visualRepair?: boolean;
};

const blockInstructions: Record<CanvasBlockAction, [label: string, instruction: string]> = {
  concise: ['精简一句', '精简所选文字，保留事实、数值和原意'],
  strengthen: ['强化数据说服力', '用已确认资料强化所选表述的依据，保留核实口径'],
  relayout: ['换呈现版式', '调整所选版式或图表表达，保留原有内容与数据'],
  'replace-image': ['换更贴切配图', '为所选位置换一张与本页内容匹配的可用图片'],
};

function CanvasBlockActions({ block, trigger, onApply, onClose, onLock, onRegenerate, onMedia, onRelayout }: {
  onMedia?: () => void; onRelayout: () => void; onLock: () => void; onRegenerate?: () => void;
  block: CanvasBlock; trigger: HTMLButtonElement; onApply: (action: CanvasBlockAction) => void; onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const bounds = trigger.getBoundingClientRect();
    const layer = panel.current;
    if (!layer) return;
    layer.style.setProperty('--command-left', `${Math.max(8, Math.min(bounds.right - layer.offsetWidth, window.innerWidth - layer.offsetWidth - 8))}px`);
    const fitsBelow = bounds.bottom + layer.offsetHeight + 12 < window.innerHeight;
    layer.style.setProperty('--command-top', `${fitsBelow ? bounds.bottom + 6 : Math.max(8, bounds.top - layer.offsetHeight - 6)}px`);
    firstAction.current?.focus({ preventScroll: true });
  }, [trigger]);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.contains(event.target)) onClose();
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [onClose, trigger]);
  const actions: CanvasBlockAction[] = block.kind === 'chart' ? ['relayout'] : block.kind === 'image' ? ['replace-image'] : ['concise', 'strengthen'];
  return <div ref={panel} className={styles.blockCommandPanel} role="group" aria-label={`调整${block.label}`} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <strong>{block.label}</strong>
    {actions.map((action, index) => <button ref={index === 0 ? firstAction : undefined} className={styles.button} type="button"
      key={action} onClick={() => onApply(action)}>{blockInstructions[action][0]}</button>)}
    {onMedia && <button type="button" className={styles.button} onClick={onMedia}>浏览图库</button>}
    <button type="button" className={styles.button} onClick={onRelayout}>换版式</button>
    <button type="button" className={styles.button} onClick={() => { onClose(); onLock(); }}>锁页</button>
    {onRegenerate && <button type="button" className={styles.button} onClick={() => { onClose(); onRegenerate(); }}>单页重绘</button>}
    {block.edit && <button type="button" className={styles.blockCommandClose} aria-label="编辑文字" onClick={() => {
      onClose();
      block.edit?.();
    }}><PenLine size={17} aria-hidden="true" /></button>}
    <button type="button" className={styles.blockCommandClose} aria-label="关闭区块操作" onClick={onClose}>
      <X size={17} aria-hidden="true" />
    </button>
  </div>;
}

function countAffectedPages(before: PitchDeck, after: PitchDeck) {
  const pages = new Map(before.slides.map(page => [page.id, serializedRefinePage(page)]));
  let count = 0;
  for (const page of after.slides) {
    if (pages.get(page.id) !== serializedRefinePage(page)) count++;
    pages.delete(page.id);
  }
  return count + pages.size;
}

const serializedRefinePage = (slide: PitchSlide) => JSON.stringify(pitchSlideSchema.safeParse(slide).data ?? slide);

function changedRefinePages(before: PitchDeck, after: PitchDeck) {
  const originals = new Map(before.slides.map(page => [page.id, serializedRefinePage(page)]));
  return after.slides.filter(page => originals.get(page.id) !== serializedRefinePage(page)).map(page => page.id);
}

function RefinePagePreview({ deck, ids, focusSlideId, openInitially }: { deck: PitchDeck; ids: string[]; focusSlideId?: string; openInitially?: boolean }) {
  const [selected, setSelected] = useState(ids.find(id => id === focusSlideId) ?? ids[0]);
  const pages = deck.slides.flatMap((slide, index) => ids.includes(slide.id) ? [{ index, slide }] : []);
  const active = pages.find(({ slide }) => slide.id === selected) ?? pages[0];
  if (!active) return null;
  return <details className={styles.refinePagePreview} open={openInitially}>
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

function VisualAuditMenu({ issues, onJump, onAutoFix, busy, supportsAsync, isProtected }: {
  issues: VisualAuditIssue[];
  onJump: (slideId: string) => void;
  onAutoFix: () => void;
  busy: boolean;
  supportsAsync: boolean;
  isProtected: (slideId: string) => boolean;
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
  const canRepair = issues.some(issue => !isProtected(issue.slideId) && issue.kind !== 'long-decimal'
    && (issue.autoFixable || supportsAsync && issue.kind === 'text-overflow'));
  return <details ref={menu} name="pitch-studio-toolbar" className={styles.toolbarMenu} data-pitch-layer>
    <summary className={`${styles.button} ${styles.auditPill}`}>
      <Wand2 size={15} aria-hidden="true" />{issues.length} 处排版可优化
    </summary>
    <div className={styles.auditPopover}>
      <div className={styles.auditHeader}>
        <strong>排版体检</strong>
        {canRepair && <button type="button" className={`${styles.button} ${styles.primary} ${styles.compactBtn}`} disabled={busy}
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

export function PitchGenerationPreview({ outline, pages, writing, retrying, navigation, onCancel, onSelect, onRetryPage }: {
  outline: PitchGenerationOutline;
  pages: ReadonlyMap<string, PitchSlideReady>;
  onRetryPage?: (id: string) => void;
  writing?: ReadonlySet<string>;
  retrying?: ReadonlySet<string>;
  navigation: ReactNode;
  onCancel: () => void;
  onSelect?: (id: string) => void;
}) {
  const [requestedRetries, setRequestedRetries] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string>();
  const [directoryOpen, setDirectoryOpen] = useState(true);
  const directoryId = useId();
  const consumed = new Set([...pages.values()].flatMap(page => page.slide.sourcePageIds?.filter(id => id !== page.slideId) ?? []));
  const entries = [...outline.slides.filter(({ id }) => !consumed.has(id) || pages.has(id)),
    ...[...pages.values()].filter(page => !page.afterSlideId && !outline.slides.some(({ id }) => id === page.slideId))
      .map(page => ({ id: page.slideId, title: page.slide.title }))];
  const outlineIndex = new Map(outline.slides.map(({ id }, index) => [id, index]));
  const continuations = new Map<string, PitchSlideReady[]>();
  for (const page of pages.values()) {
    if (!page.afterSlideId) continue;
    const ordered = continuations.get(page.afterSlideId) ?? [];
    ordered.push(page);
    continuations.set(page.afterSlideId, ordered);
  }
  const slotOf = (id: string) => pages.get(id)?.index ?? outlineIndex.get(id) ?? 0;
  entries.sort((a, b) => slotOf(a.id) - slotOf(b.id) || Number(pages.has(b.id)) - Number(pages.has(a.id)));
  let continuationsSeen = 0;
  const orderedEntries = entries.flatMap(entry => {
    const index = slotOf(entry.id) + continuationsSeen;
    const following = continuations.get(entry.id) ?? [];
    continuationsSeen += following.length;
    return [{ ...entry, index }, ...following.map((page, offset) => ({ id: page.slideId, title: page.slide.title, index: index + offset + 1 }))];
  });
  const latestId = [...pages.keys()].at(-1);
  const activeEntry = orderedEntries.find(({ id }) => id === selected) ?? orderedEntries.find(({ id }) => id === latestId) ?? orderedEntries[0];
  const active = activeEntry?.id;
  const current = active && pages.get(active);
  const total = Math.max(orderedEntries.length, ...[...pages.values()].map(page => page.total));
  const theme = pitchThemes[outline.themeId];
  const colors = {
    '--work-bg': theme.canvas, '--work-surface': theme.surface, '--work-ink': theme.ink,
    '--work-muted': theme.secondary, '--work-line': theme.line, '--brand': theme.accent, '--selected': theme.highlightSoft,
  } as CSSProperties;
  return <main className={styles.studio+" "+ui.streaming} style={colors} data-editorial="true">
    <div className={styles.workspace} data-draft>
      <div className={styles.workspaceTools}>
        {navigation}
        <header className={`${styles.toolbar} ${styles.streamingHeader}`}>
          <div>
            <h1>{plainPitchText(outline.title)}</h1>
            <p role="status">已生成 {pages.size}/{total} 页</p><progress aria-label="全稿生成进度" value={pages.size} max={Math.max(1,total)} />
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
            <ol>{orderedEntries.map(({ id, title, index }) => {
              const ready = pages.get(id);
              return <li key={id} data-active={id === active} data-ready={Boolean(ready)}>
                <button type="button" className={styles.pageLink} aria-current={id === active ? 'page' : undefined}
                  onClick={() => { setSelected(id); setDirectoryOpen(false); onSelect?.(id); }}>
                  <span className={styles.pageIndex}>{index + 1}</span>
                  {ready && <div className={ui.mini}><SlideFrame thumbnail page={presentationPageFromSlide({...outline,slides:[ready.slide]},index,ready.slide)}/></div>}
                  <span className={styles.pageDescription}>
                    <strong>{plainPitchText(ready?.slide.title ?? title)}</strong>
                    <span>{ready ? ready.fallback ? '异常 · 可重试' : '已完成' : retrying?.has(id) ? '正在重试' : writing?.has(id) ? '生成中' : '待生成'}</span>
                  </span>
                </button>
                {ready?.fallback && onRetryPage && <button type="button" className={styles.button} disabled={requestedRetries.has(id)}
                  onClick={() => { setRequestedRetries(new Set(requestedRetries).add(id)); onRetryPage(id); }}>
                  {requestedRetries.has(id) ? '已安排重试' : `重试第 ${index+1} 页`}</button>}
              </li>;
            })}</ol>
          </nav>
        </aside>
        <section className={`${styles.stage} ${styles.streamingStage}`} aria-label="页面预览">
          {current && activeEntry ? <SlideFrame page={presentationPageFromSlide({ ...outline, slides: [current.slide] }, activeEntry.index, current.slide)} />
            : <p>正在撰写此页</p>}
        </section>
      </div>
    </div>
  </main>;
}

export function PitchStudioV2Preview({
  initialDeck, navigation, personalExport, downloadPlan, targetPageCount, onOpenBrief, candidates, onSyncBuildings, onRefine, loadBuildingPhotos, onDeckChange, intakeNotices, onOpenApprovedProjects, shareProjectId, teamAccount, teamProjectSource, draftId, organizationId,
  generationJobId, onGenerationJobChange, initialRefineHistory, onRefineHistoryChange, useModelRefinement, initialActiveSlideId, onActiveSlideChange, onLocalWork, workspaceVisible = true,
}: {
  initialDeck: PitchDeck;
  navigation?: ReactNode;
  initialActiveSlideId?: string;
  onActiveSlideChange?: (id: string) => void;
  workspaceVisible?: boolean;
  onDeckChange?: (deck: PitchDeck) => void;
  generationJobId?: string;
  onGenerationJobChange?: (id: string) => void;
  onLocalWork?: () => void;
  initialRefineHistory?: PersistedRefineTurn[];
  onRefineHistoryChange?: (turns: PersistedRefineTurn[]) => void;
  intakeNotices?: PitchInterviewProgress['notices'];
  onOpenApprovedProjects?: () => void;
  shareProjectId?: string;
  personalExport?: () => Promise<{ id: string; revision: number }>;
  teamAccount?: string;
  draftId?: string;
  organizationId?: string;
  teamProjectSource?: true;
  downloadPlan?: PitchOutlinePlan | null;
  targetPageCount?: number;
  onOpenBrief?: () => void;
  candidates?: OutlineBuildingCandidate[];
  onSyncBuildings?: (deck: PitchDeck, buildingIds: string[], signal: AbortSignal) => Promise<{ deck: PitchDeck; summary: string }>;
  useModelRefinement?: boolean;
  onRefine?: (input: RefinePitchRequest, signal: AbortSignal, onProgress?: (progress: PitchRefineProgress) => void) => Promise<RefinePitchResult>;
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
  const personal = Boolean(personalExport);
  const catalog = useMediaCatalog(workspaceVisible && !personal);
  const assets = useMemo(() => personal ? [] : catalog, [personal, catalog]);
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
  const [pdfProgress, setPdfProgress] = useState<PitchPdfProgress>();
  const [message, setMessage] = useState('');
  const [retryTask, setRetryTask] = useState<{ deck: PitchDeck; message: string; run: () => void }>();
  function reportFailure(error: unknown, fallback: string, run: () => void) {
    const message = error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)
      && !/[a-f0-9]{32,}|\b(?:SQL|RPC|HTTP)\b/i.test(error.message) ? error.message : fallback;
    setMessage(message);
    setRetryTask({ deck, message, run });
  }
  const [notice, setNotice] = useState('');
  const retryRequest = useRef<AbortController | null>(null);
  const [retryScope, setRetryScope] = useState<'slide' | 'deck'>('slide');
  const currentDeck = useRef(deck);
  useEffect(() => { currentDeck.current = deck; }, [deck]);
  const [refineScope, setRefineScope] = useState<'slide' | 'deck'>(() =>
    initialDeck.slides.length <= 3 && (targetPageCount ?? downloadPlan?.pageCount ?? 0) > initialDeck.slides.length ? 'deck' : 'slide');
  const [refineInput, setRefineInput] = useState('');
  const refineField = useRef<HTMLInputElement>(null);
  const refineBar = useRef<HTMLElement>(null);
  const refineRequest = useRef<AbortController | null>(null);
  const [gapTarget, setGapTarget] = useState<PitchGap>();
  const [gapDrafts, setGapDrafts] = useState(() => new Map<string, string>());
  const [refinePreview, setPendingRefine] = useState<PendingRefine | null>(null);
  const [refineFeedback, setRefineFeedback] = useState<{ text: string; error?: boolean }>();
  const [refineProgress, setRefineProgress] = useState<PitchRefineProgress>();
  const [refineLabel, setRefineLabel] = useState<string>();
  const [blockChoice, setBlockChoice] = useState<{ block: CanvasBlock; trigger: HTMLButtonElement; slideId: string; revision: number }>();
  const [showRefineHistory, setShowRefineHistory] = useState(false);
  const refineHistoryId = useId();
  const [checkSource, setCheckSource] = useState<'refine' | 'share'>();
  const [modelReview, setModelReview] = useState<{ deck: PitchDeck; result: PitchCriticResult }>();
  const [reviewingDeck, setReviewingDeck] = useState<PitchDeck>();
  const reviewRequest = useRef<AbortController | null>(null);
  const [visualInspection, setVisualInspection] = useState<{ deck: PitchDeck; result: PitchVisualInspectionResult }>();
  const [inspectingDeck, setInspectingDeck] = useState<PitchDeck>();
  const visualRequest = useRef<AbortController | null>(null);
  const team = useTeamSlides(teamAccount, organizationId);
  const refinement = useFormDraft({
    form: formDraft('pitchCanvas', draftId ?? 'preview', 'refine'), organizationId,
    enabled: !!draftId && !personal && workspaceVisible,
    value: { instruction: refineInput, gaps: Array.from(gapDrafts), scope: refineScope },
    dirty: !!refineInput || gapDrafts.size > 0, matchLoaded: true,
    onRecover: value => {
      onLocalWork?.();
      setRefineInput(value.instruction);
      setGapDrafts(new Map(value.gaps ?? []));
      setRefineScope(value.scope);
    },
  });
  const localReview = useMemo(() => checkSource ? inspectPitchBeforeSend(deck) : undefined, [checkSource, deck]);
  const editorialReview = modelReview?.deck === deck ? modelReview.result : localReview;
  const gaps = useMemo(() => collectPitchGaps(deck), [deck]);
  const [buildingPhotos, setBuildingPhotos] = useState<AuthorizedBuildingPhoto[]>([]);
  const [showOverview, setShowOverview] = useState(false);
  const overviewButton = useRef<HTMLButtonElement>(null);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [showDirectory, setShowDirectory] = useState(false);
  const directoryButton = useRef<HTMLButtonElement>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'after' }>();
  const [draggedId, setDraggedId] = useState<string>();
  const dragging = useRef<string | undefined>(undefined);
  const studio = useRef<HTMLElement>(null);
  const found = deck.slides.findIndex(({ id }) => id === activePage.id);
  const activeIndex = found >= 0 ? found : Math.max(0, Math.min(activePage.index - 1, deck.slides.length - 1));
  const active = deck.slides[activeIndex];
  const activeBlock = blockChoice?.slideId === active.id && blockChoice.revision === revision ? blockChoice : undefined;
  const imagePaths = useMemo(() => new Map(pitchMediaBlockPaths(active).flatMap(path => {
    const image = pitchMediaBlock(active, path)?.image;
    return image ? [[image, path] as const] : [];
  })), [active]);
  const aiAvailable = !personal && !deck.modelWithheld && Boolean(onRefine || useModelRefinement);
  const activeProtected = Boolean(active.locked || isRefineSourcePage(active));
  const refineProtected = refineScope === 'slide' && activeProtected;
  useEffect(() => { onActiveSlideChange?.(active.id); }, [active.id, onActiveSlideChange]);
  const pendingRefine = refinePreview?.sourceSlideId === active.id ? refinePreview : null;
  const improvements = useMemo(() => pendingRefine?.visualRepair ? deliveryComparison(deck, pendingRefine.deck,
    (downloadPlan?.scenario === 'general-document' || downloadPlan?.scenario === 'general-business') ? downloadPlan.prompt : undefined) : undefined, [deck, pendingRefine, downloadPlan]);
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
  const auditIssues = useMemo(() => navigation ? [] : auditPitchDeck(deck, failedImages), [deck, failedImages, navigation]);
  const [dataPanel, setDataPanel] = useState(false);
  const [clientEdition, setClientEdition] = useState(false);
  const [mobileEdit, setMobileEdit] = useState(false);
  const [showFormatPreview, setShowFormatPreview] = useState(false);
  const review = useMemo(() => editorialReview && inspectPitchDelivery(deck, editorialReview, auditIssues,
    (downloadPlan?.scenario === 'general-document' || downloadPlan?.scenario === 'general-business') ? downloadPlan.prompt : undefined), [deck, editorialReview, auditIssues, downloadPlan]);
  const faithful = downloadPlan?.documentMode === 'faithful';
  const hasFormatPreview = Boolean(navigation) || showFormatPreview;
  const formatPreview = useMemo(() => hasFormatPreview ? presentationPageFromSlide(deck, activeIndex) : undefined,
    [hasFormatPreview, activeIndex, deck]);
  const staticDeck = useMemo(() => presenting || showOverview ? presentationFromDeck(deck) : undefined, [deck, presenting, showOverview]);
  const retrievedPage = isRetrievedPage(active.id);
  const splitDeck = useMemo(() => navigation || retrievedPage ? deck : splitPitchDeckPage(deck, active.id), [active.id, deck, retrievedPage, navigation]);
  const activeGap = !activeProtected && refineScope === 'slide' && gapTarget?.slideId === active.id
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
    setRefineProgress(undefined);
    return true;
  }, []);

  useEffect(() => {
    if (!workspaceVisible) stopRefine();
  }, [workspaceVisible, stopRefine]);

  useEffect(() => () => {
    reviewRequest.current?.abort();
    visualRequest.current?.abort();
  }, [deck, workspaceVisible]);

  const setActiveId = useCallback((id: string) => {
    if (id === active.id) return;
    onLocalWork?.();
    stopRefine();
    setPendingRefine(null);
    setGapTarget(undefined);
    setRefineFeedback(undefined);
    setActivePage(page => ({ ...page, id }));
  }, [active.id, onLocalWork, stopRefine]);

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
    onLocalWork?.();
    if (stopRefine()) setRefineFeedback({ text: '稿件已更新，请重新生成预览' });
    setHistory(current => {
      if (expectedRevision !== undefined && current.revision !== expectedRevision) return current;
      const next = typeof updater === 'function' ? updater(current.deck) : updater;
      if (next === current.deck) return current;
      return { ...current, deck: next, past: [...current.past.slice(-(MAX_HISTORY - 1)), current.deck], future: [], revision: current.revision + 1,
        turns: turn ? [...current.turns.slice(-(MAX_SAVED_REFINE_TURNS - 1)), turn] : current.turns };
    });
  }, [onLocalWork, stopRefine]);

  const undo = useCallback(() => {
    onLocalWork?.();
    stopRefine();
    setHistory(current => {
      const prior = current.past.at(-1);
      return prior ? { ...current, deck: prior, past: current.past.slice(0, -1), future: [current.deck, ...current.future.slice(0, MAX_HISTORY - 1)],
        revision: current.revision + 1, turns: current.turns.map(turn => turn.refinedDeck === current.deck ? { ...turn, undone: true } : turn) } : current;
    });
    setPendingRefine(null);
  }, [onLocalWork, stopRefine]);

  const redo = useCallback(() => {
    onLocalWork?.();
    stopRefine();
    setHistory(current => {
      const [next, ...rest] = current.future;
      return next ? { ...current, deck: next, past: [...current.past.slice(-(MAX_HISTORY - 1)), current.deck], future: rest,
        revision: current.revision + 1, turns: current.turns.map(turn => turn.refinedDeck === next ? { ...turn, undone: false } : turn) } : current;
    });
    setPendingRefine(null);
  }, [onLocalWork, stopRefine]);

  const duplicate = useCallback((source: PitchSlide) => {
    if (isRetrievedPage(source.id)) return;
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
    commitDeck(current => ({ ...current, slides: current.slides.map(slide => {
      if (slide.id !== next.id) return slide;
      if (isRetrievedPage(slide.id)) return { ...slide, speakerNotes: next.speakerNotes };
      const revision = { ...next, locked: slide.locked };
      if (revision.provenance !== 'official_locked') return revision;
      const content = (page: PitchSlide) => JSON.stringify({ ...page, sourceNote: undefined, speakerNotes: undefined });
      return content(slide) === content(revision) ? revision
        : normalizePitchSlideSource({ ...revision, provenance: 'unverified' }, current.language);
    }) }));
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
    const copies = new Map([...ids].filter(id => !isRetrievedPage(id)).map(id => [id, crypto.randomUUID()]));
    if (!copies.size) return;
    commitDeck(current => ({ ...current, slides: copyPitchPages(current.slides, copies) }));
  }

  function removePages(ids: ReadonlySet<string>) {
    commitDeck(current => {
      const slides = removePitchPages(current.slides, new Set([...ids].filter(id => !isRetrievedPage(id))));
      return slides === current.slides ? current : { ...current, slides };
    });
  }

  function toggleOverview() {
    setShowDirectory(false);
    setShowOverview(open => !open);
  }

  function remove(index: number) {
    if (deck.slides.length <= 1 || isRetrievedPage(deck.slides[index].id)) return;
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

  function runAutoFix(slideId?: string) {
    if (faithful) return;
    setCheckSource(undefined);
    const menu = studio.current?.querySelector<HTMLDetailsElement>(`details.${styles.shareMenu}[open]`);
    if (menu) menu.open = false;
    if (aiAvailable) {
      void submitRefine('优化排版，优先处理内容溢出、版面拥挤和缺图，保留原有事实与数值', { scope: slideId ? 'slide' : 'deck', visualRepair: true, slideId });
      return;
    }
    const result = healPitchDeckSync(deck, { delivery: true, eligible: slideId ? new Set([slideId]) : undefined });
    if (!result.fixes.length) { setNotice('没有可自动处理的排版问题。'); return; }
    onLocalWork?.();
    setRefineFeedback(undefined);
    setPendingRefine({ deck: result.deck, sourceSlideId: active.id, revision, input: '', showPagePreview: true, visualRepair: true,
      previewPageIds: changedRefinePages(deck, result.deck), turn: {
        instruction: '优化排版', summary: result.fixes.join('；'), scope: 'deck', slideId: active.id,
        affectedPages: countAffectedPages(deck, result.deck), refinedDeck: result.deck,
      } });
    requestAnimationFrame(() => refineBar.current?.scrollIntoView?.({ block: 'nearest' }));
  }

  function needsPlannedRecovery(page: PitchSlide) {
    return page.generationStatus === 'failed' && !page.locked && downloadPlan?.slides.some(item => item.id === page.id
      && (deck.modelWithheld || faithful || isRefineSourcePage(page) || item.aiEvidence || item.handoffEvidence));
  }
  function canRegenerate(page: PitchSlide) {
    const outline = downloadPlan?.slides.find(item => item.id === page.id);
    return !personal && (needsPlannedRecovery(page)
      || !deck.modelWithheld && !isRefineSourcePage(page) && !outline?.aiEvidence && !outline?.handoffEvidence);
  }
  const mayRegeneratePage = canRegenerate(active);
  const mayRegenerateDeck = deck.slides.some(page => !needsPlannedRecovery(page) && canRegenerate(page));
  const failedPages = pitchFallbackPageIds(deck).flatMap(id => {
    const index = deck.slides.findIndex(page => page.id === id);
    return index < 0 || faithful && deck.slides[index].generationStatus !== 'failed' ? [] : [{ page: deck.slides[index], number: index + 1 }];
  });

  async function regenerate(scope: 'slide' | 'deck', target = active) {
    const wholeDeck = scope === 'deck';
    if (busy || retryRequest.current || !(wholeDeck ? mayRegenerateDeck : canRegenerate(target))) return;
    onLocalWork?.();
    const controller = new AbortController();
    retryRequest.current = controller;
    const signal = AbortSignal.any([lifetime.current.signal, controller.signal]);
    setRetryScope(scope); setBusy('retry'); setMessage(''); setNotice(''); setPendingRefine(null);
    try {
      const jobId = wholeDeck ? crypto.randomUUID() : pitchFallbackPageIds(deck).includes(target.id) ? generationJobId : undefined;
      if (!wholeDeck && downloadPlan && needsPlannedRecovery(target)) {
        const recovered = await retryPlannedPitchPage({ deck, plan: downloadPlan, pageId: target.id, jobId, signal,
          generate: (page, signal) => pitchRequest('generate-slide', page, signal) });
        if (recovered === deck) { setNotice('本页仍未生成，当前编辑已保留。'); return; }
        if (currentDeck.current !== deck) { setMessage('稿件已更新，可重新发起重试。'); return; }
        commitDeck(recovered, revision);
        setNotice('此页已重新生成。');
        return;
      }
      const request = { deck, ...(downloadPlan ? { plan: downloadPlan } : {}), ...(jobId && { jobId }),
        ...(wholeDeck ? { regenerateLocked: true } : { retrySlideId: target.id }) };
      const result = pitchDeckSchema.parse(await pitchStream('generate', request, () => undefined, signal));
      signal.throwIfAborted();
      if (!retainsRegeneratedPitchSource(deck, result)) {
        setMessage('重新生成未能保留锁定页或引用页，当前稿件已保留。');
        return;
      }
      if (wholeDeck) {
        if (currentDeck.current !== deck) { setMessage('稿件已更新，可重新生成整套。'); return; }
        if (deck.sourceReceipt === result.sourceReceipt && !countAffectedPages(deck, result)) {
          setNotice('没有页面获得新稿，当前稿件已保留。');
          return;
        }
        commitDeck(result, revision);
        if (jobId) onGenerationJobChange?.(jobId);
        setNotice('已生成可更新的页面。');
        return;
      }
      // Revocations are independent of whether the requested rewrite succeeded, and cannot be undone.
      const clean = retryPropertyCleanup(deck, result, target.id);
      if (clean) setHistory(current => current.deck.sourceReceipt !== deck.sourceReceipt ? current : {
        ...current, deck: clean(current.deck), past: current.past.map(clean), future: current.future.map(clean),
        turns: current.turns.map(turn => turn.refinedDeck ? { ...turn, refinedDeck: clean(turn.refinedDeck) } : turn),
      });
      if (pitchFallbackPageIds(result).includes(target.id) || target.generationStatus !== 'failed' && result.generation?.pageSources?.[target.id] !== 'ai') {
        setNotice('本页仍未生成，当前编辑已保留。');
        return;
      }
      const updated = result.slides.find(page => page.id === target.id);
      if (updated && deck.sourceReceipt === result.sourceReceipt && serializedRefinePage(updated) === serializedRefinePage(target)) {
        setNotice('此页没有需要应用的新改动。');
        return;
      }
      const canApply = (current: PitchDeck) => current.sourceReceipt === deck.sourceReceipt
        && current.slides.find(page => page.id === target.id) === target;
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
      if (!signal.aborted) reportFailure(error, wholeDeck ? '没能重新生成整套提案。' : '没能重新生成这一页。', () => void regenerate(scope, target));
    } finally {
      retryRequest.current = null;
      if (!lifetime.current.signal.aborted) setBusy(null);
    }
  }

  async function handleSyncBuildings(buildingIds: string[]) {
    if (!onSyncBuildings || busy) return;
    onLocalWork?.();
    const { signal } = lifetime.current;
    setBusy('sync'); setMessage(''); setNotice('');
    try {
      const synced = await onSyncBuildings(deck, buildingIds, signal);
      signal.throwIfAborted();
      commitDeck(synced.deck);
      setNotice(synced.summary);
    } catch (err) {
      if (!signal.aborted) reportFailure(err, '没能更新楼宇资料。', () => void handleSyncBuildings(buildingIds));
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  }

  async function submitRefine(customInstruction?: string, options?: { scope?: 'slide' | 'deck'; slideId?: string; block?: { path: string; action: CanvasBlockAction }; visualRepair?: true }) {
    const text = (customInstruction ?? currentRefineInput).trim();
    if (text.length < 2 || (busy && busy !== 'refine') || refineRequest.current || (!customInstruction && isGapPrefill)) return;
    const scope = options?.scope ?? refineScope;
    if (scope === 'slide' && !options?.slideId && activeProtected) { setRefineFeedback({ text: '此页受保护，可改其他页面。' }); return; }
    onLocalWork?.();
    const controller = new AbortController();
    refineRequest.current = controller;
    const signal = AbortSignal.any([lifetime.current.signal, controller.signal]);
    const requestGap = customInstruction ? undefined : activeGap;
    if (customInstruction && !options) { setRefineInput(text); setGapTarget(undefined); }
    setRefineLabel(options?.visualRepair ? '正在优化排版…' : options?.block ? `正在处理「${blockInstructions[options.block.action][0]}」…` : undefined);
    setBusy('refine'); setRefineFeedback(undefined); setPendingRefine(null); setRefineProgress(undefined);
    if (options) refineBar.current?.scrollIntoView?.({ block: 'nearest' });
    const privateNotes = deck.slides.flatMap(slide => slide.speakerNotes?.trim() || []);
    try {
      const history = turns.filter(turn => !turn.undone).slice(-MAX_REFINE_CONTEXT_TURNS)
        .map(({ instruction, summary, scope, slideId }) => sanitizeRefineTurn({ instruction, summary, scope, slideId }, privateNotes));
      const payload = { deck, activeSlideId: options?.slideId ?? active.id, scope, instruction: text, scenario: deck.scenario, history, gapPath: requestGap?.path,
        ...(options?.block ? { block: options.block } : {}), ...(options?.visualRepair ? { visualRepair: true as const } : {}) };
      const onProgress = (progress: PitchRefineProgress) => {
        if (!signal.aborted && refineRequest.current === controller) setRefineProgress(progress);
      };
      const result = onRefine ? await (scope === 'deck' ? onRefine(payload, signal, onProgress) : onRefine(payload, signal))
        : useModelRefinement ? await (scope === 'deck' ? pitchRefineStream(payload, onProgress, signal)
          : pitchRequest<RefinePitchResult>('refine', payload, signal))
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
          previewPageIds: options || result.patches?.length ? changedRefinePages(deck, result.deck) : undefined,
          showPagePreview: Boolean(options), visualRepair: options?.visualRepair, turn: { ...turn, affectedPages, refinedDeck: result.deck } });
      } else {
        if (options?.visualRepair) setRefineFeedback({ text: summary });
        setHistory(current => ({ ...current, turns: [...current.turns.slice(-(MAX_SAVED_REFINE_TURNS - 1)), turn] }));
      }
    } catch (err) {
      if (!signal.aborted && refineRequest.current === controller) setRefineFeedback({ text: err instanceof Error && err.name === 'TimeoutError'
        ? `改稿超时。当前 ${deck.slides.length} 页已保留${targetPageCount ? `，目标 ${targetPageCount} 页` : ''}。可重试或返回原稿。`
        : (err instanceof Error && cleanRefineHistoryText(err.message, privateNotes, text)) || '改稿未能完成，请重试。', error: true });
    } finally {
      if (refineRequest.current === controller) {
        refineRequest.current = null;
        if (!signal.aborted) { setBusy(null); setRefineProgress(undefined); }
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

  function locateCritic(issue: Pick<ReviewIssue, 'slideId' | 'field'>) {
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

  async function reviewWithAi() {
    if (reviewRequest.current || reviewingDeck === deck) return;
    onLocalWork?.();
    const controller = new AbortController();
    reviewRequest.current = controller;
    setReviewingDeck(deck);
    const signal = AbortSignal.any([lifetime.current.signal, controller.signal]);
    try {
      const result = await pitchRequest<PitchCriticResult>('critic', { deck }, signal);
      if (!signal.aborted) setModelReview({ deck, result });
    } catch {
      if (!signal.aborted && localReview) setModelReview({ deck, result: { ...localReview, aiStatus: 'unavailable' } });
    } finally {
      if (reviewRequest.current === controller) {
        reviewRequest.current = null;
        if (!lifetime.current.signal.aborted) setReviewingDeck(undefined);
      }
    }
  }

  async function inspectVisuals() {
    if (visualRequest.current) return;
    onLocalWork?.();
    const controller = new AbortController();
    visualRequest.current = controller;
    setInspectingDeck(deck);
    const signal = AbortSignal.any([lifetime.current.signal, controller.signal]);
    try {
      const result = pitchVisualInspectionResultSchema.parse(await pitchRequest('visual-inspect', { deck }, signal));
      if (!signal.aborted) setVisualInspection({ deck, result });
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof PitchRequestError && error.status === 403) {
          setVisualInspection({ deck, result: { status: 'unavailable', reason: 'restricted', findings: [], inspectedSlideIds: [] } });
        } else {
          setVisualInspection({ deck, result: { status: 'failed', findings: [], inspectedSlideIds: [] } });
        }
      }
    } finally {
      if (visualRequest.current === controller) {
        visualRequest.current = null;
        if (!lifetime.current.signal.aborted) setInspectingDeck(undefined);
      }
    }
  }

  function applyVisualFix(finding: PitchVisualInspectionFinding) {
    if (busy || visualInspection?.deck !== deck) return;
    const patch = finding.patch;
    if (!patch || patch.slideId !== finding.slideId || patch.slides[0]?.id !== finding.slideId) return;
    const index = deck.slides.findIndex(page => page.id === patch.slideId);
    const page = deck.slides[index];
    if (!page || page.locked || isRefineSourcePage(page) || isPinnedPitchSourcePage(page)) return;
    const slides = [...deck.slides];
    slides.splice(index, 1, ...patch.slides);
    const candidate = pitchDeckSchema.safeParse({ ...deck, slides });
    if (!candidate.success || new Set(slides.map(slide => slide.id)).size !== slides.length || hasPitchVisualRegression(deck, candidate.data)) {
      setMessage('此项修复无法应用，稿件已保留。');
      return;
    }
    setActiveId(page.id);
    setPendingRefine(null);
    const label = pitchVisualInspectionLabel(finding.kind, deck.language);
    commitDeck(candidate.data, revision, { instruction: '修复视觉体检问题', summary: label, scope: 'slide',
      slideId: page.id, affectedPages: patch.slides.length, refinedDeck: candidate.data });
    setVisualInspection({ deck: candidate.data, result: { ...visualInspection.result,
      findings: visualInspection.result.findings.filter(item => item !== finding) } });
    setNotice('已修复排版。');
  }

  function previewRepair(issue: ReviewIssue) {
    if (!issue.patch || busy) return;
    const result = applyPitchCriticPatch(deck, issue.patch);
    if (!result.ok) {
      setMessage({ stale: '稿件已更新，请重新检查。', locked: '此页已锁定。', unsafe: '当前稿件无法应用这项修补。' }[result.reason]);
      return;
    }
    if (result.deck === deck) return;
    setMessage('');
    setRefineFeedback(undefined);
    setCheckSource(undefined);
    const shareMenu = studio.current?.querySelector<HTMLDetailsElement>(`details.${styles.shareMenu}[open]`);
    if (shareMenu) shareMenu.open = false;
    const focusSlideId = result.slideId ?? issue.slideId;
    const sourceSlideId = focusSlideId && deck.slides.some(page => page.id === focusSlideId) ? focusSlideId : active.id;
    setActiveId(sourceSlideId);
    setPendingRefine({ deck: result.deck, focusSlideId, sourceSlideId, revision, input: '', criticIssue: issue, showPagePreview: true,
      previewPageIds: changedRefinePages(deck, result.deck), turn: {
        instruction: '修补发前检查发现的问题', summary: issue.message, scope: 'slide', slideId: sourceSlideId,
        affectedPages: countAffectedPages(deck, result.deck), refinedDeck: result.deck,
      } });
    requestAnimationFrame(() => refineBar.current?.scrollIntoView?.({ block: 'nearest' }));
  }

  function blockAction(path: string, action: CanvasBlockAction) {
    setBlockChoice(undefined);
    void submitRefine(blockInstructions[action][1], { scope: 'slide', block: { path, action } });
  }

  function openMediaDrawer() {
    const picker = activeBlock?.trigger.closest<HTMLDetailsElement>('details[data-photo-picker]')
      ?? studio.current?.querySelector<HTMLDetailsElement>(`[data-sheet] details[data-photo-picker], .${styles.sheet} details[data-photo-picker]`);
    setBlockChoice(undefined);
    if (picker) {
      picker.open = true;
      picker.querySelector<HTMLElement>('summary')?.focus();
    }
  }
  function closeBlockActions() {
    activeBlock?.trigger.focus({ preventScroll: true });
    setBlockChoice(undefined);
  }

  function togglePageLock() {
    const { id, locked } = active;
    setBlockChoice(undefined);
    commitDeck(current => ({ ...current, slides: current.slides.map(page => page.id === id ? { ...page, locked: locked ? undefined : true } : page) }));
  }

  const visuals = visualInspection?.deck === deck ? visualInspection.result : undefined;
  const formattedReview = review && <ExecutiveCritic review={review} onPreview={previewRepair} onJump={locateCritic}
    slides={deck.slides} faithful={faithful} onOptimize={runAutoFix} gaps={gaps} onFillGap={fillGap} busy={busy !== null}
    onReview={aiAvailable ? () => void reviewWithAi() : undefined} reviewing={reviewingDeck === deck}
    visualActions={!personal && !deck.privateBrief && !deck.modelWithheld && <button type="button" className={styles.button}
      disabled={busy !== null || inspectingDeck === deck} onClick={() => void inspectVisuals()}>
      {inspectingDeck === deck ? '正在检查代表页…' : '深度视觉体检'}
    </button>}
    visualResult={visuals && (visuals.status !== 'reviewed'
      ? <p role="status" className={styles.criticClear}>{visuals.status === 'unavailable' && visuals.reason ? visionReadinessMessage[visuals.reason] : visualStatus[visuals.status]}</p>
      : !visuals.findings.length
        ? <p role="status" className={styles.criticClear}>已检查 {visuals.inspectedSlideIds.length} 张代表页，未发现明显排版问题。</p>
        : <ul className={styles.criticList} aria-label="视觉体检结果">{visuals.findings.map(finding => {
          const index = deck.slides.findIndex(page => page.id === finding.slideId);
          if (index < 0) return null;
          return <li key={`${finding.slideId}:${finding.kind}`}>
            <div><strong>第 {index + 1} 页 · {plainPitchText(deck.slides[index].title)}</strong>
              <p>{pitchVisualInspectionLabel(finding.kind, deck.language)}</p></div>
            {finding.patch ? <button type="button" className={styles.button} disabled={busy !== null || deck.slides[index].locked}
              onClick={() => applyVisualFix(finding)}>一键修复</button>
              : <button type="button" className={styles.button} disabled={busy !== null}
                onClick={() => locateCritic({ slideId: finding.slideId })}>定位页面</button>}
          </li>;
        })}</ul>)} />;

  function pageActions(index: number) {
    const protectedPage = isRetrievedPage(deck.slides[index].id);
    return <div className={styles.pageActions}>
      <button type="button" aria-label={`上移第 ${index + 1} 页`} title="上移" disabled={index === 0} onClick={() => move(index, -1)}>
        <ArrowUp size={16} aria-hidden="true" />
      </button>
      <button type="button" aria-label={`下移第 ${index + 1} 页`} title="下移" disabled={index === deck.slides.length - 1} onClick={() => move(index, 1)}>
        <ArrowDown size={16} aria-hidden="true" />
      </button>
      <button type="button" aria-label={`复制第 ${index + 1} 页`} title="复制页面" disabled={protectedPage} onClick={() => duplicate(deck.slides[index])}>
        <Copy size={16} aria-hidden="true" />
      </button>
      {!personal && index === activeIndex && <button type="button" aria-label="收藏到团队页" title="收藏到团队页" disabled={team.busy || protectedPage}
        onClick={() => { void team.save(deck.slides[index], {
          restrictedSource: deck.restrictedSource ?? (deck.handoffFingerprint ? true : undefined), projectSource: teamProjectSource,
          privateBrief: deck.privateBrief, modelWithheld: deck.modelWithheld,
        }, { scenario: deck.scenario, themeId: deck.themeId }).then(result => { if (result) setNotice(result); }); }}>
        <Star size={16} aria-hidden="true" />
      </button>}
      <button type="button" aria-label={`删除第 ${index + 1} 页`} title="删除" className={styles.danger}
        disabled={deck.slides.length === 1 || protectedPage} onClick={() => remove(index)}>
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>;
  }

  async function download(format: ExportFormat, clientFile = false, session: PitchPdfDownloadSession = {}) {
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
      const pdf = format === 'pdf' ? { session, onProgress: setPdfProgress } : undefined;
      const { blob, disposition } = personalExport
        ? await pitchDownload('personal?operation=export', { ...await personalExport(), format }, signal, pdf)
        : await pitchDownload(clientFile || downloadPlan === undefined ? 'export' : 'download', clientFile ? {
        deck: result.data, format, audience: 'client',
      } : {
        deck: result.data, format, ...(downloadPlan === undefined ? {} : { plan: downloadPlan }),
      }, signal, pdf);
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
      if (!signal.aborted) reportFailure(error, '文件未能下载，请重试。', () => void download(format, clientFile, session));
    } finally {
      if (!signal.aborted) { setBusy(null); setPdfProgress(undefined); }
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

  const pdfProgressNotice = busy === 'pdf' && pdfProgress && <p role="status" className={styles.notice}>{
    pdfProgress.state === 'queued' ? 'PDF 正在排队…' : pdfProgress.state === 'ready' ? 'PDF 已生成，正在下载…'
      : pdfProgress.completed > 0 ? `已生成 ${pdfProgress.completed} / ${pdfProgress.total} 页…` : '正在排版 PDF…'
  }</p>;

  if (navigation && !personal) {
    const source = downloadPlan?.handoff?.source;
    const publication = source?.kind === 'quarterly-research' && source.view?.reader === 'publication'
      ? { edition: source.edition, view: source.view } : null;
    const restricted = Boolean(downloadPlan?.handoff || downloadPlan?.handoffFingerprint || downloadPlan?.projectId
      || downloadPlan?.candidates.length || requiresPitchSourceReplay(deck));
    const movable = (from:number,to:number) => to>=0 && to<deck.slides.length && !busy &&
      !deck.slides.slice(Math.min(from,to),Math.max(from,to)+1).some(page=>page.locked || isPinnedPitchSourcePage(page));
    const convertibleKinds = Object.values(pitchLayoutCatalog)
      .map(({ kind }) => kind)
      .filter(kind => kind === active.kind || Boolean(classicSlideChoice(active, kind)));
    const variantsForActive = layoutGuide(active.kind).variants.filter(id =>
      pitchSlideSchema.safeParse(variantSlide(active, id as PitchSlide['variant'])).success);
    return <main ref={studio} className={styles.studio+' '+ui.root} style={workspaceColors}>
      {navigation}
      <FormDraftPanel draft={team.draft} />
      <header className={ui.bar}>
        <input className={ui.title} aria-label="方案标题" value={plainPitchText(deck.title)}
          onChange={e=>commitDeck({...deck,title:e.target.value})}/>
        <button type="button" disabled={!past.length || !!busy} onClick={undo}><Undo2 size={16}/>撤销上一步</button>
        <button type="button" disabled={!future.length || !!busy} aria-label="重做" title="重做" onClick={redo}><Redo2 size={16}/></button>
        <button type="button" ref={overviewButton} aria-pressed={showOverview} onClick={toggleOverview}><Grid2X2 size={16}/>全览</button>
        <button type="button" ref={presentationButton} onClick={()=>setPresenting(true)}><Play size={16}/>演示预览</button>
        <details className={ui.exportMenu} data-pitch-layer>
          <summary className={ui.primary}>一键导出<ChevronDown size={16}/></summary>
          <div>
            <div className={ui.tabs} role="group" aria-label="导出版本">
              <button type="button" aria-pressed={!clientEdition} onClick={()=>setClientEdition(false)}>内部版</button>
              <button type="button" aria-pressed={clientEdition} onClick={()=>setClientEdition(true)}>客户版</button>
            </div>
            {clientEdition && restricted ? <button type="button" onClick={onOpenApprovedProjects}>选择已保存的客户稿</button> :
              (['pptx','pdf'] as const).map(format=><button type="button" key={format}
                disabled={!!busy} onClick={event => {
                  event.currentTarget.closest('details')?.removeAttribute('open');
                  void download(format, clientEdition);
                }}>{busy===format?'正在导出…':format.toUpperCase()}</button>)}
            <ClientShareMenu key={shareProjectId ?? 'unselected'} label="客户分享链接" disabled={!!busy} projectIdToCheck={shareProjectId} onPickProject={onOpenApprovedProjects}/>
          </div>
        </details>
      </header>
      {message && <p role="alert">{message}{retryTask?.deck===deck && <button type="button" onClick={retryTask.run}>重试</button>}</p>}
      {notice && <p role="status">{notice}</p>}
      {pdfProgressNotice}
      <div className={ui.columns}>
        <nav aria-label="切换页面" className={ui.rail}>
          {deck.slides.map((slide,i)=>{
            const failed = failedPages.some(({page})=>page.id===slide.id);
            return <div key={slide.id} draggable={movable(i,i)} onDragStart={e=>{
              dragging.current=slide.id; e.dataTransfer.setData('text/plain',slide.id);
            }} onDragEnd={clearDrag} onDragOver={e=>{if(dragging.current)e.preventDefault();}}
              onDrop={e=>{
                e.preventDefault();
                const from = deck.slides.findIndex(page=>page.id===dragging.current);
                if(from>=0 && movable(from,i)) movePage(deck.slides[from].id,slide.id,from<i);
                clearDrag();
              }}>
              <button type="button" ref={slide.id===active.id?selectedPage:undefined} aria-current={slide.id===active.id?'page':undefined}
                aria-label={'第 '+(i+1)+' 页 '+slide.title} onClick={()=>{ setShowOverview(false); setActiveId(slide.id); }}>
                <div className={ui.mini}><SlideFrame thumbnail page={presentationPageFromSlide(deck,i)}/></div>
                <span>{String(i+1).padStart(2,'0')} · {failed?'异常':'已完成'}</span>
              </button>
              {failed && canRegenerate(slide) && <button type="button" disabled={!!busy} onClick={()=>void regenerate('slide',slide)}>重试第 {i+1} 页</button>}
            </div>;
          })}
          <div className={ui.railAdd}>
            <TemplateGallery personal={personal} deck={deck} assets={assets} business={business} onInsert={insert} team={team.items}
              localIds={team.localIds} onSync={team.sync && (id => { void team.sync?.(id).then(result => { if (result) setNotice(result); }); })}
              pending={team.busy} onOpen={() => { void team.refresh(); }} onDelete={id => { void team.remove(id).then(result => { if (result) setNotice(result); }); }} />
          </div>
        </nav>
        <section className={ui.stage} aria-label={'第 '+(activeIndex+1)+' 页'}>
          {showOverview && staticDeck ? <DeckOverview slides={staticDeck.slides} lockedIds={new Set(deck.slides.filter(page => page.locked).map(page => page.id))}
            activeId={active.id} onMove={movePage} isSelectable={id => !isRetrievedPage(id)}
            onCopy={copyPages} onRemove={removePages} onOpen={id => { setActiveId(id); setShowOverview(false); overviewButton.current?.focus(); }} /> : <>
            {formatPreview && <StudioSlidePreview page={formatPreview} slide={active} language={deck.language}
              editing={mobileEdit} onEditChange={setMobileEdit} />}
            <div key={active.id} className={ui.sheet + ' ' + ui.canvasFrame} data-editing={mobileEdit} data-sheet
              onClick={e=>{if(active.kind==='cost-model' && (e.target as Element).closest('td,th,canvas'))setDataPanel(true);}}>
              {retrievedPage && active.kind==='freeform'? <RetrievedEvidenceView slide={active}/> :
                <CanvasIntelligence.Provider value={activeProtected ? undefined : {
                  disabled: busy !== null, selectedPath: activeBlock?.block.path, imagePaths,
                  select: (block, trigger) => setBlockChoice(block.path === activeBlock?.block.path ? undefined : { block, trigger, slideId: active.id, revision }),
                  replace: path => blockAction(path, 'replace-image'),
                }}><SlideCanvas slide={active} scenario={deck.scenario} language={deck.language} themeId={deck.themeId}
                  deckTitle={deck.title} pageNumber={activeIndex+1} buildingPhotos={buildingPhotos} onChange={updateSlide}
                  clientLogo={deck.clientLogo} otherPhotoUrls={deck.slides.filter(p=>p.id!==active.id).flatMap(pitchSlideImageUrls)}
                  onLogoChange={clientLogo=>commitDeck({...deck,clientLogo})}/></CanvasIntelligence.Provider>}
            </div>
            {activeBlock && <CanvasBlockActions block={activeBlock.block} trigger={activeBlock.trigger} onClose={closeBlockActions} onLock={togglePageLock}
              onMedia={activeBlock.block.kind === 'image' || imagePaths.size ? openMediaDrawer : undefined}
              onRelayout={() => { closeBlockActions(); blockAction('variant', 'relayout'); }}
              onRegenerate={mayRegeneratePage ? () => void regenerate('slide') : undefined}
              onApply={action => blockAction(activeBlock.block.path, action)} />}
            <div className={ui.pageBar}>
              <span>第 {activeIndex+1} / {deck.slides.length} 页 · {slideNames[active.kind]}</span>
              <button type="button" disabled={!movable(activeIndex,activeIndex-1)} onClick={()=>move(activeIndex,-1)}><ArrowUp size={15}/>上移</button>
              <button type="button" disabled={!movable(activeIndex,activeIndex+1)} onClick={()=>move(activeIndex,1)}><ArrowDown size={15}/>下移</button>
              <button type="button" disabled={!!busy || !mayRegeneratePage} onClick={()=>void regenerate('slide')}>{busy==='retry'?'生成中…':'重新生成本页'}</button>
            </div>
            {active.failureMessage && <p role="alert">{active.failureMessage}</p>}
          </>}
        </section>
        <aside className={ui.panel} ref={refineBar}>
          <div className={ui.tabs} role="group" aria-label="编辑工具">
            <button type="button" aria-pressed={!dataPanel} onClick={()=>setDataPanel(false)}>{publication ? '引用来源' : 'AI 改稿'}</button>
            <button type="button" aria-pressed={dataPanel} onClick={()=>setDataPanel(true)}>版式与数据</button>
          </div>
          {dataPanel ? <>
            <section className={ui.panelCard} aria-label="页面管理">
              <div className={ui.panelActionRow}>
                <button type="button" className={ui.outlineBtn} disabled={!!busy || retrievedPage} onClick={() => duplicate(active)}>
                  <Copy size={14} aria-hidden="true" />复制本页
                </button>
                <button type="button" className={ui.outlineBtn} aria-pressed={Boolean(active.locked)}
                  disabled={!!busy || isPinnedPitchSourcePage(active)} onClick={togglePageLock}>
                  {active.locked ? <LockOpen size={14} aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />}
                  {active.locked ? '解除锁定' : '锁定本页'}
                </button>
                <button type="button" className={ui.dangerOutlineBtn} disabled={!!busy || deck.slides.length <= 1 || retrievedPage}
                  onClick={() => remove(activeIndex)}>
                  <Trash2 size={14} aria-hidden="true" />删除
                </button>
              </div>
              <div className={ui.panelGalleryRow}>
                <TemplateGallery personal={personal} deck={deck} assets={assets} business={business} onInsert={insert} team={team.items}
                  localIds={team.localIds} onSync={team.sync && (id => { void team.sync?.(id).then(result => { if (result) setNotice(result); }); })}
                  pending={team.busy} onOpen={() => { void team.refresh(); }} onDelete={id => { void team.remove(id).then(result => { if (result) setNotice(result); }); }} />
              </div>
            </section>
            <section className={ui.panelCard} aria-label="版式与排法">
              <div className={ui.panelCardHead}>
                <strong>版式与排法</strong>
                <span>{slideNames[active.kind]}</span>
              </div>
              {convertibleKinds.length > 1 && <label className={ui.panelField}>切换页面版式
                <select aria-label="页面版式" disabled={activeProtected || !!busy} value={active.kind}
                  onChange={event => {
                    const next = classicSlideChoice(active, event.target.value as PitchSlide['kind']);
                    if (next) updateSlide(next);
                  }}>
                  {!convertibleKinds.includes(active.kind as typeof convertibleKinds[number]) && <option value={active.kind}>{slideNames[active.kind]}</option>}
                  {convertibleKinds.map(kind => <option key={kind} value={kind}>{slideNames[kind]}</option>)}
                </select>
              </label>}
              {variantsForActive.length > 1 && <div className={ui.panelField}>
                <span>视觉排法</span>
                <div role="group" aria-label="本页版式" className={ui.panelVariantGrid}>
                  {variantsForActive.map(id => {
                    const selected = active.variant === id;
                    return <button type="button" key={id} aria-pressed={selected} disabled={activeProtected || !!busy}
                      onClick={() => updateSlide(variantSlide(active, id as PitchSlide['variant']))}>
                      {layoutNames[id as PitchSlide['variant']] ?? id}
                    </button>;
                  })}
                </div>
              </div>}
            </section>
            <SlideImagePanel slide={active} disabled={activeProtected || !!busy} onOpenLibrary={openMediaDrawer} onChange={updateSlide} />
            <section className={ui.panelCard} aria-label="全套主题配色">
              <div className={ui.panelCardHead}>
                <strong>主题配色</strong>
                <span>10 套商业模板</span>
              </div>
              <div role="group" aria-label="画布主题切换" className={ui.panelThemeGrid}>
                {themeIds.map(id => {
                  const palette = pitchThemes[id];
                  const selected = deck.themeId === id;
                  return <button type="button" key={id} aria-pressed={selected} title={designSpec.themes[id].name}
                    onClick={() => commitDeck(applyPitchTheme(deck, id))}>
                    <span className={ui.panelThemeSwatches} aria-hidden="true">
                      <i style={{ background: palette.darkSurface }} />
                      <i style={{ background: palette.soft }} />
                      <i style={{ background: palette.accent }} />
                    </span>
                    <span>{designSpec.themes[id].name}</span>
                  </button>;
                })}
              </div>
            </section>
            {(active.kind==='cost-model' || (!business && candidates && onSyncBuildings)) && <section className={ui.panelCard} aria-label="数据与楼宇">
              <div className={ui.panelCardHead}><strong>数据与楼宇</strong></div>
              {active.kind==='cost-model' && <CostParameters slide={active} onChange={updateSlide}/>}
              {!business && candidates && onSyncBuildings && <div className={ui.panelFullMenu}>
                <BuildingSyncMenu key={candidateIdsKey} candidates={candidates} busy={!!busy} onSync={handleSyncBuildings}/>
              </div>}
            </section>}
            <section className={ui.panelCard} aria-label="演讲备注">
              <label className={ui.panelField}>演讲备注
                <textarea aria-label="当前页演讲备注" rows={4} placeholder="记录口播要点与谈判提示…" value={plainPitchText(active.speakerNotes??'')}
                  onChange={e=>updateSlide({...active,speakerNotes:e.target.value||undefined})}/>
              </label>
            </section>
          </> : publication ? <section className={ui.panelCard} aria-label="季报引用">
            <div className={ui.panelCardHead}><strong>北京写字楼季报 · {publication.edition}</strong></div>
            <p>{describeResearchView(publication.view)}</p>
            <p>仅限内部使用。下载时将复核数据和权限。更改期次或筛选条件后，请从季报重新引用。</p>
            <a className={ui.outlineBtn} target="_blank" rel="noopener noreferrer"
              href={quarterlyReadingHref(publication.edition, publication.view)}>查看季报原图</a>
          </section> : <>
            <div className={ui.scope} role="group" aria-label="改稿范围">
              <button type="button" aria-pressed={refineScope==='slide'} onClick={()=>setRefineScope('slide')}>改当前页</button>
              <button type="button" aria-pressed={refineScope==='deck'} onClick={()=>setRefineScope('deck')}>改整套</button>
            </div>
            <FormDraftPanel draft={refinement} />
            <form onSubmit={e=>{e.preventDefault();void submitRefine();}}>
              <textarea aria-label="一句话改稿要求" placeholder="例如，把标题改成客户能直接判断的结论" maxLength={600} rows={5} value={refineInput}
                readOnly={!!busy || refineProtected} onChange={e=>{onLocalWork?.();setRefineInput(e.target.value);}}/>
              {busy==='refine'?<button type="button" onClick={cancelRefine}>取消改稿</button>:
                <button className={ui.primary} disabled={!!busy || refineProtected || refineInput.trim().length<2}>{refineFeedback?.error?'重试':'调整'}</button>}
            </form>
            {busy==='refine' && <p role="status">{refineProgressText(refineProgress,refineLabel)}</p>}
            {refineFeedback && <p role={refineFeedback.error?'alert':'status'}>{refineFeedback.text}</p>}
            {pendingRefine && <section aria-label="改稿预览">
              <p>{staleRefine?'稿件已更新，请重新生成预览':pendingRefine.turn.summary}</p>
              {!staleRefine && structuralPreview?.length ? <ul>
                {structuralPreview.map(change=><li key={change.id}>{change.text}</li>)}
              </ul> : null}
              {!staleRefine && pendingRefine.previewPageIds?.length ? <RefinePagePreview deck={pendingRefine.deck}
                ids={pendingRefine.previewPageIds} focusSlideId={pendingRefine.focusSlideId} openInitially={pendingRefine.showPagePreview}/> : null}
              <button type="button" disabled={staleRefine} onClick={applyPendingRefine}>应用改动</button>
              <button type="button" onClick={discardRefine}>放弃</button>
            </section>}
            {latestTurn && <p>{latestTurn.summary}</p>}
          </>}
        </aside>
      </div>
    </main>;
  }

  return <main ref={studio} className={styles.studio} style={workspaceColors} data-editorial={editorial}>
    <div className={styles.workspace} data-draft={Boolean(navigation) || undefined}>
      <div className={styles.workspaceTools}>
        {navigation}
        <header className={styles.toolbar}>
          <input className={styles.deckTitle} aria-label="方案标题" value={plainPitchText(deck.title)} spellCheck={false}
            onChange={event => commitDeck(current => ({ ...current, title: event.target.value }))} />
          <div className={styles.topActions} data-expanded={mobileToolsOpen} role="group" aria-label="排版与下载">
            <button type="button" className={`${styles.button} ${styles.mobileToolsToggle}`} data-mobile-primary aria-expanded={mobileToolsOpen}
              onClick={() => setMobileToolsOpen(value => !value)}>{mobileToolsOpen ? '收起工具' : '编辑工具'}</button>
            <div className={styles.historyGroup}>
              <button type="button" className={styles.button} aria-label="撤销" title="撤销" disabled={!past.length || busy !== null} onClick={undo}>
                <Undo2 size={16} aria-hidden="true" />
              </button>
              <button type="button" className={styles.button} aria-label="重做" title="重做" disabled={!future.length || busy !== null} onClick={redo}>
                <Redo2 size={16} aria-hidden="true" />
              </button>
            </div>
            {!business && candidates && onSyncBuildings && <BuildingSyncMenu key={candidateIdsKey} candidates={candidates} busy={busy !== null} onSync={handleSyncBuildings} />}
            <VisualAuditMenu issues={auditIssues} onJump={setActiveId} onAutoFix={runAutoFix} busy={busy !== null} supportsAsync={aiAvailable}
              isProtected={id => faithful || deck.slides.some(page => page.id === id && (isRefineSourcePage(page) || !!page.sourcePageIds))} />
            <ThemeMenu themeId={deck.themeId} onChange={themeId => commitDeck(current => applyPitchTheme(current, themeId))} />
            {!retrievedPage && <LayoutMenu slide={active} deck={deck} assets={assets} onChange={updateSlide} />}
            <button data-mobile-primary ref={presentationButton} type="button" className={styles.button} aria-keyshortcuts="F Control+Enter Meta+Enter"
              onClick={() => setPresenting(true)}><Play size={16} aria-hidden="true" />演示</button>
            {!personal && <ClientShareMenu disabled={busy !== null} onClientFile={downloadPlan?.handoff || downloadPlan?.handoffFingerprint || downloadPlan?.projectId
              || downloadPlan?.candidates.length || requiresPitchSourceReplay(deck) ? undefined : format => void download(format, true)}
              key={shareProjectId} projectIdToCheck={shareProjectId} onPickProject={onOpenApprovedProjects} onCheck={() => setCheckSource('share')}
              checkResult={checkSource === 'share' && formattedReview} />}
            <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => void download('pptx')} disabled={busy !== null}>
              {busy === 'pptx' ? '生成中…' : '下载 PPT'}
            </button>
            <button type="button" data-mobile-primary className={styles.button} onClick={() => void download('pdf')} disabled={busy !== null}>
              {busy === 'pdf' ? '生成中…' : '下载 PDF'}
            </button>
          </div>
        </header>
      </div>
      <InterviewNotices notices={intakeNotices} />
      {pdfProgressNotice}
      {failedPages.length > 0 && <div className={styles.generationNotice}>
        <p role="status">{pitchCopy(deck.language,
          `第 ${failedPages.map(({ number }) => number).join('、')} 页未完成，可单独重试。`,
          `Generation failed for slides ${failedPages.map(({ number }) => number).join(', ')}. Retry any of these slides.`)}</p>
        {downloadPlan && failedPages.filter(({ page }) => canRegenerate(page)).map(({ page, number }) =>
          <button key={page.id} type="button" className={styles.button} disabled={busy !== null}
            onClick={() => void regenerate('slide', page)}>
            {page.id === active.id ? '重试本页' : `重试第 ${number} 页`}
          </button>)}
      </div>}
      {active.generationStatus === 'failed' && <p role="alert">{active.failureMessage}</p>}
      {busy === 'retry' && <div className={styles.retryPage}>
        <span role="status">{retryScope === 'deck' ? '正在重新生成未锁定的页面…' : '正在重新生成页面…'}</span>
        <button type="button" className={styles.button} onClick={() => retryRequest.current?.abort()}>{retryScope === 'deck' ? '取消生成' : '取消重试'}</button>
      </div>}
      {message && <p role="alert" className={styles.error}>{message}
        {retryTask?.deck === deck && retryTask.message === message &&
          <button type="button" disabled={!!busy} className={styles.button} onClick={retryTask.run}>重试</button>}</p>}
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
                    <strong>{slide.locked && <Lock className={styles.directoryLock} size={13} aria-label="已锁定" />}
                      {plainPitchText(slide.title).replace(/\s+/g, ' ') || '未命名页面'}</strong>
                    <span>{plainPitchText(slideSummary(slide) ?? '')}</span>
                  </span>
                </button>
                <div className={styles.directoryActions}>{pageActions(index)}</div>
              </li>)}
            </ol>
          </nav>
          <TemplateGallery personal={personal} deck={deck} assets={assets} business={business} onInsert={insert} team={personal ? [] : team.items}
            localIds={team.localIds} onSync={team.sync && (id => {
              void team.sync?.(id).then(result => { if (result) setNotice(result); });
            })}
            pending={team.busy} onOpen={() => { if (!personal) void team.refresh(); }} onDelete={id => {
              void team.remove(id).then(result => { if (result) setNotice(result); });
            }} />
        </aside>
        <div className={styles.stage}>
          {showOverview && staticDeck ? <DeckOverview slides={staticDeck.slides} lockedIds={new Set(deck.slides.filter(page => page.locked).map(page => page.id))} activeId={active.id} onMove={movePage}
            isSelectable={id => !isRetrievedPage(id)}
            onCopy={copyPages} onRemove={removePages} onOpen={id => { setActiveId(id); setShowOverview(false); overviewButton.current?.focus(); }} /> : <>
          <section key={active.id} className={styles.sheet} aria-label={`第 ${activeIndex + 1} 页`}>
            <div className={styles.pageSheetTools}>
              <div className={styles.mobileActions}>{pageActions(activeIndex)}</div>
              <ToolbarMenu label={<>{active.locked && <Lock size={15} aria-hidden="true" />}{active.locked ? '已锁定' : '页面操作'}<ChevronDown size={14} aria-hidden="true" /></>}>
                <button type="button" disabled={busy !== null || isPinnedPitchSourcePage(active)} onClick={togglePageLock}>
                  {active.locked ? <LockOpen size={15} aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />}
                  {active.locked ? '解除本页锁定' : '锁定本页'}
                </button>
                <button type="button" disabled={busy !== null || activeProtected} onClick={() => blockAction('variant', 'relayout')}>
                  <LayoutTemplate size={15} aria-hidden="true" />换呈现版式
                </button>
                <button type="button" disabled={busy !== null || !mayRegeneratePage} onClick={() => void regenerate('slide')}>重新生成本页</button>
                <button type="button" disabled={busy !== null || !mayRegenerateDeck} onClick={() => void regenerate('deck')}>重新生成整套</button>
              </ToolbarMenu>
            </div>
            <div className={styles.mobileFormatPreview}>
              <button type="button" className={styles.button} aria-expanded={showFormatPreview}
                onClick={() => setShowFormatPreview(value => !value)}>
                {showFormatPreview ? '收起横版预览' : '横版预览'}
              </button>
              {formatPreview && <div role="region" aria-label="横版预览">
                <StudioSlidePreview page={formatPreview} slide={active} language={deck.language} />
              </div>}
            </div>
            {active.kind === 'cost-model' && <CostParameters slide={active} onChange={updateSlide} />}
            <div className={ui.canvasFrame} data-sheet>
              {retrievedPage && active.kind === 'freeform' ? <RetrievedEvidenceView slide={active} />
                : <CanvasIntelligence.Provider value={activeProtected ? undefined : {
                  disabled: busy !== null, selectedPath: activeBlock?.block.path, imagePaths,
                  select: (block, trigger) => setBlockChoice(block.path === activeBlock?.block.path ? undefined : { block, trigger, slideId: active.id, revision }),
                  replace: path => blockAction(path, 'replace-image'),
                }}><SlideCanvas slide={active} scenario={deck.scenario} language={deck.language} themeId={deck.themeId} deckTitle={deck.title} pageNumber={activeIndex + 1}
                buildingPhotos={buildingPhotos} onChange={updateSlide} clientLogo={deck.clientLogo}
                otherPhotoUrls={deck.slides.filter(slide => slide.id !== active.id)
                  .flatMap(pitchSlideImageUrls)}
                onLogoChange={clientLogo => commitDeck(current => ({ ...current, clientLogo }))} /></CanvasIntelligence.Provider>}
            </div>
            {splitDeck !== deck && <div className={styles.splitAction}>
              <button type="button" className={styles.button}
                onClick={() => commitDeck(current => splitPitchDeckPage(current, active.id))}>拆成两页</button>
            </div>}
            <details className={styles.speakerNotes} data-pitch-layer>
              <summary><StickyNote size={16} aria-hidden="true" />演讲备注{active.speakerNotes && <span className={styles.noteExcerpt}>{plainPitchText(active.speakerNotes)}</span>}</summary>
              <textarea aria-label="当前页演讲备注" rows={3} value={plainPitchText(active.speakerNotes ?? '')}
                placeholder="输入备注"
                onChange={event => updateSlide({ ...active, speakerNotes: event.target.value || undefined })} />
            </details>
          </section>
          {activeBlock && <CanvasBlockActions block={activeBlock.block} trigger={activeBlock.trigger} onClose={closeBlockActions} onLock={togglePageLock}
            onMedia={!personal && (activeBlock.block.kind === 'image' || imagePaths.size) ? openMediaDrawer : undefined}
            onRelayout={() => { closeBlockActions(); blockAction('variant', 'relayout'); }}
            onRegenerate={mayRegeneratePage ? () => void regenerate('slide') : undefined}
            onApply={action => blockAction(activeBlock.block.path, action)} />}
          <section ref={refineBar} className={styles.refineBar} aria-label="一句话 AI 改稿">
            <h2><Sparkles size={19} aria-hidden="true" />AI 全能精修副驾驶</h2>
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
            {pendingRefine && <div className={styles.refinePreview} role="region" aria-label={pendingRefine.criticIssue ? '修补预览' : '改稿预览'}>
              <div>
                {staleRefine ? <strong role="status">稿件已更新，请重新生成预览</strong> : <>
                  <strong>{pendingRefine.criticIssue ? '修补预览 · ' : ''}影响 {pendingRefine.turn.affectedPages} 页</strong>
                  <p role="status">{pendingRefine.turn.summary}</p>
                  {improvements && <div className={styles.repairSummary} aria-label="优化前后对照">
                    <strong>交付分 {improvements.before.score} → {improvements.after.score} · 问题 {improvements.before.count} → {improvements.after.count}</strong>
                    <p>换版 {improvements.layouts} 页 · 正文缩短 {improvements.refined} 页 · 新增 {improvements.inserted} 页</p>
                    <p>保护 {improvements.protectedCount} 页 · 仍需人工确认 {improvements.after.manual} 项</p>
                  </div>}
                  {Boolean(structuralPreview?.length) && <details>
                    <summary>查看页码与标题 · {deck.slides.length} → {pendingRefine.deck.slides.length} 页</summary>
                    <ul>{structuralPreview?.map(change => <li key={change.id}>{change.text}</li>)}</ul>
                  </details>}
                  {pendingRefine.previewPageIds?.length ? <RefinePagePreview deck={pendingRefine.deck}
                    ids={pendingRefine.previewPageIds} focusSlideId={pendingRefine.focusSlideId} openInitially={pendingRefine.showPagePreview} /> : null}
                </>}
              </div>
              <div className={styles.refinePreviewActions}>
                <button type="button" className={`${styles.button} ${styles.primary} ${styles.compactBtn}`} disabled={staleRefine} onClick={applyPendingRefine}>应用改动</button>
                <button type="button" className={`${styles.button} ${styles.compactBtn}`} onClick={discardRefine}>放弃</button>
              </div>
            </div>}
            <FormDraftPanel draft={refinement} />
            <form className={styles.refineForm} onSubmit={event => { event.preventDefault(); void submitRefine(); }}>
              <div className={styles.scopeToggle} role="group" aria-label="改稿范围">
                <button type="button" disabled={busy !== null} aria-pressed={refineScope === 'slide'} onClick={() => setRefineScope('slide')}>改当前页</button>
                <button type="button" disabled={busy !== null} aria-pressed={refineScope === 'deck'} onClick={() => setRefineScope('deck')}>改整套</button>
              </div>
              <input ref={refineField} type="text" value={currentRefineInput} maxLength={600} readOnly={busy !== null || refineProtected}
                aria-label="一句话改稿要求"
                placeholder={refineProtected ? '此页受保护，可改整套' : '输入改稿要求'}
                onChange={event => {
                  const value = event.target.value;
                  if (activeGap) setGapDrafts(drafts => new Map(drafts).set(activeGap.id, value));
                  else setRefineInput(value);
                }} />
              {busy === 'refine' ? <button type="button" className={styles.button} onClick={cancelRefine}>
                <X size={15} aria-hidden="true" />取消改稿
              </button> : <button type="submit" className={`${styles.button} ${styles.primary}`} disabled={busy !== null || refineProtected || currentRefineInput.trim().length < 2 || isGapPrefill}>
                <Sparkles size={15} aria-hidden="true" />{refineFeedback?.error ? '重试' : '调整'}
              </button>}
            </form>
            {busy === 'refine' && <p className={styles.refineFeedback} role="status">{refineProgressText(refineProgress, refineLabel)}</p>}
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
              {([...quickRefinePrompts.slice(0, 2), business ? ['加要点页', '加一页要点'] : quickRefinePrompts[2], ['精炼讲稿', '将讲稿改为自然口播，保留事实和数字']]).map(([label, instruction]) => <button key={label} type="button" disabled={busy !== null || refineProtected}
                onClick={() => void submitRefine(instruction)}>{label}</button>)}
              <button className={styles.refineCheck} type="button" aria-expanded={checkSource === 'refine'}
                onClick={() => setCheckSource(source => source === 'refine' ? undefined : 'refine')}>
                发前检查{gaps.length > 0 && ` · ${gaps.length} 项待补充`}
              </button>
            </div>
            {checkSource === 'refine' && formattedReview}
          </section>
          </>}
        </div>
      </div>
    </div>
  </main>;
}
