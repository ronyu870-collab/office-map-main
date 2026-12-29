import { normalizePitchSlideSource, normalizePitchSourceCopy } from '@/src/lib/pitch-v2/provenance';
import { comparisonBuilding, editorialPhotos, monetaryLine, recommendedColumn, restoreStrategyLayout } from '@/src/lib/pitch-v2/editorial-visuals';
import { pitchMediaIdentity, pitchSlideImageUrls } from '@/src/lib/pitch-v2/image-source';
import { mediaCategories, mediaCategoryIds, mediaTermsMatch, searchMediaCatalog, type MediaCategory } from '@/src/lib/media-library/catalog';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import { pitchPointLayout, pitchRosterColumns, pitchSectionTitle, usesCompactPitchStory, usesVerticalPitchTimeline, visiblePitchCopy } from '@/src/lib/pitch-v2/document-copy';
import Image from 'next/image';
import {
  COLLIERS_BRAND_EN, COLLIERS_BRAND_ZH, COLLIERS_LOGO_PATH, COLLIERS_TAGLINE, COLLIERS_WEBSITE,
  colliersDefaultMedia, colliersDiffIconIds, colliersHighlightIconIds, colliersIconPath, colliersMarketIconIds, isColliersBidKind, isColliersShellVariant, type ColliersIconId,
} from '@/src/lib/presentation/colliers-brand';
import { bidAmount, commercialAccentText, isBidKind, layoutRenewalChart, mepBuildingOrder, renewalDifference, renewalLabels, renewalTableRows, renewalTotals } from '@/src/lib/pitch-v2/bid-pages';
import { pitchCopy, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { isNonOfficePitchScenario } from '@/src/lib/pitch-v2/scenarios';
import { ImagePlus, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { floorLabel, isAdvancedChart, layoutChartGraphic, layoutCommercialGraphic, pitchBarSeriesColor, pitchChartPointColor, signedChartNumber, stackedLegendColors, waterfallChart, type CommercialColors } from '@/src/lib/pitch-v2/commercial-graphics';
import { StudioChart } from './StudioChart';
import { CommercialFigure } from './CommercialFigure';
import { ConsultingDiagramCanvas } from './ConsultingDiagramCanvas';
import { CoverBrand, Photo, PhotoAspectRatios } from './CanvasMedia';
import { InlineText } from './CanvasText';
import { CanvasBlockTrigger, CanvasIntelligence, useCanvasTouchSelection } from './CanvasIntelligence';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import { themedPitchShellImage } from '@/src/lib/pitch-v2/business-slides';
import { useCanvasInput, useChartCells } from './CanvasDraft';
import { CanvasDataEditor, ItemAction } from './CanvasControls';
import type { CommercialSlide } from '@/src/lib/pitch-v2/commercial-templates';
import { computeLeaseCostModel, currentLeaseCostAssumptions } from '@/src/lib/pitch-v2/cost-model';
import { pitchMediaCatalog, pitchMediaFromAsset, pitchPhotos } from '@/src/lib/pitch-v2/media-catalog';
import {
  pitchChartScale, pitchCostChart, pitchCostDecimal, pitchCostWan, pitchDecisionScores, pitchGenericMatrix, pitchHeroBrand, pitchHeroShade, pitchThemes,
  isFlagshipTheme, layoutPitchPage, pitchTypography, resolveSpotlightVariant, showcasePropertyOrder, summaryStackedChart, usesSerifTitle,
} from '@/src/lib/pitch-v2/themes';
import { floorStatuses, MAX_PITCH_AGENDA_ITEMS, MAX_PITCH_COMPARISON_COLUMNS, MAX_RENEWAL_AMOUNT, PITCH_COMPARISON_HORIZONTAL_LIMIT, pitchChartSchema, renewalCostFields, type PitchChart, type PitchDeck, type PitchMedia, type PitchSlide, type PitchThemeId } from '@/src/lib/pitch-v2/types';
import styles from './pitch-v2.module.css';

export interface AuthorizedBuildingPhoto {
  id: string;
  buildingId: string;
  buildingName: string;
  caption: string;
  dataUrl: string;
}

const CanvasPhotoUsage = createContext<readonly string[]>([]);
const CanvasTheme = createContext<PitchThemeId>('colliers-official');
const CanvasLanguage = createContext<PitchLanguage | undefined>(undefined);
function useCanvasCopy() {
  const language = useContext(CanvasLanguage);
  return (zh: string, en: string) => pitchCopy(language, zh, en);
}

type Note = { heading: string; body: string };
type Fact = { label: string; value: string };
type SlideOf<K extends PitchSlide['kind']> = Extract<PitchSlide, { kind: K }>;
type Update<S> = (slide: S) => void;

export const samplePhotos = pitchMediaCatalog;

const numberText = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
const maxChartValue = Number.MAX_SAFE_INTEGER;
const removeAt = <T,>(items: T[], index: number) => items.filter((_, i) => i !== index);
const newNote = () => ({ heading: '待确认事项', body: '补充依据与跟进安排' });

function Notes({ items, onChange, className, numbered, label = '要点', bounds, columns, layout, actionRoot, actionOffset = 0 }: {
  items: Note[];
  onChange: (items: Note[]) => void;
  className?: string;
  numbered?: boolean;
  label?: string;
  bounds?: readonly [min: number, max: number];
  columns?: number;
  layout?: string;
  actionRoot?: string;
  actionOffset?: number;
}) {
  return <div className={`${className ?? ''} ${bounds ? styles.itemGroup : ''}`} data-points-layout={layout} style={columns ? { '--point-columns': columns } as CSSProperties : undefined}>{items.map((item, index) => {
    const edit = (patch: Partial<Note>) => onChange(items.map((note, i) => i === index ? { ...note, ...patch } : note));
    return <section className={`${styles.note} ${bounds ? styles.itemRow : ''}`} key={index}>
      {bounds && items.length > bounds[0] && <ItemAction label={`删除${label} ${index + 1}`} onClick={() => onChange(removeAt(items, index))} />}
      {numbered && <span className={styles.noteNumber}>{String(index + 1).padStart(2, '0')}</span>}
      <div>
        <h3><InlineText hideEmpty actionPath={actionRoot && `${actionRoot}.${index + actionOffset}.heading`} label={`${label} ${index + 1} 标题`} value={numbered ? pitchSectionTitle(item.heading) : item.heading}
          onChange={heading => edit({ heading })} /></h3>
        <p><InlineText hideEmpty actionPath={actionRoot && `${actionRoot}.${index + actionOffset}.body`} label={`${label} ${index + 1} 正文`} value={item.body} onChange={body => edit({ body })} /></p>
      </div>
    </section>;
  })}{bounds && items.length < bounds[1] && <ItemAction add label={`添加${label}`} onClick={() => onChange([...items, newNote()])} />}</div>;
}

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

async function fileToPitchDataUrl(file: File): Promise<string> {
  if (!ALLOWED_UPLOAD_TYPES.has(file.type)) throw new Error('请上传 PNG、JPG 或 WebP 格式的图片。');
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('图片体积超过 12MB，请压缩后重试。');
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('无法读取本地图片，请重试。'));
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
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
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

const pickerTabs = [
  ['authorized', '楼宇实景照'], ['cloud', '全部素材'],
  ...mediaCategoryIds.map(category => [category, mediaCategories[category]] as const),
  ['local', '内置图库'], ['upload', '本地上传'],
] as const;

function PhotoPicker({ images, multiple = false, preview, label, buildingPhotos, buildingName, onSelect, actionPath }: {
  images: PitchMedia[];
  multiple?: boolean;
  preview?: ReactNode;
  label?: string;
  buildingPhotos?: AuthorizedBuildingPhoto[];
  buildingName?: string;
  onSelect: (image?: PitchMedia) => void;
  actionPath?: string;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const themeId = useContext(CanvasTheme);
  const fileInput = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<typeof pickerTabs[number][0]>();
  const [uploadError, setUploadError] = useState('');
  const [open, setOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [keywords, setKeywords] = useState('');
  const [search, setSearch] = useState('');
  const composing = useRef(false);
  const [limit, setLimit] = useState(24);
  const assets = useMediaCatalog(open);
  const language = useContext(CanvasLanguage);
  const intelligence = useContext(CanvasIntelligence);
  const used = useContext(CanvasPhotoUsage);
  const currentImages = new Set(images.flatMap(image => [image.src, image.fallbackSrc ?? '']).map(pitchMediaIdentity));
  const reserved = new Set(used.map(pitchMediaIdentity));
  for (const asset of open ? assets : []) {
    if (reserved.has(pitchMediaIdentity(`/pitch-studio/theme-photography/${asset.id}.webp`))) reserved.add(pitchMediaIdentity(asset.publicUrl));
  }
  const available = (src: string) => currentImages.has(pitchMediaIdentity(src)) || !reserved.has(pitchMediaIdentity(src));
  const scoped = (buildingPhotos ?? []).filter(photo => !buildingName || photo.buildingName === buildingName);
  const realPhotos = scoped;
  const currentTab = buildingName && tab !== 'upload' ? 'authorized' : tab ?? (realPhotos.length ? 'authorized' : 'cloud');
  const query = search.trim();
  const currentAsset = open ? assets.find(asset => images.some(image => image.src === asset.publicUrl)) : undefined;
  const cloudMedia = open && currentTab !== 'authorized' && currentTab !== 'local' && currentTab !== 'upload';
  const gallery: PitchMedia[] = currentTab === 'authorized'
    ? realPhotos.filter(photo => available(photo.dataUrl) && (!query || mediaTermsMatch(query, photo.caption) || mediaTermsMatch(query, photo.buildingName)))
      .map(photo => ({ src: photo.dataUrl, alt: photo.caption }))
    : currentTab === 'local' ? pitchMediaCatalog.filter(image => available(image.src) && (!query || mediaTermsMatch(query, image.alt)))
      : cloudMedia ? searchMediaCatalog(assets, {
        category: currentTab === 'cloud' ? undefined : currentTab as MediaCategory, keywords: query,
        matchKeywords: true, tone: currentAsset?.tone ?? (['obsidian-bronze','executive-navy'].includes(themeId) ? 'dark'
          : ['architectural-stone','warm-atelier','warm-editorial','swiss-slate'].includes(themeId) ? 'warm' : 'light'), module: 'ppt-studio', limit: limit + 1,
      }).map(asset => pitchMediaFromAsset(asset, language)) : [];

  useEffect(() => {
    if (!open || !drawer.current || drawer.current.open) return;
    if (drawer.current.showModal) drawer.current.showModal();
    else drawer.current.setAttribute('open', '');
  }, [open]);

  function close() {
    if (menu.current) {
      if (drawer.current?.open) drawer.current.close?.();
      composing.current = false;
      setSearch(keywords);
      menu.current.open = false;
      setOpen(false);
      menu.current.querySelector('summary')?.focus();
    }
  }

  function select(image?: PitchMedia) {
    setUploadError('');
    const cloud = image && assets.some(asset => asset.publicUrl === image.src);
    const fallback = cloud && (pitchMediaCatalog.find(photo => currentImages.has(pitchMediaIdentity(photo.src)))
      ?? pitchMediaCatalog.find(photo => available(photo.src)));
    onSelect(image && cloud ? { ...image, origin: 'library-selection', ...(fallback && { fallbackSrc: fallback.src }) } : image);
    close();
  }

  async function processUploadedFile(file?: File) {
    if (!file) return;
    try {
      const dataUrl = await fileToPitchDataUrl(file);
      const cleanName = buildingName || file.name.replace(/\.[^.]+$/, '').trim() || '本地实拍图';
      if (!available(dataUrl)) throw new Error('这张图片已用于其他位置。');
      select({ src: dataUrl, alt: cleanName, origin: 'client-upload' });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片上传失败，请重试。');
    }
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    await processUploadedFile(file);
  }

  function commitSearch(value: string) {
    setSearch(value);
    setLimit(24);
  }

  const drawerDialog = open && <dialog ref={drawer} className={styles.mediaDrawer} aria-label="视觉素材库"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2>视觉素材库</h2><button type="button" aria-label="关闭图库" onClick={close}>关闭</button></header>
    {currentTab !== 'upload' && <input type="search" className={styles.gallerySearch}
      aria-label="搜索图片" placeholder="搜索商圈、行业或关键词" value={keywords}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={event => {
        composing.current = false;
        setKeywords(event.currentTarget.value);
        commitSearch(event.currentTarget.value);
      }}
      onChange={event => {
        const value = event.currentTarget.value;
        setKeywords(value);
        if (!composing.current) commitSearch(value);
      }} />}
    <div className={styles.galleryTabs} role="group" aria-label="图库分类">
      {pickerTabs.filter(([value]) => !buildingName || value === 'authorized' || value === 'upload').map(([value, name]) => <button type="button" key={value} aria-pressed={currentTab === value}
        onClick={() => { composing.current = false; setTab(value); commitSearch(keywords); }}>{name}</button>)}
    </div>
    {currentTab === 'upload' ? <div className={styles.galleryUpload}>
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden
        aria-label="选择本地图片文件" onChange={event => void handleFileChange(event)} />
      <button type="button" className={styles.uploadPhotoBtn} onClick={() => fileInput.current?.click()}>
        <Upload size={15} aria-hidden="true" />上传本地图片
      </button>
      {uploadError && <p role="alert" className={styles.photoError}>{uploadError}</p>}
    </div> : gallery.length ? <div className={styles.galleryTiles}>
      {gallery.slice(0, limit).map((image, index) => <button type="button" key={currentTab === 'authorized' ? index : image.src}
        disabled={!available(image.src)} aria-pressed={images.some(item => item.src === image.src)} onClick={() => select(image)}>
        <Photo media={{ ...image, alt: '' }} /><span>{image.alt}{!available(image.src) && ' · 本稿已用'}</span>
      </button>)}
    </div> : <p aria-live={open ? 'polite' : undefined} className={styles.galleryEmpty}>{!query && currentTab === 'authorized' ? '暂无已获权的楼宇实景照' : '没有匹配的图片'}</p>}
    {gallery.length > limit && <button type="button" onClick={() => setLimit(value => value + 24)}>查看更多图片</button>}
    {actionPath && intelligence && images.length > 0 && <div className={styles.galleryFoot}>
      {images.map((image, index) => <button type="button" className={styles.photoAiAction} key={index}
        disabled={intelligence.disabled} aria-label={`AI 换图 · ${image.alt}`} onClick={() => {
          close();
          intelligence.replace(multiple ? `${actionPath}.${index}` : actionPath);
        }}>
        <Sparkles size={15} aria-hidden="true" />{multiple && images.length > 1 ? `AI 更换第 ${index + 1} 张图` : 'AI 换图'}
      </button>)}
    </div>}
    {images.length > 0 && <div className={styles.galleryFoot}>
      <button type="button" className={styles.danger} onClick={() => select()}>{multiple ? '移除全部图片' : '移除图片'}</button>
    </div>}
  </dialog>;

  return <details ref={menu} className={styles.photoPicker} data-photo-picker data-pitch-layer data-preview={Boolean(preview)}
    data-drop-active={dropping || undefined}
    onDragOver={preview ? event => {
      if (!event.dataTransfer?.types?.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDropping(true);
    } : undefined}
    onDragLeave={preview ? event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setDropping(false);
    } : undefined}
    onDrop={preview ? event => {
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      event.preventDefault();
      setDropping(false);
      void processUploadedFile(file);
    } : undefined}
    onToggle={event => setOpen(event.currentTarget.open)} onKeyDown={event => {
      if (event.key === 'Escape' && menu.current?.open && !composing.current && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); }
    }}>
    <summary className={preview ? styles.photoTrigger : styles.textButton} aria-label={label}
      onClick={event => { if (!event.defaultPrevented) setOpen(!menu.current?.open); }}>
      {preview ? <>
        {preview}
        <span className={styles.photoEditPill} aria-hidden="true">
          <ImagePlus size={13} aria-hidden="true" /><span>点击换图 · 拖动调构图</span>
        </span>
        {dropping && <span className={styles.photoDropHint} aria-hidden="true">松开即可替换图片</span>}
      </> : <><ImagePlus size={16} aria-hidden="true" />{images.length ? '换图片' : '加图片'}</>}
    </summary>
    {drawerDialog}
  </details>;
}

const percent = (value: number) => `${value}%`;

function Chart({ chart, colors, heading }: { chart: PitchChart; colors: readonly string[]; heading?: ReactNode }) {
  const language = useContext(CanvasLanguage);
  const theme: CommercialColors = {
    language, palette: { canvas: 'var(--slide-canvas)', surface: 'var(--slide-surface)', soft: 'var(--slide-soft)',
      ink: 'var(--slide-ink)', secondary: 'var(--slide-secondary)', accent: 'var(--slide-accent)', line: 'var(--slide-line)' },
    chartColors: [colors[0], colors[1], colors[2], colors[3]], highlightSoft: 'var(--slide-highlight)',
  };
  if (typeof ResizeObserver !== 'undefined') return <div style={{ minWidth:0 }}>{heading}<StudioChart chart={chart}/></div>;
  if (!isAdvancedChart(chart)) return <LegacyChart chart={chart} theme={theme} />;
  const legendColors = stackedLegendColors(theme);
  return <figure className={styles.openChart}>
    {heading ? <figcaption className={styles.summaryChartHeading}>
      <span>{heading} · {chart.unit}</span>
      <span className={styles.summaryLegend} aria-label="图例">{chart.series.map((series, i) => <span key={i}>
        <i style={{ background: legendColors[i] }} aria-hidden="true" />{series.name}</span>)}</span>
    </figcaption> : chart.type !== 'waterfall' && <figcaption>{chart.unit}</figcaption>}
    <CommercialFigure label={chart.series.map(series => series.name).join('、')} accent={theme.palette.accent}
      layout={box => layoutChartGraphic(chart, box, theme, !heading)} />
  </figure>;
}

const chartNames: Record<PitchChart['type'], string> = {
  bar: '柱状图', line: '折线图', 'stacked-bar': '竖向堆叠柱', 'horizontal-bar': '横向条形图',
  area: '面积图', radar: '多维雷达', bubble: '气泡定位', scatter: '散点定位', donut: '占比圆环', combo: '双轴组合图', waterfall: '瀑布桥接',
};

function ChartSettings({ chart, onChange }: { chart: PitchChart; onChange: (chart: PitchChart) => void }) {
  const [invalid, setInvalid] = useState<{ source: PitchChart; candidate: PitchChart; message: string }>();
  const preserved = useCanvasInput('chart', chart);
  const moveCells = useChartCells();
  const pending = invalid?.source === chart ? invalid : preserved.input?.chart
    ? { candidate: preserved.input.chart, message: '已恢复编辑中的图表，请补全名称、单位或数值。' } : undefined;
  const draft = pending?.candidate ?? chart;
  const waterfall = draft.type === 'waterfall';
  const pointChart = draft.type === 'bubble' || draft.type === 'scatter';
  const extras = (['xAxis', 'size', 'changes'] as const).flatMap(key => draft[key] ? [{ key, measure: draft[key]! }] : []);
  const fixedSeries = pointChart || waterfall || draft.type === 'donut' || draft.type === 'combo';
  const last = draft.categories.length - 1;
  function update(patch: Partial<PitchChart>) {
    const candidate = { ...draft, ...patch };
    if (candidate.type === 'waterfall') {
      const values = candidate.series[0].values.slice(0, -1);
      candidate.series = [{ ...candidate.series[0], values: [...values, values.reduce((a, b) => a + b, 0)] }];
    }
    const result = pitchChartSchema.safeParse(candidate);
    if (result.success) {
      setInvalid(undefined);
      preserved.set();
      onChange(candidate);
    } else {
      const issue = result.error.issues[0];
      preserved.set({ chart: candidate });
      setInvalid({ source: chart, candidate, message: issue.code === 'too_small' ? '请填写名称或单位' : issue.message });
    }
  }

  function setType(type: PitchChart['type']) {
    const categories = [...draft.categories];
    let series = draft.series;
    if (type === 'combo') series = [series[0], series[1] ?? { name: '第二序列', values: categories.map(() => 0) }];
    if (type === 'donut' || type === 'waterfall' || type === 'bubble' || type === 'scatter') series = series.slice(0, 1);
    if (type === 'waterfall' && categories.length < 3) {
      while (categories.length < 2) categories.push('变动项');
      categories.push('合计');
      series = [{ ...series[0], values: categories.map((_, i) => series[0].values[i] ?? 0) }];
    }
    update({ type, series, categories, stacked: type === 'bar' ? draft.stacked : undefined,
      secondaryUnit: type === 'combo' ? (draft.secondaryUnit || '数值') : undefined,
      budget: type === 'waterfall' ? draft.budget : undefined, budgetLabel: type === 'waterfall' ? draft.budgetLabel : undefined,
      changes: type === 'horizontal-bar' ? draft.changes : undefined,
      xAxis: type === 'scatter' || type === 'bubble' ? draft.xAxis ?? { name: '横轴', unit: '数值', values: categories.map(() => 0) } : undefined,
      size: type === 'bubble' ? draft.size ?? { name: '规模', unit: '数值', values: categories.map(() => 1) } : undefined });
  }

  function addCategory() {
    const index = waterfall ? last : draft.categories.length;
    moveCells('row', index, 1);
    update({
      ...Object.fromEntries(extras.map(({ key, measure }) => [key, { ...measure, values: [...measure.values.slice(0, index), 0, ...measure.values.slice(index)] }])),
      categories: [...draft.categories.slice(0, index), waterfall ? '变动项' : '新分类', ...draft.categories.slice(index)],
      series: draft.series.map(series => ({ ...series, values: [...series.values.slice(0, index), 0, ...series.values.slice(index)] })),
      focusIndex: draft.focusIndex !== undefined && draft.focusIndex >= index ? draft.focusIndex + 1 : draft.focusIndex,
    });
  }

  function removeCategory(index: number) {
    moveCells('row', index, -1);
    const focus = draft.focusIndex;
    update({ categories: removeAt(draft.categories, index),
      ...Object.fromEntries(extras.map(({ key, measure }) => [key, { ...measure, values: removeAt(measure.values, index) }])),
      series: draft.series.map(series => ({ ...series, values: removeAt(series.values, index) })),
      focusIndex: focus === undefined || focus === index ? undefined : focus > index ? focus - 1 : focus });
  }

  return <CanvasDataEditor label="编辑图表" onClose={() => setInvalid(undefined)}>
    <div className={styles.dataFields}>
      <label>图表类型 <select value={draft.type} onChange={event => setType(event.currentTarget.value as PitchChart['type'])}>
        {Object.entries(chartNames).map(([type, name]) => <option value={type} key={type}>{name}</option>)}</select></label>
      <label>图表单位 <input aria-label="图表单位" value={draft.unit} onChange={event => update({ unit: event.target.value })} /></label>
      {draft.type === 'combo' && <label>右轴单位 <input aria-label="右轴单位" value={draft.secondaryUnit ?? ''} onChange={event => update({ secondaryUnit: event.target.value })} /></label>}
      {extras.map(({ key, measure }) => {
        const label = { xAxis: '横轴', size: '气泡大小', changes: '排名变动' }[key];
        return <div key={key}><label>{label}名称 <input value={measure.name}
          onChange={event => update({ [key]: { ...measure, name: event.target.value } })} /></label>
          <label>{label}单位 <input value={measure.unit}
            onChange={event => update({ [key]: { ...measure, unit: event.target.value } })} /></label></div>;
      })}
      {waterfall && <label>预算上限 <input type="number" step="any" min={-maxChartValue} max={maxChartValue} value={draft.budget ?? ''} onChange={event => {
        const { value, valueAsNumber, validity } = event.currentTarget;
        if (!value || (validity.valid && Number.isFinite(valueAsNumber))) update({ budget: value ? valueAsNumber : undefined });
      }} /></label>}
    </div>
    <div className={styles.dataSeries}>
      {draft.series.map((series, index) => <div className={styles.chartSeriesEdit} key={index}>
        <label>{`序列 ${index + 1}`} <input aria-label={`图表序列 ${index + 1} 名称`} value={series.name}
          onChange={event => update({ series: draft.series.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} /></label>
        {!fixedSeries && draft.series.length > 1 && <button type="button" aria-label={`移除序列 ${index + 1}`}
          onClick={() => { moveCells('column', index, -1); update({ series: removeAt(draft.series, index) }); }}><X size={15} aria-hidden="true" /></button>}
      </div>)}
      {!fixedSeries && draft.series.length < 4 && <button type="button" onClick={() =>
        update({ series: [...draft.series, { name: '新序列', values: draft.categories.map(() => 0) }] })}>添加序列</button>}
    </div>
    <div className={styles.dataTableScroll}>
      <table className={styles.dataTable}>
        <thead><tr><th scope="col">分类</th>{draft.series.map((series, i) => <th scope="col" key={i}>{series.name || `序列 ${i + 1}`}</th>)}{extras.map(({ key, measure }) => <th key={key}>{measure.name}（{measure.unit}）</th>)}<th scope="col" aria-label="行操作" /></tr></thead>
        <tbody>{draft.categories.map((category, index) => <tr key={index}>
          <td><input aria-label={`图表分类 ${index + 1}`} value={category} onChange={event =>
            update({ categories: draft.categories.map((item, i) => index === i ? event.target.value : item) })} /></td>
          {draft.series.map((item, j) => <td key={j}>{waterfall && index === last
            ? <output aria-label="自动计算合计">{numberText(item.values[index])}</output>
            : <InlineNumber slot={'chart:' + index + ':' + j} label={`${category} · ${item.name}`} value={item.values[index]}
              min={draft.type === 'donut' ? 0 : -maxChartValue} max={maxChartValue}
              onChange={value => update({ series: draft.series.map((series, i) =>
                i === j ? { ...series, values: series.values.map((previous, k) => k === index ? value : previous) } : series,
              ) })} />}</td>)}
          {extras.map(({ key, measure }) => <td key={key}><InlineNumber slot={'chart:' + index + ':' + key} label={`${category} · ${measure.name}`}
            value={measure.values[index]} min={key === 'size' ? 0 : -maxChartValue} max={maxChartValue}
            onChange={value => update({ [key]: { ...measure, values: measure.values.map((old, i) => i === index ? value : old) } })} /></td>)}
          <td>{draft.categories.length > (waterfall ? 3 : 1) && (!waterfall || (index > 0 && index < last)) &&
            <button type="button" aria-label={`删除图表分类 ${index + 1}`} onClick={() => removeCategory(index)}><X size={15} aria-hidden="true" /></button>}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {draft.categories.length < 8 && <button type="button" onClick={addCategory}>添加分类</button>}
    {pending && <p role="alert">{pending.message}</p>}
  </CanvasDataEditor>;
}

function LegacyChart({ chart, theme }: { chart: PitchChart; theme: CommercialColors }) {
  const { chartColors: colors } = theme;
  const { min, max, unit } = pitchChartScale(chart);
  const span = max - min;
  const y = (value: number) => 100 * (max - value) / span;
  const step = 100 / chart.categories.length;
  const x = (index: number) => step * (index + .5);
  const ticks = Array.from({ length: Math.min(10, Math.round(span / unit) + 1) }, (_, i) => min + i * unit);
  const groupWidth = step * .57;
  const barWidth = chart.stacked ? groupWidth : groupWidth / chart.series.length;
  const showValues = chart.type === 'line' && chart.series.length <= 2 && chart.categories.length <= 4
    && chart.series.every(series => series.values.every(value => numberText(value).length <= 6));

  return <figure className={styles.chart}>
    <figcaption>{chart.unit}</figcaption>
    <div className={styles.chartArea}>
      <div className={styles.chartAxis} style={{ '--axis-chars': Math.max(2, ...ticks.map(tick => numberText(tick).length)) } as CSSProperties}>
        {ticks.map(tick => <span key={tick} style={{ top: percent(y(tick)) }}>{numberText(tick)}</span>)}
      </div>
      <div className={styles.chartColumn}>
        <div className={styles.plot}>
          <svg role="img" aria-label={`${chart.unit}，${chart.series.map(({ name }) => name).join('、')}`}>
            {ticks.map(tick => <line key={tick} x1="0" x2="100%" y1={percent(y(tick))} y2={percent(y(tick))}
              stroke="var(--slide-line)" strokeWidth={1} />)}
            {chart.type === 'line' ? chart.series.map(({ name, values }, seriesIndex) => (
              <g key={seriesIndex} stroke={colors[seriesIndex]}>
                {values.slice(1).map((value, i) => <line key={i}
                  x1={percent(x(i))} y1={percent(y(values[i]))} x2={percent(x(i + 1))} y2={percent(y(value))}
                  strokeWidth={2.5} strokeLinecap="round" />)}
                {values.map((value, i) => <circle key={i}
                  cx={percent(x(i))} cy={percent(y(value))} r={4} fill="var(--slide-canvas)" strokeWidth={2.5}>
                  <title>{`${chart.categories[i]} · ${name} · ${numberText(value)}`}</title>
                </circle>)}
              </g>
            )) : chart.categories.map((category, i) => {
              let positive = 0;
              let negative = 0;
              return <g key={i}>{chart.series.map(({ name, values }, j) => {
                const value = values[i];
                const start = chart.stacked ? (value < 0 ? negative : positive) : 0;
                if (value >= 0) positive += value;
                else negative += value;
                return <rect key={j} fill={pitchChartPointColor(chart, theme, i, j)}
                  x={percent(x(i) - groupWidth / 2 + (chart.stacked ? 0 : j * barWidth))}
                  y={percent(Math.min(y(start), y(start + value)))}
                  width={percent(barWidth)} height={percent(Math.abs(y(start) - y(start + value)))}>
                  <title>{`${category} · ${name} · ${numberText(value)}`}</title>
                </rect>;
              })}</g>;
            })}
          </svg>
          {showValues && chart.series.flatMap(({ values }, j) => values.map((value, i) => {
            const other = chart.series[1 - j]?.values[i];
            const below = other !== undefined && Math.abs(y(other) - y(value)) < 16
              && (value < other || (value === other && j === 1));
            return <span key={`${j}-${i}`} className={styles.pointValue}
              data-below={below} style={{ left: percent(x(i)), top: percent(y(value)) }}>{numberText(value)}</span>;
          }))}
        </div>
        <div className={styles.categories} style={{ '--categories': chart.categories.length } as CSSProperties}>
          {chart.categories.map((name, i) => <span key={i}>{name}</span>)}
        </div>
      </div>
    </div>
    <ul className={styles.legend}>{chart.series.map(({ name }, i) => (
      <li key={i}><span style={{ background: chart.type === 'bar' ? pitchBarSeriesColor(chart, theme, i) : colors[i] }} />{name}</li>
    ))}</ul>
    {chart.type === 'line' && !showValues && <details className={styles.chartDetails} data-pitch-layer>
      <summary className={styles.textButton}>查看数值</summary>
      <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="图表数值">
        <table className={styles.table}>
          <thead><tr><th scope="col">期间</th>{chart.series.map(({ name }, i) => <th key={i} scope="col">{name}</th>)}</tr></thead>
          <tbody>{chart.categories.map((name, i) => <tr key={i}>
            <th scope="row">{name}</th>{chart.series.map(({ values }, j) => <td key={j}>{numberText(values[i])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
  </figure>;
}

function FactList({ items, onChange, label, className, primary, removable = false }: {
  items: Fact[];
  onChange: (items: Fact[]) => void;
  label: string;
  className?: string;
  primary?: boolean;
  removable?: boolean;
}) {
  return <dl className={className ?? styles.facts}>{items.map((item, index) => {
    const edit = (patch: Partial<typeof item>) => onChange(items.map((fact, i) => i === index ? { ...fact, ...patch } : fact));
    return <div key={index} className={removable ? styles.itemRow : undefined} data-primary={primary && index === items.length - 1}>
      <dt><InlineText label={`${label}参数 ${index + 1} 名称`} value={item.label} onChange={value => edit({ label: value })} /></dt>
      <dd><InlineText label={`${label}参数 ${index + 1} 数值`} value={item.value} onChange={value => edit({ value })} /></dd>
      {removable && <dd className={styles.factAction}><ItemAction label={`删除${label} ${index + 1}`}
        onClick={() => onChange(removeAt(items, index))} /></dd>}
    </div>;
  })}</dl>;
}

function Spotlight({ slide, onChange, buildingPhotos }: {
  slide: SlideOf<'spotlight'>; onChange: Update<SlideOf<'spotlight'>>; buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const language = useContext(CanvasLanguage);
  const variant = resolveSpotlightVariant(slide);
  const image = variant !== 'data-only' ? slide.image : undefined;
  const picker = <PhotoPicker actionPath="image" images={slide.image ? [slide.image] : []}
    buildingPhotos={buildingPhotos} buildingName={plainPitchText(slide.buildingName)}
    preview={image && <Photo media={image.focalY==null?{...image,focalY:0}:image} propertyReference={{ language }} onFrame={next => onChange({ ...slide, image: next })} />} label={image ? '更换楼宇图片' : undefined}
    onSelect={next => onChange({
      ...slide, image: next,
      variant: !next ? 'data-only' : slide.variant === 'data-only' ? 'photo-left' : slide.variant,
    })} />;

  return <div className={styles.spotlight} data-layout={variant}>
    {image && <div className={styles.spotlightPhoto}>{picker}</div>}
    <div className={styles.spotlightText}>
      <section className={styles.factPanel}>
        {!image && <h3 className={styles.building}>
          <InlineText label="楼宇名称" value={slide.buildingName} onChange={buildingName => onChange({ ...slide, buildingName })} />
        </h3>}
        <FactList items={slide.facts} label="楼宇" primary={!image} onChange={facts => onChange({ ...slide, facts })} />
        {!image && picker}
      </section>
      <Notes actionRoot="highlights" items={slide.highlights} onChange={highlights => onChange({ ...slide, highlights })} className={styles.notesStack} />
    </div>
  </div>;
}

function ScoreBar({ value, color }: { value: number; color?: string }) {
  return <span className={styles.scoreBar} aria-hidden="true"><span style={{ width: percent(value), background: color }} /></span>;
}

const mobileComparisonQuery = '(max-width: 760px)';
const mobileComparisonSnapshot = () => window.matchMedia?.(mobileComparisonQuery).matches ?? false;
function subscribeToComparisonLayout(listener: () => void) {
  const query = window.matchMedia?.(mobileComparisonQuery);
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
}

function Comparison({ slide, onChange, nonOffice }: { slide: SlideOf<'comparison'>; onChange: Update<SlideOf<'comparison'>>; nonOffice: boolean }) {
  const tr = useCanvasCopy();
  const focusColumn = useRef<string | null>(null);
  const mobile = useSyncExternalStore(subscribeToComparisonLayout, mobileComparisonSnapshot, () => false);
  const [optionIndex, setOptionIndex] = useState(0);
  const { columns, options } = slide;
  const generic = nonOffice || Boolean(slide.rowHeading);
  const transposed = slide.variant === 'matrix-transposed';
  const rowHeading = slide.rowHeading ?? (generic ? tr('项目', 'Item') : tr('楼宇', 'Building'));
  const selectedIndex = Math.max(0, Math.min(optionIndex, options.length - 1));
  const selected = options[selectedIndex];
  const canRemoveOption = options.length > (generic ? 1 : 2);
  const canAddOption = options.length < (generic && slide.variant === 'matrix-table' ? 6 : 4);
  const canRemoveColumn = columns.length > 1;

  const matrix = transposed || generic && (slide.variant === 'matrix-table' || columns.length > PITCH_COMPARISON_HORIZONTAL_LIMIT)
    ? pitchGenericMatrix(slide, rowHeading) : undefined;
  const matrixStyle = matrix ? { '--matrix-row': `${matrix.rowHeight / 9.6}cqw` } as CSSProperties : undefined;

  function addColumn() {
    if (columns.length >= MAX_PITCH_COMPARISON_COLUMNS) return;
    const key = crypto.randomUUID();
    focusColumn.current = key;
    onChange({ ...slide, columns: [...columns, { key, label: generic ? tr('新增列', 'New column') : '新项目' }] });
  }

  function editOption(index: number, patch: Partial<(typeof options)[number]>) {
    onChange({ ...slide, options: options.map((option, i) => i === index ? { ...option, ...patch } : option) });
  }

  function removeColumn(key: string) {
    if (columns.length <= 1) return;
    onChange({
      ...slide,
      columns: columns.filter(item => item.key !== key),
      options: options.map(option => {
        const nextValues = { ...option.values };
        delete nextValues[key];
        return { ...option, values: nextValues };
      }),
    });
  }

  function addOption() {
    if (mobile) setOptionIndex(options.length);
    onChange({ ...slide, options: [...options, { name: generic ? tr('新增项目', 'New item') : '待核验楼宇', values: {} }] });
  }

  function removeOption(index: number) {
    if (index <= selectedIndex) setOptionIndex(Math.max(0, selectedIndex - 1));
    onChange({ ...slide, options: removeAt(options, index) });
  }

  function columnLabel(column: (typeof columns)[number]) {
    return <InlineText label={generic ? `${tr('列标题', 'Column heading')} · ${column.label}` : `对比项目：${column.label}`} value={column.label}
      inputRef={element => {
        if (element && focusColumn.current === column.key) {
          focusColumn.current = null;
          element.focus();
          element.select();
        }
      }}
      onChange={label => onChange({
        ...slide, columns: columns.map(item => item.key === column.key ? { ...item, label } : item),
      })} />;
  }

  function rowName(index: number) {
    return <InlineText label={`${generic ? rowHeading : tr('楼宇名称', 'Building name')} ${index + 1}`} value={options[index].name}
      onChange={name => editOption(index, { name })} />;
  }

  function cell(index: number, { key, label, numeric }: (typeof columns)[number]) {
    const option = options[index];
    const missingNumber = numeric && option.values[key] === '—';
    return <InlineText label={`${plainPitchText(option.name)} · ${plainPitchText(label).replace(/\n/g, ' ')}`}
      value={Object.hasOwn(option.values, key) ? String(option.values[key]) : ''} placeholder={generic ? undefined : "—"} hideEmpty={generic && !missingNumber}
      onChange={value => {
        const values = { ...option.values, [key]: value };
        if (!value.trim()) delete values[key];
        editOption(index, { values });
      }} />;
  }

  const recommendation = <span className={styles.recommended}>{tr('首选推荐', 'Preferred')}</span>;
  return <div className={styles.comparison} data-generic={(!mobile && Boolean(matrix)) || undefined} data-wide={(!mobile && matrix?.wide) || undefined}>
    {mobile ? selected && <section className={styles.comparisonEditor} data-comparison-editor>
      <div className={styles.comparisonSwitch} role="group" aria-label={generic ? tr('切换项目', 'Switch item') : tr('切换楼宇', 'Switch building')}>
        {options.map((option, index) => <button key={index} type="button" aria-pressed={index === selectedIndex}
          onClick={() => setOptionIndex(index)}>{plainPitchText(option.name) || `${rowHeading} ${index + 1}`}</button>)}
      </div>
      {generic && <div className={styles.comparisonField}>
        <span>{tr('首列标题', 'First column heading')}</span>
        <InlineText label={tr('首列标题', 'First column heading')} value={rowHeading}
          onChange={rowHeading => onChange({ ...slide, rowHeading })} />
      </div>}
      <h3 className={styles.comparisonName}>{rowName(selectedIndex)}</h3>
      {selected.recommended && recommendation}
      {slide.variant === 'score-cards' && selected.score !== undefined && <div className={styles.scoreLine}>
        <ScoreBar value={selected.score} /><strong>{numberText(selected.score)}</strong>
      </div>}
      <dl>{columns.map(column => <div className={styles.comparisonField} key={column.key}>
        <dt>{columnLabel(column)}</dt>
        <dd data-numeric={column.numeric}>{cell(selectedIndex, column)}</dd>
      </div>)}</dl>
    </section> : (matrix || !options.length || slide.variant === 'matrix-table' || columns.length > PITCH_COMPARISON_HORIZONTAL_LIMIT) ? (
      <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={generic ? tr('对照表', 'Comparison table') : tr('楼宇对比表', 'Building comparison')}>
        <table className={`${styles.table} ${styles.comparisonTable}`} style={matrixStyle}>
          {matrix && <colgroup>{matrix.columns.map(({ width }, i) =>
            <col key={i} style={{ width: `${width / 8.64}%` }} />)}</colgroup>}
          {transposed ? <>
            <thead><tr><th scope="col"><InlineText label={tr('首列标题', 'First column heading')} value={rowHeading}
              onChange={rowHeading => onChange({ ...slide, rowHeading })} /></th>
              {options.map((option, i) => <th scope="col" key={i}>{rowName(i)}{option.recommended && recommendation}</th>)}</tr></thead>
            <tbody>{columns.map(column => <tr key={column.key}>
              <th scope="row">{columnLabel(column)}</th>{options.map((_, i) =>
                <td key={i} data-numeric={column.numeric}>{cell(i, column)}</td>)}
            </tr>)}</tbody>
          </> : <>
          <thead><tr><th scope="col">{generic
            ? <InlineText label={tr('首列标题', 'First column heading')} value={rowHeading}
              onChange={rowHeading => onChange({ ...slide, rowHeading })} />
            : rowHeading}</th>{columns.map(column =>
            <th key={column.key} scope="col" data-numeric={column.numeric}>{columnLabel(column)}</th>,
          )}</tr></thead>
          <tbody>{options.map(({ recommended }, index) => <tr key={index} data-recommended={recommended}>
            <th scope="row">{rowName(index)}{recommended && recommendation}</th>{columns.map(column =>
              <td key={column.key} data-numeric={column.numeric}>{cell(index, column)}</td>,
            )}
          </tr>)}</tbody>
          </>}
        </table>
      </div>
    ) : <div className={styles.comparisonCards} data-count={options.length} data-layout={slide.variant}>
      {options.map(({ score, recommended }, index) => <section key={index} data-recommended={recommended}>
        <h3>{rowName(index)}</h3>
        {recommended && recommendation}
        {slide.variant === 'score-cards' && score !== undefined && <div className={styles.scoreLine}>
          <ScoreBar value={score} /><strong>{numberText(score)}</strong>
        </div>}
        <dl>{columns.map(column => <div key={column.key}>
          <dt>{columnLabel(column)}</dt><dd data-numeric={column.numeric}>{cell(index, column)}</dd>
        </div>)}</dl>
      </section>)}
    </div>}
    {!options.length && <p>{tr('暂无可比数据', 'No comparable data')}</p>}
    <div className={styles.comparisonActions}>
      <button type="button" onClick={addColumn} disabled={columns.length >= MAX_PITCH_COMPARISON_COLUMNS}
        title={columns.length >= MAX_PITCH_COMPARISON_COLUMNS ? '每页最多对比十项' : undefined}>
        <Plus size={16} aria-hidden="true" />{mobile ? tr('添加指标', 'Add metric') : tr('加一列', 'Add column')}
      </button>
      {canAddOption && <button type="button" onClick={addOption}>
        <Plus size={16} aria-hidden="true" />{generic ? tr('新增一行', 'Add row') : tr('添加对比方案', 'Add option')}
      </button>}
    </div>
    {(canRemoveOption || canRemoveColumn) && <details className={styles.comparisonManage}>
      <summary><Trash2 size={16} aria-hidden="true" />{tr('管理对比项', 'Manage comparison')}</summary>
      {canRemoveOption && <ul aria-label={generic ? tr('移除项目', 'Remove item') : tr('移除楼宇', 'Remove building')}>
        {(mobile ? [selectedIndex] : options.map((_, i) => i)).map(i => <li key={i}>
          <button type="button" aria-label={`${generic ? tr('删除行', 'Remove row') : tr('删除对比方案', 'Remove option')} ${i + 1}`}
            onClick={() => removeOption(i)}>{tr('移除', 'Remove')} {plainPitchText(options[i].name)}</button>
        </li>)}
      </ul>}
      {canRemoveColumn && <ul aria-label={tr('删除指标', 'Remove metric')}>
        {columns.map(column => <li key={column.key}>
          <button type="button" aria-label={`${tr('删除列', 'Remove column')} ${plainPitchText(column.label)}`}
            onClick={() => removeColumn(column.key)}>{tr('删除', 'Remove')} {plainPitchText(column.label)}</button>
        </li>)}
      </ul>}
    </details>}

  </div>;
}

function CostModel({ slide, colors }: { slide: SlideOf<'cost-model'>; colors: readonly string[] }) {
  const tr = useCanvasCopy();
  const language = useContext(CanvasLanguage);
  const assumptions = currentLeaseCostAssumptions(slide);
  const { rows, summary } = computeLeaseCostModel(assumptions, slide.candidates);
  const preferred = rows.findIndex(row => row.buildingName === slide.recommendedBuilding);
  const ledger = slide.variant === 'assumption-ledger';
  const executive = slide.variant === 'executive-ledger';
  const currency = tr('万元', 'RMB 10k');
  const area = language === 'en' ? 'm²' : '㎡';
  const months = tr('月', 'mo');
  const assumptionText = `${tr('装修', 'Fit-out')} ${numberText(assumptions.fitOutPerSqm)} ${tr('元/㎡', 'RMB/m²')} · ${tr('押金', 'Deposit')} ${numberText(assumptions.depositMonths)} ${months}`;
  const headers = ledger
    ? [tr('报价 / 元每平每天', 'Rent / RMB/m²/day'), tr('物业 / 元每平每月', 'Fees / RMB/m²/mo'), tr('免租 / 月', 'Rent-free / mo'),
      tr('递增 / %每年', 'Escalation / %/yr'), tr('装修 / 元每平', 'Fit-out / RMB/m²'), `${tr('押金', 'Deposit')}\n${currency}`]
    : [tr('经常性', 'Recurring'), tr('装修', 'Fit-out'), tr('合计', 'Total'), tr('月均', 'Monthly'), tr('较最低', 'Gap')].map(label => `${label}\n${currency}`);

  return <>
    {executive && summary.lowestTotalCost !== null ? (
      <dl className={`${styles.metrics} ${styles.costBand}`}>
        <div><dt>{tr('最低总成本', 'Lowest cost')}</dt><dd>{pitchCostWan(summary.lowestTotalCost)} {currency}</dd><dd>{summary.lowestCostBuilding}</dd></div>
        <div><dt>{tr('方案最大差额', 'Cost spread')}</dt><dd>{pitchCostDecimal(summary.spreadWan)} {currency}</dd></div>
        <div><dt>{slide.scenarioAssumptions ? tr('情景假设', 'Scenario basis') : tr('测算口径', 'Basis')}</dt><dd>{numberText(assumptions.areaSqm)} {area} / {numberText(assumptions.termMonths)} {months}</dd><dd>{assumptionText}</dd></div>
      </dl>
    ) : <p className={styles.costAssumptions}>
      {slide.scenarioAssumptions && `${tr('情景假设', 'Scenario basis')} · `}{numberText(assumptions.areaSqm)} {area} · {numberText(assumptions.termMonths)} {months} · {assumptionText}
    </p>}
    <div className={styles.costGrid} data-layout={slide.variant}>
      <Chart chart={{ ...pitchCostChart(rows, language), focusIndex: preferred >= 0 ? preferred : undefined }} colors={colors} />
      <div className={styles.costResults}>
        {!executive && <h3>{ledger ? tr('楼宇条款', 'Lease terms') : tr('支出与排名', 'Cost ranking')}</h3>}
        <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={ledger ? tr('楼宇条款', 'Lease terms') : tr('支出与排名', 'Cost ranking')}>
          <table className={`${styles.table} ${styles.costTable}`}>
            <thead><tr><th scope="col">{tr('楼宇', 'Building')}</th>{headers.map(header =>
              <th key={header} scope="col" data-numeric="true">{header}</th>,
            )}</tr></thead>
            <tbody>{rows.map(row => {
              const cells = ledger
                ? [pitchCostDecimal(row.quoteRentPerSqmDay), pitchCostDecimal(row.managementFeePerSqmMonth),
                  numberText(row.rentFreeMonths), numberText(row.annualEscalationPct), pitchCostDecimal(row.appliedFitOutPerSqm),
                  pitchCostWan(row.estimatedDeposit)]
                : [pitchCostWan(row.recurringCost), pitchCostWan(row.fitOutCost), pitchCostWan(row.totalCost),
                  pitchCostWan(row.monthlyAverageCost), row.rank === 1 ? '—' : pitchCostDecimal(row.differenceToLowestWan)];
              return <tr key={row.rank} data-recommended={preferred >= 0 ? row.rank === preferred + 1 : executive && row.rank === 1}>
                <th scope="row"><span className={styles.rank}>{row.rank}</span>{row.buildingName}</th>
                {cells.map((value, i) => <td key={i} data-numeric="true">{value}</td>)}
              </tr>;
            })}</tbody>
          </table>
        </div>
        {summary.lowestTotalCost !== null && <p className={executive ? styles.visuallyHidden : styles.lowest} aria-live="polite">
          {summary.lowestCostBuilding}最低，为 {pitchCostWan(summary.lowestTotalCost)} 万元
        </p>}
      </div>
    </div>
  </>;
}

function Timeline({ slide, onChange, nonOffice }: { slide: SlideOf<'timeline'>; onChange: Update<SlideOf<'timeline'>>; nonOffice: boolean }) {
  const vertical = nonOffice || usesVerticalPitchTimeline(slide.milestones);
  return <div className={styles.itemGroup} data-timeline-body={vertical || undefined}><ol className={styles.timeline} data-layout={slide.variant} data-vertical={vertical || undefined}
    style={{ '--milestones': slide.milestones.length } as CSSProperties}>
    {slide.milestones.map((item, index) => {
      const edit = (patch: Partial<typeof item>) => onChange({
        ...slide, milestones: slide.milestones.map((milestone, i) => i === index ? { ...milestone, ...patch } : milestone),
      });
      return <li key={index} className={styles.itemRow} data-no-title={!visiblePitchCopy(item.heading) || undefined}>
        <div className={styles.period}><InlineText label={`第 ${index + 1} 项时间`} value={item.period} onChange={period => edit({ period })} /></div>
        <h3><InlineText hideEmpty actionPath={`milestones.${index}.heading`} label={`第 ${index + 1} 项标题`} value={item.heading} onChange={heading => edit({ heading })} /></h3>
        <p><InlineText hideEmpty actionPath={`milestones.${index}.body`} label={`第 ${index + 1} 项正文`} value={item.body} onChange={body => edit({ body })} /></p>
        {slide.milestones.length > 1 && <ItemAction label={`删除里程碑 ${index + 1}`} onClick={() =>
          onChange({ ...slide, milestones: removeAt(slide.milestones, index) })} />}
      </li>;
    })}
  </ol>{slide.milestones.length < 6 && <ItemAction add label="添加里程碑" onClick={() => onChange({
    ...slide, milestones: [...slide.milestones, { ...newNote(), period: '待排期' }],
  })} />}</div>;
}

function Freeform({ slide, onChange, buildingPhotos, nonOffice }: {
  nonOffice: boolean;
  slide: SlideOf<'freeform'>; onChange: Update<SlideOf<'freeform'>>; buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const language = useContext(CanvasLanguage);
  const images = slide.images ?? [];
  const gallery = slide.variant === 'gallery-strip';
  const quote = slide.variant === 'dark-quote-split' || slide.variant === 'dark-quote-wide';
  const story = !images.length && slide.variant === 'two-column-story';
  const [lead, ...rest] = slide.sections;
  const photos = <div className={styles.freeformPhotos}>
    <div className={styles.photoGrid} style={{ '--items': Math.max(1, images.length) } as CSSProperties}>
      {images.map((image, index) => <Photo key={index} media={image}
        onFrame={next => onChange({ ...slide, images: images.map((item, i) => i === index ? next : item) })} />)}
    </div>
    <PhotoPicker actionPath="images" images={images} multiple buildingPhotos={buildingPhotos} onSelect={image => {
      const next = !image ? [] : images.some(item => item.src === image.src)
        ? images.filter(item => item.src !== image.src) : [...images.slice(-2), image];
      onChange({ ...slide, images: next });
    }} />
  </div>;

  if (slide.variant === 'photo-essay' || slide.variant === 'photo-comparison' || slide.variant === 'decision-hero') {
    const hero = slide.variant === 'decision-hero';
    const backups = editorialPhotos(hero ? 1 : slide.sections.length, nonOffice);
    const edit = (i: number, patch: Partial<typeof lead>) => onChange({ ...slide,
      sections: slide.sections.map((section, index) => index === i ? { ...section, ...patch } : section) });
    const frame = (i: number) => {
      const media = images[i] ?? backups[i];
      const change = (next?: PitchMedia) => onChange({ ...slide, images: backups.map((fallback, j) => j === i ? next ?? fallback : images[j] ?? fallback) });
      return <PhotoPicker actionPath={`images.${i}`} images={[media]} buildingPhotos={buildingPhotos}
        preview={<Photo media={media} propertyReference={slide.variant === 'photo-comparison' && comparisonBuilding(slide.sections[i].heading) ? { language } : undefined} onFrame={change} />} onSelect={change} />;
    };
    if (hero) return <div className={styles.decisionHero}><section>
      {visiblePitchCopy(lead.heading) && <strong><InlineText label="核心数字" value={lead.heading} onChange={heading => edit(0, { heading })} /></strong>}
      <h2><InlineText actionPath="title" label="决策标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
      {lead.body !== slide.title && <p><InlineText label="决策依据" value={lead.body} onChange={body => edit(0, { body })} /></p>}
    </section>{frame(0)}</div>;
    return <div className={styles.editorialGallery} data-compare={slide.variant === 'photo-comparison'} style={{ '--items': slide.sections.length } as CSSProperties}>
      {slide.sections.map((section, i) => <section key={i} data-focus={slide.variant === 'photo-comparison' && i === recommendedColumn(slide.sections)}>
        {frame(i)}<h3>{slide.variant === 'photo-essay' && <span>{String(i + 1).padStart(2, '0')} </span>}
          <InlineText label="图注标题" value={section.heading} onChange={heading => edit(i, { heading })} /></h3>
        {(slide.variant === 'photo-comparison' ? section.body.split('\n') : [section.body]).map((line, row, lines) =>
          <p key={row} data-price={monetaryLine.test(line)}><InlineText label="图注" value={line} onChange={body =>
            edit(i, { body: lines.map((value, j) => j === row ? body : value).join('\n') })} /></p>)}</section>)}</div>;
  }
  return <div className={styles.freeform} data-layout={slide.variant} data-photos={images.length} data-aside={Boolean(images.length || rest.length)}
    data-compact={usesCompactPitchStory(slide) || undefined}>
    {gallery && photos}
    {quote ? <>
      <blockquote className={`${styles.darkPanel} ${styles.quote}`}>
        <span aria-hidden="true">“</span>
        <p><InlineText actionPath="sections.0.body" label="金句正文" value={lead.body} onChange={body => onChange({ ...slide, sections: [{ ...lead, body }, ...rest] })} /></p>
        <div><InlineText hideEmpty actionPath="sections.0.heading" label="金句标题" value={lead.heading} onChange={heading => onChange({ ...slide, sections: [{ ...lead, heading }, ...rest] })} /></div>
      </blockquote>
      <div className={styles.quoteAside}>
        {photos}
        <Notes actionRoot="sections" actionOffset={1} items={rest} bounds={[0, 3]} onChange={items => onChange({ ...slide, sections: [lead, ...items] })} className={styles.freeformNotes} />
      </div>
    </> : story ? <>
      <section className={styles.storyLead} data-aside={Boolean(rest.length)}>
        <h3><InlineText hideEmpty actionPath="sections.0.heading" label="主旨标题" value={lead.heading} onChange={heading => onChange({ ...slide, sections: [{ ...lead, heading }, ...rest] })} /></h3>
        <p><InlineText hideEmpty actionPath="sections.0.body" label="主旨正文" value={lead.body} onChange={body => onChange({ ...slide, sections: [{ ...lead, body }, ...rest] })} /></p>
      </section>
      <div className={styles.storyAside}>
        <Notes actionRoot="sections" actionOffset={1} items={rest} bounds={[0, 3]} onChange={items => onChange({ ...slide, sections: [lead, ...items] })} className={styles.freeformNotes} />
        {photos}
      </div>
    </> : <Notes actionRoot="sections" items={slide.sections} bounds={[1, 4]} onChange={sections => onChange({ ...slide, sections })} className={styles.freeformNotes} />}
    {!gallery && !quote && !story && photos}
  </div>;
}

type Metric = SlideOf<'kpi-showcase'>['metrics'][number];

function Metrics({ items, onChange, layout, limit = 4 }: {
  items: Metric[];
  onChange: (items: Metric[]) => void;
  layout?: string;
  limit?: number;
}) {
  return <div className={styles.itemGroup}><dl className={styles.metrics} data-layout={layout} style={{ '--items': items.length } as CSSProperties}>
    {items.map((item, index) => {
      const edit = (patch: Partial<Metric>) => onChange(items.map((metric, i) => i === index ? { ...metric, ...patch } : metric));
      return <div key={index} className={`${styles.itemRow} ${(layout === 'featured-metric' || layout === 'executive-metrics') && !index ? styles.darkPanel : ''}`}>
        <dt><InlineText label={`指标 ${index + 1} 名称`} value={item.label} onChange={label => edit({ label })} /></dt>
        <dd><InlineText label={`指标 ${index + 1} 数值`} value={item.value} onChange={value => edit({ value })} /></dd>
        {(item.detail || item.delta || layout === 'executive-metrics') && <dd className={styles.metricDetail}>
          <InlineText label={`指标 ${index + 1} 说明`} value={item.detail} onChange={detail => edit({ detail: detail || undefined })} />
          {item.delta && <span className={styles.metricDelta} style={{ color: /[-−]\s*\d/.test(item.delta) ? 'var(--slide-negative)' : /\+\s*\d/.test(item.delta) ? 'var(--slide-positive)' : undefined }}><InlineText label={`指标 ${index + 1} 变动`} value={item.delta}
            onChange={delta => edit({ delta: delta || undefined })} /></span>}
        </dd>}
        {items.length > 1 && <ItemAction label={`删除指标 ${index + 1}`} onClick={() => onChange(removeAt(items, index))} />}
      </div>;
    })}
  </dl>{items.length < limit && <ItemAction add label="添加指标" onClick={() => onChange([...items, { label: '待核验指标', value: '—' }])} />}</div>;
}

function Conclusion({ value, onChange, open }: { value: string; onChange: (value: string) => void; open?: boolean }) {
  return <p className={`${open ? styles.kpiConclusion : styles.darkPanel} ${styles.conclusion}`} data-empty-annotation={!visiblePitchCopy(value) || undefined}>
    <InlineText hideEmpty actionPath="conclusion" label="页面结论" value={value} onChange={onChange} />
  </p>;
}

function InlineNumber({ label, slot, value, min, max, integer, pad, onChange, onClear }: {
  slot?: string;
  label: string; value: number | null; min: number; max: number; integer?: boolean; pad?: boolean;
  onChange: (value: number) => void; onClear?: () => void;
}) {
  const [draft, setDraft] = useState<string>();
  const field = useCanvasInput(slot ?? label, value);
  return <input className={styles.inlineNumber} type="number" inputMode={integer ? 'numeric' : 'decimal'}
    aria-label={label} min={min} max={max} step={integer ? 1 : 'any'}
    value={draft ?? field.input?.text ?? (value === null ? '' : pad ? String(value).padStart(2, '0') : value)}
    onChange={event => {
      const input = event.currentTarget;
      setDraft(input.value);
      if (!input.value && !input.validity.badInput && onClear) { field.set(); onClear(); }
      else if (input.validity.valid && Number.isFinite(input.valueAsNumber)) { field.set(); onChange(input.valueAsNumber); }
      else field.set({ text: input.value });
    }}
    onBlur={() => setDraft(undefined)} />;
}

function PropertyGallery({ slide, onChange, buildingPhotos }: {
  slide: SlideOf<'property-gallery'>; onChange: Update<SlideOf<'property-gallery'>>; buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const language = useContext(CanvasLanguage);
  const { properties } = slide;
  const featured = slide.variant === 'featured-plus-two';
  const lead = Math.max(0, properties.findIndex(({ recommended }) => recommended));
  const indexes = properties.map((_, i) => i);
  const order = featured ? [lead, ...indexes.filter(i => i !== lead)] : indexes;

  return <div className={`${styles.propertyGallery} ${styles.itemGroup}`} data-featured={featured}
    style={{ '--items': properties.length, '--others': properties.length - 1 } as CSSProperties}>
    {order.map(index => {
      const item = properties[index];
      const edit = (patch: Partial<typeof item>) => onChange({ ...slide, properties: properties.map((property, i) =>
        i === index ? { ...property, ...patch } : property,
      ) });
      return <section key={index} className={`${styles.property} ${styles.itemRow}`} data-recommended={item.recommended}>
        <div className={styles.propertyPhoto}>
          <PhotoPicker actionPath={`properties.${index}.image`} images={item.image ? [item.image] : []} label={`更换${plainPitchText(item.name)}图片`}
            buildingPhotos={buildingPhotos} buildingName={plainPitchText(item.name)}
            preview={item.image && <Photo media={item.image} propertyReference={{ language }} onFrame={image => edit({ image })} />} onSelect={image => edit({ image })} />
          {item.recommended && <span className={styles.recommended}>{pitchCopy(language, '首选推荐', 'Preferred')}</span>}
        </div>
        <div className={styles.propertyInfo}>
          <h3><InlineText label={`候选楼宇 ${index + 1} 名称`} value={item.name} onChange={name => edit({ name })} /></h3>
          <FactList items={item.facts} label={`候选楼宇 ${index + 1} `} className={styles.propertyFacts} onChange={facts => edit({ facts })} />
        </div>
        {properties.length > 2 && <ItemAction label={`删除候选楼宇 ${index + 1}`} onClick={() =>
          onChange({ ...slide, properties: removeAt(properties, index) })} />}
      </section>;
    })}{properties.length < 4 && <ItemAction add label="添加候选楼宇" onClick={() =>
      onChange({ ...slide, properties: [...properties, { name: '待核验楼宇', image: pitchPhotos.facade,
        facts: [{ label: '区位', value: '—' }, { label: '带看重点', value: '核对交付条件' }] }] })} />}
  </div>;
}

function SummaryChart({ slide, onChange, colors }: {
  slide: SlideOf<'executive-summary'>; onChange: Update<SlideOf<'executive-summary'>>; colors: readonly string[];
}) {
  const tr = useCanvasCopy();
  const bars = slide.bars ?? [];
  const language = useContext(CanvasLanguage);
  const graphic = summaryStackedChart(slide, language);
  const update = (index: number, patch: Partial<(typeof bars)[number]>) =>
    onChange({ ...slide, bars: bars.map((bar, i) => i === index ? { ...bar, ...patch } : bar) });
  const heading = <InlineText label="对比图标题" value={slide.barsHeading ?? tr('方案对比', 'Cost comparison')} onChange={barsHeading => onChange({ ...slide, barsHeading })} />;
  const legend = slide.barsLegend ?? [tr('第一项', 'Series 1'), tr('第二项', 'Series 2')];
  return <div className={styles.summaryChart}>
    {graphic ? <Chart chart={graphic} colors={colors} heading={heading} /> : <h3>{heading}</h3>}
    <CanvasDataEditor label="编辑对比数据">
      <div className={styles.dataFields}>
        <label>图表单位 <input value={slide.barsUnit ?? graphic?.unit ?? ''} onChange={event =>
          onChange({ ...slide, barsUnit: event.target.value || undefined })} /></label>
        {legend.map((value, i) => <label key={i}>{`序列 ${i + 1} 名称`} <input value={value} onChange={event =>
          onChange({ ...slide, barsLegend: i ? [legend[0], event.target.value] : [event.target.value, legend[1]] })} /></label>)}
      </div>
      {bars.map((bar, index) => <div className={styles.commercialEditorField} key={index}>
        <input aria-label={`对比方案 ${index + 1} 名称`} value={plainPitchText(bar.name)}
          onChange={event => update(index, { name: event.target.value })} />
        <InlineNumber label={`方案 ${index + 1} 第一项数值`} min={0} max={Number.MAX_SAFE_INTEGER}
          value={bar.primary} onChange={primary => update(index, { primary })} />
        <InlineNumber label={`方案 ${index + 1} 第二项数值`} min={0} max={Number.MAX_SAFE_INTEGER}
          value={bar.secondary ?? 0} onChange={secondary => update(index, { secondary })} />
        <button type="button" aria-label={`移除对比方案 ${index + 1}`} disabled={bars.length < 2}
          onClick={() => onChange({ ...slide, bars: bars.filter((_, i) => i !== index) })}>移除</button>
      </div>)}
      {bars.length < 4 && <button type="button" onClick={() => onChange({
        ...slide, bars: [...bars, { name: '新方案', primary: 0, totalLabel: graphic?.unit === '万元' ? '0 万元' : '0' }],
      })}>加一项</button>}
      <button type="button" onClick={() => onChange({ ...slide, bars: undefined })}>改用推荐理由</button>
    </CanvasDataEditor>
  </div>;
}

function ExecutiveSummary({ slide, onChange, buildingPhotos, colors, heading, nonOffice }: {
  slide: SlideOf<'executive-summary'>; onChange: Update<SlideOf<'executive-summary'>>; heading: ReactNode;
  buildingPhotos?: AuthorizedBuildingPhoto[]; colors: readonly string[]; nonOffice: boolean;
}) {
  const tr = useCanvasCopy();
  const { image } = slide;
  const target = slide.target ?? slide.metrics.at(2);
  const editMetric = (index: number, patch: Partial<typeof slide.metrics[number]>) =>
    onChange({ ...slide, metrics: slide.metrics.map((metric, i) => i === index ? { ...metric, ...patch } : metric) });
  if (slide.partialEvidence && !slide.actions.length && !slide.image && !slide.bars && slide.metrics.length) {
    return <div className={styles.measuredSummary}>
      {heading}
      <Metrics items={slide.metrics} layout="band" onChange={metrics => onChange({ ...slide, metrics })} />
      {slide.verdict !== slide.title && <p><InlineText actionPath="verdict" label="总体判断" value={slide.verdict}
        onChange={verdict => onChange({ ...slide, verdict })} /></p>}
      {slide.rationale.map((point, i) => point.body !== slide.verdict && point.body !== slide.sourceNote &&
        <Notes key={i} actionRoot="rationale" actionOffset={i} items={[point]} onChange={items => onChange({
          ...slide, rationale: slide.rationale.map((item, j) => i === j ? items[0] : item),
        })} />)}
      {slide.sourceNote && <p className={styles.executiveSource}>{slide.sourceNote}</p>}
    </div>;
  }
  return <div className={styles.executiveSummary} data-text-summary={nonOffice && !image && !slide.bars?.length || undefined}>
    <div className={styles.executiveMain}>
      {heading}
      <dl className={styles.executiveNumbers}>{slide.metrics.slice(0, 2).map((item, index) => <div key={index}>
        <dt><InlineText label={`指标 ${index + 1} 名称`} value={item.label} onChange={label => editMetric(index, { label })} />
          {item.delta && <InlineText label={`指标 ${index + 1} 变动`} value={item.delta} onChange={delta => editMetric(index, { delta: delta || undefined })} />}</dt>
        <dd><InlineText label={`指标 ${index + 1} 数值`} value={item.value} onChange={value => editMetric(index, { value })} /></dd>
      </div>)}</dl>
      {slide.bars?.length ? <SummaryChart slide={slide} onChange={onChange} colors={colors} /> : <section className={styles.executiveRationale}>
        <div className={styles.executivePhoto}>
          <PhotoPicker actionPath="image" images={image ? [image] : []} label={image ? '更换推荐理由配图' : '添加推荐理由配图'}
            buildingPhotos={buildingPhotos} preview={image && <Photo media={image} onFrame={next => onChange({ ...slide, image: next })} />}
            onSelect={next => onChange({ ...slide, image: next })} />
        </div>
        <Notes actionRoot="rationale" label="推荐理由" bounds={[2, 3]} items={slide.rationale} onChange={rationale => onChange({ ...slide, rationale })} />
        <button type="button" className={styles.graphSwitch} onClick={() => onChange({
          ...slide, bars: [{ name: '方案名称', primary: 0, totalLabel: '—' }],
        })}>使用对比图</button>
      </section>}
      {slide.sourceNote && <p className={styles.executiveSource}>{slide.sourceNote}</p>}
    </div>
    <aside className={styles.executiveActions}>
      <h3>{tr('推进路线', 'Next steps')}</h3>
      <p className={styles.executiveVerdict}><InlineText actionPath="verdict" label="总体判断" value={slide.verdict} onChange={verdict => onChange({ ...slide, verdict })} /></p>
      <div className={`${styles.executiveSteps} ${styles.itemGroup}`}>{slide.actions.map((item, i) => {
        const update = (patch: Partial<typeof item>) => onChange({ ...slide, actions: slide.actions.map((action, j) => i === j ? { ...action, ...patch } : action) });
        return <section key={i} className={`${styles.note} ${styles.itemRow}`}>
          <span className={styles.actionTag}><InlineText label={`行动 ${i + 1} 阶段`} value={item.tag ?? String(i + 1).padStart(2, '0')}
            onChange={tag => update({ tag: tag || undefined })} /></span>
          <div><h3><InlineText actionPath={`actions.${i}.heading`} label={`行动 ${i + 1} 标题`} value={item.heading} onChange={heading => update({ heading })} /></h3>
            <p><InlineText actionPath={`actions.${i}.body`} label={`行动 ${i + 1} 正文`} value={item.body} onChange={body => update({ body })} /></p></div>
          {slide.actions.length > 1 && <ItemAction label={`删除推进步骤 ${i + 1}`} onClick={() =>
            onChange({ ...slide, actions: removeAt(slide.actions, i) })} />}
        </section>;
      })}{slide.actions.length < 4 && <ItemAction add label="添加推进步骤" onClick={() =>
        onChange({ ...slide, actions: [...slide.actions, newNote()] })} />}</div>
      {target && <div className={styles.executiveTarget}>
        <InlineText label="目标节点名称" value={target.label} onChange={label => onChange({ ...slide, target: { label, value: target.value } })} />
        <InlineText label="目标节点" value={target.value} onChange={value => onChange({ ...slide, target: { label: target.label, value } })} />
      </div>}
    </aside>
  </div>;
}

function DualShowcase({ slide, onChange, buildingPhotos }: {
  slide: SlideOf<'dual-showcase'>; onChange: Update<SlideOf<'dual-showcase'>>;
  buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const language = useContext(CanvasLanguage);
  const tr = useCanvasCopy();
  return <div className={`${styles.dualShowcase} ${styles.itemGroup}`}>
    <div className={styles.showcaseProperties} style={{ '--properties': slide.properties.length } as CSSProperties}>
      {showcasePropertyOrder(slide).map(index => {
        const item = slide.properties[index];
        const edit = (patch: Partial<typeof item>) => onChange({ ...slide, properties: slide.properties.map((property, i) =>
          i === index ? { ...property, ...patch } : property,
        ) });
        const label = `画册楼宇 ${index + 1}`;
        function editFact(factIndex: number, patch: Partial<typeof item.facts[number]>) {
          edit({ facts: item.facts.map((fact, i) => i === factIndex ? { ...fact, ...patch } : fact) });
        }
        const propertySpec = item.specs ?? item.submarket;
        return <section className={`${styles.showcaseProperty} ${styles.itemRow}`} key={index} data-preferred={Boolean(item.recommended)}>
          <div className={styles.showcasePhoto} data-image={Boolean(item.image)}>
            <PhotoPicker actionPath={`properties.${index}.image`} images={item.image ? [item.image] : []}
              label={`${item.image ? '更换' : '添加'}${plainPitchText(item.name)}图片`}
              buildingPhotos={buildingPhotos} buildingName={plainPitchText(item.name)}
              preview={item.image && <Photo media={item.image} propertyReference={{ language }} onFrame={image => edit({ image })} />} onSelect={image => edit({ image })} />
          </div>
          <div className={styles.showcaseIdentity}>
            <div><h3><InlineText label={`${label} 名称`} value={item.name} onChange={name => edit({ name })} /></h3>
              <button type="button" className={styles.showcaseRecommendation} aria-label={`${plainPitchText(item.name)}首选推荐`}
                aria-pressed={Boolean(item.recommended)} onClick={() => {
                  const recommended = !item.recommended;
                  onChange({ ...slide, properties: slide.properties.map((property, i) =>
                    i === index ? { ...property, recommended, role: recommended ? undefined : property.role }
                      : recommended ? { ...property, recommended: false } : property,
                  ) });
                }}>{item.role ?? (item.recommended ? tr('首选推进', 'Preferred') : tr('设为首选', 'Set preferred'))}</button></div>
            <div><InlineText label={`${label} 规格`} value={propertySpec} onChange={specs => edit({ specs })} />
              {item.headlineMetric && <strong><InlineText label={`${label} 报价`} value={item.headlineMetric}
                onChange={headlineMetric => edit({ headlineMetric })} /></strong>}</div>
          </div>
          <dl className={styles.showcaseFacts}>{item.facts.map((fact, i) => <div key={i}>
            <dt><InlineText label={`${label} 参数 ${i + 1} 名称`} value={fact.label} onChange={label => editFact(i, { label })} /></dt>
            <dd><InlineText label={`${label} 参数 ${i + 1} 数值`} value={fact.value} onChange={value => editFact(i, { value })} /></dd>
          </div>)}</dl>
          <div className={styles.showcaseNotes}>
            <p><InlineText label={`${label} ${item.strength !== undefined ? '核心优势' : '点评'}`}
              value={item.strength ?? item.note} onChange={value => edit(item.strength !== undefined ? { strength: value } : { note: value })} /></p>
            {item.watchout !== undefined && <p><InlineText label={`${label} 谈判重点`} value={item.watchout} onChange={watchout => edit({ watchout })} /></p>}
            {item.recommended && slide.takeawayMetric && <strong><InlineText label="取舍量化指标" value={slide.takeawayMetric}
              onChange={takeawayMetric => onChange({ ...slide, takeawayMetric })} /></strong>}
          </div>
          {slide.properties.length > 2 && <ItemAction label={`删除画册楼宇 ${index + 1}`} onClick={() =>
            onChange({ ...slide, properties: removeAt(slide.properties, index) })} />}
        </section>;
      })}
    </div>
    {slide.properties.length < 3 && <ItemAction add label="添加画册楼宇" onClick={() => onChange({
      ...slide, properties: [...slide.properties, { name: '待核验楼宇', submarket: '待确认商圈', tagline: '备选楼宇',
        image: pitchPhotos.facade, facts: ['面积', '日租金', '物业费'].map(label => ({ label, value: '—' })), note: '核对交付条件' }],
    })} />}
  </div>;
}

function CommercialFacts({ items, label, onChange, limit = 4 }: {
  items: Fact[]; label: string; onChange: (items: Fact[]) => void; limit?: number;
}) {
  return <>
    {!!items.length && <FactList items={items} label={label} onChange={onChange} removable />}
    {items.length < limit && <button type="button" className={styles.graphSwitch}
      onClick={() => onChange([...items, { label, value: '—' }])}>添加{label}</button>}
  </>;
}

type GeoInput = { lng?: number; lat?: number };

function GeographicInputs({ label, value, onChange, clear = true }: {
  label: string; value: GeoInput; onChange: (next: GeoInput) => void; clear?: boolean;
}) {
  const tr = useCanvasCopy();
  const [draft, setDraft] = useState<Partial<Record<keyof GeoInput, string>>>({});
  const longitude = draft.lng ?? String(value.lng ?? '');
  const latitude = draft.lat ?? String(value.lat ?? '');
  const lng = Number(longitude);
  const lat = Number(latitude);
  const valid = longitude.trim() !== '' && latitude.trim() !== ''
    && Number.isFinite(lng) && Math.abs(lng) <= 180 && Number.isFinite(lat) && Math.abs(lat) <= 90;
  return <div className={styles.geoInputs}>
    <input aria-label={`${label} · ${tr('经度', 'Longitude')}`} placeholder={tr('经度', 'Longitude')} type="number" min={-180} max={180}
      step="any" value={longitude} onChange={event => setDraft({ ...draft, lng: event.target.value })} />
    <input aria-label={`${label} · ${tr('纬度', 'Latitude')}`} placeholder={tr('纬度', 'Latitude')} type="number" min={-90} max={90}
      step="any" value={latitude} onChange={event => setDraft({ ...draft, lat: event.target.value })} />
    <button type="button" disabled={!valid || (value.lat === lat && value.lng === lng)}
      onClick={() => { onChange({ lng, lat }); setDraft({}); }}>{tr('应用坐标', 'Apply coordinates')}</button>
    {clear && value.lng !== undefined && <button type="button" onClick={() => {
      onChange({ lng: undefined, lat: undefined });
      setDraft({});
    }}>{tr('清除坐标', 'Clear coordinates')}</button>}
  </div>;
}

function CommercialBody({ slide, onChange, colors, heading, buildingPhotos, clientLogo, onLogoChange, shellImage }: {
  slide: CommercialSlide; onChange: Update<PitchSlide>; colors: CommercialColors; heading: ReactNode;
  buildingPhotos?: AuthorizedBuildingPhoto[];
  clientLogo?: PitchDeck['clientLogo'];
  shellImage?: PitchMedia;
  onLogoChange?: (logo?: PitchDeck['clientLogo']) => void;
}) {
  const tr = useCanvasCopy();
  if (slide.kind === 'closing-contact') {
    if (slide.variant === 'colliers-signature') {
      const media = shellImage ?? colliersDefaultMedia('closing-signature');
      return <div className={styles.colliersSignature}>
        <div className={styles.colliersFullBackdrop}>
          <Photo media={{ ...media, fit: 'cover' }} aspectRatio={16 / 9} onFrame={image => onChange({ ...slide, image })} />
        </div>
        <div className={styles.colliersSignatureInner}>
          <div className={styles.colliersSignatureHero}>
            <Image className={styles.colliersBadgeLg} src={COLLIERS_LOGO_PATH} alt={COLLIERS_BRAND_EN} width={296} height={169} unoptimized />
            <p className={styles.colliersSloganLg}>{COLLIERS_TAGLINE.slice(0, -1)}<span>.</span></p>
            <h2><InlineText label="封底标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
            <p className={styles.colliersSignatureMsg}>
              <InlineText label="封底留言" value={slide.message} placeholder={tr('补充品牌收尾语', 'Add closing message')}
                onChange={message => onChange({ ...slide, message: message || undefined })} />
            </p>
          </div>
          {slide.contacts.length > 0 && (
            <div className={styles.colliersSignatureContacts}>
              <CommercialFacts items={slide.contacts} label="行动与联系信息" onChange={contacts => onChange({ ...slide, contacts })} />
            </div>
          )}
          <div className={styles.colliersDarkFoot}>
            <span>{COLLIERS_WEBSITE}</span>
            <span>{tr(`${COLLIERS_BRAND_ZH} · 中国区`, `${COLLIERS_BRAND_EN} China`)}</span>
          </div>
        </div>
        <div className={styles.heroPicker}>
          <PhotoPicker actionPath="image" images={shellImage ? [shellImage] : []} label="更换封底图片" buildingPhotos={buildingPhotos}
            onSelect={image => onChange({ ...slide, image })} />
        </div>
      </div>;
    }
    if (slide.variant === 'colliers-advisory') {
      const media = shellImage ?? colliersDefaultMedia('closing-advisory');
      return <div className={styles.colliersAdvisory}>
        <div className={styles.colliersAdvisoryLeft}>
          <CoverBrand brand={tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN)} logo={clientLogo} onChange={onLogoChange} official />
          <div className={styles.colliersAdvisoryHero}>
            <p className={styles.colliersSloganMd}>{COLLIERS_TAGLINE.slice(0, -1)}<span>.</span></p>
            <h2><InlineText label="封底标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
            <p className={styles.colliersAdvisoryMsg}>
              <InlineText label="封底留言" value={slide.message} placeholder={tr('期待与您携手推进下一阶段', 'We look forward to working with you')}
                onChange={message => onChange({ ...slide, message: message || undefined })} />
            </p>
          </div>
          <div className={styles.colliersContacts}>
            <CommercialFacts items={slide.contacts} label="联系方式" onChange={contacts => onChange({ ...slide, contacts })} />
          </div>
          <div className={styles.colliersLightFoot}>
            <span>{tr(`${COLLIERS_BRAND_ZH} · 商业地产顾问`, `${COLLIERS_BRAND_EN} Advisory`)}</span>
            <span>{COLLIERS_WEBSITE}</span>
          </div>
        </div>
        <div className={styles.colliersSplitMedia}>
          <PhotoPicker actionPath="image" images={[media]} label="更换封底图片" buildingPhotos={buildingPhotos}
            preview={<Photo media={media} onFrame={image => onChange({ ...slide, image })} />}
            onSelect={image => onChange({ ...slide, image })} />
        </div>
      </div>;
    }
    return <div className={styles.closingContact} data-image={Boolean(shellImage)}>
      <div className={styles.closingContactContent}>
        {heading}
        <p><InlineText label="封底留言" value={slide.message} onChange={message => onChange({ ...slide, message: message || undefined })} /></p>
        <CommercialFacts items={slide.contacts} label="联系方式" onChange={contacts => onChange({ ...slide, contacts })} />
        {!shellImage && <PhotoPicker images={[]} label="添加封底图片" buildingPhotos={buildingPhotos} onSelect={image => onChange({ ...slide, image })} />}
      </div>
      {shellImage && <div className={styles.closingContactImage}><PhotoPicker actionPath="image" images={[shellImage]} label="更换封底图片"
        buildingPhotos={buildingPhotos} preview={<Photo media={shellImage} onFrame={image => onChange({ ...slide, image })} />} onSelect={image => onChange({ ...slide, image })} /></div>}
    </div>;
  }
  if (slide.kind === 'credentials-team') {
    return <div className={styles.credentialsPage}>
      <div className={styles.credentialsMain}>
        {heading}
        <Notes actionRoot="method" label="服务方法" items={slide.method} className={styles.commercialMethod} onChange={method => onChange({ ...slide, method })} />
        {slide.sourceNote && <p className={styles.executiveSource}>{slide.sourceNote}</p>}
      </div>
      <aside className={styles.credentialsRail}>
        <h3>{tr('顾问团队', 'Advisory team')}</h3>
        <div className={`${styles.credentialsPeople} ${styles.itemGroup}`} data-empty={!slide.team.length}>{slide.team.map((person, i) => {
          const edit = (patch: Partial<typeof person>) => onChange({ ...slide, team: slide.team.map((item, j) => i === j ? { ...person, ...patch } : item) });
          return <div className={styles.itemRow} key={i}>
            <strong><InlineText label={`顾问 ${i + 1} 姓名`} value={person.name} onChange={name => edit({ name })} />
              {' · '}<InlineText label={`顾问 ${i + 1} 职责`} value={person.role} onChange={role => edit({ role })} /></strong>
            <p><InlineText label={`顾问 ${i + 1} 履历`} value={person.experience} onChange={experience => edit({ experience })} /></p>
            {slide.team.length > 1 && <ItemAction label={`删除顾问 ${i + 1}`} onClick={() =>
              onChange({ ...slide, team: removeAt(slide.team, i) })} />}
          </div>;
        })}{slide.team.length < 4 && <ItemAction add label="添加顾问" onClick={() => onChange({
          ...slide, team: [...slide.team, { name: '顾问姓名', role: '服务分工', experience: '补充相关项目经历' }],
        })} />}</div>
        <CommercialFacts items={slide.trackRecord ?? []} label="成交履历" onChange={trackRecord => onChange({ ...slide, trackRecord })} />
        {slide.commitment ? <div className={styles.commercialAnchor}>
          <InlineText label="服务承诺名称" value={slide.commitment.label} onChange={label => onChange({ ...slide, commitment: { ...slide.commitment!, label } })} />
          <InlineText label="服务承诺" value={slide.commitment.value} onChange={value => onChange({ ...slide, commitment: { ...slide.commitment!, value } })} />
        </div> : <button type="button" className={styles.graphSwitch} onClick={() =>
          onChange({ ...slide, commitment: { label: '交付承诺', value: '确认范围与交付日期' } })}>添加服务承诺</button>}
      </aside>
    </div>;
  }

  let editor: ReactNode;
  let analysis: ReactNode;
  if (slide.kind === 'cost-waterfall') {
    const end = waterfallChart(slide).series[0].values.at(-1)!;
    const amountEditor = (label: string, item: { label: string; value: number }, min: number, edit: (next: typeof item) => void, remove?: () => void) =>
      <div className={styles.commercialEditorField}>
        <span>{label}</span><InlineText label={label + '名称'} value={item.label} onChange={name => edit({ ...item, label: name })} />
        <InlineNumber label={label + '金额'} min={min} max={Number.MAX_SAFE_INTEGER} value={item.value} onChange={value => edit({ ...item, value })} />
        {remove && <button type="button" aria-label={`删除${label}`} onClick={remove}><X size={15} aria-hidden="true" /></button>}
      </div>;
    editor = <>
      {amountEditor('起点', slide.start, 0, start => onChange({ ...slide, start }))}
      {slide.adjustments.map((item, i) => <div key={i}>{amountEditor(`变动 ${i + 1}`, item, -Number.MAX_SAFE_INTEGER, next => onChange({
        ...slide, adjustments: slide.adjustments.map((value, j) => i === j ? next : value),
      }), slide.adjustments.length > 1 ? () => onChange({ ...slide, adjustments: removeAt(slide.adjustments, i) }) : undefined)}</div>)}
      <div className={styles.dataFields}>
        <label>终点名称 <input value={slide.endLabel} onChange={event => onChange({ ...slide, endLabel: event.target.value })} /></label>
        <label>计量单位 <input value={slide.unit} onChange={event => onChange({ ...slide, unit: event.target.value })} /></label>
        <label>客户预算上限 <input type="number" min={0} max={maxChartValue} step="any" value={slide.budget ?? ''} onChange={event => {
          const { value, valueAsNumber, validity } = event.currentTarget;
          if (!value || (validity.valid && Number.isFinite(valueAsNumber))) onChange({ ...slide, budget: value ? valueAsNumber : undefined });
        }} /></label>
      </div>
      {slide.adjustments.length < 5 && <button type="button" onClick={() => onChange({
        ...slide, adjustments: [...slide.adjustments, { label: '变动项', value: 0 }],
      })}>添加变动项</button>}
    </>;
    analysis = <>
      <Notes actionRoot="actions" items={slide.actions} label="降本行动" bounds={[1, 4]} onChange={actions => onChange({ ...slide, actions })} />
      <div className={styles.commercialAnchor}><span>{tr('合计变动', 'Net change')}</span><strong>{signedChartNumber(end - slide.start.value)} {slide.unit}</strong></div>
    </>;
  } else if (slide.kind === 'positioning-matrix' || slide.kind === 'location-schematic') {
    const points: (SlideOf<'positioning-matrix'>['points'][number] & GeoInput & { catalogGenerated?: true })[] = slide.kind === 'positioning-matrix' ? slide.points : slide.properties;
    const editPoints = (next: typeof points) => onChange(slide.kind === 'positioning-matrix' ? { ...slide, points: next } : { ...slide, properties: next });
    editor = <>
      {slide.kind === 'positioning-matrix' && <div className={styles.dataFields}>
        {(['xLow', 'xHigh', 'yLow', 'yHigh'] as const).map((key, index) =>
          <label key={key}>{['横轴左端', '横轴右端', '纵轴下端', '纵轴上端'][index]} <input value={slide.axes[key]}
            onChange={event => onChange({ ...slide, axes: { ...slide.axes, [key]: event.target.value } })} /></label>)}
        <label>推荐象限 <select value={slide.preferred} onChange={e => onChange({ ...slide, preferred: e.target.value as typeof slide.preferred })}>
          <option value="upper-left">左上</option><option value="upper-right">右上</option>
          <option value="lower-left">左下</option><option value="lower-right">右下</option>
        </select></label>
      </div>}
      {!!points.length && <div className={`${styles.commercialEditorField} ${styles.dataColumnLabels}`} aria-hidden="true">
        <span>楼宇</span><span>横坐标</span><span>纵坐标</span>
      </div>}
      {points.map((point, i) => {
        const change = (patch: Partial<typeof point>) => editPoints(points.map((item, j) => i === j ? { ...item, ...patch, catalogGenerated: undefined } : item));
        return <div key={i}><div className={styles.commercialEditorField}>
          <InlineText label={`点位 ${i + 1} 楼名`} value={point.name} onChange={name => change({ name })} />
          <InlineNumber label={`点位 ${i + 1} 横坐标`} value={point.x} min={0} max={100} onChange={x => change({ x })} />
          <InlineNumber label={`点位 ${i + 1} 纵坐标`} value={point.y} min={0} max={100} onChange={y => change({ y })} />
          <button type="button" aria-label={`删除楼宇点位 ${i + 1}`} onClick={() => editPoints(removeAt(points, i))}><X size={15} aria-hidden="true" /></button>
        </div>{slide.kind === 'location-schematic' && <GeographicInputs label={point.name} value={point} onChange={change} />}</div>;
      })}
      {points.length < 6 && <button type="button" onClick={() => editPoints([...points, { name: '楼宇名称', x: 50, y: 50 }])}>添加楼宇点位</button>}
      {slide.kind === 'location-schematic' && <>
        {slide.routes.map((route, i) => {
          const update = (patch: Partial<typeof route>) => onChange({ ...slide, routes: slide.routes.map((item, j) => i === j ? { ...route, ...patch, catalogGenerated: undefined } : item) });
          return <fieldset key={i}><legend>线路 {i + 1}</legend>
            <label>线路名称 <input aria-label={`线路 ${i + 1} 名称`} value={route.name} onChange={event => update({ name: event.target.value })} /></label>
            <div className={`${styles.commercialEditorField} ${styles.dataColumnLabels}`} aria-hidden="true">
              <span>站点</span><span>横坐标</span><span>纵坐标</span>
            </div>
            {route.points.map((point, j) => {
              const change = (patch: Partial<typeof point>) => update({ points: route.points.map((item, k) => j === k ? { ...item, ...patch } : item) });
              return <div key={j}><div className={styles.commercialEditorField}>
                <InlineText label={`站点 ${j + 1} 名称`} value={point.station} placeholder="站点名称" onChange={station => change({ station: station || undefined })} />
                <InlineNumber label={`站点 ${j + 1} 横坐标`} value={point.x} min={0} max={100} onChange={x => change({ x })} />
                <InlineNumber label={`站点 ${j + 1} 纵坐标`} value={point.y} min={0} max={100} onChange={y => change({ y })} />
                {route.points.length > 2 && <button type="button" aria-label={`删除线路 ${i + 1} 站点 ${j + 1}`}
                  onClick={() => update({ points: removeAt(route.points, j) })}><X size={15} aria-hidden="true" /></button>}
              </div><GeographicInputs label={`${route.name} · ${point.station ?? j + 1}`} value={point} onChange={change} /></div>;
            })}
            {route.points.length < 8 && <button type="button" onClick={() => update({ points: [...route.points, { x: 50, y: 50 }] })}>添加站点</button>}
            <button type="button" onClick={() => onChange({ ...slide, routes: removeAt(slide.routes, i) })}>{`删除线路 ${i + 1}`}</button>
          </fieldset>;
        })}
        {slide.routes.length < 4 && <button type="button" onClick={() => onChange({
          ...slide, routes: [...slide.routes, { name: '地铁线路', points: [{ x: 20, y: 50 }, { x: 75, y: 50 }] }],
        })}>添加地铁线路</button>}
        <CommuteRingEditor slide={slide} onChange={onChange} />
      </>}
    </>;
    analysis = <>
      <Notes actionRoot="insights" label="现场核验" bounds={[1, 3]} items={slide.insights} onChange={insights => onChange({ ...slide, insights })} />
      {slide.kind === 'location-schematic' && <div className={styles.commercialRailEnd}>
        <CommercialFacts label="通勤时长" items={slide.commutes} onChange={commutes => onChange({ ...slide, commutes })} />
      </div>}
    </>;
  } else {
    editor = <>
      {!!slide.floors.length && <div className={`${styles.commercialEditorField} ${styles.dataColumnLabels}`} aria-hidden="true">
        <span>楼层</span><span>面积（㎡）</span><span>租赁状态</span>
      </div>}
      {slide.floors.map((floor, i) => {
        const edit = (patch: Partial<typeof floor>) => onChange({ ...slide, floors: slide.floors.map((item, j) => i === j ? { ...item, ...patch } : item) });
        return <div className={styles.commercialEditorField} key={i}>
          <InlineText label={`楼层 ${i + 1} 名称`} value={floor.label} onChange={label => edit({ label })} />
          <input type="number" min={0} step="any" aria-label={`楼层 ${i + 1} 面积`} value={floor.area ?? ''} onChange={event => {
            const area = event.currentTarget.valueAsNumber;
            if (event.currentTarget.value === '' || (Number.isFinite(area) && area >= 0)) edit({ area: Number.isFinite(area) ? area : undefined });
          }} />
          <select aria-label={`楼层 ${i + 1} 租赁状态`} value={floor.status}
            onChange={event => edit({ status: event.target.value as typeof floor.status })}>
            {floorStatuses.map(status => <option key={status} value={status}>{slide.stackingReference && status === 'available' ? tr('历史空置', 'Past vacancy')
              : slide.stackingReference && status === 'leased' ? tr('历史已租', 'Past occupancy') : floorLabel[status]}</option>)}
          </select>
          {slide.floors.length > 1 && <button type="button" aria-label={`删除楼层 ${i + 1}`} onClick={() =>
            onChange({ ...slide, floors: removeAt(slide.floors, i) })}><X size={15} aria-hidden="true" /></button>}
        </div>;
      })}
      {slide.floors.length < 14 && <button type="button" onClick={() => onChange({
        ...slide, floors: [...slide.floors, { label: '楼层', status: 'unconfirmed' }],
      })}>添加楼层</button>}
    </>;
    analysis = <>
      <CommercialFacts label="技术规格" items={slide.specs} limit={5} onChange={specs => onChange({ ...slide, specs })} />
      {slide.stackingReference && slide.subtitle && <section className={styles.note}>
        <h3>{tr('验收与核对事项', 'Acceptance checks')}</h3>
        <p><InlineText label="验收与核对事项" value={slide.subtitle}
          onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} /></p>
      </section>}
      {slide.delivery && <div className={styles.commercialAnchor}><span>{slide.delivery.label}</span>
        <InlineText label={slide.delivery.label} value={slide.delivery.value} onChange={value => onChange({
          ...slide, delivery: { label: slide.delivery!.label, value },
        })} /></div>}
    </>;
  }
  return <div className={styles.commercialBody} data-graphic={slide.kind}>
    {slide.kind==='cost-waterfall' && typeof ResizeObserver !== 'undefined' ? <StudioChart chart={waterfallChart(slide)}/> :
      <CommercialFigure label={slide.title} accent={colors.palette.accent} tall layout={box => layoutCommercialGraphic(slide, box, colors)} />}
    <aside className={styles.commercialAnalysis}>{analysis}</aside>
    <CanvasDataEditor label="编辑图形数据">{editor}</CanvasDataEditor>
  </div>;
}

function CommuteRingEditor({ slide, onChange }: {
  slide: SlideOf<'location-schematic'>; onChange: Update<SlideOf<'location-schematic'>>;
}) {
  const tr = useCanvasCopy();
  const rings = slide.commuteRings ?? [];
  const anchor = slide.properties.find(point => point.lat !== undefined && point.lng !== undefined);
  return <fieldset><legend>{tr('通勤圈', 'Commute circles')}</legend>
    {rings.map((ring, index) => {
      const edit = (patch: Partial<typeof ring>) => onChange({ ...slide, commuteRings: rings.map((value, i) => i === index ? { ...value, ...patch } : value) });
      const label = `${tr('通勤圈', 'Commute circle')} ${index + 1}`;
      return <div key={index}>
        <div className={styles.dataFields}>
          <label>{tr('方式', 'Mode')}<select aria-label={`${label} · ${tr('方式', 'Mode')}`} value={ring.mode}
            onChange={event => edit({ mode: event.target.value as typeof ring.mode })}>
            <option value="walk">{tr('步行', 'Walk')}</option><option value="drive">{tr('车行', 'Drive')}</option>
            <option value="metro">{tr('地铁', 'Metro')}</option>
          </select></label>
          <label>{tr('时长（分钟）', 'Minutes')}<InlineNumber label={`${label} · ${tr('时长', 'Minutes')}`}
            value={ring.minutes} min={1} max={180} integer onChange={minutes => edit({ minutes })} /></label>
          <label>{tr('直线半径（米）', 'Radius (m)')}<InlineNumber label={`${label} · ${tr('直线半径', 'Radius')}`}
            value={ring.radiusMeters} min={1} max={100000} onChange={radiusMeters => edit({ radiusMeters })} /></label>
        </div>
        <GeographicInputs label={label} value={ring} clear={false} onChange={next => {
          if (next.lat !== undefined && next.lng !== undefined) edit({ lat: next.lat, lng: next.lng });
        }} />
        <button type="button" onClick={() => onChange({ ...slide, commuteRings: removeAt(rings, index) })}>{tr('删除', 'Remove')} · {label}</button>
      </div>;
    })}
    {anchor && rings.length < 4 && <button type="button" onClick={() => onChange({ ...slide, commuteRings: [...rings,
      { lat: anchor.lat!, lng: anchor.lng!, radiusMeters: 800, minutes: 10, mode: 'walk' },
    ] })}>{tr('添加通勤圈', 'Add commute circle')}</button>}
  </fieldset>;
}

function RenewalRelocation({ slide, onChange, colors }: {
  slide: SlideOf<'renewal-relocation'>; onChange: Update<SlideOf<'renewal-relocation'>>; colors: CommercialColors;
}) {
  const tr = useCanvasCopy();
  const labels = renewalLabels(colors.language);
  const totals = renewalTotals(slide);
  const difference = renewalDifference(slide, colors.language);
  const rows = [...renewalTableRows(slide, colors.language), [labels.total, ...totals.map(bidAmount)]];
  const update = (index: number, patch: Partial<typeof slide.plans[number]>) => {
    const plans: typeof slide.plans = [...slide.plans];
    plans[index] = { ...plans[index], ...patch };
    onChange({ ...slide, plans });
  };
  return <div className={styles.renewalPage}>
    <CommercialFigure label={labels.heading} accent={colors.palette.accent} tall layout={box => layoutRenewalChart(slide, box, colors)} />
    <div className={styles.renewalLedger}>
      <table className={styles.bidTable}>
        <thead><tr><th scope="col">{labels.unit}</th>{slide.plans.map((plan, i) => <th scope="col" key={i}>
          <InlineText label={`${tr('方案', 'Plan')} ${i + 1}`} value={plan.name} onChange={name => name && update(i, { name })} />
        </th>)}</tr></thead>
        <tbody>{rows.map(([label, ...values], i) => <tr key={label} data-total={i === rows.length - 1}>
          <th scope="row">{label}</th>{values.map((value, j) => <td key={j} data-preferred={i === rows.length - 1
            && totals[j] !== null && totals[1 - j] !== null && totals[j]! < totals[1 - j]!}>{value}</td>)}
        </tr>)}</tbody>
      </table>
      {difference && <p className={styles.renewalDifference} aria-live="polite">{difference}</p>}
    </div>
    <CanvasDataEditor label={tr('编辑现金流数据', 'Edit cash flow')}>
      {slide.plans.map((plan, i) => <fieldset key={i}><legend>{plan.name} · {labels.unit}</legend>
        <div className={styles.dataFields}>{renewalCostFields.map(field => <label key={field}>{labels.fields[field]}
          <InlineNumber label={`${plan.name} · ${labels.fields[field]}`} value={plan[field]} min={0} max={MAX_RENEWAL_AMOUNT}
            onChange={value => update(i, { [field]: Math.round(value * 100) / 100 })} onClear={() => update(i, { [field]: null })} />
        </label>)}</div>
      </fieldset>)}
    </CanvasDataEditor>
  </div>;
}

function MepEsg({ slide, onChange }: { slide: SlideOf<'mep-esg'>; onChange: Update<SlideOf<'mep-esg'>> }) {
  const tr = useCanvasCopy();
  const order = mepBuildingOrder(slide);
  const setRow = (index: number, row: typeof slide.rows[number]) =>
    onChange({ ...slide, rows: slide.rows.map((value, i) => i === index ? row : value) });
  const verificationLabel = tr('现场核验', 'On-site check');
  return <div className={styles.mepPage}>
    <table className={styles.bidTable}>
      <thead><tr><th scope="col" aria-label={tr('核验项', 'Specification')} />
        {order.map(index => <th scope="col" key={index} data-preferred={index === slide.preferred}>
          <InlineText label={`${tr('候选楼宇', 'Building')} ${index + 1}`} value={slide.buildings[index]}
            onChange={name => name && onChange({ ...slide, buildings: slide.buildings.map((value, i) => i === index ? name : value) })} />
        </th>)}
      </tr></thead>
      <tbody>{slide.rows.map((row, i) => <tr key={i}>
        <th scope="row"><InlineText label={`${tr('核验项', 'Specification')} ${i + 1}`} value={row.label}
          onChange={label => setRow(i, { ...row, label: label || '—' })} /></th>
        {order.map(index => <td key={index} data-preferred={index === slide.preferred && row.values[index] !== '—'}>
          <InlineText label={`${row.label} · ${slide.buildings[index]}`} value={row.values[index]} onChange={value =>
            setRow(i, { ...row, values: row.values.map((current, j) => j === index ? value || '—' : current) })} />
        </td>)}
      </tr>)}</tbody>
    </table>
    {slide.verification && <div className={styles.mepVerification}><strong>{verificationLabel}</strong>
      <InlineText label={verificationLabel} value={slide.verification} onChange={verification => onChange({ ...slide, verification: verification || undefined })} />
    </div>}
    <CanvasDataEditor label={tr('编辑核验项目', 'Edit checks')}>
      <label>{tr('首选楼宇', 'Preferred building')}
        <select value={slide.preferred ?? ''} onChange={event => onChange({ ...slide, preferred: event.target.value === '' ? undefined : Number(event.target.value) })}>
          <option value="">{tr('未选择', 'None selected')}</option>
          {slide.buildings.map((building, i) => <option key={i} value={i}>{building}</option>)}
        </select>
      </label>
      {slide.rows.length > 1 && slide.rows.map((row, i) => <button type="button" key={i}
        onClick={() => onChange({ ...slide, rows: removeAt(slide.rows, i) })}>{tr('删除', 'Remove')} · {row.label}</button>)}
      {slide.rows.length < 6 && <button type="button" onClick={() => onChange({ ...slide,
        rows: [...slide.rows, { label: tr('核验项', 'Specification'), values: slide.buildings.map(() => '—') }],
      })}>{tr('添加核验行', 'Add specification row')}</button>}
      {!slide.verification && <InlineText label={verificationLabel} placeholder={verificationLabel}
        onChange={verification => onChange({ ...slide, verification: verification || undefined })} />}
    </CanvasDataEditor>
  </div>;
}

function MonographSpread({ slide, onChange, buildingPhotos }: {
  slide: SlideOf<'monograph-spread'>; onChange: Update<SlideOf<'monograph-spread'>>; buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const language = useContext(CanvasLanguage);
  const tr = useCanvasCopy();
  const image = (key: 'image' | 'detailLeft' | 'detailRight', label: string) => {
    const media = slide[key];
    const apply = (image?: PitchMedia) => onChange({ ...slide, [key]: image });
    return <div className={styles.monographPicture} data-image={Boolean(media)}>
      <PhotoPicker actionPath={key} images={media ? [media] : []} label={label}
        preview={media && <Photo media={media} propertyReference={{ language }} onFrame={apply} />} buildingPhotos={buildingPhotos} buildingName={slide.title}
        onSelect={apply} />
    </div>;
  };
  return <div className={styles.monographPage}>
    {image('image', tr('更换建筑主图', 'Replace main photograph'))}
    <div className={styles.monographCopy}>
      <h2><InlineText label={tr('楼宇名称', 'Building name')} value={slide.title} onChange={title => title && onChange({ ...slide, title })} /></h2>
      <div className={styles.monographPositioning}><InlineText label={tr('楼宇定位', 'Building profile')} value={slide.positioning}
        placeholder={tr('填写楼宇定位', 'Add a building profile')} onChange={positioning => onChange({ ...slide, positioning: positioning || undefined })} /></div>
      <dl className={styles.monographFacts}>{slide.facts.map((fact, i) => {
        const edit = (field: keyof Fact, value: string) => {
          const facts: typeof slide.facts = [...slide.facts];
          facts[i] = { ...fact, [field]: value || '—' };
          onChange({ ...slide, facts });
        };
        return <div key={i}><dt><InlineText label={`${tr('指标名称', 'Fact label')} ${i + 1}`} value={fact.label} onChange={value => edit('label', value)} /></dt>
          <dd><InlineText label={fact.label} value={fact.value} onChange={value => edit('value', value)} /></dd></div>;
      })}</dl>
      <div className={styles.monographPair}>
        {image('detailLeft', tr('更换左侧细节图', 'Replace left detail photograph'))}
        {image('detailRight', tr('更换右侧细节图', 'Replace right detail photograph'))}
      </div>
      {slide.sourceNote && <InlineText label={tr('图片来源', 'Photo source')} value={slide.sourceNote}
        onChange={sourceNote => onChange({ ...slide, sourceNote: sourceNote || undefined })} />}
    </div>
  </div>;
}

function DecisionMatrix({ slide, onChange, colors }: {
  slide: SlideOf<'decision-matrix'>; onChange: Update<SlideOf<'decision-matrix'>>; colors: readonly string[];
}) {
  const tr = useCanvasCopy();
  const { matrix, pillars } = slide;

  return <>
    {slide.variant === 'three-pillar-verdict' && pillars && <Notes items={pillars}
      className={styles.pillars} onChange={next => onChange({ ...slide, pillars: next })} />}
    {slide.variant === 'weighted-bars' && matrix && (() => {
      const { weights, totals } = pitchDecisionScores(matrix);
      const order = matrix.options.map((_, i) => i).sort((a, b) => totals[b] - totals[a]);
      const best = Math.abs(totals[order[0]] - totals[order[1]]) > 1e-9 ? order[0] : -1;
      const edit = (next: typeof matrix) => onChange({ ...slide, matrix: next });
      return <div className={styles.itemGroup}><div className={styles.weightedMatrix}><div className={styles.tableScroll} role="region" aria-label="决策评分表" tabIndex={0}>
        <table className={`${styles.table} ${styles.decisionTable}`}>
          <thead><tr><th scope="col">{tr('维度／权重', 'Criteria / weight')}</th>{matrix.options.map(({ name }, index) => <th scope="col" key={index}>
            <InlineText label={`评分方案 ${index + 1} 名称`} value={name} onChange={next => onChange({
              ...slide, matrix: { ...matrix, options: matrix.options.map((option, i) => i === index ? { ...option, name: next } : option) },
            })} />
            <span className={styles.weight} aria-live="polite">综合 {totals[index].toLocaleString('en-US', { maximumFractionDigits: Math.max(...totals) <= 10 ? 4 : 1 })}</span>
          </th>)}</tr></thead>
          <tbody>{matrix.dimensions.map(({ label }, row) => <tr key={row}>
            <th scope="row">
              <div className={styles.itemRow}>
                <InlineText label={`评分维度 ${row + 1} 名称`} value={label} onChange={next => edit({
                  ...matrix, dimensions: matrix.dimensions.map((dimension, i) => i === row ? { ...dimension, label: next } : dimension),
                })} />
                <span className={styles.weight}>{numberText(weights[row] * 100)}%</span>
                {matrix.dimensions.length > 1 && <ItemAction label={`删除评分维度 ${row + 1}`} onClick={() => edit({
                  ...matrix, dimensions: removeAt(matrix.dimensions, row),
                  options: matrix.options.map(option => ({ ...option, scores: removeAt(option.scores, row) })),
                })} />}
              </div>
            </th>
            {matrix.options.map(({ name, scores }, col) => <td key={col} data-numeric="true" data-winner={best === col}>
              <div className={styles.scoreLine}>
                <InlineNumber label={`${name} · ${label}得分`} min={0} max={100} value={scores[row]} onChange={score => onChange({
                  ...slide, matrix: { ...matrix, options: matrix.options.map((option, i) => i === col
                    ? { ...option, scores: option.scores.map((value, j) => j === row ? score : value) } : option) },
                })} />
              </div>
            </td>)}
          </tr>)}</tbody>
        </table>
      </div><Chart colors={colors} chart={{ type: 'horizontal-bar', unit: tr('加权得分', 'Weighted score'),
        categories: order.map(i => matrix.options[i].name), focusIndex: best < 0 ? undefined : 0,
        series: [{ name: tr('综合得分', 'Weighted score'), values: order.map(i => totals[i]) }] }} /></div>{matrix.dimensions.length < 6 && <ItemAction add label="添加评分维度" onClick={() => edit({
        ...matrix, dimensions: [...matrix.dimensions, { label: '待核验维度', weight: 1 }],
        options: matrix.options.map(option => ({ ...option, scores: [...option.scores, 0] })),
      })} />}</div>;
    })()}
    <Conclusion value={slide.conclusion} onChange={conclusion => onChange({ ...slide, conclusion })} />
  </>;
}

const scenarioIconIds: readonly ColliersIconId[] = ['office-tower', 'building-star', 'strategy-play'];
const feeCommitIconIds: readonly ColliersIconId[] = ['handshake', 'cost-savings', 'checklist'];
const streamIconIds: readonly ColliersIconId[] = ['contract-sign', 'blueprint-ruler', 'project-gear', 'key-handover'];

function ColliersIcon({ id, tone = 'cobalt', size = 22 }: { id: ColliersIconId; tone?: 'cobalt' | 'ink'; size?: number }) {
  return <span className={styles.colliersIcon} aria-hidden="true" style={{
    width: size, height: size, background: tone === 'cobalt' ? 'var(--slide-accent)' : 'var(--slide-ink)',
    mask: `url(${colliersIconPath(id, tone)}) center / contain no-repeat`,
  }} />;
}

function ScenarioOptionsView({ slide, onChange, heading }: {
  slide: SlideOf<'scenario-options'>; onChange: Update<SlideOf<'scenario-options'>>; heading: ReactNode;
}) {
  const tr = useCanvasCopy();
  const updateScenario = (index: number, patch: Partial<typeof slide.scenarios[number]>) => onChange({
    ...slide,
    scenarios: slide.scenarios.map((item, i) => i === index ? { ...item, ...patch } : item),
  });
  const setRecommended = (index: number) => onChange({
    ...slide,
    scenarios: slide.scenarios.map((item, i) => ({ ...item, recommended: i === index })),
  });
  if (slide.variant === 'decision-table') {
    const rows = slide.criteria?.length ? slide.criteria : [
      { label: tr('核心定位', 'Positioning'), values: slide.scenarios.map(s => s.headline) },
      { label: tr('核心收益', 'Key benefit'), values: slide.scenarios.map(s => s.benefits[0] ?? '—') },
      { label: tr('关键考量', 'Consideration'), values: slide.scenarios.map(s => s.considerations[0] ?? '—') },
      { label: tr('推进时间窗', 'Timing'), values: slide.scenarios.map(s => s.timing ?? '—') },
    ];
    return <div className={styles.colliersBidPage}>
      {heading}
      <div className={styles.tableScroll} role="region" aria-label="三情景维度对照表" tabIndex={0}>
        <table className={`${styles.bidTable} ${styles.colliersMatrixTable}`}>
          <thead>
            <tr>
              <th scope="col">{tr('评估维度', 'Criteria')}</th>
              {slide.scenarios.map((sc, i) => <th scope="col" key={i} data-preferred={sc.recommended}>
                <InlineText label={`情景 ${i + 1} 名称`} value={sc.name} onChange={name => updateScenario(i, { name })} />
                <div className={styles.colliersMatrixSub}>
                  <InlineText label={`情景 ${i + 1} 核心指标`} value={sc.metric} onChange={metric => updateScenario(i, { metric })} />
                </div>
              </th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => <tr key={r}>
              <th scope="row">
                <InlineText label={`评估维度 ${r + 1}`} value={row.label} onChange={label => {
                  const next = rows.map((item, ri) => ri === r ? { ...item, label } : item);
                  onChange({ ...slide, criteria: next });
                }} />
              </th>
              {slide.scenarios.map((sc, ci) => <td key={ci} data-preferred={sc.recommended}>
                <InlineText label={`${row.label} · ${sc.name}`} value={row.values[ci] ?? '—'} onChange={value => {
                  const next = rows.map((item, ri) => ri === r
                    ? { ...item, values: slide.scenarios.map((_, idx) => idx === ci ? value : (item.values[idx] ?? '—')) } : item);
                  onChange({ ...slide, criteria: next });
                }} />
              </td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>;
  }
  return <div className={styles.colliersBidPage}>
    {heading}
    <div className={styles.colliersScenarioGrid} style={{ '--cols': slide.scenarios.length } as CSSProperties}>
      {slide.scenarios.map((sc, i) => <section key={i} className={styles.colliersScenarioCol} data-recommended={Boolean(sc.recommended)}>
        <div className={styles.colliersScenarioHead}>
          <span className={styles.colliersIconTitle}>
            <ColliersIcon id={sc.recommended ? 'building-star' : scenarioIconIds[i % scenarioIconIds.length]} tone={sc.recommended ? 'cobalt' : 'ink'} />
            <h3><InlineText label={`情景 ${i + 1} 名称`} value={sc.name} onChange={name => updateScenario(i, { name })} /></h3>
          </span>
          <button type="button" className={styles.colliersPreferBtn} aria-pressed={Boolean(sc.recommended)}
            onClick={() => setRecommended(i)}>
            {sc.recommended ? tr('首选推荐', 'Preferred') : tr('设为首选', 'Set preferred')}
          </button>
        </div>
        <p className={styles.colliersScenarioHeadline}>
          <InlineText label={`情景 ${i + 1} 定位`} value={sc.headline} onChange={headline => updateScenario(i, { headline })} />
        </p>
        <p className={styles.colliersScenarioMetric}>
          <InlineText label={`情景 ${i + 1} 核心指标`} value={sc.metric} onChange={metric => updateScenario(i, { metric })} />
        </p>
        <div className={styles.colliersScenarioGroup} hidden={!sc.benefits.some(visiblePitchCopy)}>
          <strong>{tr('核心收益', 'Benefits')}</strong>
          <ul>
            {sc.benefits.map((b, bi) => <li key={bi}>
              <InlineText label={`情景 ${i + 1} 收益 ${bi + 1}`} value={b} onChange={value => updateScenario(i, {
                benefits: sc.benefits.map((item, idx) => idx === bi ? value : item),
              })} />
            </li>)}
          </ul>
        </div>
        <div className={styles.colliersScenarioGroup} data-muted="true" hidden={!sc.considerations.some(visiblePitchCopy)}>
          <strong>{tr('关键考量', 'Considerations')}</strong>
          <ul>
            {sc.considerations.map((c, ci) => <li key={ci}>
              <InlineText label={`情景 ${i + 1} 考量 ${ci + 1}`} value={c} onChange={value => updateScenario(i, {
                considerations: sc.considerations.map((item, idx) => idx === ci ? value : item),
              })} />
            </li>)}
          </ul>
        </div>
        {sc.timing && <p className={styles.colliersScenarioTiming}>
          <InlineText label={`情景 ${i + 1} 时间窗`} value={sc.timing} onChange={timing => updateScenario(i, { timing: timing || undefined })} />
        </p>}
      </section>)}
    </div>
  </div>;
}

function CaseStudyView({ slide, onChange, buildingPhotos, heading, nonOffice }: {
  nonOffice: boolean;
  slide: SlideOf<'case-study'>; onChange: Update<SlideOf<'case-study'>>;
  buildingPhotos?: AuthorizedBuildingPhoto[]; heading: ReactNode;
}) {
  const tr = useCanvasCopy();
  if (slide.variant === 'track-record') {
    const records = slide.records?.length ? slide.records : [{
      client: slide.client, location: slide.facts[0]?.value ?? '—',
      service: slide.facts[1]?.value ?? '—', scale: slide.facts[2]?.value ?? '—', highlight: slide.outcome,
    }];
    const editRecord = (index: number, patch: Partial<typeof records[number]>) => onChange({
      ...slide, records: records.map((item, i) => i === index ? { ...item, ...patch } : item),
    });
    return <div className={styles.colliersBidPage}>
      {heading}
      <div className={`${styles.tableScroll} ${styles.itemGroup}`} role="region" aria-label="精选成交履历" tabIndex={0}>
        <table className={`${styles.bidTable} ${styles.colliersRecordTable}`}>
          <thead>
            <tr>
              <th scope="col">{tr('客户与项目', 'Client')}</th>
              <th scope="col">{tr('商圈', 'Location')}</th>
              <th scope="col">{tr('规模', 'Scale')}</th>
              <th scope="col">{tr('服务类型', 'Service')}</th>
              <th scope="col">{tr('交付成果', 'Key outcome')}</th>
            </tr>
          </thead>
          <tbody>
            {records.map((rec, i) => <tr key={i}>
              <th scope="row"><InlineText label={`业绩 ${i + 1} 客户`} value={rec.client} onChange={client => editRecord(i, { client })} /></th>
              <td><InlineText label={`业绩 ${i + 1} 商圈`} value={rec.location} onChange={location => editRecord(i, { location })} /></td>
              <td><InlineText label={`业绩 ${i + 1} 规模`} value={rec.scale} onChange={scale => editRecord(i, { scale })} /></td>
              <td><InlineText label={`业绩 ${i + 1} 服务`} value={rec.service} onChange={service => editRecord(i, { service })} /></td>
              <td data-preferred="true"><InlineText label={`业绩 ${i + 1} 成果`} value={rec.highlight} onChange={highlight => editRecord(i, { highlight })} /></td>
            </tr>)}
          </tbody>
        </table>
        {records.length < 4 && <ItemAction add label="添加业绩记录" onClick={() => onChange({
          ...slide, records: [...records, { client: '新增标杆客户', location: '北京 CBD', service: '租户代表', scale: '2,000 ㎡', highlight: '补充量化降本或交付成果' }],
        })} />}
      </div>
    </div>;
  }
  const media = slide.image ?? colliersDefaultMedia(nonOffice ? 'brand-rings' : 'case-landmark');
  return <div className={styles.colliersCaseSpread}>
    <div className={styles.colliersCaseLeft}>
      <div className={styles.colliersCasePhoto}>
        <PhotoPicker actionPath="image" images={[media]} label="更换案例图片" buildingPhotos={buildingPhotos}
          preview={<Photo media={media} onFrame={image => onChange({ ...slide, image })} />}
          onSelect={image => onChange({ ...slide, image })} />
      </div>
      <dl className={styles.colliersCaseFacts}>
        {slide.facts.map((item, i) => <div key={i}>
          <dt><InlineText label={`案例指标 ${i + 1} 名称`} value={item.label} onChange={label => onChange({
            ...slide, facts: slide.facts.map((f, idx) => idx === i ? { ...f, label } : f),
          })} /></dt>
          <dd><InlineText label={`案例指标 ${i + 1} 数值`} value={item.value} onChange={value => onChange({
            ...slide, facts: slide.facts.map((f, idx) => idx === i ? { ...f, value } : f),
          })} /></dd>
        </div>)}
      </dl>
    </div>
    <div className={styles.colliersCaseRight}>
      <p className={styles.colliersCaseClient}>
        <InlineText label="案例客户名称" value={slide.client} onChange={client => onChange({ ...slide, client })} />
      </p>
      <h2><InlineText actionPath="title" label="页面标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
      <div className={styles.colliersCaseSteps}>
        <section>
          <ColliersIcon id="checklist" tone="ink" size={24} />
          <div>
            <h3>01 · {tr('背景与挑战', 'Situation')}</h3>
            <p><InlineText label="核心挑战" value={slide.challenge} onChange={challenge => onChange({ ...slide, challenge })} /></p>
          </div>
        </section>
        <section>
          <ColliersIcon id="strategy-play" tone="ink" size={24} />
          <div>
            <h3>02 · {tr('关键行动', 'Action')}</h3>
            <p><InlineText label="高力策略" value={slide.strategy} onChange={strategy => onChange({ ...slide, strategy })} /></p>
          </div>
        </section>
        <section data-focus="true">
          <ColliersIcon id="trophy" tone="cobalt" size={24} />
          <div>
            <h3>03 · {tr('交付成果', 'Result')}</h3>
            <p><InlineText label="交付成果" value={slide.outcome} onChange={outcome => onChange({ ...slide, outcome })} /></p>
          </div>
        </section>
      </div>
    </div>
  </div>;
}

function FeeStructureView({ slide, onChange, heading }: {
  slide: SlideOf<'fee-structure'>; onChange: Update<SlideOf<'fee-structure'>>; heading: ReactNode;
}) {
  const tr = useCanvasCopy();
  const isTier = slide.variant === 'incentive-tiers';
  const editRow = (index: number, patch: Partial<typeof slide.rows[number]>) => onChange({
    ...slide, rows: slide.rows.map((row, i) => i === index ? { ...row, ...patch } : row),
  });
  return <div className={styles.colliersFeePage}>
    <div className={styles.colliersFeeMain}>
      {heading}
      {slide.basis && <p className={styles.colliersFeeBasis}>
        <InlineText label="收费口径说明" value={slide.basis} onChange={basis => onChange({ ...slide, basis: basis || undefined })} />
      </p>}
      <div className={`${styles.tableScroll} ${styles.itemGroup}`} role="region" aria-label="服务收费明细表" tabIndex={0}>
        <table className={styles.bidTable}>
          <thead>
            <tr>
              <th scope="col">{isTier ? tr('节费档位', 'Savings tier') : tr('服务阶段', 'Stage')}</th>
              <th scope="col">{isTier ? tr('触发条件', 'Basis') : tr('核心交付', 'Deliverable')}</th>
              <th scope="col">{isTier ? tr('激励费率', 'Fee rate') : tr('费用安排', 'Fee')}</th>
              <th scope="col">{tr('结算节点', 'Milestone')}</th>
            </tr>
          </thead>
          <tbody>
            {slide.rows.map((row, i) => <tr key={i}>
              <th scope="row"><InlineText label={`收费第 ${i + 1} 行阶段`} value={row.stage} onChange={stage => editRow(i, { stage })} /></th>
              <td><InlineText label={`收费第 ${i + 1} 行交付`} value={row.deliverable} onChange={deliverable => editRow(i, { deliverable })} /></td>
              <td data-preferred="true"><InlineText label={`收费第 ${i + 1} 行费用`} value={row.fee} onChange={fee => editRow(i, { fee })} /></td>
              <td><InlineText label={`收费第 ${i + 1} 行节点`} value={row.trigger} onChange={trigger => editRow(i, { trigger })} /></td>
            </tr>)}
          </tbody>
        </table>
        {slide.rows.length < 5 && <ItemAction add label="添加收费阶段" onClick={() => onChange({
          ...slide, rows: [...slide.rows, { stage: '新增阶段', deliverable: '补充核心交付成果', fee: '待约定', trigger: '节点确认' }],
        })} />}
      </div>
      {(slide.totalLabel || slide.totalValue) && <div className={styles.colliersHighlightBand}>
        <strong><InlineText label="结算原则标题" value={slide.totalLabel ?? tr('结算原则', 'Summary')}
          onChange={totalLabel => onChange({ ...slide, totalLabel: totalLabel || undefined })} /></strong>
        <span><InlineText label="结算原则内容" value={slide.totalValue ?? ''}
          onChange={totalValue => onChange({ ...slide, totalValue: totalValue || undefined })} /></span>
      </div>}
    </div>
    <aside className={styles.colliersFeeRail}>
      <h3>{tr('利益绑定与服务边界', 'Alignment & scope')}</h3>
      <div className={styles.colliersCommitList}>
        {slide.commitments.map((item, i) => <section key={i} className={styles.colliersCommitItem}>
          <ColliersIcon id={feeCommitIconIds[i % feeCommitIconIds.length]} tone="cobalt" size={22} />
          <div>
            <h4><InlineText label={`服务承诺 ${i + 1} 标题`} value={item.heading} onChange={heading => onChange({
              ...slide, commitments: slide.commitments.map((c, idx) => idx === i ? { ...c, heading } : c),
            })} /></h4>
            <p><InlineText label={`服务承诺 ${i + 1} 正文`} value={item.body} onChange={body => onChange({
              ...slide, commitments: slide.commitments.map((c, idx) => idx === i ? { ...c, body } : c),
            })} /></p>
          </div>
        </section>)}
      </div>
    </aside>
  </div>;
}

function WorkstreamRoadmapView({ slide, onChange, heading }: {
  slide: SlideOf<'workstream-roadmap'>; onChange: Update<SlideOf<'workstream-roadmap'>>; heading: ReactNode;
}) {
  const tr = useCanvasCopy();
  const cols = slide.periods.length;
  return <div className={styles.colliersBidPage}>
    {heading}
    <div className={styles.colliersGantt} data-layout={slide.variant} style={{ '--periods': cols } as CSSProperties}>
      <div className={styles.colliersGanttHeader}>
        <span>{tr('专业工作流', 'Workstream')}</span>
        {slide.periods.map((period, pi) => <span key={pi}>
          <InlineText label={`阶段 ${pi + 1}`} value={period} onChange={value => onChange({
            ...slide, periods: slide.periods.map((p, idx) => idx === pi ? value : p),
          })} />
        </span>)}
      </div>
      {slide.streams.map((stream, si) => <div key={si} className={styles.colliersGanttRow}>
        <strong className={`${styles.colliersStreamName} ${styles.colliersIconTitle}`}>
          <ColliersIcon id={streamIconIds[si % streamIconIds.length]} tone={si === 0 ? 'cobalt' : 'ink'} size={20} />
          <InlineText label={`工作流 ${si + 1} 名称`} value={stream.name} onChange={name => onChange({
            ...slide, streams: slide.streams.map((s, idx) => idx === si ? { ...s, name } : s),
          })} />
          {stream.owner && <small><InlineText label={`工作流 ${si + 1} 责任方`} value={stream.owner} onChange={owner => onChange({
            ...slide, streams: slide.streams.map((item, i) => i === si ? { ...item, owner } : item),
          })} /></small>}
        </strong>
        <div className={styles.colliersGanttTrack} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {stream.tasks.map((task, ti) => {
            const start = Math.max(0, Math.min(cols - 1, task.start)) + 1;
            const span = Math.max(1, Math.min(cols - start + 1, task.span));
            return <div key={ti} className={styles.colliersGanttBar} data-milestone={Boolean(task.milestone)} data-primary={si === 0}
              style={{ gridColumn: `${start} / span ${span}` }}>
              <InlineText label={`${stream.name} 任务 ${ti + 1}`} value={task.label} onChange={label => onChange({
                ...slide,
                streams: slide.streams.map((s, idx) => idx === si
                  ? { ...s, tasks: s.tasks.map((t, tidx) => tidx === ti ? { ...t, label } : t) } : s),
              })} />
            </div>;
          })}
        </div>
      </div>)}
    </div>
    {slide.checkpoint && <div className={styles.colliersHighlightBand}>
      <strong><InlineText label="里程碑名称" value={slide.checkpoint.label}
        onChange={label => onChange({ ...slide, checkpoint: { ...slide.checkpoint!, label } })} /></strong>
      <span><InlineText label="里程碑内容" value={slide.checkpoint.value}
        onChange={value => onChange({ ...slide, checkpoint: { ...slide.checkpoint!, value } })} /></span>
    </div>}
  </div>;
}

const marketIconIds = colliersMarketIconIds;
const highlightIconIds = colliersHighlightIconIds;
const diffIconIds = colliersDiffIconIds;

function parsePctValue(raw: string) {
  const m = raw.match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? Math.max(0, Math.min(100, Number(m[1]))) : null;
}

function MarketOverviewView({ slide, onChange, heading }: {
  slide: SlideOf<'market-overview'>; onChange: Update<SlideOf<'market-overview'>>; heading: ReactNode;
}) {
  const tr = useCanvasCopy();
  const updateMetric = (i: number, patch: Partial<SlideOf<'market-overview'>['metrics'][number]>) => onChange({
    ...slide, metrics: slide.metrics.map((m, idx) => idx === i ? { ...m, ...patch } : m),
  });
  const updateSubmarket = (i: number, patch: Partial<SlideOf<'market-overview'>['submarkets'][number]>) => onChange({
    ...slide, submarkets: slide.submarkets.map((s, idx) => idx === i ? { ...s, ...patch } : s),
  });
  const updateTrend = (i: number, patch: Partial<SlideOf<'market-overview'>['trends'][number]>) => onChange({
    ...slide, trends: slide.trends.map((t, idx) => idx === i ? { ...t, ...patch } : t),
  });
  const takeawayLabel = tr('高力研判', 'Colliers View');
  const maxVac = Math.max(30, ...slide.submarkets.map(r => parsePctValue(r.vacancy) ?? 0));
  if (slide.variant === 'trend-implications') {
    return <div className={styles.colliersBidPage}>
      {heading}
      <div className={styles.colliersMarketSplit}>
        <div className={styles.colliersMarketKpiStack}>
          {slide.metrics.slice(0, 4).map((m, i) => <div key={i} className={styles.colliersMarketKpiItem} data-primary={i === 0}>
            <div className={styles.colliersIconTitle}>
              <ColliersIcon id={marketIconIds[i % marketIconIds.length]} tone={i === 0 ? 'cobalt' : 'ink'} size={18} />
              <span><InlineText label={`指标 ${i + 1} 名称`} value={m.label} onChange={label => updateMetric(i, { label })} /></span>
            </div>
            <strong><InlineText label={`指标 ${i + 1} 数值`} value={m.value} onChange={value => updateMetric(i, { value })} /></strong>
            {m.delta && <small><InlineText label={`指标 ${i + 1} 同比`} value={m.delta} onChange={delta => updateMetric(i, { delta })} /></small>}
          </div>)}
        </div>
        <div className={styles.colliersMarketTrends}>
          <div className={styles.colliersTrendHeader}>
            <span>{tr('市场趋势信号', 'Market trend signal')}</span>
            <span>{tr('对客户的影响与高力策略', 'Client impact & Colliers strategy')}</span>
          </div>
          {slide.trends.slice(0, 4).map((item, i) => <div key={i} className={styles.colliersTrendRow}>
            <div className={styles.colliersTrendSignal}>
              <span className={styles.colliersStepNumLg}>{String(i + 1).padStart(2, '0')}</span>
              <strong><InlineText label={`趋势 ${i + 1}`} value={item.trend} onChange={trend => updateTrend(i, { trend })} /></strong>
            </div>
            <p className={styles.colliersTrendImpact}><InlineText label={`策略影响 ${i + 1}`} value={item.impact} onChange={impact => updateTrend(i, { impact })} /></p>
          </div>)}
          <div className={styles.colliersHighlightBand}>
            <span className={styles.colliersIconTitle}>
              <ColliersIcon id="accelerate-up" tone="cobalt" size={18} />
              <strong>{takeawayLabel}</strong>
              <InlineText actionPath="takeaway" label="核心市场研判" value={slide.takeaway} onChange={takeaway => onChange({ ...slide, takeaway })} />
            </span>
          </div>
        </div>
      </div>
    </div>;
  }
  return <div className={styles.colliersBidPage}>
    {heading}
    <div className={styles.colliersMarketKpiBar} style={{ '--cols': slide.metrics.slice(0, 4).length } as CSSProperties}>
      {slide.metrics.slice(0, 4).map((m, i) => <div key={i} className={styles.colliersMarketKpiItem} data-primary={i === 0}>
        <div className={styles.colliersIconTitle}>
          <ColliersIcon id={marketIconIds[i % marketIconIds.length]} tone={i === 0 ? 'cobalt' : 'ink'} size={18} />
          <span><InlineText label={`指标 ${i + 1} 名称`} value={m.label} onChange={label => updateMetric(i, { label })} /></span>
        </div>
        <strong><InlineText label={`指标 ${i + 1} 数值`} value={m.value} onChange={value => updateMetric(i, { value })} /></strong>
        {m.delta && <small><InlineText label={`指标 ${i + 1} 同比`} value={m.delta} onChange={delta => updateMetric(i, { delta })} /></small>}
      </div>)}
    </div>
    <table className={styles.colliersMatrixTable}>
      <thead>
        <tr>
          <th>{tr('核心商圈', 'Submarket')}</th>
          <th>{tr('净有效租金', 'Net Eff. Rent')}</th>
          <th>{tr('空置率', 'Vacancy')}</th>
          <th>{tr('未来供应', 'New Supply')}</th>
          <th data-focus="true">{tr('高力议价研判', 'Colliers Advisory Signal')}</th>
        </tr>
      </thead>
      <tbody>
        {slide.submarkets.slice(0, 5).map((row, i) => {
          const pct = parsePctValue(row.vacancy);
          return <tr key={i} data-zebra={i % 2 === 1}>
            <td><strong><InlineText label={`商圈 ${i + 1}`} value={row.name} onChange={name => updateSubmarket(i, { name })} /></strong></td>
            <td><InlineText label={`商圈 ${i + 1} 租金`} value={row.rent} onChange={rent => updateSubmarket(i, { rent })} /></td>
            <td data-focus="true">
              <InlineText label={`商圈 ${i + 1} 空置率`} value={row.vacancy} onChange={vacancy => updateSubmarket(i, { vacancy })} />
              {pct !== null && <span className={styles.colliersVacTrack} aria-hidden="true">
                <span className={styles.colliersVacFill} style={{ width: `${Math.max(12, Math.round((pct / maxVac) * 100))}%` }} />
              </span>}
            </td>
            <td><InlineText label={`商圈 ${i + 1} 供应`} value={row.supply} onChange={supply => updateSubmarket(i, { supply })} /></td>
            <td><InlineText label={`商圈 ${i + 1} 研判`} value={row.signal} onChange={signal => updateSubmarket(i, { signal })} /></td>
          </tr>;
        })}
      </tbody>
    </table>
    <div className={styles.colliersHighlightBand}>
      <span className={styles.colliersIconTitle}>
        <ColliersIcon id="market-trend" tone="cobalt" size={18} />
        <strong>{takeawayLabel}</strong>
        <InlineText actionPath="takeaway" label="核心市场研判" value={slide.takeaway} onChange={takeaway => onChange({ ...slide, takeaway })} />
      </span>
    </div>
  </div>;
}

function ProjectHighlightsView({ slide, onChange, buildingPhotos, heading }: {
  slide: SlideOf<'project-highlights'>; onChange: Update<SlideOf<'project-highlights'>>; buildingPhotos?: AuthorizedBuildingPhoto[]; heading: ReactNode;
}) {
  const updateSpec = (i: number, patch: Partial<Fact>) => onChange({
    ...slide, specs: slide.specs.map((s, idx) => idx === i ? { ...s, ...patch } : s),
  });
  const updateHighlight = (i: number, patch: Partial<SlideOf<'project-highlights'>['highlights'][number]>) => onChange({
    ...slide, highlights: slide.highlights.map((h, idx) => idx === i ? { ...h, ...patch } : h),
  });
  const media = slide.image ?? colliersDefaultMedia('arch-curved-sky');
  if (slide.variant === 'spec-cards') {
    return <div className={styles.colliersBidPage}>
      <div className={styles.colliersHighlightsHead}>
        <div>
          {heading}
          <p className={styles.colliersCaseClient}>
            <InlineText label="项目定位" value={slide.positioning} onChange={positioning => onChange({ ...slide, positioning })} />
          </p>
        </div>
        <div className={styles.colliersHighlightsThumb}>
          <PhotoPicker actionPath="image" images={[media]} label="更换项目配图" buildingPhotos={buildingPhotos}
            preview={<Photo media={media} onFrame={image => onChange({ ...slide, image })} />}
            onSelect={image => onChange({ ...slide, image })} />
        </div>
      </div>
      <div className={styles.colliersHighlightsGrid}>
        {slide.highlights.slice(0, 4).map((hl, i) => <section key={i} className={styles.colliersHighlightCard} data-primary={i === 0}>
          <div className={styles.colliersHighlightCardHead}>
            <span className={styles.colliersIconTitle}>
              <span className={styles.colliersIconTile} data-primary={i === 0}>
                <ColliersIcon id={highlightIconIds[i % highlightIconIds.length]} tone="cobalt" size={18} />
              </span>
              <strong><InlineText label={`亮点 ${i + 1} 标题`} value={hl.heading} onChange={headingVal => updateHighlight(i, { heading: headingVal })} /></strong>
            </span>
            {hl.metric && <em className={styles.colliersMetricPill}><InlineText label={`亮点 ${i + 1} 指标`} value={hl.metric} onChange={metric => updateHighlight(i, { metric })} /></em>}
          </div>
          <p><InlineText label={`亮点 ${i + 1} 说明`} value={hl.body} onChange={body => updateHighlight(i, { body })} /></p>
        </section>)}
      </div>
      <dl className={styles.colliersSpecStrip} style={{ '--cols': slide.specs.slice(0, 4).length } as CSSProperties}>
        {slide.specs.slice(0, 4).map((sp, i) => <div key={i}>
          <dt><InlineText label={`规格 ${i + 1} 名称`} value={sp.label} onChange={label => updateSpec(i, { label })} /></dt>
          <dd><InlineText label={`规格 ${i + 1} 数值`} value={sp.value} onChange={value => updateSpec(i, { value })} /></dd>
        </div>)}
      </dl>
    </div>;
  }
  return <div className={styles.colliersCaseSpread}>
    <div className={styles.colliersCaseLeft}>
      <div className={styles.colliersCasePhoto}>
        <PhotoPicker actionPath="image" images={[media]} label="更换项目主图" buildingPhotos={buildingPhotos}
          preview={<Photo media={media} onFrame={image => onChange({ ...slide, image })} />}
          onSelect={image => onChange({ ...slide, image })} />
      </div>
      <div className={styles.colliersHighlightsPlinth}>
        <p className={styles.colliersCaseClient}>
          <InlineText label="项目名称" value={slide.projectName} onChange={projectName => onChange({ ...slide, projectName })} />
        </p>
        <dl className={styles.colliersCaseFacts}>
          {slide.specs.slice(0, 4).map((sp, i) => <div key={i}>
            <dt><InlineText label={`规格 ${i + 1} 名称`} value={sp.label} onChange={label => updateSpec(i, { label })} /></dt>
            <dd><InlineText label={`规格 ${i + 1} 数值`} value={sp.value} onChange={value => updateSpec(i, { value })} /></dd>
          </div>)}
        </dl>
      </div>
    </div>
    <div className={styles.colliersCaseRight}>
      <p className={styles.colliersCaseClient}>
        <InlineText label="项目定位" value={slide.positioning} onChange={positioning => onChange({ ...slide, positioning })} />
      </p>
      <h2><InlineText actionPath="title" label="页面标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
      <div className={styles.colliersHighlightList}>
        {slide.highlights.slice(0, 4).map((hl, i) => <section key={i} className={styles.colliersHighlightListItem} data-primary={i === 0}>
          <div className={styles.colliersHighlightCardHead}>
            <span className={styles.colliersIconTitle}>
              <span className={styles.colliersIconTile} data-primary={i === 0}>
                <ColliersIcon id={highlightIconIds[i % highlightIconIds.length]} tone="cobalt" size={18} />
              </span>
              <strong><InlineText label={`亮点 ${i + 1} 标题`} value={hl.heading} onChange={headingVal => updateHighlight(i, { heading: headingVal })} /></strong>
            </span>
            {hl.metric && <em className={styles.colliersMetricPill}><InlineText label={`亮点 ${i + 1} 指标`} value={hl.metric} onChange={metric => updateHighlight(i, { metric })} /></em>}
          </div>
          <p><InlineText label={`亮点 ${i + 1} 说明`} value={hl.body} onChange={body => updateHighlight(i, { body })} /></p>
        </section>)}
      </div>
    </div>
  </div>;
}

function TeamRosterView({ slide, onChange, heading, nonOffice }: {
  nonOffice: boolean;
  slide: SlideOf<'team-roster'>; onChange: Update<SlideOf<'team-roster'>>; heading: ReactNode;
}) {
  const tr = useCanvasCopy();
  const members = slide.members.slice(0, 4);
  const monogram = (name: string) => Array.from(name.trim())[0] ?? 'C';
  const updateMember = (i: number, patch: Partial<SlideOf<'team-roster'>['members'][number]>) => onChange({
    ...slide, members: slide.members.map((m, idx) => idx === i ? { ...m, ...patch } : m),
  });
  if (nonOffice) return <div className={styles.colliersBidPage}>
    {heading}
    <div className={styles.dutyRoster} data-layout={slide.variant}
      style={{ '--roster-columns': pitchRosterColumns(members.map(member => member.experience)) } as CSSProperties}>
      {members.map((member, i) => <section key={i} className={styles.dutyColumn} data-lead={member.lead || undefined}>
        {(visiblePitchCopy(member.title) || visiblePitchCopy(member.roleTag)) && <div className={styles.dutyRole}>
          <InlineText hideEmpty label={`成员 ${i + 1} 职级`} value={member.title} onChange={title => updateMember(i, { title })} />
          <InlineText hideEmpty label={`成员 ${i + 1} 职责`} value={member.roleTag} onChange={roleTag => updateMember(i, { roleTag })} />
        </div>}
        <h3><InlineText hideEmpty label={`成员 ${i + 1} 姓名`} value={member.name} onChange={name => updateMember(i, { name })} /></h3>
        <p><InlineText hideEmpty label={`成员 ${i + 1} 分工`} value={member.experience} onChange={experience => updateMember(i, { experience })} /></p>
        {member.credentials.filter(visiblePitchCopy).length > 0 && <ul className={styles.colliersMemberCreds}>
          {member.credentials.map((credential, j) => visiblePitchCopy(credential) && <li key={j}>
            <InlineText label={`成员 ${i + 1} 业绩 ${j + 1}`} value={credential} onChange={value => updateMember(i, {
              credentials: member.credentials.map((item, index) => index === j ? value : item),
            })} />
          </li>)}
        </ul>}
      </section>)}
    </div>
    {visiblePitchCopy(slide.governanceNote) && <InlineText label="治理说明" value={slide.governanceNote}
      onChange={governanceNote => onChange({ ...slide, governanceNote })} />}
    {visiblePitchCopy(slide.supportNote) && <InlineText label="协作说明" value={slide.supportNote}
      onChange={supportNote => onChange({ ...slide, supportNote })} />}
  </div>;
  if (slide.variant === 'governance-split') {
    const leadIdx = Math.max(0, members.findIndex(m => m.lead));
    const lead = members[leadIdx];
    const others = members.map((m, idx) => ({ m, idx })).filter(item => item.idx !== leadIdx);
    return <div className={styles.colliersBidPage}>
      {heading}
      <div className={styles.colliersTeamSplit}>
        <section className={styles.colliersTeamLeadCard}>
          <div className={styles.colliersMemberHead}>
            <span className={styles.colliersMonogram} data-lead="true">{monogram(lead.name)}</span>
            <div>
              <strong><InlineText label="负责人姓名" value={lead.name} onChange={name => updateMember(leadIdx, { name })} /></strong>
              <p><InlineText label="负责人职级" value={lead.title} onChange={title => updateMember(leadIdx, { title })} /></p>
            </div>
          </div>
          <div className={styles.colliersMemberRole}>
            <InlineText label="负责人职责" value={lead.roleTag} onChange={roleTag => updateMember(leadIdx, { roleTag })} />
          </div>
          <p className={styles.colliersMemberExp}>
            <InlineText label="负责人资历" value={lead.experience} onChange={experience => updateMember(leadIdx, { experience })} />
          </p>
          <ul className={styles.colliersMemberCreds}>
            {lead.credentials.slice(0, 2).map((cred, ci) => <li key={ci}>
              <InlineText label={`负责人业绩 ${ci + 1}`} value={cred} onChange={val => updateMember(leadIdx, {
                credentials: lead.credentials.map((c, idx) => idx === ci ? val : c),
              })} />
            </li>)}
          </ul>
          <div className={styles.colliersGovBox}>
            <span className={styles.colliersIconTitle}>
              <ColliersIcon id="team-people" tone="cobalt" size={18} />
              <strong>{tr('单一接口治理机制', 'SPOC Governance')}</strong>
            </span>
            <p><InlineText label="治理说明" value={slide.governanceNote ?? ''} onChange={governanceNote => onChange({ ...slide, governanceNote })} /></p>
          </div>
        </section>
        <div className={styles.colliersTeamOthers}>
          {others.map(({ m, idx }) => <section key={idx} className={styles.colliersTeamRow}>
            <span className={styles.colliersMonogram}>{monogram(m.name)}</span>
            <div className={styles.colliersTeamRowBody}>
              <div className={styles.colliersHighlightCardHead}>
                <strong><InlineText label={`成员 ${idx + 1} 姓名`} value={m.name} onChange={name => updateMember(idx, { name })} /></strong>
                <em><InlineText label={`成员 ${idx + 1} 职责`} value={m.roleTag} onChange={roleTag => updateMember(idx, { roleTag })} /></em>
              </div>
              <p className={styles.colliersMemberMeta}>
                <InlineText label={`成员 ${idx + 1} 职级`} value={m.title} onChange={title => updateMember(idx, { title })} />
                {' · '}
                <InlineText label={`成员 ${idx + 1} 资历`} value={m.experience} onChange={experience => updateMember(idx, { experience })} />
              </p>
              <p className={styles.colliersMemberSummary}>
                <InlineText label={`成员 ${idx + 1} 履历`} value={m.credentials.join('；')} onChange={val => updateMember(idx, { credentials: [val] })} />
              </p>
            </div>
          </section>)}
          {slide.supportNote && <div className={styles.colliersSupportStrip}>
            <ColliersIcon id="global-network" tone="cobalt" size={18} />
            <InlineText label="后台平台支持" value={slide.supportNote} onChange={supportNote => onChange({ ...slide, supportNote })} />
          </div>}
        </div>
      </div>
    </div>;
  }
  return <div className={styles.colliersBidPage}>
    {heading}
    <div className={styles.colliersTeamGrid} style={{ '--cols': members.length } as CSSProperties}>
      {members.map((m, i) => <section key={i} className={styles.colliersTeamCol} data-lead={Boolean(m.lead)}>
        <div className={styles.colliersMemberHead}>
          <span className={styles.colliersMonogram} data-lead={Boolean(m.lead)}>{monogram(m.name)}</span>
          <div>
            <strong><InlineText label={`成员 ${i + 1} 姓名`} value={m.name} onChange={name => updateMember(i, { name })} /></strong>
            <p><InlineText hideEmpty label={`成员 ${i + 1} 职级`} value={m.title} onChange={title => updateMember(i, { title })} /></p>
          </div>
        </div>
        <div className={styles.colliersMemberRole} data-empty-annotation={!visiblePitchCopy(m.roleTag) || undefined}>
          <InlineText hideEmpty label={`成员 ${i + 1} 职责`} value={m.roleTag} onChange={roleTag => updateMember(i, { roleTag })} />
        </div>
        <p className={styles.colliersMemberExp}>
          <InlineText hideEmpty label={`成员 ${i + 1} 资历`} value={m.experience} onChange={experience => updateMember(i, { experience })} />
        </p>
        {m.credentials.some(visiblePitchCopy) && <ul className={styles.colliersMemberCreds}>
          {m.credentials.slice(0, 2).map((cred, ci) => <li key={ci}>
            <InlineText label={`成员 ${i + 1} 业绩 ${ci + 1}`} value={cred} onChange={val => updateMember(i, {
              credentials: m.credentials.map((c, idx) => idx === ci ? val : c),
            })} />
          </li>)}
        </ul>}
      </section>)}
    </div>
    {slide.supportNote && <div className={styles.colliersSupportStrip}>
      <ColliersIcon id="global-network" tone="cobalt" size={18} />
      <InlineText label="后台平台支持" value={slide.supportNote} onChange={supportNote => onChange({ ...slide, supportNote })} />
    </div>}
  </div>;
}

function ValuePropositionView({ slide, onChange, heading }: {
  slide: SlideOf<'value-proposition'>; onChange: Update<SlideOf<'value-proposition'>>; heading: ReactNode;
}) {
  const tr = useCanvasCopy();
  const updateDemand = (i: number, patch: Partial<SlideOf<'value-proposition'>['demands'][number]>) => onChange({
    ...slide, demands: slide.demands.map((d, idx) => idx === i ? { ...d, ...patch } : d),
  });
  const updatePillar = (i: number, patch: Partial<SlideOf<'value-proposition'>['pillars'][number]>) => onChange({
    ...slide, pillars: slide.pillars.map((p, idx) => idx === i ? { ...p, ...patch } : p),
  });
  if (slide.variant === 'colliers-difference') {
    return <div className={styles.colliersBidPage}>
      {heading}
      <div className={styles.colliersPromiseBar}>
        <p><InlineText label="项目理解主旨" value={slide.clientContext} onChange={clientContext => onChange({ ...slide, clientContext })} /></p>
        <span>{COLLIERS_TAGLINE}</span>
      </div>
      <div className={styles.colliersDiffGrid}>
        {slide.pillars.slice(0, 3).map((p, i) => <section key={i} className={styles.colliersDiffCol} data-primary={i === 0}>
          <div className={styles.colliersDiffTop}>
            <span className={styles.colliersIconTileLg} data-primary={i === 0}>
              <ColliersIcon id={diffIconIds[i % diffIconIds.length]} tone="cobalt" size={22} />
            </span>
            <span className={styles.colliersDiffIndex}>{String(i + 1).padStart(2, '0')}</span>
          </div>
          <strong className={styles.colliersDiffStat}>
            <InlineText label={`优势 ${i + 1} 指标`} value={p.stat} onChange={stat => updatePillar(i, { stat })} />
          </strong>
          <h3><InlineText label={`优势 ${i + 1} 标题`} value={p.heading} onChange={headingVal => updatePillar(i, { heading: headingVal })} /></h3>
          <p><InlineText label={`优势 ${i + 1} 说明`} value={p.body} onChange={body => updatePillar(i, { body })} /></p>
        </section>)}
      </div>
      <div className={styles.colliersHighlightBand}>
        <span className={styles.colliersIconTitle}>
          <ColliersIcon id="handshake" tone="cobalt" size={18} />
          <strong>{tr('高力承诺', 'Colliers Promise')}</strong>
          <InlineText label="高力服务承诺" value={slide.commitment} onChange={commitment => onChange({ ...slide, commitment })} />
        </span>
      </div>
    </div>;
  }
  return <div className={styles.colliersBidPage}>
    {heading}
    <p className={styles.colliersFeeBasis}>
      <InlineText label="项目背景理解" value={slide.clientContext} onChange={clientContext => onChange({ ...slide, clientContext })} />
    </p>
    <div className={styles.colliersAlignList}>
      <div className={styles.colliersAlignHeader}>
        <span>{tr('客户核心诉求与现实约束', 'Client priorities & constraints')}</span>
        <span>{tr('高力定制破局动作与交付标准', 'Colliers tailored response & deliverables')}</span>
      </div>
      {slide.demands.slice(0, 4).map((d, i) => <div key={i} className={styles.colliersAlignRow}>
        <div className={styles.colliersAlignNeed}>
          <span className={styles.colliersStepNum}>{String(i + 1).padStart(2, '0')}</span>
          <InlineText label={`诉求 ${i + 1}`} value={d.need} onChange={need => updateDemand(i, { need })} />
        </div>
        <span className={styles.colliersArrowBadge} aria-hidden="true">→</span>
        <div className={styles.colliersAlignResponse}>
          <InlineText label={`破局动作 ${i + 1}`} value={d.response} onChange={response => updateDemand(i, { response })} />
        </div>
      </div>)}
    </div>
    <div className={styles.colliersHighlightBand}>
      <span className={styles.colliersIconTitle}>
        <ColliersIcon id="handshake" tone="cobalt" size={18} />
        <strong>{tr('高力承诺', 'Colliers Promise')}</strong>
        <InlineText label="高力服务承诺" value={slide.commitment} onChange={commitment => onChange({ ...slide, commitment })} />
      </span>
    </div>
  </div>;
}

export function SlideCanvas({ slide: original, themeId, deckTitle: originalDeckTitle, pageNumber, onChange, buildingPhotos, language, clientLogo, onLogoChange, scenario, otherPhotoUrls = [] }: {
  slide: PitchSlide;
  language?: PitchLanguage;
  themeId: PitchThemeId;
  deckTitle: string;
  scenario?: PitchDeck['scenario'];
  clientLogo?: PitchDeck['clientLogo'];
  onLogoChange?: (logo?: PitchDeck['clientLogo']) => void;
  pageNumber: number;
  otherPhotoUrls?: readonly string[];
  onChange: Update<PitchSlide>;
  buildingPhotos?: AuthorizedBuildingPhoto[];
}) {
  const slide = useMemo(() => normalizePitchSlideSource(restoreStrategyLayout(original), language), [original, language]);
  const deckTitle = normalizePitchSourceCopy(originalDeckTitle, undefined, language);
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const theme = pitchThemes[themeId];
  const shellImage = useMemo(() => themedPitchShellImage(slide, themeId, language, scenario), [slide, themeId, language, scenario]);
  const selectOnTouch = useCanvasTouchSelection();
  const nonOffice = isNonOfficePitchScenario(scenario);
  const page = useMemo(() => {
    return layoutPitchPage({ title: deckTitle, themeId, language, scenario, slides: [slide] }, slide, pageNumber - 1);
  }, [deckTitle, language, pageNumber, scenario, slide, themeId]);
  const photoRatios = useMemo(() => new Map(page.marks.flatMap(mark =>
    mark.kind === 'image' ? [[mark.media, mark.box.w / mark.box.h] as const] : [])), [page]);
  const isDarkHeroCover = slide.kind === 'cover' && (slide.variant === 'full-bleed-hero' || slide.variant === 'colliers-horizon');
  const atelierCover = slide.kind === 'cover' && slide.variant === 'atelier-editorial';
  const colliersShell = (slide.kind === 'cover' && isColliersShellVariant(slide.variant))
    || slide.kind === 'agenda'
    || (slide.kind === 'chapter-divider' && isColliersShellVariant(slide.variant))
    || (slide.kind === 'closing-contact' && isColliersShellVariant(slide.variant))
    || isColliersBidKind(slide.kind);
  const palette = isDarkHeroCover
    ? {
        canvas: theme.darkSurface,
        surface: theme.darkSurface,
        soft: theme.darkSurface,
        ink: theme.darkInk,
        secondary: theme.darkMuted,
        accent: theme.darkAccent,
        line: 'rgba(255, 255, 255, 0.30)',
      }
    : slide.kind === 'cover' && !atelierCover || slide.kind === 'chapter-divider' ? theme.cover ?? theme : theme;
  const variables = {
    '--shell-canvas': page.palette.canvas, '--shell-ink': page.palette.ink,
    '--shell-secondary': page.palette.secondary, '--shell-accent': page.palette.accent, '--shell-line': page.palette.line,
    '--slide-canvas': palette.canvas, '--slide-surface': palette.surface, '--slide-soft': palette.soft,
    '--sidebar': palette.soft,
    '--slide-base-ink': palette.ink, '--slide-base-accent': palette.accent, '--slide-base-secondary': palette.secondary,
    '--slide-ink': palette.ink, '--slide-secondary': palette.secondary, '--slide-accent': palette.accent,
    '--bid-emphasis': commercialAccentText(palette),
    '--slide-line': palette.line, '--slide-font': pitchTypography.fonts.web,
    '--display-font': usesSerifTitle(themeId) ? pitchTypography.fonts.serifWeb : pitchTypography.fonts.web,
    '--slide-dark': theme.darkSurface, '--slide-on-dark': theme.darkInk, '--slide-muted-dark': theme.darkMuted,
    '--slide-positive': theme.positive, '--slide-negative': theme.negative,
    '--slide-accent-dark': theme.darkAccent, '--slide-highlight': theme.highlightSoft,
    '--hero-brand-canvas': pitchHeroBrand.canvas, '--hero-brand-ink': pitchHeroBrand.ink,
    '--hero-shade': `linear-gradient(${pitchHeroShade.map(([stop, opacity]) => `${theme.darkSurface}${Math.round(opacity * 255).toString(16).padStart(2, '0')} ${stop}%`).join(', ')})`,
  } as CSSProperties;
  const heading = <header className={styles.slideHeading}>
    <h2><InlineText actionPath="title" label="页面标题" value={slide.kind === 'chapter-divider' ? pitchSectionTitle(slide.title) : slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
    {slide.subtitle && !isBidKind(slide.kind) && slide.kind !== 'executive-summary' && slide.kind !== 'dual-showcase'
      && !(slide.kind === 'stacking-plan' && slide.stackingReference) ? <div className={styles.subtitle}>
      <InlineText hideEmpty actionPath="subtitle" label="页面副标题" value={slide.subtitle}
        onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} />
    </div> : null}
  </header>;
  let body: ReactNode;
  switch (slide.kind) {
    case 'process-flow': case 'funnel-stages': case 'matrix-2x2': case 'layered-architecture': case 'pros-cons-split':
      body = page.diagram && <ConsultingDiagramCanvas slide={slide} layout={page.diagram} language={language} onChange={onChange} />;
      break;
    case 'cover': {
      const hero = slide.variant === 'full-bleed-hero';
      const image = shellImage;
      const officialBrand = themeId === 'colliers-official' || isColliersShellVariant(slide.variant);
      const brand = <CoverBrand brand={tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN)} logo={clientLogo} onChange={onLogoChange} official={officialBrand} />;
      const frameCover = (next: PitchMedia) => onChange({ ...slide, image: next });
      if (isColliersShellVariant(slide.variant)) {
        const useMidnight = slide.variant === 'colliers-midnight';
        const useHorizon = slide.variant === 'colliers-horizon';
        const fallback = colliersDefaultMedia(useHorizon ? 'cover-horizon' : useMidnight ? 'cover-midnight' : 'cover-editorial');
        const media = image ?? fallback;
        const meta = slide.meta ?? [];
        const document = (scenario === 'general-document' || scenario === 'general-business');
        const footPrimary = meta[0] ? `${meta[0].label}  ${meta[0].value}` : document ? tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN) : tr(`${COLLIERS_BRAND_ZH} · 商业地产顾问`, `${COLLIERS_BRAND_EN} Advisory`);
        if (useHorizon) {
          body = <div className={styles.colliersHorizon}>
            <div className={styles.colliersFullBackdrop}>
              <Photo media={{ ...media, fit: 'cover' }} aspectRatio={16 / 9} onFrame={next => frameCover({ ...next, fit: media.fit })} />
            </div>
            <div className={styles.colliersHorizonInner}>
              {brand}
              <div className={styles.colliersCoverBody}>
                <span className={styles.colliersAnchorBarDark} aria-hidden="true" />
                <h2><InlineText actionPath="title" label="页面标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
                <p className={styles.colliersCoverSubDark}>
                  <InlineText hideEmpty actionPath="recommendation" label="方案建议" value={slide.recommendation} onChange={recommendation => onChange({ ...slide, recommendation })} />
                </p>
              </div>
              <div className={styles.colliersDarkFoot}>
                <div className={styles.colliersMetaStack}>
                  <strong>{footPrimary}</strong>
                  <span><InlineText hideEmpty actionPath="subtitle" label="页面副标题" value={slide.subtitle} placeholder={tr('补充呈报日期或期次', 'Add date or edition')}
                    onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} /></span>
                </div>
                <span className={styles.colliersTagline}>{COLLIERS_TAGLINE}</span>
              </div>
            </div>
            <div className={styles.heroPicker}>
              <PhotoPicker actionPath="image" images={image ? [image] : []} label="更换封面图片" buildingPhotos={buildingPhotos}
                onSelect={next => onChange({ ...slide, image: next })} />
            </div>
          </div>;
          break;
        }
        body = <div className={useMidnight ? styles.colliersCoverMidnight : styles.colliersCoverEditorial}>
          <div className={styles.colliersCoverLeft}>
            {brand}
            <div className={styles.colliersCoverBody}>
              <span className={useMidnight ? styles.colliersAnchorBarDark : styles.colliersAnchorBar} aria-hidden="true" />
              <h2><InlineText actionPath="title" label="页面标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
              <p className={useMidnight ? styles.colliersCoverSubDark : styles.colliersCoverSub}>
                {document ? <InlineText hideEmpty actionPath="subtitle" label="页面副标题" value={slide.subtitle} placeholder={tr('补充导语', 'Add introduction')}
                  onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} />
                  : <InlineText hideEmpty actionPath="recommendation" label="方案建议" value={slide.recommendation} onChange={recommendation => onChange({ ...slide, recommendation })} />}
              </p>
            </div>
            <div className={useMidnight ? styles.colliersDarkFoot : styles.colliersLightFoot}>
              <div className={styles.colliersMetaStack}>
                <strong>{footPrimary}</strong>
                {!document && <span><InlineText hideEmpty actionPath="subtitle" label="页面副标题" value={slide.subtitle} placeholder={tr('补充呈报日期或期次', 'Add date or edition')}
                  onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} /></span>}
              </div>
              <span className={styles.colliersTagline}>{COLLIERS_TAGLINE}</span>
            </div>
          </div>
          <div className={styles.colliersSplitMedia}>
            <PhotoPicker actionPath="image" images={[media]} label="更换封面图片" buildingPhotos={buildingPhotos}
              preview={<Photo media={media} onFrame={frameCover} />}
              onSelect={next => onChange({ ...slide, image: next })} />
          </div>
        </div>;
        break;
      }
      if (atelierCover) {
        const meta = slide.meta ?? [];
        body = <div className={styles.atelierCover}>
          <div className={styles.atelierContent}>
            {brand}
            <div className={styles.atelierHeading}>
              <h2><InlineText actionPath="title" label="页面标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
              <p><InlineText hideEmpty actionPath="recommendation" label="方案建议" value={slide.recommendation} onChange={recommendation => onChange({ ...slide, recommendation })} /></p>
              <dl className={styles.atelierMeta}>
                {meta.map((item, i) => {
                  const edit = (field: 'label' | 'value', value: string) => onChange({
                    ...slide, meta: meta.map((fact, index) => i === index ? { ...fact, [field]: value } : fact),
                  });
                  return <div key={i}>
                    <dt><InlineText label={`封面信息 ${i + 1} 名称`} value={item.label} onChange={value => edit('label', value)} /></dt>
                    <dd><InlineText label={`封面信息 ${i + 1} 内容`} value={item.value} onChange={value => edit('value', value)} /></dd>
                  </div>;
                })}
              </dl>
              {slide.subtitle && <InlineText hideEmpty actionPath="subtitle" label="页面副标题" value={slide.subtitle}
                onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} />}
            </div>
          </div>
          <div className={styles.atelierPicker} data-image={Boolean(image)}>
            <PhotoPicker actionPath="image" images={image ? [image] : []} label={image ? '更换封面图片' : '添加封面图片'}
              preview={image && <Photo media={image} onFrame={frameCover} />} buildingPhotos={buildingPhotos}
              onSelect={next => onChange({ ...slide, image: next })} />
          </div>
        </div>;
        break;
      }
      body = <div className={styles.cover} data-image={Boolean(image)}>
        {hero && image && <div className={styles.heroBackdrop}><Photo media={{ ...image, fit: 'cover' }} aspectRatio={16 / 9}
          onFrame={next => frameCover({ ...next, fit: image.fit })} /></div>}
        <div className={styles.coverBrandPosition}>{brand}</div>
        <div className={styles.coverCopy}>
          {heading}
          <p className={styles.recommendation}>
            <InlineText hideEmpty actionPath="recommendation" label="方案建议" value={slide.recommendation}
              onChange={recommendation => onChange({ ...slide, recommendation })} />
          </p>
        </div>
        <div className={hero ? styles.heroPicker : styles.coverMedia}>
          <PhotoPicker actionPath="image" images={image ? [image] : []} label={image ? '更换封面图片' : undefined}
            buildingPhotos={buildingPhotos}
            preview={!hero && image ? <Photo media={image} className={styles.coverPhoto} onFrame={frameCover} /> : undefined}
            onSelect={next => onChange({ ...slide, image: next })} />
        </div>
      </div>;
      break;
    }
    case 'agenda': {
      const narrative = slide.variant === 'narrative-index' || slide.items.some(item => !!item.summary);
      const hasPhoto = slide.variant === 'colliers-agenda' || narrative;
      const media = shellImage ?? colliersDefaultMedia('agenda');
      const activeIdx = slide.activeIndex;
      const dense = slide.items.length > (narrative ? 9 : 6);
      body = <div className={styles.colliersAgenda} data-layout={narrative ? 'narrative-index' : slide.variant} data-dense={dense || undefined} data-compact-index={narrative && slide.items.length > 5 && !dense || undefined}>
        {hasPhoto && <div className={styles.colliersAgendaMedia}>
          <PhotoPicker actionPath="image" images={[media]} label="更换目录配图" buildingPhotos={buildingPhotos}
            preview={<Photo media={media} onFrame={image => onChange({ ...slide, image })} />}
            onSelect={image => onChange({ ...slide, image })} />
          <div className={styles.colliersAgendaOverlayTop} hidden={narrative}>
            <Image className={styles.colliersBadge} src={COLLIERS_LOGO_PATH} alt={COLLIERS_BRAND_EN} width={296} height={169} unoptimized />
          </div>
        </div>}
        <div className={styles.colliersAgendaRight}>
          {!hasPhoto && <Image className={styles.colliersBadgeSm} src={COLLIERS_LOGO_PATH} alt={COLLIERS_BRAND_EN} width={296} height={169} unoptimized />}
          <header className={styles.colliersAgendaHeader}>
            <h2><InlineText actionPath="title" label="页面标题" value={slide.title} onChange={title => onChange({ ...slide, title })} /></h2>
            <p><InlineText hideEmpty actionPath="subtitle" label="目录副标题" value={slide.subtitle} placeholder={tr('补充方案主题', 'Add proposal title')}
              onChange={subtitle => onChange({ ...slide, subtitle: subtitle || undefined })} /></p>
          </header>
          <ol className={`${styles.colliersAgendaList} ${styles.itemGroup}`} style={{ '--agenda-rows': Math.ceil(slide.items.length / 2) } as CSSProperties}>
            {slide.items.map((item, i) => {
              const edit = (patch: Partial<typeof item>) => onChange({
                ...slide, items: slide.items.map((row, index) => index === i ? { ...row, ...patch } : row),
              });
              return <li key={i} className={`${styles.colliersAgendaRow} ${styles.itemRow}`} data-active={i === activeIdx} data-summary={Boolean(visiblePitchCopy(item.summary))}>
                <button type="button" className={styles.colliersAgendaNum} aria-label={`高亮第 ${i + 1} 项`}
                  onClick={() => onChange({ ...slide, activeIndex: i })}>
                  {String((slide.startAt ?? 1) + i).padStart(2, '0')}
                </button>
                <strong className={styles.colliersAgendaTitle}>
                  <InlineText label={`目录第 ${i + 1} 项标题`} value={pitchSectionTitle(item.title)} onChange={title => edit({ title })} />
                </strong>
                <span className={styles.colliersAgendaSummary}>
                  <InlineText hideEmpty label={`目录第 ${i + 1} 项摘要`} value={item.summary} placeholder={tr('补充一句话摘要', 'Add brief summary')}
                    onChange={summary => edit({ summary: summary || undefined })} />
                </span>
                {slide.items.length > 2 && <ItemAction label={`删除目录项 ${i + 1}`}
                  onClick={() => onChange({ ...slide, items: removeAt(slide.items, i) })} />}
              </li>;
            })}
          </ol>
          {slide.items.length < MAX_PITCH_AGENDA_ITEMS && <div className={styles.itemGroup}>
            <ItemAction add label="添加目录项" onClick={() => onChange({
              ...slide, items: [...slide.items, { title: tr('新增章节', 'New section') }],
            })} />
          </div>}
          <div className={styles.colliersLightFoot}>
            <span>{narrative && themeId === 'colliers-official' && <Image src={COLLIERS_LOGO_PATH} alt={COLLIERS_BRAND_EN} width={37} height={21} unoptimized style={{ verticalAlign: 'middle', marginRight: '0.6em' }} />}{tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN)}{themeId === 'colliers-official' && hasPhoto ? ` · ${COLLIERS_TAGLINE}` : ''}</span>
            <span>{String(pageNumber).padStart(2, '0')}</span>
          </div>
        </div>
      </div>;
      break;
    }
    case 'renewal-relocation':
      body = <RenewalRelocation slide={slide} onChange={onChange} colors={{ language, palette, chartColors: theme.chart, highlightSoft: theme.highlightSoft }} />;
      break;
    case 'mep-esg': body = <MepEsg slide={slide} onChange={onChange} />; break;
    case 'monograph-spread': body = <MonographSpread slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} />; break;
    case 'executive-summary': body = <ExecutiveSummary slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} colors={theme.chart} heading={heading} nonOffice={nonOffice} />; break;
    case 'dual-showcase': body = <DualShowcase slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} />; break;
    case 'cost-waterfall':
    case 'positioning-matrix':
    case 'location-schematic':
    case 'stacking-plan':
    case 'credentials-team':
    case 'closing-contact':
      body = <CommercialBody slide={slide} onChange={onChange} heading={heading} buildingPhotos={buildingPhotos}
        clientLogo={clientLogo} onLogoChange={onLogoChange} shellImage={shellImage}
        colors={{ language, palette, chartColors: theme.chart, highlightSoft: theme.highlightSoft }} />;
      break;
    case 'key-points': {
      if (slide.variant === 'photo-points' && slide.image) {
        body = <div className={styles.photoPoints}><PhotoPicker actionPath="image" images={[slide.image]} buildingPhotos={buildingPhotos}
          preview={<Photo media={slide.image} onFrame={image => onChange({ ...slide, image })} />} onSelect={image => onChange({ ...slide, image })} />
          <Notes actionRoot="points" items={slide.points} onChange={points => onChange({ ...slide, points })} /></div>;
        break;
      }
      const prose = nonOffice && slide.variant === 'numbered-cards' && slide.points.length <= 3
        && slide.points.every(item => !visiblePitchCopy(item.heading));
      const layout = prose ? 'prose' : pitchPointLayout(slide.points.length, slide.variant);
      body = <Notes actionRoot="points" items={slide.points} bounds={[1, 6]} layout={layout} columns={slide.points.length}
        onChange={points => onChange({ ...slide, points })} className={styles.pointsComposition}
        numbered={prose || slide.points.length >= 4 || slide.variant === 'numbered-brief'} />;
      break;
    }
    case 'chart-insight':
      body = <>
        {slide.variant === 'kpi-band-chart' && <Metrics layout="band" limit={3} items={slide.metrics ?? slide.chart.series.slice(0, 3).map(({ name, values }) => ({
          label: name, value: numberText(values[values.length - 1]),
        }))} onChange={metrics => onChange({ ...slide, metrics })} />}
        <div className={styles.insight} data-layout={slide.variant}>
          <div className={styles.chartCommandAnchor} onClick={event => {
            if (event.target instanceof Element && event.target.closest('button, input, a, select, summary, label')) return;
            const data = event.currentTarget.querySelector('details');
            if (data && event.target instanceof Element && event.target.closest('canvas')) { data.open = true; return; }
            selectOnTouch(event, { path: 'chart', label: '图表', kind: 'chart' });
          }}><Chart chart={slide.chart} colors={theme.chart} /><CanvasBlockTrigger path="chart" label="图表" kind="chart" /><ChartSettings chart={slide.chart}
            onChange={chart => onChange({ ...slide, chart })} /></div>
          <Notes actionRoot="insights" items={slide.insights} bounds={[1, 3]} onChange={insights => onChange({ ...slide, insights })}
            className={styles.insightNotes} />
        </div>
      </>;
      break;
    case 'spotlight': body = <Spotlight slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} />; break;
    case 'comparison': body = <Comparison slide={slide} onChange={onChange} nonOffice={nonOffice} />; break;
    case 'cost-model': body = <CostModel slide={slide} colors={theme.chart} />; break;
    case 'timeline': body = <Timeline slide={slide} onChange={onChange} nonOffice={nonOffice} />; break;
    case 'freeform': body = <Freeform nonOffice={nonOffice} slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} />; break;
    case 'chapter-divider':
      if (slide.progress?.length) {
        body = <div className={styles.chapterProgress}>
          <div className={styles.chapterProgressLead}>
            <strong><InlineNumber label="章号" min={1} max={slide.progress.length} integer pad value={slide.chapter} onChange={chapter => onChange({ ...slide, chapter })} /></strong>
            <h2><InlineText actionPath="title" label="章节标题" value={pitchSectionTitle(slide.title)} onChange={title => onChange({ ...slide, title })} /></h2>
            {visiblePitchCopy(slide.verdict) && slide.verdict !== slide.title && <p><InlineText label="章节导语" value={slide.verdict} onChange={verdict => onChange({ ...slide, verdict })} /></p>}
          </div>
          <ol>{slide.progress.map((topic, i) => <li key={i} aria-current={slide.chapter === i + 1 ? 'step' : undefined}>
            <span>{String(i + 1).padStart(2, '0')}</span>{topic}</li>)}</ol>
        </div>;
        break;
      }
      if (slide.variant === 'colliers-midnight' || slide.variant === 'colliers-light') {
        const dark = slide.variant === 'colliers-midnight';
        const media = shellImage ?? colliersDefaultMedia(dark ? 'divider-midnight' : 'divider-light');
        body = <div className={dark ? styles.colliersDividerMidnight : styles.colliersDividerLight}>
          <div className={styles.colliersDividerLeft}>
            <Image className={styles.colliersBadgeSm} src={COLLIERS_LOGO_PATH} alt={COLLIERS_BRAND_EN} width={296} height={169} unoptimized />
            <div className={styles.colliersDividerMain}>
              <div className={dark ? styles.colliersDividerNumDark : styles.colliersDividerNumLight}>
                <InlineNumber label="章号" min={1} max={99} integer pad value={slide.chapter}
                  onChange={chapter => onChange({ ...slide, chapter })} />
              </div>
              <span className={dark ? styles.colliersAnchorBarDark : styles.colliersAnchorBar} aria-hidden="true" />
              <h2><InlineText actionPath="title" label="章节标题" value={pitchSectionTitle(slide.title)} onChange={title => onChange({ ...slide, title })} /></h2>
              <p className={dark ? styles.colliersCoverSubDark : styles.colliersCoverSub}>
                <InlineText hideEmpty actionPath="verdict" label="章节导语" value={slide.verdict} onChange={verdict => onChange({ ...slide, verdict })} />
              </p>
            </div>
            <div className={dark ? styles.colliersDarkFoot : styles.colliersLightFoot}>
              <span className={styles.colliersTagline}>{COLLIERS_TAGLINE}</span>
              <span>{deckTitle}</span>
            </div>
          </div>
          <div className={styles.colliersSplitMedia}>
            <PhotoPicker actionPath="image" images={[media]} label="更换章节配图" buildingPhotos={buildingPhotos}
              preview={<Photo media={media} onFrame={image => onChange({ ...slide, image })} />}
              onSelect={image => onChange({ ...slide, image })} />
          </div>
        </div>;
        break;
      }
      body = <div className={styles.chapter} data-layout={slide.variant}>
        <div className={styles.chapterNumber}>
          <InlineNumber label="章号" min={1} max={99} integer pad value={slide.chapter}
            onChange={chapter => onChange({ ...slide, chapter })} />
        </div>
        <div className={styles.chapterCopy}>
          {heading}
          <p className={styles.chapterVerdict}><InlineText hideEmpty actionPath="verdict" label="章节主判断" value={slide.verdict}
            onChange={verdict => onChange({ ...slide, verdict })} /></p>
          <ul>{slide.agenda.map((value, index) => visiblePitchCopy(value) && <li key={index}>
            <InlineText label={`章节要点 ${index + 1}`} value={value} onChange={next => onChange({
              ...slide, agenda: slide.agenda.map((item, i) => i === index ? next : item),
            })} />
          </li>)}</ul>
        </div>
      </div>;
      break;
    case 'kpi-showcase':
      body = <div className={styles.kpiComposition}>
        <Metrics items={slide.metrics} layout={slide.variant} onChange={metrics => onChange({ ...slide, metrics })} />
        <Conclusion open value={slide.conclusion} onChange={conclusion => onChange({ ...slide, conclusion })} />
      </div>;
      break;
    case 'property-gallery': body = <PropertyGallery slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} />; break;
    case 'decision-matrix': body = <DecisionMatrix slide={slide} onChange={onChange} colors={theme.chart} />; break;
    case 'scenario-options': body = <ScenarioOptionsView slide={slide} onChange={onChange} heading={heading} />; break;
    case 'case-study': body = <CaseStudyView nonOffice={nonOffice} slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} heading={heading} />; break;
    case 'fee-structure': body = <FeeStructureView slide={slide} onChange={onChange} heading={heading} />; break;
    case 'workstream-roadmap': body = <WorkstreamRoadmapView slide={slide} onChange={onChange} heading={heading} />; break;
    case 'market-overview': body = <MarketOverviewView slide={slide} onChange={onChange} heading={heading} />; break;
    case 'project-highlights': body = <ProjectHighlightsView slide={slide} onChange={onChange} buildingPhotos={buildingPhotos} heading={heading} />; break;
    case 'team-roster': body = <TeamRosterView nonOffice={nonOffice} slide={slide} onChange={onChange} heading={heading} />; break;
    case 'value-proposition': body = <ValuePropositionView slide={slide} onChange={onChange} heading={heading} />; break;
  }
  const source = [
    slide.sourceNote,
    slide.kind === 'cost-model' ? tr('按 365 天/年计租，物业费计全租期，押金单列。', '365-day year. Fees run throughout the term; deposits are separate.') : undefined,
  ].filter(Boolean).map(value => plainPitchText(value ?? '')).join(' ');

  return <CanvasTheme.Provider value={themeId}><CanvasLanguage.Provider value={language}><PhotoAspectRatios.Provider value={photoRatios}><CanvasPhotoUsage.Provider value={[...otherPhotoUrls, ...pitchSlideImageUrls(slide)]}><article lang={language === 'en' ? 'en' : 'zh-CN'} className={styles.canvas} data-bilingual={language === 'bilingual' || undefined} style={variables} data-kind={slide.kind} data-document={(scenario === 'general-document' || scenario === 'general-business') || undefined} data-variant={slide.variant} data-flagship={isFlagshipTheme(themeId)} aria-label={plainPitchText(slide.kind === 'chapter-divider' ? pitchSectionTitle(slide.title) : slide.title)}>
    {!colliersShell && slide.variant !== 'decision-hero' && slide.kind !== 'monograph-spread' && slide.kind !== 'cover' && slide.kind !== 'chapter-divider' && slide.kind !== 'executive-summary' && slide.kind !== 'credentials-team' && slide.kind !== 'closing-contact' && heading}
    {body}
    {slide.variant !== 'decision-hero' && !atelierCover && !colliersShell && slide.kind !== 'monograph-spread' && slide.kind !== 'executive-summary' && slide.kind !== 'credentials-team' && slide.kind !== 'closing-contact' && <footer className={styles.slideFooter}>
      {source && slide.kind !== 'dual-showcase' && <p>{source}</p>}
      <div><span>{isBidKind(slide.kind) ? '' : slide.kind === 'dual-showcase' && source ? source : (scenario === 'general-document' || scenario === 'general-business') ? tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN) : deckTitle}</span>
        <span>{String(pageNumber).padStart(2, '0')}</span></div>
    </footer>}
  </article></CanvasPhotoUsage.Provider></PhotoAspectRatios.Provider></CanvasLanguage.Provider></CanvasTheme.Provider>;
}
