import { normalizePitchSlideSource, normalizePitchSourceCopy } from './provenance';
import { designSpec, fontStack } from '../shared-intelligence/design/spec';
import { comparisonBuilding, editorialPhotos, monetaryLine, recommendedColumn, restoreStrategyLayout } from './editorial-visuals';
import { pitchPropertyReferenceLabel } from './image-source';
import { pitchPointLayout, pitchRosterColumns, pitchSectionTitle, usesCompactPitchStory, usesVerticalPitchTimeline, visiblePitchCopy } from './document-copy';
import {
  COLLIERS_BRAND_EN, COLLIERS_BRAND_ZH, COLLIERS_LOGO_ASPECT, COLLIERS_LOGO_PATH, COLLIERS_TAGLINE, COLLIERS_WEBSITE,
  colliersBrandColors, colliersDefaultMedia, colliersDiffIconIds, colliersHighlightIconIds, colliersHorizonShade, colliersIconMedia, colliersMarketIconIds, colliersSignatureShade,
  isColliersBidKind, isColliersShellVariant, type ColliersIconId, type ColliersIconTone,
} from '@/src/lib/presentation/colliers-brand';
import { hasLocationCoordinates } from './location-projection';
import { bidAmount, commercialAccentText, isBidKind, layoutRenewalChart, mepBuildingOrder, monographImageBoxes, monographImageSlots, renewalDifference, renewalLabels, renewalTableRows, renewalTotals } from './bid-pages';
import { isPitchClientLogo } from './client-logo';
import { encodePitchRuns, plainPitchText } from './emphasis';
import { pitchCopy, type PitchLanguage } from './locale';
import { isNonOfficePitchScenario } from './scenarios';
import { layoutCommercialGraphic, signedChartNumber, stackedLegendColors, waterfallChart } from './commercial-graphics';
import { normalizePitchChart } from './chart-safety';
import { computeLeaseCostModel, currentLeaseCostAssumptions, YUAN_PER_WAN } from './cost-model';
import { bilingualBodyLines, bilingualPitchPair, estimatePitchTextWidth, fitCompletePitchText, pitchTextLeading, wrapPitchTextRuns } from './text-layout';
import { PITCH_COMPARISON_HORIZONTAL_LIMIT, type PitchChart, type PitchDeck, type PitchMedia, type PitchSlide, type PitchThemeId } from './types';
import { layoutConsultingDiagram } from './consulting-diagram';
import { themedPitchShellImage } from './business-slides';

interface PitchPalette {
  canvas: string;
  surface: string;
  soft: string;
  ink: string;
  secondary: string;
  accent: string;
  line: string;
}

interface PitchTheme extends PitchPalette {
  positive: string;
  negative: string;
  darkSurface: string;
  darkInk: string;
  darkMuted: string;
  darkAccent: string;
  highlightSoft: string;
  chart: readonly [string, string, string, string];
  cover?: PitchPalette;
}

export const pitchThemes: Record<PitchThemeId, PitchTheme> = {
  'colliers-official': {
    ...designSpec.themes['colliers-official'],
    line: '#D4DFEB', secondary: '#485A70', positive: '#25614C', negative: '#9A4842',
    darkSurface: '#0D2240', darkInk: '#F7FAFD', darkMuted: '#C9D8EA', darkAccent: '#7DB2E8',
    highlightSoft: '#DCE9F7', chart: ['#003E7E', '#3A5878', '#788FA6', '#AEBECE'],
  },
  'warm-atelier': {
    ...designSpec.themes['warm-atelier'],
    line: '#DCD5C9', secondary: '#615C54', positive: '#255A49', negative: '#975549',
    darkSurface: '#181614', darkInk: '#FAF8F4', darkMuted: '#D6D1C8', darkAccent: '#D7B57E',
    highlightSoft: '#F0E5D5', chart: ['#9B6B36', '#464038', '#8F8578', '#BFB6A9'],
  },
  'pine-editorial': {
    ...designSpec.themes['pine-editorial'],
    line: '#D3DCD7', secondary: '#52605A', positive: '#1D5B47', negative: '#955349',
    darkSurface: '#122923', darkInk: '#F7FAF8', darkMuted: '#C9D7D1', darkAccent: '#9FD4BF',
    highlightSoft: '#E1EFE9', chart: ['#1D5B47', '#3E4E47', '#7F9088', '#AFBDB5'],
  },
  'obsidian-bronze': {
    ...designSpec.themes['obsidian-bronze'],
    line: '#D8D1C7', secondary: '#4F5561', positive: '#34634C', negative: '#984B37',
    darkSurface: '#151618', darkInk: '#F6F4EF', darkMuted: '#CEC8BE', darkAccent: '#D4B47C',
    highlightSoft: '#EFE3D9', chart: ['#8F4F32', '#3F3B37', '#8F8175', '#B9ABA0'],
    cover: {
      canvas: '#151618', surface: '#22211F', soft: '#2B2825', ink: '#F5F2EB',
      secondary: '#D4C9BE', accent: '#D4B47C', line: '#4E4740',
    },
  },
  'swiss-slate': {
    ...designSpec.themes['swiss-slate'],
    line: '#D4D5D1', secondary: '#555A64', positive: '#3F6546', negative: '#9C4A2F',
    darkSurface: '#1E252B', darkInk: '#F5F6F5', darkMuted: '#C8D0D5', darkAccent: '#DEAA8C',
    highlightSoft: '#EFE1D8', chart: ['#9C4A2F', '#2E373E', '#838C93', '#B6BDC2'],
  },
  'executive-navy': {
    ...designSpec.themes['executive-navy'],
    line: '#D6DBE3', secondary: '#515E6F', positive: '#32665B', negative: '#975344',
    darkSurface: '#142236', darkInk: '#F7F6F2', darkMuted: '#D6DDE6', darkAccent: '#C8B48A',
    highlightSoft: '#EAE4D6', chart: ['#1B4B7A', '#4D6478', '#8799A8', '#B8C4CD'],
    cover: {
      canvas: '#142236', surface: '#1E2E45', soft: '#263852', ink: '#F5F3EE',
      secondary: '#D6DCE3', accent: '#C8B48A', line: '#42536A',
    },
  },
  'modern-slate': {
    ...designSpec.themes['modern-slate'],
    line: '#D5DFEC', secondary: '#536074', positive: '#2D6B5F', negative: '#9B514E',
    darkSurface: '#152538', darkInk: '#F8FAFD', darkMuted: '#D6E2F0', darkAccent: '#8FC4F0',
    highlightSoft: '#DDEBF8', chart: ['#0B5598', '#334E68', '#7D96AA', '#B0C2CF'],
  },
  'architectural-stone': {
    ...designSpec.themes['architectural-stone'],
    line: '#DCD2C5', secondary: '#61564A', positive: '#3D5F4B', negative: '#934F47',
    darkSurface: '#2A241F', darkInk: '#FCFAF6', darkMuted: '#E2D7C9', darkAccent: '#DFC298',
    highlightSoft: '#EFE2CE', chart: ['#8C6A3D', '#444542', '#877F75', '#BDB7AB'],
  },
  'colliers-ink': {
    ...designSpec.themes['colliers-ink'],
    line: '#C8DACD', secondary: '#4F6458', positive: '#276B52', negative: '#9B5950',
    darkSurface: '#1A3127', darkInk: '#F3F8F4', darkMuted: '#D2E2D6', darkAccent: '#9AD1B3',
    highlightSoft: '#DFEDE4', chart: ['#276B52', '#354D40', '#7B9587', '#B0C4B5'],
  },
  'warm-editorial': {
    ...designSpec.themes['warm-editorial'],
    line: '#DFD6C8', secondary: '#63574F', positive: '#47664B', negative: '#9A4D41',
    darkSurface: '#342A25', darkInk: '#FCFBF8', darkMuted: '#E2D6CB', darkAccent: '#E3C793',
    highlightSoft: '#F0DFCF', chart: ['#A35834', '#635246', '#A68E7D', '#CBBBAD'],
  },
};

export const pitchTypography = {
  fonts: {
    web: fontStack, zh: 'Microsoft YaHei', latin: 'Arial',
    serifWeb: 'Georgia, "Songti SC", "STSong", "Noto Serif SC", serif', serifZh: 'Microsoft YaHei', serifLatin: 'Calibri',
  },
  title: designSpec.title, section: 14, body: designSpec.body, table: 14, caption: 14, footer: 14,
} as const;

export const pitchStackingGraphicHeight = 378;
export const pitchLocationGraphic = { x: 48, y: 105, w: 552, h: pitchStackingGraphicHeight };
export const pitchHeroBrand = { canvas: '#FAF8F4', ink: '#151618', divider: '#75716A' } as const;
export const pitchHeroShade = [[0, .22], [23, .24], [50, .76], [69, .92], [100, .94]] as const;
export const pitchAtelierShade = [[0, .93], [34, .85], [62, .49], [86, .13], [100, .28]] as const;
export const isFlagshipTheme = (id: PitchThemeId) => id === 'colliers-official' || id === 'warm-atelier' || id === 'pine-editorial' || id === 'obsidian-bronze' || id === 'swiss-slate';
export const usesSerifTitle = (id: PitchThemeId) => id === 'warm-atelier' || id === 'obsidian-bronze';

export const pitchCanvas = { width: 960, height: 540, margin: 48 } as const;
const { width, margin } = pitchCanvas;
const contentWidth = width - margin * 2;
const contentTop = 135;

export type PitchBox = { x: number; y: number; w: number; h: number };
type Alignment = 'left' | 'center' | 'right';
export type PitchMark =
  | { kind: 'text'; box: PitchBox; text: string; size: number; color: string; align: Alignment; bold: boolean; serif?: boolean; emphasisColor?: string; outline?: string; complete?: true; fixedLines?: true; balanced?: true; minSize?: number }
  | { kind: 'surface'; box: PitchBox; color: string; shape?: 'rectangle' | 'circle'; opacity?: number; stroke?: string }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; thickness?: number; dashed?: boolean }
  | { kind: 'polygon'; points: { x: number; y: number }[]; color: string; preset?: 'chevron' | 'trapezoid' | 'diamond'; inset?: number; flipH?: boolean; flipV?: boolean }
  | { kind: 'image'; box: PitchBox; media: PitchMedia; background?: string; shade?: string; shadeDirection?: 'horizontal'; shadeStops?: readonly (readonly [number, number])[]; iconColor?: string; logo?: true | 'outlined' }
  | { kind: 'table'; box: PitchBox; columns: PitchTableColumn[]; rows: string[][]; rowHeight: number; showHeader: boolean; highlightRows?: number[] }
  | { kind: 'chart'; box: PitchBox; chart: PitchChart; showLegend?: boolean };

interface PitchTableColumn {
  label: string;
  width: number;
  numeric?: boolean;
}

export function pitchGenericMatrix(slide: Extract<PitchSlide, { kind: 'comparison' }>, rowHeading: string) {
  const transposed = slide.variant === 'matrix-transposed';
  const labels = transposed ? slide.options.map(option => ({ label: option.name, numeric: false })) : slide.columns;
  const labelWidth = transposed && slide.rowHeading && slide.options.length <= 3 && slide.columns.length <= 8
    ? Math.min(420, Math.max(244, ...slide.columns.map(col => Math.ceil(estimatePitchTextWidth(col.label, pitchTypography.table) / .77) + 8)))
    : labels.length <= 4 ? 156 : 164;
  const weights = labels.map(({ label, numeric }) => numeric ? 1 : label.length > 2 ? 1.4 : 1.1);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const columns = [{ label: rowHeading, width: labelWidth }, ...labels.map((column, index) =>
    ({ ...column, width: (contentWidth - labelWidth) * weights[index] / total }))];
  const cell = (value?: number | string) => typeof value === 'number' ? decimal(value, 2) : visiblePitchCopy(value) ?? '';
  const rows = transposed
    ? slide.columns.map(({ key, label }) => [label, ...slide.options.map(option => cell(option.values[key]))])
    : slide.options.map(option => [option.name, ...slide.columns.map(({ key, numeric }) =>
      numeric && option.values[key] === '—' ? '—' : cell(option.values[key]))]);
  const height = slide.sourceNote ? 314 : 344;
  const rowHeight = Math.min(72, height / (rows.length + 1));
  const wide = labels.length > PITCH_COMPARISON_HORIZONTAL_LIMIT;
  const top = 127 + (wide ? 0 : (height - rowHeight * (rows.length + 1)) / 2);
  return { columns, rows, rowHeight, top, wide };
}

export interface PitchPage {
  language?: PitchLanguage;
  palette: PitchPalette;
  chartColors: PitchTheme['chart'];
  highlightSoft: string;
  marks: PitchMark[];
  diagram?: ReturnType<typeof layoutConsultingDiagram>;
}

type Note = { heading: string; body: string };
type Fact = { label: string; value: string };
type Metric = Fact & { detail?: string };
type SurfaceOptions = Pick<Extract<PitchMark, { kind: 'surface' }>, 'shape' | 'opacity'>;
const decimal = (value: number, digits = 1) => Math.abs(value) >= 1e8 ? value.toExponential(digits)
  : value.toLocaleString('en-US', { maximumFractionDigits: digits });
export const pitchCostDecimal = (value: number) => value.toLocaleString('en-US', {
  minimumFractionDigits: 1, maximumFractionDigits: 1,
});
export const pitchCostWan = (yuan: number) => pitchCostDecimal(yuan / YUAN_PER_WAN);

export function pitchCostChart(rows: ReturnType<typeof computeLeaseCostModel>['rows'], language?: PitchLanguage): PitchChart {
  return {
    type: 'bar', unit: pitchCopy(language, '成本构成（万元）', 'Occupancy cost (RMB 10k)'), stacked: true, categories: rows.map(row => row.buildingName),
    series: [
      { name: pitchCopy(language, '租金与物业费', 'Rent & fees'), values: rows.map(row => row.recurringCost / YUAN_PER_WAN) },
      { name: pitchCopy(language, '一次性装修', 'Fit-out'), values: rows.map(row => row.fitOutCost / YUAN_PER_WAN) },
    ],
  };
}

export function pitchDecisionScores(matrix: NonNullable<Extract<PitchSlide, { kind: 'decision-matrix' }>['matrix']>) {
  const sum = matrix.dimensions.reduce((total, { weight }) => total + weight, 0);
  const weights = matrix.dimensions.map(({ weight }) => weight / sum);
  const totals = matrix.options.map(({ scores }) => scores.reduce((total, score, index) => total + score * weights[index], 0));
  return { weights, totals };
}

export function resolveSpotlightVariant(slide: Extract<PitchSlide, { kind: 'spotlight' }>) {
  return slide.image ? slide.variant : 'data-only';
}

export function showcasePropertyOrder(slide: Extract<PitchSlide, { kind: 'dual-showcase' }>) {
  const order = slide.properties.map((_, i) => i);
  if (slide.variant !== 'editorial-feature') return order;
  const preferred = order.find(i => slide.properties[i].recommended);
  return preferred === undefined ? order : [preferred, ...order.filter(i => i !== preferred)];
}

export function summaryStackedChart(slide: Extract<PitchSlide, { kind: 'executive-summary' }>, language?: PitchLanguage): PitchChart | undefined {
  const bars = slide.bars;
  if (!bars?.length || bars.every(bar => !bar.primary && !bar.secondary)) return undefined;
  const costsInWan = bars.every(bar => /万元|× 10k|RMB 10k/.test(bar.totalLabel));
  const unit = slide.barsUnit ?? (costsInWan ? '万元' : '数值');
  const divisor = /万元|RMB 10k/.test(unit) ? 10000 : 1;
  return normalizePitchChart({
    type: 'stacked-bar', unit: unit === '万元' ? pitchCopy(language, '万元', 'RMB 10k') : unit === '数值' ? pitchCopy(language, '数值', 'Value') : unit,
    focusIndex: Math.max(0, bars.findIndex(bar => !bar.muted)),
    categories: bars.map(bar => plainPitchText(bar.name)),
    series: [
      { name: slide.barsLegend?.[0] ?? pitchCopy(language, '第一项', 'Series 1'), values: bars.map(bar => bar.primary / divisor) },
      { name: slide.barsLegend?.[1] ?? pitchCopy(language, '第二项', 'Series 2'), values: bars.map(bar => (bar.secondary ?? 0) / divisor) },
    ],
  });
}

/** Builds one layout in points for both native export formats. */
export function layoutPitchPage(deck: PitchDeck, slide: PitchSlide, pageIndex: number): PitchPage {
  const { language } = deck;
  slide = normalizePitchSlideSource(restoreStrategyLayout(slide), language);
  deck = { ...deck, title: normalizePitchSourceCopy(deck.title, undefined, language) };
  const shellImage = themedPitchShellImage(slide, deck.themeId, language, deck.scenario);
  const document = (deck.scenario === 'general-business' || deck.scenario === 'general-document');
  const nonOffice = isNonOfficePitchScenario(deck.scenario);
  const bilingual = language === 'bilingual';
  const international = bilingual || language === 'en';
  const metricSummary = slide.kind === 'freeform' && slide.variant === 'two-column-story'
    && !slide.sourcePageIds?.length && slide.sections.length === 1 && /\d/.test(slide.sections[0].body);
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const theme = pitchThemes[deck.themeId];
  const atelierCover = slide.kind === 'cover' && slide.variant === 'atelier-editorial';
  const darkDivider = slide.kind === 'chapter-divider' && Boolean(theme.cover);
  const palette = (slide.kind === 'cover' && !atelierCover || darkDivider) ? theme.cover ?? theme : theme;
  const { ink, secondary, accent, line, soft, surface } = palette;
  const { darkSurface, darkInk, darkMuted, darkAccent, highlightSoft } = theme;
  const darkLine = deck.themeId === 'colliers-official' ? colliersBrandColors.darkLine : darkMuted;
  const type = pitchTypography;
  const costNote = slide.kind === 'cost-model' ? tr('按 365 天/年计租，物业费计全租期，押金单列。', '365-day year. Fees run throughout the term; deposits are separate.') : undefined;
  const source = [slide.sourceNote, costNote].filter(Boolean).join(' ');
  const multilineSource = estimatePitchTextWidth(source, type.caption) > contentWidth;
  const sourceTop = multilineSource ? 441 : 450;
  const marks: PitchMark[] = [];
  let diagram: PitchPage['diagram'];

  function write(text: string, box: PitchBox, size: number = type.body, color = ink, bold = false, align: Alignment = 'left', serif = false, complete = false, minSize?: number) {
    if (!visiblePitchCopy(text)) return;
    const balanced = (bold || slide.kind === 'cover') && (text === slide.title || slide.kind === 'chapter-divider' && text === pitchSectionTitle(slide.title));
    const emphasisColor = [darkInk, darkMuted, darkAccent].includes(color) && ![ink, secondary, accent].includes(color) ? darkAccent : accent;
    const pair = bilingual && text === slide.title && bilingualPitchPair(text);
    if (pair) {
      const primaryHeight = Math.floor(box.h * .54);
      const secondaryColor = [darkInk, darkMuted, darkAccent].includes(color) ? darkMuted : secondary;
      marks.push({ kind: 'text', text: pair.primary, box: { ...box, h: primaryHeight }, size,
        color, bold, align, serif, balanced: true, complete: true, emphasisColor },
      { kind: 'text', text: pair.secondary, box: { ...box, y: box.y + primaryHeight + 1, h: box.h - primaryHeight - 1 },
        size: slide.kind === 'cover' ? Math.max(type.body, size * .74) : type.body, color: secondaryColor, bold: false, align, complete: true, emphasisColor });
      return;
    }
    const translation = bilingual && !bold && !balanced && bilingualBodyLines(text, box.w - .1, box.h, size);
    if (translation) {
      text = translation;
      complete = true;
    }
    if (!complete && (international || text.length < 260 || slide.variant === 'open-story')) {
      const fit = fitCompletePitchText(text, box.w - (bold ? .5 : .1), box.h, size, estimatePitchTextWidth, balanced, minSize ?? Math.min(12, size));
      if (fit.fits && fit.size < size) {
        complete = true;
        minSize ??= Math.min(12, size);
      }
    }
    marks.push({ kind: 'text', text, box, size, color, bold, align, ...(serif && { serif }), ...(balanced && { balanced: true }),
      ...(complete && { complete: true }),
      // Preserve editable paragraph flow elsewhere, including timelines and faithful source text.
      ...(complete && (translation || slide.variant === 'open-columns' || metricSummary) && { fixedLines: true }),
      ...(minSize !== undefined && { minSize }), emphasisColor });
  }
  function centeredText(text: string, box: PitchBox, size: number, color: string, bold = false, minSize: number = type.body) {
    if (!visiblePitchCopy(text)) return;
    const fit = fitCompletePitchText(text, box.w - 1, box.h, size, estimatePitchTextWidth, false, minSize);
    const height = fit.size * (1.26 + (fit.lines.length - 1) * pitchTextLeading);
    write(text, { ...box, y: box.y + Math.max(0, (box.h - height) / 2), h: Math.min(box.h, height + 2) },
      fit.size, color, bold, 'left', false, true, minSize);
  }
  function rule(x: number, y: number, w: number, color = line, thickness = .75) {
    marks.push({ kind: 'line', x1: x, y1: y, x2: x + w, y2: y, color, thickness });
  }
  function fill(box: PitchBox, color: string, options?: SurfaceOptions) {
    marks.push({ kind: 'surface', box, color, ...(isFlagshipTheme(deck.themeId) && { shape: 'rectangle' as const }), ...options });
  }
  function photo(media: PitchMedia, box: PitchBox, background = palette.canvas, shade?: string, shadeDirection?: 'horizontal', shadeStops?: readonly (readonly [number, number])[]) {
    marks.push({ kind: 'image', media, box, background, shade, shadeDirection, ...(shadeStops && { shadeStops }) });
  }
  function propertyPhoto(media: PitchMedia, box: PitchBox, background?: string) {
    photo(media, box, background);
    const reference = pitchPropertyReferenceLabel(media, language);
    if (!reference) return;
    const width = Math.min(box.w - 16, estimatePitchTextWidth(reference, type.caption) + 20);
    const label = { x: box.x + 8, y: box.y + box.h - 31, w: width, h: 23 };
    fill(label, '#202629');
    write(reference, { ...label, x: label.x + 7, y: label.y + 3, w: width - 14, h: 18 }, type.caption, '#FFFFFF');
  }
  function officialBadge(x: number, y: number, h = 31) {
    const w = h * COLLIERS_LOGO_ASPECT;
    marks.push({
      kind: 'image', logo: true, box: { x, y, w, h },
      media: { src: COLLIERS_LOGO_PATH, alt: COLLIERS_BRAND_EN, fit: 'contain', focalX: 0, focalY: 50 },
    });
    return w;
  }
  function brandIcon(id: ColliersIconId, x: number, y: number, size = 20, tone: ColliersIconTone = 'cobalt') {
    marks.push({
      kind: 'image', logo: true, box: { x, y, w: size, h: size },
      media: colliersIconMedia(id, tone), ...(deck.themeId !== 'colliers-official' && { iconColor: tone === 'cobalt' ? accent : ink }),
    });
  }
  function coverBrand(x: number, y: number, color: string, divider: string, backdrop = false, forceOfficial = false) {
    const useOfficial = forceOfficial || deck.themeId === 'colliers-official';
    const logo = deck.clientLogo && isPitchClientLogo(deck.clientLogo.src) ? deck.clientLogo : undefined;
    if (useOfficial) {
      const badgeW = officialBadge(x, y, 31);
      if (!logo) return;
      const split = x + badgeW + 12;
      marks.push({ kind: 'line', x1: split, x2: split, y1: y + 5, y2: y + 26, color: divider, thickness: .75 });
      marks.push({
        kind: 'image', logo: backdrop ? 'outlined' : true, box: { x: split + 12, y: y + 2, w: 110, h: 27 },
        media: { src: logo.src, alt: logo.alt ?? '客户标志', fit: 'contain', focalX: 0 },
      });
      return;
    }
    const brandWidth = bilingual ? 154 : 68;
    if (backdrop) {
      fill({ x: x - 10, y: y - 7, w: brandWidth + (logo ? 125 : 0) + 20, h: 41 },
        pitchHeroBrand.canvas, { shape: 'rectangle' });
    }
    write(tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN), { x, y: y + 4, w: brandWidth, h: 23 }, 14, color, true);
    if (!logo) return;
    const split = x + brandWidth + 4;
    marks.push({ kind: 'line', x1: split, x2: split, y1: y + 3, y2: y + 24, color: divider });
    marks.push({ kind: 'image', logo: backdrop ? 'outlined' : true, box: { x: split + 11, y, w: 110, h: 27 },
      media: { src: logo.src, alt: logo.alt ?? '客户标志', fit: 'contain', focalX: 0 } });
  }

  function table(box: PitchBox, columns: PitchTableColumn[], rows: string[][], rowHeight: number, showHeader = true, highlightRows?: number[]) {
    marks.push({ kind: 'table', box, columns, rows, rowHeight, showHeader, highlightRows });
  }
  const chartUnitInset = 23;
  function chart(input: PitchChart, box: PitchBox) {
    const data = normalizePitchChart(input);
    if (data.type === 'waterfall') {
      marks.push({ kind: 'chart', chart: data, box });
    } else {
      write(data.unit, { ...box, h: 19 }, type.caption, secondary);
      marks.push({ kind: 'chart', chart: data, box: { ...box, y: box.y + chartUnitInset, h: box.h - chartUnitInset } });
    }
  }
  function note(item: Note, { x, y, w, h }: PitchBox, dark = false, complete = false, minSize?: number) {
    const gap = bilingual && h >= 70 ? 36 : h < 70 ? 21 : 29;
    const heading = visiblePitchCopy(item.heading);
    const headingLines = heading && complete ? wrapPitchTextRuns(heading, w, text => estimatePitchTextWidth(text, type.section), true).length : 1;
    const offset = heading ? Math.min(h * .5, Math.max(gap, headingLines * 18 + 5)) : 0;
    if (heading) write(heading, { x, y, w, h: offset }, type.section, dark ? darkInk : ink, true, 'left', false, complete);
    write(item.body, { x, y: y + offset, w, h: h - offset }, type.body, dark ? darkMuted : secondary, false, 'left', false, complete, minSize);
  }
  function notes(items: Note[], box: PitchBox, showRules = true, dark = false) {
    const step = box.h / items.length;
    items.forEach((item, i) => {
      const y = box.y + i * step;
      if (i && showRules) rule(box.x, y - 12, box.w);
      note(item, { ...box, y, h: step - (showRules ? 13 : 0) }, dark);
    });
  }
  function facts(items: Fact[], box: PitchBox, columns: number, dark = false) {
    if (!items.length) return;
    const stepX = box.w / columns;
    const stepY = box.h / Math.ceil(items.length / columns);
    items.forEach((item, i) => {
      const x = box.x + i % columns * stepX;
      const y = box.y + Math.floor(i / columns) * stepY;
      if (!dark) rule(x, y, stepX - 16);
      write(item.label, { x, y: y + 7, w: stepX - 16, h: 17 }, type.caption, dark ? darkMuted : secondary);
      write(item.value, { x, y: y + 26, w: stepX - 16, h: stepY - 26 }, type.section, dark ? darkInk : ink, true);
    });
  }

  function metric(item: Metric, box: PitchBox, size: number, wrapValue = false) {
    write(item.label, { ...box, h: 24 }, type.body, secondary);
    const units = [...plainPitchText(item.value)].reduce((sum, ch) => sum + (/[\u3000-\u9fff\uff00-\uffef㎡]/.test(ch) ? 1.05 : 0.62), 0);
    const fitted = Math.max(18, Math.min(size, Math.floor((box.w / Math.max(units, 1)) * 1.02)));
    const fontSize = wrapValue ? Math.max(22, fitted) : fitted;
    const lines = wrapValue ? wrapPitchTextRuns(item.value, box.w - 1, text => estimatePitchTextWidth(text, fontSize)).length : 1;
    const valueHeight = wrapValue ? Math.min(box.h - (item.detail ? 54 : 26), Math.ceil(fontSize * (1.28 + (lines - 1) * 1.31))) : fontSize * 1.28;
    write(item.value, { ...box, y: box.y + 26, h: valueHeight }, fontSize, accent, true, 'left', false, wrapValue);
    if (item.detail) {
      write(item.detail, { ...box, y: box.y + 34 + valueHeight, h: Math.max(20, box.h - 34 - valueHeight) }, type.caption, secondary, false, 'left', false, wrapValue);
    }
  }
  function band(value: string, y = 398, dark = true) {
    if (!visiblePitchCopy(value)) return;
    if (isFlagshipTheme(deck.themeId)) {
      rule(margin, y, contentWidth);
      write(value, { x: margin, y: y + 11, w: contentWidth, h: 34 }, type.body, ink, true);
      return;
    }
    fill({ x: margin, y, w: contentWidth, h: 46 }, dark ? darkSurface : soft);
    write(value, { x: margin + 18, y: y + 12, w: contentWidth - 36, h: 34 }, type.body, dark ? darkInk : ink, true);
  }
  function scoreBar(value: number, { x, y, w, h }: PitchBox, color = accent) {
    fill({ x, y, w, h }, line, { shape: 'rectangle' });
    if (value > 0) fill({ x, y, w: w * value / 100, h }, color, { shape: 'rectangle' });
  }

  const fullBleed = slide.kind === 'cover' && (slide.variant === 'full-bleed-hero' || slide.variant === 'colliers-horizon');
  const serifTitle = usesSerifTitle(deck.themeId);
  const stackingPurpose = slide.kind === 'stacking-plan' && slide.stackingReference ? slide.subtitle : undefined;
  const customHeader = slide.variant === 'decision-hero' || isBidKind(slide.kind) || isColliersBidKind(slide.kind)
    || slide.kind === 'cover' || slide.kind === 'agenda' || slide.kind === 'chapter-divider'
    || slide.kind === 'executive-summary' || slide.kind === 'dual-showcase' || slide.kind === 'credentials-team' || slide.kind === 'closing-contact';
  if (!customHeader) {
    const subtitle = stackingPurpose ? undefined : slide.subtitle;
    const openLayout = ['key-points', 'timeline', 'freeform', 'kpi-showcase', 'process-flow', 'funnel-stages', 'matrix-2x2',
      'layered-architecture', 'pros-cons-split'].includes(slide.kind)
      || slide.kind === 'comparison' && (nonOffice || Boolean(slide.rowHeading));
    write(slide.title, { x: margin, y: 46, w: contentWidth, h: subtitle ? 43 : 75 }, type.title, ink, true, 'left', serifTitle, openLayout, 17);
    if (isFlagshipTheme(deck.themeId) && !openLayout) rule(margin, 37, contentWidth, accent, 1.5);
    if (subtitle) write(subtitle, { x: margin, y: 92, w: contentWidth, h: 34 }, type.body, secondary, false, 'left', false, openLayout, 11);
  }

  switch (slide.kind) {
    case 'process-flow':
    case 'funnel-stages':
    case 'matrix-2x2':
    case 'layered-architecture':
    case 'pros-cons-split': {
      diagram = layoutConsultingDiagram(slide, { palette, highlightSoft, language });
      marks.push(...diagram.marks);
      break;
    }
    case 'cover': {
      if (isColliersShellVariant(slide.variant)) {
        const useMidnight = slide.variant === 'colliers-midnight';
        const useHorizon = slide.variant === 'colliers-horizon';
        const midnightBg = darkSurface;
        const lightBg = palette.canvas;
        const darkText = darkInk;
        const darkSub = darkMuted;
        const lightText = ink;
        const lightSub = secondary;
        const lightRule = line;
        if (useHorizon) {
          const frame = { x: 0, y: 0, w: width, h: pitchCanvas.height };
          fill(frame, midnightBg, { shape: 'rectangle' });
          photo({ ...(shellImage ?? colliersDefaultMedia('cover-horizon')), fit: 'cover' }, frame, midnightBg, midnightBg, 'horizontal', colliersHorizonShade);
          coverBrand(48, 38, darkText, darkLine, false, true);
          fill({ x: 48, y: 214, w: 30, h: 2.5 }, darkAccent, { shape: 'rectangle' });
          write(slide.title, { x: 48, y: 230, w: 510, h: international ? 116 : 96 }, international ? 28 : 34, darkText, true);
          write(slide.recommendation, { x: 48, y: international ? 350 : 336, w: 460, h: 64 }, 14, darkSub);
          rule(48, 444, 460, darkLine, .75);
          const dateMeta = slide.subtitle ?? slide.meta?.[0]?.value ?? '';
          write(tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN), { x: 48, y: 458, w: 260, h: 22 }, 14, darkText, true);
          if (dateMeta) write(dateMeta, { x: 48, y: 482, w: 260, h: 22 }, 14, darkSub);
          write(COLLIERS_TAGLINE, { x: 318, y: 482, w: 190, h: 22 }, 14, darkSub, false, 'right');
          return { language, palette, chartColors: theme.chart, highlightSoft, marks };
        }
        const split = useMidnight ? 528 : 420;
        const bg = useMidnight ? midnightBg : lightBg;
        const fg = useMidnight ? darkText : lightText;
        const subColor = useMidnight ? darkSub : lightSub;
        const lineColor = useMidnight ? darkLine : lightRule;
        const barColor = useMidnight ? darkAccent : accent;
        const copyW = split - 80;
        fill({ x: 0, y: 0, w: split, h: pitchCanvas.height }, bg, { shape: 'rectangle' });
        fill({ x: split, y: 0, w: width - split, h: pitchCanvas.height }, bg, { shape: 'rectangle' });
        const fallback = colliersDefaultMedia(useMidnight ? 'cover-midnight' : 'cover-editorial');
        photo(shellImage ?? fallback, { x: split, y: 0, w: width - split, h: pitchCanvas.height }, bg);
        marks.push({ kind: 'line', x1: split, y1: 0, x2: split, y2: pitchCanvas.height, color: accent, thickness: 1.5 });
        const defaultTitleSize = international ? 25 : 27;
        const title = plainPitchText(slide.title);
        const titleWidth = estimatePitchTextWidth(title, defaultTitleSize);
        const titleSize = !title.includes('\n') && titleWidth > copyW && titleWidth <= copyW * 1.12
          ? Math.floor(defaultTitleSize * (copyW - 2) / titleWidth) : defaultTitleSize;
        const titleLines = Math.min(3, Math.max(1, wrapPitchTextRuns(slide.title, copyW, text => estimatePitchTextWidth(text, titleSize), true).length));
        const titleTop = titleLines >= 3 ? 210 : titleLines === 2 ? 236 : 264;
        const titleH = Math.ceil(titleLines * titleSize * 1.31 + titleSize * 0.28);
        const recTop = titleTop + titleH + 14;
        coverBrand(40, 38, fg, lineColor, false, true);
        fill({ x: 40, y: titleTop - 16, w: 28, h: 2.5 }, barColor, { shape: 'rectangle' });
        write(slide.title, { x: 40, y: titleTop, w: copyW, h: titleH }, titleSize, fg, true, 'left', false, true, 19);
        const subheading = document ? slide.subtitle ?? (slide.recommendation === '—' ? '' : slide.recommendation) : slide.recommendation;
        if (subheading) write(subheading, { x: 40, y: recTop, w: copyW, h: Math.max(44, 424 - recTop) }, 14, subColor);
        rule(40, 434, copyW, lineColor, .75);
        const meta = slide.meta ?? [];
        const leftMeta = meta[0] ? `${meta[0].label}  ${meta[0].value}` : tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN);
        const secondMeta = meta[1] ? `${meta[1].label}  ${meta[1].value}` : '';
        const dateLine = document ? '' : slide.subtitle ?? '';
        if (secondMeta) {
          const halfW = Math.floor((copyW - 12) / 2);
          write(leftMeta, { x: 40, y: 448, w: halfW, h: 24 }, 13, fg, true, 'left', false, true, 10);
          write(secondMeta, { x: 40 + halfW + 12, y: 448, w: halfW, h: 24 }, 13, fg, true, 'right', false, true, 10);
        } else {
          write(leftMeta, { x: 40, y: 448, w: copyW, h: 24 }, 14, fg, true, 'left', false, true, 11);
        }
        if (dateLine) write(dateLine, { x: 40, y: 478, w: copyW - 180, h: 24 }, 14, subColor);
        write(COLLIERS_TAGLINE, { x: split - 40 - 176, y: 478, w: 176, h: 24 }, 14, subColor, false, 'right');
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      if (atelierCover) {
        const split = 413;
        const panel = { x: split, y: 0, w: width - split, h: pitchCanvas.height };
        fill({ x: 0, y: 0, w: split, h: pitchCanvas.height }, soft);
        fill(panel, palette.surface);
        if (shellImage) photo(shellImage, panel, palette.surface);
        coverBrand(37, 36, ink, line);
        write(slide.title, { x: 37, y: international ? 251 : 268, w: 342, h: international ? 121 : 105 }, international ? 30 : 40, ink, false, 'left', serifTitle);
        write(slide.recommendation, { x: 37, y: international ? 371 : 383, w: 340, h: international ? 55 : 38 }, 14, secondary);
        rule(37, 427, 339);
        const meta = slide.meta ?? [];
        meta.forEach((item, i) => {
          const x = 37 + (i % 2) * 172;
          const y = 440 + Math.floor(i / 2) * 36;
          if (international) {
            write(item.label, { x, y: y - 3, w: 168, h: 18 }, 14, secondary);
            write(item.value, { x, y: y + 14, w: 168, h: 20 }, 14, ink, true);
          } else write(`${item.label}  ${item.value}`, { x, y, w: 165, h: 35 }, 14, ink);
        });
        if (slide.subtitle) write(slide.subtitle, { x: 37, y: meta.length ? 512 : 441, w: 339, h: 23 }, 14, secondary);
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      } else if (fullBleed) {
        const frame = { x: 0, y: 0, w: width, h: pitchCanvas.height };
        fill(frame, darkSurface, { shape: 'rectangle' });
        if (shellImage) photo({ ...shellImage, fit: 'cover' }, frame, darkSurface, darkSurface);
        coverBrand(margin, 29, pitchHeroBrand.ink, pitchHeroBrand.divider, true);
        if (slide.subtitle) write(slide.subtitle, { x: margin, y: 206, w: 800, h: 27 }, type.section, darkInk, true);
        write(slide.title, { x: margin, y: 242, w: 836, h: 120 }, 45, darkInk, true);
        fill({ x: margin, y: 382, w: 6, h: 6 }, darkAccent, { shape: 'circle' });
        write(slide.recommendation, { x: margin + 18, y: 372, w: 800, h: 74 }, 17, darkAccent, true);
      } else if (slide.variant === 'architectural-frame') {
        fill({ x: 0, y: 0, w: 520, h: 467 }, darkSurface, { shape: 'rectangle' });
        fill({ x: 552, y: 35, w: 360, h: 399 }, soft, { shape: 'rectangle' });
        if (shellImage) photo(shellImage, { x: 568, y: 51, w: 328, h: 367 }, soft);
        coverBrand(margin, 35, darkInk, darkMuted);
        rule(margin, 90, 52, darkAccent);
        write(slide.title, { x: margin, y: 118, w: 424, h: 147 }, 37, darkInk, true);
        if (slide.subtitle) write(slide.subtitle, { x: margin, y: 275, w: 424, h: 37 }, type.body, darkMuted);
        write(slide.recommendation, { x: margin, y: 339, w: 424, h: 100 }, 18, darkAccent, true);
      } else if (slide.variant === 'editorial-split' && shellImage) {
        photo(shellImage, { x: 517, y: 55, w: 395, h: 391 });
        coverBrand(margin, 29, ink, line);
        write(slide.title, { x: margin, y: 118, w: 437, h: 112 }, type.title, ink, true);
        if (slide.subtitle) write(slide.subtitle, { x: margin, y: 239, w: 437, h: 33 }, type.body, secondary);
        rule(margin, 292, 395);
        write(slide.recommendation, { x: margin, y: 320, w: 395, h: 100 }, type.section, accent, true);
      } else {
        coverBrand(margin, 23, ink, line);
        const titleTop = shellImage ? 65 : 127;
        write(slide.title, { x: 116, y: titleTop, w: 728, h: 82 }, type.title, ink, true, 'center');
        if (slide.subtitle) write(slide.subtitle, { x: 116, y: titleTop + 83, w: 728, h: 24 }, type.body, secondary, false, 'center');
        write(slide.recommendation, { x: 131, y: titleTop + 116, w: 698, h: 57 }, type.section, accent, true, 'center');
        if (shellImage) photo(shellImage, { x: 154, y: 246, w: 652, h: 193 });
      }
      break;
    }
    case 'agenda': {
      const narrative = slide.variant === 'narrative-index' || slide.items.some(item => !!item.summary);
      const hasPhoto = narrative || slide.variant === 'colliers-agenda';
      const dense = slide.items.length > (narrative ? 9 : 6);
      const split = hasPhoto ? narrative && slide.items.length > 5 ? 184 : dense ? 222 : 300 : 0;
      const rightX = hasPhoto ? split + 38 : margin;
      const rightW = width - rightX - margin;
      fill({ x: 0, y: 0, w: width, h: pitchCanvas.height }, palette.canvas, { shape: 'rectangle' });
      if (hasPhoto) {
        const mediaBox = { x: 0, y: 0, w: split, h: pitchCanvas.height };
        photo(shellImage ?? colliersDefaultMedia('agenda'), mediaBox, darkSurface);
        if (!narrative) officialBadge(36, 36, 31);
      } else {
        officialBadge(margin, 32, 26);
      }
      const headerTop = hasPhoto ? 44 : 84;
      write(slide.title, { x: rightX, y: headerTop, w: rightW * .46, h: 36 }, 25, ink, true);
      if (slide.subtitle) write(slide.subtitle, { x: rightX + rightW * .48, y: headerTop + 9, w: rightW * .52, h: 24 }, 14, secondary, false, 'right');
      rule(rightX, headerTop + 44, rightW, line, .75);
      const listTop = headerTop + 60;
      const rows = dense ? Math.ceil(slide.items.length / 2) : slide.items.length;
      const step = Math.min(72, (472 - listTop) / rows);
      const gap = dense ? 24 : 0;
      const column = dense ? (rightW - gap) / 2 : rightW;
      const activeIdx = slide.activeIndex;
      slide.items.forEach((item, i) => {
        const row = i % rows;
        const x = rightX + Math.floor(i / rows) * (column + gap);
        const y = listTop + row * step;
        const activeRow = i === activeIdx;
        if (row) rule(x, y - 6, column, line, .75);
        if (activeRow) fill({ x, y: y - 4, w: column, h: step - 4 }, highlightSoft, { shape: 'rectangle' });
        const titleX = x + (dense ? 34 : 60);
        write(String((slide.startAt ?? 1) + i).padStart(2, '0'), { x: x + 4, y: y + 6, w: dense ? 25 : 42, h: 29 },
          dense ? 15 : 21, activeRow ? accent : secondary, activeRow);
        const available = column - (titleX - x) - 5;
        if (narrative && !dense && slide.items.length > 5) {
          const titleWidth = item.summary ? available * .51 : available;
          write(pitchSectionTitle(item.title), { x: titleX, y: y + 1, w: titleWidth, h: step - 4 }, 16, ink, true, 'left', false, true, 13);
          if (item.summary) write(item.summary, { x: titleX + titleWidth + 12, y: y + 1, w: available - titleWidth - 12, h: step - 4 }, 14, secondary, false, 'left', false, true, 13);
          return;
        }
        if (narrative) {
          write(pitchSectionTitle(item.title), { x: titleX, y: y + 4, w: available, h: item.summary ? step * .46 : step - 10 }, 17, ink, true, 'left', false, true, 14);
          if (item.summary) write(item.summary, { x: titleX, y: y + step * .48, w: available, h: step * .45 }, 14, secondary, false, 'left', false, true, 13);
          return;
        }
        const titleW = !dense && visiblePitchCopy(item.summary) ? Math.min(200, available * .44) : available;
        write(pitchSectionTitle(item.title), { x: titleX, y: y + 6, w: titleW, h: dense && item.summary ? step - 23 : step - 13 },
          15, ink, true, 'left', false, true, 12);
        if (item.summary) write(item.summary, dense
          ? { x: titleX, y: y + step - 18, w: available, h: 16 }
          : { x: titleX + titleW + 12, y: y + 7, w: available - titleW - 12, h: step - 14 }, 12, secondary);
      });
      rule(rightX, 482, rightW, line, .75);
      const brand = tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN);
      const agendaFooter = deck.themeId === 'colliers-official' && hasPhoto ? `${brand} · ${COLLIERS_TAGLINE}` : brand;
      const badgeWidth = narrative && deck.themeId === 'colliers-official' ? officialBadge(rightX, 490, 22) + 9 : 0;
      write(agendaFooter, { x: rightX + badgeWidth, y: 492, w: rightW - badgeWidth - 60, h: 22 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: rightX + rightW - 44, y: 492, w: 44, h: 22 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'executive-summary': {
      // The data band in SlideCanvas has no action column. Export every measure, including the fourth.
      if (slide.partialEvidence && !slide.actions.length && !slide.image && !slide.bars && slide.metrics.length) {
        write(slide.title, { x: margin, y: 32, w: contentWidth, h: 70 }, 27, ink, true, 'left', serifTitle);
        const span = contentWidth / slide.metrics.length;
        rule(margin, 112, contentWidth);
        slide.metrics.forEach((item, i) => {
          metric(item, { x: margin + i * span, y: 128, w: span - 16, h: 114 }, 34, true);
        });
        rule(margin, 252, contentWidth);
        if (slide.verdict !== slide.title)
          write(slide.verdict, { x: margin, y: 277, w: contentWidth, h: 76 }, 21, ink, true, 'left', false, true, 14);
        const supporting = slide.rationale.filter(point => point.body !== slide.verdict && point.body !== slide.sourceNote);
        supporting.forEach((point, i) => {
          const step = 126 / supporting.length;
          const text = visiblePitchCopy(point.heading) ? point.heading + '  ' + point.body : point.body;
          write(text, { x: margin, y: 357 + step * i, w: contentWidth, h: step - 4 }, 16, secondary, false, 'left', false, true, 12);
        });
        if (slide.sourceNote) write(slide.sourceNote, { x: margin, y: 495, w: contentWidth, h: 30 }, 12, secondary);
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      const side = 595.2;
      const left = 38;
      const leftWidth = 523;
      const right = side + 28;
      const rightWidth = width - right - 32;
      const textSummary = nonOffice && !slide.image && !slide.bars?.length;
      const metricShift = textSummary ? 35 : 0;
      fill({ x: side, y: 0, w: width - side, h: 540 }, soft);
      write(slide.title, { x: left, y: bilingual ? 23 : 34, w: leftWidth, h: bilingual ? 74 : 60 }, 25, ink, true, 'left', serifTitle);
      const metrics = slide.metrics.slice(0, 2);
      metrics.forEach((item, i) => {
        const span = leftWidth / metrics.length;
        const x = left + i * span;
        if (i) marks.push({ kind: 'line', x1: x - 14, y1: 103 + metricShift, x2: x - 14, y2: 170 + metricShift, color: line, thickness: .75 });
        const w = span - 20;
        const units = Math.max(1, estimatePitchTextWidth(plainPitchText(item.value), 1));
        const size = Math.max(22, Math.min(37, Math.floor((w - 1) / units)));
        write(item.value, { x, y: 97 + metricShift, w, h: 57 }, size, i ? ink : accent, true, 'left', false, international, international ? 16 : undefined);
        write(item.delta ? item.label + ' · ' + item.delta : item.label, { x, y: 156 + metricShift, w: span - 21, h: bilingual ? 36 : 24 }, 14, secondary);
      });
      const data = summaryStackedChart(slide, language);
      if (data) {
        const legendGaps = international ? 8 : 13;
        const legendWidths = data.series.map(({ name }) => Math.min(international ? 136 : 100, Math.max(55, Array.from(name).reduce((sum, ch) => sum + (/\p{Script=Han}/u.test(ch) ? 14 : 8), 24))));
        const legendW = legendWidths.reduce((sum, item) => sum + item, legendGaps);
        write([slide.barsHeading ?? tr('方案对比', 'Cost comparison'), data.unit].join(' · '), { x: left, y: 194, w: leftWidth - legendW - 14, h: bilingual ? 37 : 21 }, 14, secondary);
        const colors = { language, palette, chartColors: theme.chart, highlightSoft };
        const legendColors = stackedLegendColors(colors);
        let x = left + leftWidth - legendW;
        data.series.forEach(({ name }, i) => {
          fill({ x, y: 199, w: 9, h: 9 }, legendColors[i], { shape: 'rectangle' });
          write(name, { x: x + 14, y: 194, w: legendWidths[i] - 14, h: 21 }, 14);
          x += legendWidths[i] + legendGaps;
        });
        marks.push({ kind: 'chart', chart: data, showLegend: false,
          box: { x: left, y: bilingual ? 228 : 215, w: leftWidth, h: bilingual ? 266 : 279 } });
      } else {
        if (slide.image) photo(slide.image, { x: left, y: 196, w: leftWidth, h: 129 });
        if (textSummary) {
          const step = 235 / slide.rationale.length;
          slide.rationale.forEach((item, i) => {
            const y = 256 + i * step;
            rule(left, y, leftWidth);
            note(item, { x: left, y: y + 12, w: leftWidth, h: step - 17 }, false, true, 11);
          });
        } else slide.rationale.forEach((item, i) => {
          const y = slide.image ? 337 + i * 50 : 199 + i * 63;
          write(item.heading, { x: left, y, w: leftWidth, h: 20 }, 14, ink, true);
          write(item.body, { x: left, y: y + 21, w: leftWidth, h: slide.image ? 32 : 39 }, 14, secondary);
        });
      }
      write(tr('推进路线', 'Next steps'), { x: right, y: 40, w: rightWidth, h: 24 }, 14, ink, true);
      rule(right, 66, rightWidth);
      const target = slide.target ?? slide.metrics.at(2);
      const stepBottom = target ? 445 : 520;
      // Reserve the action rows first. Use spare vertical space for the full verdict.
      const room = Math.max(64, stepBottom - 91 - slide.actions.length * 75);
      const lines = wrapPitchTextRuns(slide.verdict, rightWidth * .88, line => estimatePitchTextWidth(line, 14));
      const verdictHeight = Math.min(room, Math.max(64, Math.ceil(lines.length * 14 * pitchTextLeading)));
      write(slide.verdict, { x: right, y: 80, w: rightWidth, h: verdictHeight }, 14, ink, false, 'left', false, true, 12);
      const stepTop = 91 + verdictHeight;
      const stepHeight = Math.min(textSummary ? 108 : bilingual ? 90 : 75, (stepBottom - stepTop) / slide.actions.length);
      const actionWidth = rightWidth - 67;
      const size = bilingual && slide.actions.length === 4 ? 12 : 14;
      const leading = size * 1.31;
      slide.actions.forEach((item, i) => {
        const y = stepTop + i * stepHeight;
        const lines = wrapPitchTextRuns(item.heading, actionWidth - 2, text => estimatePitchTextWidth(text, size));
        const headingHeight = Math.min(Math.ceil(lines.length * leading), stepHeight - 29);
        const bodyY = y + headingHeight + 4;
        write(item.tag ?? String(i + 1).padStart(2, '0'), { x: right, y, w: 62, h: 22 }, size, accent, true);
        write(lines.map(encodePitchRuns).join('\n'), { x: right + 67, y, w: actionWidth, h: headingHeight }, size, ink, true);
        write(item.body, { x: right + 67, y: bodyY, w: actionWidth, h: y + stepHeight - bodyY - 5 }, size, secondary);
      });
      if (target) {
        rule(right, 450, rightWidth, accent);
        write(target.label, { x: right, y: 466, w: rightWidth * .56, h: 26 }, 14, ink, true);
        write(target.value, { x: right + rightWidth * .57, y: 466, w: rightWidth * .43, h: 36 }, 14, accent, true, 'right');
      }
      if (slide.sourceNote) write(slide.sourceNote, { x: left, y: bilingual ? 499 : 508, w: leftWidth, h: bilingual ? 39 : 23 }, 14, secondary);
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'dual-showcase': {
      const x = 40;
      const w = 880;
      const gap = 17;
      const count = slide.properties.length;
      const span = (w - gap * (count - 1)) / count;
      write(slide.title, { x, y: bilingual ? 12 : 28, w, h: bilingual ? 67 : 48 }, 25, ink, true, 'left', serifTitle);
      showcasePropertyOrder(slide).forEach((index, column) => {
        const item = slide.properties[index];
        const left = x + column * (span + gap);
        const frame = { x: left, y: 85, w: span, h: 155 };
        if (item.image) propertyPhoto(item.image, frame, soft);
        else write(item.tagline, { ...frame, x: left + 8, w: span - 16 }, 21, accent, true);
        if (item.recommended) rule(left, 80, span, accent, 1.5);
        write(item.name, { x: left, y: 253, w: span - (international ? 132 : 100), h: 23 }, 14, ink, true);
        if (item.role || item.recommended) write(item.role ?? (bilingual ? '首选 / First' : tr('首选推进', 'Preferred')), { x: left + span - (international ? 130 : 98), y: 253, w: international ? 130 : 98, h: 23 }, 14, item.recommended ? accent : secondary, true, 'right');
        const quote = item.headlineMetric;
        write(item.specs ?? item.submarket, { x: left, y: bilingual ? 271 : 276, w: quote ? span * (international ? .60 : .53) : span, h: bilingual ? 36 : 21 }, 14, secondary);
        if (quote) write(quote, { x: left + span * (international ? .60 : .53), y: 276, w: span * (international ? .40 : .47), h: 21 }, 14, item.recommended ? accent : ink, true, 'right');
        item.facts.forEach((fact, i) => {
          const y = 305 + i * 23;
          rule(left, y, span);
          write(fact.label, { x: left, y: y + 3, w: span * (international ? .50 : .58), h: 19 }, 14, secondary);
          write(fact.value, { x: left + span * (international ? .50 : .58), y: y + 3, w: span * (international ? .50 : .42), h: 19 }, 14, ink, true, 'right');
        });
        const strength = item.strength ?? item.note;
        if (strength) write(strength, { x: left, y: 405, w: span, h: 37 }, 14, ink, true);
        if (item.watchout) write(item.watchout, { x: left, y: 446, w: span, h: 37 }, 14, secondary);
        if (item.recommended && slide.takeawayMetric) write(slide.takeawayMetric, { x: left, y: 489, w: span, h: 20 }, 14, accent, true);
      });
      if (slide.sourceNote) write(slide.sourceNote, { x, y: 514, w, h: 22 }, 14, secondary);
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'renewal-relocation': {
      write(slide.title, { x: 48, y: 45, w: 864, h: 72 }, type.title, ink, true, 'left', serifTitle);
      marks.push(...layoutRenewalChart(slide, { x: 48, y: 118, w: 428, h: 356 }, { language, palette }));
      const labels = renewalLabels(language);
      const totals = renewalTotals(slide);
      const cells = [[labels.unit, ...slide.plans.map(plan => plan.name)], ...renewalTableRows(slide, language), [labels.total, ...totals.map(bidAmount)]];
      const columns = [{ x: 521, w: 155 }, { x: 681, w: 108 }, { x: 797, w: 115 }];
      cells.forEach((row, i) => {
        const y = 119 + 50 * i;
        if (i) rule(521, y - 4, 391);
        row.forEach((value, j) => {
          const preferred = i === cells.length - 1 && j > 0 && totals[j - 1] !== null && totals[2 - j] !== null && totals[j - 1]! < totals[2 - j]!;
          write(value, { ...columns[j], y: y + 7, h: 38 }, 14, preferred ? commercialAccentText(palette) : ink, i === 0 || i === cells.length - 1, j ? 'right' : 'left');
        });
      });
      const difference = renewalDifference(slide, language);
      if (difference) {
        rule(521, 429, 391, line);
        write(difference, { x: 521, y: 445, w: 391, h: 53 }, 14, commercialAccentText(palette), true);
      }
      break;
    }
    case 'mep-esg': {
      write(slide.title, { x: 48, y: 45, w: 864, h: 72 }, type.title, ink, true, 'left', serifTitle);
      const order = mepBuildingOrder(slide);
      const span = 630 / order.length;
      order.forEach((index, col) => write(slide.buildings[index], { x: 282 + col * span, y: 114, w: span - 18, h: 40 },
        14, slide.preferred === index ? commercialAccentText(palette) : ink, true));
      const rowHeight = (432 - 160) / slide.rows.length;
      slide.rows.forEach((row, i) => {
        const y = 160 + i * rowHeight;
        rule(48, y, 864);
        write(row.label, { x: 48, y: y + 9, w: 221, h: rowHeight - 10 }, 14, ink, true);
        order.forEach((index, col) => write(row.values[index], { x: 282 + col * span, y: y + 9, w: span - 18, h: rowHeight - 10 },
          14, slide.preferred === index && row.values[index] !== '—' ? commercialAccentText(palette) : ink, slide.preferred === index && row.values[index] !== '—'));
      });
      rule(48, 432, 864);
      if (slide.verification) {
        write(tr('现场核验', 'On-site check'), { x: 48, y: 449, w: 148, h: 45 }, 14, ink, true);
        write(slide.verification, { x: 196, y: 449, w: 716, h: 45 }, 14, ink);
      }
      break;
    }
    case 'monograph-spread': {
      if (!slide.image && !slide.detailLeft && !slide.detailRight) {
        write(slide.title, { x: 48, y: 48, w: 864, h: 75 }, 25, ink, true, 'left', serifTitle);
        if (slide.positioning) write(slide.positioning, { x: 48, y: 125, w: 864, h: 54 }, 16, secondary);
        facts(slide.facts, { x: 48, y: 195, w: 864, h: 248 }, 2);
        if (slide.sourceNote) write(slide.sourceNote, { x: 48, y: 488, w: 864, h: 38 }, 14, secondary);
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      const boxes = monographImageBoxes(slide.variant);
      monographImageSlots.forEach(key => {
        const media = slide[key];
        if (media) propertyPhoto(media, boxes[key], palette.canvas);
      });
      write(slide.title, { x: 568, y: 45, w: 344, h: 67 }, 25, ink, true, 'left', serifTitle);
      if (slide.positioning) write(slide.positioning, { x: 568, y: 118, w: 344, h: 43 }, 14, secondary);
      const rowsY = slide.variant === 'detail-pair-tall' ? 162 : 173;
      const step = (boxes.detailLeft.y - rowsY - 16) / 4;
      slide.facts.forEach((fact, i) => {
        const y = rowsY + i * step;
        rule(568, y, 344);
        write(fact.label, { x: 568, y: y + 4, w: 167, h: step - 4 }, 14, secondary);
        write(fact.value, { x: 743, y: y + 4, w: 169, h: step - 4 }, 14, ink, true, 'right');
      });
      if (slide.sourceNote) write(slide.sourceNote, { x: 568, y: 500, w: 344, h: 38 }, 14, secondary);
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'cost-waterfall':
    case 'positioning-matrix':
    case 'location-schematic':
    case 'stacking-plan': {
      const railX = 630;
      const railW = width - margin - railX;
      const graphic = pitchLocationGraphic;
      if (slide.kind === 'cost-waterfall' && slide.sourcePageIds) chart(waterfallChart(slide), graphic);
      else marks.push(...layoutCommercialGraphic(slide, graphic, { language, palette, chartColors: theme.chart, highlightSoft }));
      let y = 111;
      const projected = slide.kind === 'location-schematic' && (slide.commuteRings?.length
        || slide.properties.some(hasLocationCoordinates) || slide.routes.some(route => route.points.some(hasLocationCoordinates)));
      const stackNotes = (items: Note[]) => items.forEach(item => {
        write(item.heading, { x: railX, y, w: railW, h: bilingual ? 36 : 22 }, 14, ink, true);
        write(item.body, { x: railX, y: y + (bilingual ? 37 : 24), w: railW, h: bilingual ? projected ? 58 : 40 : 43 }, 14, secondary);
        y += bilingual ? projected ? 101 : 83 : 73;
      });
      const stackFacts = (items: Fact[], step = 28, emphasis = false, compact = false) => items.forEach(item => {
        rule(railX, y, railW);
        write(item.label, { x: railX, y: y + 4, w: railW * (international ? .47 : .45), h: compact ? 35 : bilingual && (step >= 40 || emphasis) ? 38 : 22 }, 14, secondary);
        write(item.value, { x: railX + railW * (international ? .48 : .46), y: y + 4, w: railW * (international ? .52 : .54), h: compact ? 35 : step >= 40 || emphasis ? 38 : 22 }, 14, emphasis ? accent : ink, true, 'right');
        y += step;
      });
      if (slide.kind === 'cost-waterfall') {
        stackNotes(slide.actions);
        const end = waterfallChart(slide).series[0].values.at(-1)!;
        const delta = end - slide.start.value;
        rule(railX, 437, railW);
        write((bilingual ? '净变动 / Net' : tr('合计变动', 'Net change')), { x: railX, y: 449, w: railW * (international ? .57 : .45), h: 30 }, 14, ink, true);
        write(`${signedChartNumber(delta)} ${slide.unit}`, { x: railX + railW * (international ? .57 : .46), y: 449, w: railW * (international ? .43 : .54), h: 30 }, 14, accent, true, 'right');
      } else if (slide.kind === 'positioning-matrix') {
        stackNotes(slide.insights);
      } else if (slide.kind === 'location-schematic') {
        const end = graphic.y + graphic.h;
        const normalStep = projected && international ? 42 : 28;
        const normalNotes = bilingual ? projected ? 101 : 83 : 73;
        const compact = bilingual && y + slide.insights.length * normalNotes + slide.commutes.length * normalStep > end;
        const commuteStep = compact ? 39 : normalStep;
        const commuteStart = end - slide.commutes.length * commuteStep;
        if (compact) {
          const noteStep = (commuteStart - y) / slide.insights.length;
          slide.insights.forEach(item => {
            write(item.heading, { x: railX, y, w: railW, h: 35 }, 14, ink, true);
            write(item.body, { x: railX, y: y + 35, w: railW, h: noteStep - 36 }, 14, secondary);
            y += noteStep;
          });
        } else stackNotes(slide.insights);
        y = commuteStart;
        stackFacts(slide.commutes, commuteStep, false, compact);
      } else {
        stackFacts(slide.specs, 47);
        if (stackingPurpose) {
          const end = graphic.y + graphic.h - (slide.delivery ? (bilingual ? 54 : 36) : 0);
          rule(railX, y, railW);
          write(tr('验收与核对事项', 'Acceptance checks'), { x: railX, y: y + 11, w: railW, h: 21 }, 14, ink, true);
          write(stackingPurpose, { x: railX, y: y + 35, w: railW, h: end - y - 35 }, 14, secondary);
        }
        if (slide.delivery) {
          y = graphic.y + graphic.h - (bilingual ? 46 : 28);
          stackFacts([slide.delivery], bilingual ? 46 : 28, true);
        }
      }
      break;
    }
    case 'credentials-team': {
      const side = 595.2;
      const right = 626;
      const railW = width - margin - right;
      const step = 262;
      const columnWidth = step - 21;
      fill({ x: side, y: 0, w: width - side, h: 540 }, soft);
      write(slide.title, { x: margin, y: 34, w: side - margin - 35, h: bilingual ? 74 : 62 }, 25, ink, true, 'left', serifTitle);
      slide.method.forEach((item, i) => {
        const x = margin + (i % 2) * step;
        const y = 116 + Math.floor(i / 2) * 176;
        rule(x, y, columnWidth, i === 0 ? accent : line);
        write(String(i + 1).padStart(2, '0'), { x, y: y + 13, w: 72, h: 50 }, 35, accent, true);
        write(item.heading, { x, y: y + 70, w: columnWidth, h: bilingual ? 36 : 23 }, 14, ink, true);
        write(item.body, { x, y: y + (bilingual ? 105 : 101), w: columnWidth, h: bilingual ? 56 : 48 }, 14, secondary);
      });
      write(tr('顾问团队', 'Advisory team'), { x: right, y: 40, w: railW, h: 24 }, 14, ink, true);
      rule(right, 68, railW);
      const teamSpace = (bilingual && slide.commitment ? 324 : 344) - Math.ceil((slide.trackRecord?.length ?? 0) / 2) * 32;
      const teamStep = bilingual ? Math.min(100, teamSpace / Math.max(slide.team.length, 1)) : 69;
      slide.team.forEach((item, i) => {
        const y = 88 + i * teamStep;
        write(`${item.name} · ${item.role}`, { x: right, y, w: railW, h: bilingual ? 36 : 22 }, 14, ink, true);
        write(item.experience, { x: right, y: y + (bilingual ? 37 : 24), w: railW, h: bilingual ? teamStep - 40 : 41 }, 14, secondary);
      });
      slide.trackRecord?.forEach((item, i) => {
        const span = railW / 2 - 8;
        const x = right + (i % 2) * (span + 16);
        const y = 91 + slide.team.length * teamStep + Math.floor(i / 2) * 32;
        rule(x, y, span);
        write(`${item.label}  ${item.value}`, { x, y: y + 5, w: span, h: 22 }, 14, secondary);
      });
      if (slide.commitment) {
        const commitmentY = bilingual ? 434 : 454;
        rule(right, commitmentY - 16, railW, accent);
        write(slide.commitment.label, { x: right, y: commitmentY, w: 90, h: bilingual ? 36 : 22 }, 14, ink, true);
        write(slide.commitment.value, { x: right + 94, y: commitmentY, w: railW - 94, h: bilingual ? 58 : 38 }, 14, accent, true, 'right');
      }
      break;
    }
    case 'closing-contact': {
      if (slide.variant === 'colliers-signature') {
        const frame = { x: 0, y: 0, w: width, h: pitchCanvas.height };
        fill(frame, darkSurface, { shape: 'rectangle' });
        photo(shellImage ?? colliersDefaultMedia('closing-signature'), frame, darkSurface, darkSurface, 'horizontal', colliersSignatureShade);
        const contacts = slide.contacts.slice(0, 3);
        const hasContacts = contacts.length > 0;
        officialBadge(52, hasContacts ? 76 : 146, 38);
        write(COLLIERS_TAGLINE, { x: 52, y: hasContacts ? 132 : 206, w: 560, h: 52 }, 38, darkInk, false);
        write(slide.title, { x: 52, y: hasContacts ? 192 : 268, w: 520, h: 34 }, 18, darkInk, true);
        if (slide.message) write(slide.message, { x: 52, y: hasContacts ? 230 : 306, w: 560, h: 46 }, 14, darkMuted);
        if (hasContacts) {
          const gap = 18;
          const colW = (width - 104 - gap * (contacts.length - 1)) / contacts.length;
          contacts.forEach((item, i) => {
            const cx = 52 + i * (colW + gap);
            const cy = 324;
            rule(cx, cy, colW, i === 0 ? accent : darkLine, i === 0 ? 1.5 : 0.75);
            write(item.label, { x: cx, y: cy + 12, w: colW, h: 24 }, 14, darkInk, true);
            write(item.value, { x: cx, y: cy + 40, w: colW, h: 86 }, 14, darkMuted);
          });
        }
        rule(52, 474, width - 104, darkLine, .75);
        write(COLLIERS_WEBSITE, { x: 52, y: 486, w: 240, h: 22 }, 14, darkMuted);
        write(tr(`${COLLIERS_BRAND_ZH} · 中国区`, `${COLLIERS_BRAND_EN} China`), { x: width - 340, y: 486, w: 288, h: 22 }, 14, darkMuted, false, 'right');
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      if (slide.variant === 'colliers-advisory') {
        const split = 576;
        const leftW = split - 96;
        fill({ x: 0, y: 0, w: split, h: pitchCanvas.height }, palette.canvas, { shape: 'rectangle' });
        photo(shellImage ?? colliersDefaultMedia('closing-advisory'), { x: split, y: 0, w: width - split, h: pitchCanvas.height }, palette.canvas);
        marks.push({ kind: 'line', x1: split, y1: 0, x2: split, y2: pitchCanvas.height, color: accent, thickness: 1.5 });
        coverBrand(48, 38, ink, line, false, true);
        write(COLLIERS_TAGLINE, { x: 48, y: 174, w: leftW, h: 42 }, 31, ink, false);
        write(slide.title, { x: 48, y: 222, w: leftW, h: 32 }, 16, ink, true);
        if (slide.message) write(slide.message, { x: 48, y: 254, w: leftW, h: 42 }, 14, secondary);
        const contacts = slide.contacts.slice(0, 4);
        const cols = contacts.length > 1 ? 2 : 1;
        const colW = (leftW - (cols - 1) * 24) / cols;
        contacts.forEach((item, i) => {
          const cx = 48 + (i % cols) * (colW + 24);
          const cy = 316 + Math.floor(i / cols) * 76;
          if (i < cols) rule(cx, cy, colW, i === 0 ? accent : line, i === 0 ? 1.5 : .75);
          write(item.label, { x: cx, y: cy + 10, w: colW, h: 22 }, 14, ink, true);
          write(item.value, { x: cx, y: cy + 34, w: colW, h: 36 }, 14, secondary);
        });
        rule(48, 476, leftW, line, .75);
        write(tr(`${COLLIERS_BRAND_ZH} · 商业地产顾问`, `${COLLIERS_BRAND_EN} Advisory`), { x: 48, y: 488, w: leftW - 110, h: 22 }, 14, secondary);
        write(COLLIERS_WEBSITE, { x: split - 48 - 110, y: 488, w: 110, h: 22 }, 14, secondary, false, 'right');
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      const split = 432;
      fill({ x: 0, y: 0, w: width, h: 540 }, soft);
      if (shellImage) photo(shellImage, { x: split, y: 0, w: width - split, h: 540 }, soft);
      const span = (shellImage ? split : 680) - 2 * margin;
      write(slide.title, { x: margin, y: international ? 231 : 260, w: span, h: international ? 115 : 91 }, international ? 29 : 40, ink, false, 'left', serifTitle);
      if (slide.message) write(slide.message, { x: margin, y: international ? 334 : 355, w: span, h: international ? 65 : 45 }, 14, secondary);
      if (slide.contacts.length) rule(margin, 404, span);
      slide.contacts.forEach((item, i) => write(`${item.label}  ${item.value}`, {
        x: margin, y: 415 + i * (bilingual ? 29 : 22), w: span, h: bilingual ? 38 : 22,
      }, 14, ink));
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'key-points': {
      if (document && slide.variant === 'numbered-cards' && slide.points.length <= 3
        && slide.points.every(item => !visiblePitchCopy(item.heading))) {
        const step = 320 / slide.points.length;
        slide.points.forEach(({ body }, i) => {
          const y = 135 + i * step;
          rule(margin, y, contentWidth);
          write(String(i + 1).padStart(2, '0'), { x: margin, y: y + 16, w: 72, h: 42 }, 24, accent, true);
          write(body, { x: margin + 90, y: y + 18, w: contentWidth - 104, h: step - 24 }, 19, ink, false, 'left', false, true, 14);
        });
        break;
      }
      if (slide.variant === 'open-columns') {
        const gap = 26, w = (contentWidth - gap * (slide.points.length - 1)) / slide.points.length;
        slide.points.forEach((point, i) => {
          const x = margin + i * (w + gap);
          rule(x, 152, w, i ? line : accent, 1.5);
          write(point.heading, { x, y: 171, w, h: 68 }, 38, i ? ink : accent, true, 'left', false, true, 17);
          write(point.body, { x, y: 255, w, h: 180 }, 20, secondary, false, 'left', false, true, 15);
        });
        break;
      }
      if (slide.variant === 'photo-points' && slide.image) {
        photo(slide.image, { x: margin, y: 130, w: 373, h: 316 });
        notes(slide.points, { x: 451, y: 135, w: 459, h: 316 });
        break;
      }
      const layout = pitchPointLayout(slide.points.length, slide.variant);
      const gap = 32;
      const top = slide.points.length >= 4 ? 144 : 161;
      const height = layout === 'grid-dense' ? 280 : 315;
      const columns = layout === 'grid-dense' ? 3 : layout.startsWith('grid') ? 2 : slide.points.length;
      const rows = Math.ceil(slide.points.length / columns);
      const step = height / rows;
      const w = (contentWidth - (columns - 1) * gap) / columns;
      slide.points.forEach((item, i) => {
        const anchorWidth = 346;
        const anchorHeight = 313;
        if (layout === 'anchor') {
          if (!i) {
            fill({ x: margin, y: top, w: anchorWidth, h: anchorHeight }, soft);
            const heading = visiblePitchCopy(item.heading);
            if (heading) centeredText(heading, { x: margin + 25, y: top + 35, w: anchorWidth - 50, h: 69 }, 22, accent, true);
            centeredText(item.body, { x: margin + 25, y: heading ? top + 108 : top + 12,
              w: anchorWidth - 50, h: heading ? anchorHeight - 133 : anchorHeight - 24 }, 17, ink);
          } else {
            const x = margin + anchorWidth + gap;
            const slot = anchorHeight / (slide.points.length - 1);
            const y = top + (i - 1) * slot;
            rule(x, y, contentWidth - anchorWidth - gap);
            note(item, { x, y: y + 14, w: contentWidth - anchorWidth - gap, h: slot - 20 }, false, true, 11);
          }
          return;
        }
        const x = margin + (i % columns) * (w + gap);
        const y = top + Math.floor(i / columns) * step;
        const numbered = slide.points.length >= 4 || slide.variant === 'numbered-brief';
        const stacked = layout === 'grid-stack' || layout === 'grid-dense';
        const inset = numbered && !stacked ? 55 : 0;
        const offset = stacked ? 46 : 12;
        rule(x, y, w);
        if (numbered) write(String(i + 1).padStart(2, '0'), { x, y: y + 9, w: 48, h: 35 }, 25, accent, true);
        const copy = numbered ? { ...item, heading: pitchSectionTitle(item.heading) } : item;
        note(copy, { x: x + inset, y: y + offset, w: w - inset, h: step - offset - (layout === 'grid-dense' ? 16 : 7) },
          false, true, slide.points.length > 4 ? 14 : 11);
      });
      break;
    }
    case 'chart-insight': {
      const contentBottom = source ? sourceTop - 8 : 478;
      if (slide.variant === 'kpi-band-chart') {
        const metrics = slide.metrics ?? slide.chart.series.slice(0, 3).map(({ name, values }) => ({
          label: name, value: decimal(values[values.length - 1], 2),
        }));
        const w = contentWidth / metrics.length;
        rule(margin, 122, contentWidth);
        metrics.forEach((item, i) => metric(item, { x: margin + i * w + 17, y: 132, w: w - 34, h: 83 }, 25));
        chart(slide.chart, { x: margin, y: 230, w: 540, h: Math.min(212, contentBottom - 230) });
        notes(slide.insights, { x: 614, y: 245, w: 298, h: 174 }, false);
      } else if (slide.variant === 'dual-split') {
        chart(slide.chart, { x: margin, y: contentTop, w: 552, h: Math.min(302, contentBottom - contentTop) });
        notes(slide.insights, { x: 638, y: 149, w: 274, h: 256 });
      } else {
        const hasInsights = slide.insights.some(item => visiblePitchCopy(item.heading) || visiblePitchCopy(item.body));
        const insightHeight = 96;
        const insightTop = contentBottom - insightHeight;
        const chartBottom = hasInsights ? insightTop - 18 : Math.min(472, contentBottom);
        chart(slide.chart, { x: margin, y: 120, w: contentWidth, h: chartBottom - 120 });
        const step = contentWidth / slide.insights.length;
        slide.insights.forEach((item, i) => {
          if (!visiblePitchCopy(item.heading) && !visiblePitchCopy(item.body)) return;
          const x = margin + i * step;
          rule(x, insightTop - 10, step - 20, i === 0 ? accent : line, i === 0 ? 1.8 : 0.75);
          note(item, { x, y: insightTop, w: step - 20, h: insightHeight }, false, true, 13);
        });
      }
      break;
    }
    case 'spotlight': {
      const variant = resolveSpotlightVariant(slide);
      if (variant === 'photo-left' && slide.image) {
        propertyPhoto(slide.image, { x: margin, y: contentTop, w: 411, h: 299 });
        const factHeight = slide.facts.length > 4 ? 147 : 132;
        facts(slide.facts, { x: 486, y: contentTop, w: 426, h: factHeight }, 2);
        notes(slide.highlights, { x: 486, y: contentTop + factHeight + 6, w: 426, h: 305 - factHeight }, false);
      } else if (variant === 'banner-trio' && slide.image) {
        propertyPhoto(slide.image, { x: margin, y: 125, w: contentWidth, h: 180 });
        const gap = 14;
        const w = (contentWidth - gap * 2) / 3;
        fill({ x: margin, y: 317, w, h: 129 }, soft);
        facts(slide.facts, { x: margin + 15, y: 322, w: w - 18, h: 124 }, 2);
        const groups = slide.highlights.length === 3 ? [slide.highlights.slice(0, 1), slide.highlights.slice(1)]
          : slide.highlights.map(item => [item]);
        groups.forEach((group, i) => {
          const x = margin + (i + 1) * (w + gap);
          const span = groups.length === 1 ? 2 * w + gap : w;
          fill({ x, y: 317, w: span, h: 129 }, surface);
          notes(group, { x: x + 16, y: 330, w: span - 32, h: 110 }, false);
        });
      } else if (variant === 'photo-top' && slide.image) {
        propertyPhoto(slide.image, { x: margin, y: 125, w: contentWidth, h: 126 });
        facts(slide.facts, { x: margin, y: 268, w: 421, h: 170 }, 2);
        notes(slide.highlights, { x: 500, y: 268, w: 412, h: 179 }, false);
      } else {
        const primary = slide.facts[slide.facts.length - 1];
        const details = slide.facts.slice(0, -1);
        const factHeight = Math.ceil(details.length / 2) * 50;
        fill({ x: margin, y: contentTop, w: 432, h: 307 }, darkSurface);
        write(slide.buildingName, { x: 73, y: 156, w: 382, h: 43 }, 27, darkInk, true);
        facts(details, { x: 73, y: 203, w: 398, h: factHeight }, 2, true);
        rule(73, 369, 382, darkMuted);
        write(primary.label, { x: 73, y: 382, w: 173, h: 26 }, type.caption, darkMuted);
        write(primary.value, { x: 247, y: 377, w: 208, h: 54 }, 20, darkAccent, true, 'right');
        fill({ x: 498, y: contentTop, w: 414, h: 307 }, surface);
        notes(slide.highlights, { x: 521, y: 156, w: 368, h: 281 });
      }
      break;
    }
    case 'comparison': {
      const label = (value: string | number | undefined) => typeof value === 'number' ? decimal(value, 2) : value ?? '—';
      const count = slide.columns.length;
      const generic = Boolean(slide.rowHeading) || isNonOfficePitchScenario(deck.scenario);
      if (!slide.options.length) {
        write(tr('暂无可比数据', 'No comparable data'), { x: margin, y: contentTop, w: contentWidth, h: 32 }, type.body, secondary);
        break;
      }
      if (slide.variant === 'matrix-transposed' || generic && (slide.variant === 'matrix-table' || count > PITCH_COMPARISON_HORIZONTAL_LIMIT)) {
        const { columns, rows, rowHeight, top } = pitchGenericMatrix(slide, slide.rowHeading ?? (generic ? tr('项目', 'Item') : tr('楼宇', 'Building')));
        const preferred = slide.options.flatMap(({ recommended }, index) => recommended ? [index] : []);
        if (slide.variant === 'matrix-transposed') preferred.forEach(index => { columns[index + 1].label += ` · ${tr('首选', 'Preferred')}`; });
        else preferred.forEach(index => { if (!/首选|推荐|目标|期末|终值|终点|净支出|净成本|净利润|preferred|ending|closing|target/i.test(rows[index][0])) rows[index][0] += ` · ${tr('首选', 'Preferred')}`; });
        table({ x: margin, y: top, w: contentWidth, h: (rows.length + 1) * rowHeight }, columns, rows, rowHeight, true,
          slide.variant === 'matrix-transposed' ? undefined : preferred);
        break;
      }
      if (!generic && count > PITCH_COMPARISON_HORIZONTAL_LIMIT) {
        const labelWidth = 215;
        const columns = [{ label: tr('对比项目', 'Criteria'), width: labelWidth }, ...slide.options.map(option => ({
          label: option.recommended ? `${option.name} · ${tr('首选', 'Preferred')}` : option.name,
          width: (contentWidth - labelWidth) / slide.options.length,
        }))];
        const rows = slide.columns.map(column => [column.label, ...slide.options.map(option =>
          label(Object.hasOwn(option.values, column.key) ? option.values[column.key] : undefined))]);
        table({ x: margin, y: contentTop, w: contentWidth, h: (rows.length + 1) * 31 }, columns, rows, 31);
        break;
      }
      const optionRows = slide.options.map(({ name, values }) => [name, ...slide.columns.map(({ key }) => label(Object.hasOwn(values, key) ? values[key] : undefined))]);
      if (slide.variant === 'matrix-table') {
        const weights = slide.columns.map(({ numeric, label }) => numeric ? (label.length > 8 ? 1.4 : 1)
          : label === '商圈' ? 1.2 : label.length <= 2 ? .95 : 1.45);
        const nameWidth = 156;
        const remaining = contentWidth - nameWidth;
        const totalWeight = weights.reduce((a, b) => a + b, 0);
        const columns = [{ label: slide.rowHeading ?? (generic ? tr('项目', 'Item') : tr('楼宇', 'Building')), width: nameWidth }, ...slide.columns.map((column, i) => ({
          ...column, width: remaining * weights[i] / totalWeight,
        }))];
        const highlights = slide.options.flatMap(({ recommended }, index) => recommended ? [index] : []);
        const rows = optionRows.map(([name, ...values], i) => [highlights.includes(i) ? `${name}\n${tr('首选推荐', 'Preferred')}` : name, ...values]);
        const tableAvail = (source ? sourceTop - 16 : 464) - contentTop;
        const rowHeight = rows.length <= 4 ? Math.min(68, Math.max(55, Math.floor(tableAvail / (rows.length + 1)))) : 55;
        table({ x: margin, y: contentTop, w: contentWidth, h: (rows.length + 1) * rowHeight }, columns, rows, rowHeight, true, highlights);
      } else if (slide.variant === 'score-cards') {
        const gap = 14;
        const w = (contentWidth - (slide.options.length - 1) * gap) / slide.options.length;
        optionRows.forEach(([name, ...values], i) => {
          const { score, recommended } = slide.options[i];
          const x = margin + i * (w + gap);
          const cells = slide.columns.map(({ label }, index) => [label.replace('\n', ' '), values[index]]);
          fill({ x, y: contentTop, w, h: 307 }, recommended ? highlightSoft : surface);
          write(name, { x: x + 14, y: 151, w: w - 28, h: 26 }, type.section, accent, true);
          if (recommended) write(tr('首选推荐', 'Preferred'), { x: x + 14, y: 180, w: w - 28, h: 18 }, type.caption, accent, true);
          if (score !== undefined) {
            scoreBar(score, { x: x + 14, y: 211, w: w - 78, h: 7 });
            write(decimal(score), { x: x + w - 57, y: 200, w: 43, h: 26 }, 17, accent, true, 'right');
          }
          const step = Math.min(43, 201 / cells.length);
          const labelWidth = (w - 26) * .49;
          table({ x: x + 13, y: 232, w: w - 26, h: step * cells.length }, [
            { label: tr('项目', 'Item'), width: labelWidth }, { label: tr('条件', 'Terms'), width: w - 26 - labelWidth, numeric: true },
          ], cells, step, false);
        });
      } else {
        const wrap = slide.options.length === 4;
        const columns = wrap ? 2 : slide.options.length;
        const w = (contentWidth - (columns - 1) * 20) / columns;
        const h = wrap ? 144 : 283;
        optionRows.forEach(([name, ...values], index) => {
          const x = margin + index % columns * (w + 20);
          const y = contentTop + Math.floor(index / columns) * (h + 12);
          const preferred = slide.options[index].recommended;
          fill({ x, y, w, h }, preferred ? highlightSoft : surface);
          write(name, { x: x + 15, y: y + 12, w: w - 30, h: 23 }, type.section, accent, true);
          const step = Math.min(wrap ? 19 : 36, (h - 39) / count);
          const labelWidth = (w - 30) * .48;
          const cells = slide.columns.map(({ label }, i) => [label.replace('\n', ' '), values[i]]);
          table({ x: x + 13, y: y + 37, w: w - 26, h: step * cells.length }, [
            { label: tr('项目', 'Item'), width: labelWidth }, { label: tr('条件', 'Terms'), width: w - 26 - labelWidth, numeric: true },
          ], cells, step, false);
        });
      }
      break;
    }
    case 'cost-model': {
      const { candidates } = slide;
      const assumptions = currentLeaseCostAssumptions(slide);
      const { rows, summary } = computeLeaseCostModel(assumptions, candidates);
      const preferred = rows.findIndex(row => row.buildingName === slide.recommendedBuilding);
      const ledger = slide.variant === 'assumption-ledger';
      const areaUnit = language === 'en' ? 'm²' : '㎡';
      const termUnit = tr('月', 'mo');
      const currency = tr('万元', 'RMB 10k');
      const costs = (zh: string, en: string) => `${tr(zh, en)}\n${currency}`;
      const executive = slide.variant === 'executive-ledger';
      const allowance = `${tr('装修', 'Fit-out')} ${decimal(assumptions.fitOutPerSqm)} ${tr('元/㎡', 'RMB/m²')} · ${tr('押金', 'Deposit')} ${decimal(assumptions.depositMonths)} ${termUnit}`;
      const roof = `${slide.scenarioAssumptions ? `${tr('情景假设', 'Scenario basis')} · ` : ''}${decimal(assumptions.areaSqm)} ${areaUnit} · ${decimal(assumptions.termMonths)} ${termUnit} · ${allowance}`;
      if (executive && summary.lowestTotalCost !== null) {
        rule(margin, 122, contentWidth);
        const metrics = [
          { label: tr('最低总成本', 'Lowest cost'), value: `${pitchCostWan(summary.lowestTotalCost)} ${currency}`, detail: summary.lowestCostBuilding ?? undefined },
          { label: tr('方案最大差额', 'Cost spread'), value: `${pitchCostDecimal(summary.spreadWan)} ${currency}` },
          { label: slide.scenarioAssumptions ? tr('情景假设', 'Scenario basis') : tr('测算口径', 'Basis'), value: `${decimal(assumptions.areaSqm)} ${areaUnit} / ${decimal(assumptions.termMonths)} ${termUnit}`, detail: allowance },
        ];
        metrics.forEach((item, i) => metric(item, { x: margin + i * 285 + 17, y: 130, w: 266, h: 76 }, 25));
      } else {
        write(roof, { x: margin, y: slide.subtitle ? 113 : 92, w: contentWidth, h: 21 }, type.caption, secondary);
      }
      // English headers include the currency on a second line. Reserve
      // enough room for both 'Recurring' and 'RMB 10k' without splitting units.
      const chartWidth = language === 'en' && !ledger ? 280 : executive ? 425 : ledger ? 356 : 386;
      const chartTop = executive ? 220 : 151;
      chart({ ...pitchCostChart(rows, language), focusIndex: preferred >= 0 ? preferred : undefined },
        { x: margin, y: chartTop, w: chartWidth, h: executive ? 224 : 273 });
      const x = margin + chartWidth + 20;
      const tableWidth = width - margin - x;
      const heading = ledger ? tr('楼宇条款', 'Lease terms') : tr('方案支出与排名', 'Cost ranking');
      if (!executive) write(heading, { x, y: chartTop, w: tableWidth, h: 21 }, type.section, ink, true);
      const headers = ledger
        ? [tr('楼宇', 'Building'), `${tr('报价','Rent')}\n${tr('元/㎡/天','RMB/m²/day')}`, `${tr('物业','Fees')}\n${tr('元/㎡/月','RMB/m²/mo')}`,
          `${tr('免租','Rent-free')}\n${termUnit}`, `${tr('递增','Escalation')}\n${tr('%/年','%/yr')}`,
          `${tr('装修','Fit-out')}\n${tr('元/㎡','RMB/m²')}`, costs('押金','Deposit')]
        : [tr('楼宇', 'Building'), costs('经常性','Recurring'), costs('装修','Fit-out'), costs('合计','Total'), costs('月均','Monthly'), costs('较最低','Gap')];
      const nameWidth = executive ? 98 : 112;
      const amountWidth = (tableWidth - nameWidth) / (headers.length - 1);
      const columns = headers.map((label, i) => {
        const adjustment = language === 'en' && !ledger ? i === 1 ? 12 : i > 1 ? -3 : 0 : 0;
        return { label, width: i ? amountWidth + adjustment : nameWidth, numeric: i > 0 };
      });
      const cells = rows.map(row => ledger
        ? [row.buildingName, pitchCostDecimal(row.quoteRentPerSqmDay), pitchCostDecimal(row.managementFeePerSqmMonth), decimal(row.rentFreeMonths, 2), decimal(row.annualEscalationPct, 2), pitchCostDecimal(row.appliedFitOutPerSqm), pitchCostWan(row.estimatedDeposit)]
        : [row.buildingName, pitchCostWan(row.recurringCost), pitchCostWan(row.fitOutCost), pitchCostWan(row.totalCost), pitchCostWan(row.monthlyAverageCost), row.rank === 1 ? '—' : pitchCostDecimal(row.differenceToLowestWan)]);
      const rowHeight = executive ? Math.min(43, 216 / (cells.length + 1)) : rows.length > 4 ? 31 : 40;
      table({ x, y: executive ? 222 : 181, w: tableWidth, h: (cells.length + 1) * rowHeight }, columns, cells, rowHeight, true,
        preferred >= 0 ? [preferred] : executive ? [0] : undefined);
      if (!executive && summary.lowestTotalCost !== null) {
        write(`${tr('最低总成本', 'Lowest cost')} · ${summary.lowestCostBuilding} · ${pitchCostWan(summary.lowestTotalCost)} ${currency}`, { x, y: 186 + (cells.length + 1) * rowHeight, w: tableWidth, h: 23 }, type.body, accent, true);
      }
      break;
    }
    case 'timeline': {
      const bodyMinimum = 10;
      if (nonOffice || usesVerticalPitchTimeline(slide.milestones)) {
        const step = 351 / slide.milestones.length;
        const parallel = slide.variant === 'phased-roadmap';
        slide.milestones.forEach((item, index) => {
          const y = 126 + index * step;
          const x = margin + 136;
          const w = contentWidth - 136;
          rule(margin, y, contentWidth);
          write(item.period, { x: margin, y: y + 9, w: 116, h: step - 15 }, type.body, accent, true, 'left', false, true);
          if (parallel && visiblePitchCopy(item.heading)) {
            write(item.heading, { x, y: y + 9, w: 160, h: step - 15 }, type.body, ink, true, 'left', false, true);
            write(item.body, { x: x + 177, y: y + 9, w: w - 177, h: step - 15 },
              type.body, secondary, false, 'left', false, true, bodyMinimum);
          } else {
            note(item, { x, y: y + 7, w: nonOffice ? w * .86 : w, h: step - 12 }, false, true, bodyMinimum);
          }
        });
      } else if (slide.variant === 'milestone-track') {
        const step = contentWidth / slide.milestones.length;
        if (slide.milestones.length > 1) rule(margin + step / 2, 202, contentWidth - step, accent);
        slide.milestones.forEach((item, i) => {
          const x = margin + i * step;
          write(item.period, { x, y: 151, w: step, h: 34 }, type.section, accent, true, 'center');
          fill({ x: x + step / 2 - 5, y: 197, w: 10, h: 10 }, accent, { shape: 'circle' });
          note(item, { x: x + 9, y: 224, w: step - 18, h: 170 }, false, true, bodyMinimum);
        });
      } else if (slide.variant === 'horizontal-milestones') {
        rule(margin, 187, contentWidth);
        const step = contentWidth / slide.milestones.length;
        slide.milestones.forEach((item, i) => {
          const x = margin + i * step;
          write(item.period, { x, y: 150, w: step - 13, h: 27 }, type.body, accent, true);
          note(item, { x, y: 211, w: step - 20, h: 194 }, false, true, bodyMinimum);
        });
      } else {
        const columns = Math.min(slide.milestones.length, 3);
        const rows = Math.ceil(slide.milestones.length / columns);
        const w = (contentWidth - (columns - 1) * 16) / columns;
        const h = (300 - (rows - 1) * 15) / rows;
        slide.milestones.forEach((item, i) => {
          const x = margin + i % columns * (w + 16);
          const y = contentTop + Math.floor(i / columns) * (h + 15);
          fill({ x, y, w, h }, soft, { shape: 'rectangle' });
          fill({ x, y, w, h: 45 }, darkSurface, { shape: 'rectangle' });
          write(item.period, { x: x + 16, y: y + 12, w: w - 32, h: 24 }, type.body, darkInk, true);
          note(item, { x: x + 16, y: y + 56, w: w - 32, h: h - 64 }, false, true, bodyMinimum);
        });
      }
      break;
    }
    case 'freeform': {
      const photos = slide.images ?? [];
      if (slide.variant === 'decision-hero') {
        fill({ x: 0, y: 0, w: 960, h: 540 }, darkSurface, { shape: 'rectangle' });
        photo(photos[0] ?? editorialPhotos(1, nonOffice)[0], { x: 531, y: 0, w: 429, h: 540 });
        const lead = slide.sections[0];
        const figure = visiblePitchCopy(lead.heading);
        rule(42, 77, 46, darkAccent, 2);
        if (figure) write(figure, { x: 42, y: 105, w: 444, h: 95 }, 63, darkAccent, false, 'left', false, true, 24);
        write(slide.title, { x: 42, y: figure ? 225 : 121, w: 447, h: 112 }, 34, darkInk, true, 'left', false, true, 22);
        if (lead.body !== slide.title) write(lead.body, { x: 42, y: figure ? 351 : 264, w: 445, h: 139 }, 20, darkMuted, false, 'left', false, true, 15);
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      if (slide.variant === 'photo-essay' || slide.variant === 'photo-comparison') {
        const compare = slide.variant === 'photo-comparison';
        const gap = 14, w = (contentWidth - (slide.sections.length - 1) * gap) / slide.sections.length;
        const backups = editorialPhotos(slide.sections.length, nonOffice);
        slide.sections.forEach((section, i) => {
          const x = margin + i * (w + gap);
          const focus = compare && i === recommendedColumn(slide.sections);
          if (focus) rule(x, 122, w, accent, 3);
          const place = compare && comparisonBuilding(section.heading) ? propertyPhoto : photo;
          place(photos[i] ?? backups[i], { x, y: 129, w, h: compare ? 145 : 197 });
          const y = compare ? 289 : 340;
          write(compare ? section.heading : String(i + 1).padStart(2, '0') + '  ' + section.heading,
            { x, y, w, h: 46 }, 18, focus ? accent : ink, true, 'left', false, true, 14);
          const lines = compare ? section.body.split('\n') : [section.body];
          const height = (475 - y - 42) / lines.length;
          lines.forEach((text, row) => {
            const price = focus && monetaryLine.test(text);
            write(text, { x, y: y + 42 + row * height, w, h: height }, 16, price ? accent : secondary, price, 'left', false, true, 13);
          });
        });
        break;
      }
      if (slide.variant === 'gallery-strip') {
        const gap = 14;
        const photoWidth = (contentWidth - (photos.length - 1) * gap) / photos.length;
        photos.forEach((item, i) => photo(item, { x: margin + i * (photoWidth + gap), y: 125, w: photoWidth, h: 175 }));
        const top = photos.length ? 314 : contentTop;
        const h = 443 - top;
        const w = (contentWidth - (slide.sections.length - 1) * gap) / slide.sections.length;
        slide.sections.forEach((item, i) => {
          const x = margin + i * (w + gap);
          fill({ x, y: top, w, h }, i % 2 ? surface : soft);
          note(item, { x: x + 16, y: top + 17, w: w - 32, h: h - 24 });
        });
      } else if (slide.variant === 'dark-quote-split' || slide.variant === 'dark-quote-wide') {
        const [lead, ...rest] = slide.sections;
        const hasAside = Boolean(photos.length || rest.length);
        const wide = slide.variant === 'dark-quote-wide';
        const quoteWidth = hasAside ? wide ? 525 : 403 : contentWidth;
        fill({ x: margin, y: contentTop, w: quoteWidth, h: 329 }, darkSurface);
        const inset = wide ? 54 : 36;
        write('“', { x: margin + inset, y: 157, w: 65, h: 48 }, 36, darkAccent, true);
        centeredText(lead.body, { x: margin + inset, y: 198, w: quoteWidth - inset * 2, h: 218 }, hasAside ? 27 : 35, darkInk, true);
        if (visiblePitchCopy(lead.heading)) write(lead.heading, { x: margin + inset, y: 421, w: quoteWidth - inset * 2, h: 34 }, type.body, darkAccent, true, 'left', false, true);
        const x = margin + quoteWidth + 22;
        const w = width - margin - x;
        const photoHeight = rest.length ? (rest.length === 3 ? 110 : 155) : 329;
        const photoWidth = (w - (photos.length - 1) * 10) / photos.length;
        photos.forEach((item, i) => photo(item, { x: x + i * (photoWidth + 10), y: contentTop, w: photoWidth, h: photoHeight }));
        const y = contentTop + (photos.length ? photoHeight + 16 : 12);
        if (rest.length) notes(rest, { x, y, w, h: 464 - y }, false);
      } else if (photos.length) {
        const story = slide.variant === 'two-column-story';
        const photoX = story ? 550 : margin;
        const photoWidth = story ? 362 : 445;
        const photoHeight = photos.length === 1 ? 289 : 182;
        const smallWidth = (photoWidth - (photos.length - 2) * 12) / Math.max(1, photos.length - 1);
        photos.forEach((item, index) => photo(item, index === 0
          ? { x: photoX, y: contentTop, w: photoWidth, h: photoHeight }
          : { x: photoX + (index - 1) * (smallWidth + 12), y: contentTop + photoHeight + 12, w: smallWidth, h: 105 }));
        notes(slide.sections, { x: story ? margin : 525, y: 145, w: story ? 472 : 387, h: 298 });
      } else if (usesCompactPitchStory(slide)) {
        const top = slide.subtitle ? 150 : 128;
        const w = Math.min(contentWidth * .8, 650);
        slide.sections.forEach((item, i) => {
          const y = top + i * 93;
          const heading = visiblePitchCopy(item.heading);
          if (heading) write(heading, { x: margin, y, w, h: 35 }, type.body, accent, true, 'left', false, true);
          write(item.body, { x: margin, y: y + (heading ? 35 : 0), w, h: 51 }, 20, ink, false, 'left', false, true);
        });
      } else if (slide.variant === 'two-column-story') {
        const [lead, ...rest] = slide.sections;
        const leadWidth = rest.length ? 330 : contentWidth * .83;
        fill({ x: margin, y: 157, w: leadWidth, h: 299 }, soft, { shape: 'rectangle' });
        const heading = visiblePitchCopy(lead.heading);
        if (heading) centeredText(heading, { x: margin + 26, y: 180, w: leadWidth - 52, h: 74 }, 22, accent, true);
        const leadBox = { x: margin + 26, y: heading ? 258 : 175, w: leadWidth - 52, h: heading ? 166 : 260 };
        if (document) centeredText(lead.body, leadBox, rest.length ? 16 : 23, ink);
        else write(lead.body, leadBox, rest.length ? 16 : 23, ink);
        if (rest.length) {
          const x = margin + leadWidth + 35;
          const w = contentWidth - leadWidth - 35;
          const step = 286 / rest.length;
          rest.forEach((item, i) => {
            const y = 163 + i * step;
            rule(x, y, w);
            note(item, { x, y: y + 13, w, h: step - 19 }, false, true, 11);
          });
        }
      } else {
        const step = 306 / slide.sections.length;
        slide.sections.forEach((item, i) => {
          const y = 154 + i * step;
          rule(margin, y, contentWidth * .83);
          note(item, { x: margin, y: y + 11, w: contentWidth * .83, h: step - 18 }, false, true, 11);
        });
      }
      break;
    }
    case 'chapter-divider': {
      const title = pitchSectionTitle(slide.title);
      function dividerTitle(x: number, y: number, w: number, preferred: number, foreground: string) {
        const height = 3 * preferred * pitchTextLeading + 4;
        const twoLines = fitCompletePitchText(title, w - .5, 2 * preferred * pitchTextLeading, preferred, estimatePitchTextWidth, true, preferred - 3);
        const { size, lines } = twoLines.fits ? twoLines
          : fitCompletePitchText(title, w - .5, height - 4, preferred, estimatePitchTextWidth, true);
        const h = Math.min(height, Math.max(2, lines.length) * size * pitchTextLeading + 4);
        write(title, { x, y, w, h }, size, foreground, true, 'left', false, true);
        return y + h + 12;
      }
      if (slide.progress?.length) {
        const split = 420;
        fill({ x: 0, y: 0, w: split, h: pitchCanvas.height }, darkSurface, { shape: 'rectangle' });
        write(String(slide.chapter).padStart(2, '0'), { x: 42, y: 150, w: 280, h: 95 }, 66, darkAccent);
        const next = dividerTitle(42, 257, split - 84, 28, darkInk);
        if (visiblePitchCopy(slide.verdict) && slide.verdict !== title)
          write(slide.verdict, { x: 42, y: next, w: split - 84, h: 487 - next }, 16, darkMuted, false, 'left', false, true, 14);
        const step = Math.min(58, 393 / slide.progress.length);
        const start = (pitchCanvas.height - step * slide.progress.length) / 2;
        slide.progress.forEach((topic, i) => {
          const top = start + i * step, active = i + 1 === slide.chapter;
          write(String(i + 1).padStart(2, '0'), { x: split + 32, y: top + 4, w: 42, h: 30 }, 18, active ? accent : secondary, active);
          write(topic, { x: split + 84, y: top + 4, w: 418, h: step - 7 }, 17, active ? ink : secondary, active, 'left', false, true, 14);
          rule(split + 32, top + step - 2, 466, active ? accent : line, active ? 1.8 : .65);
        });
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      if (slide.variant === 'colliers-midnight' || slide.variant === 'colliers-light') {
        const dark = slide.variant === 'colliers-midnight';
        const split = dark ? 538 : 428;
        const leftW = split - 84;
        const bg = dark ? darkSurface : palette.canvas;
        const fg = dark ? darkInk : ink;
        const subColor = dark ? darkMuted : secondary;
        const numColor = dark ? darkAccent : accent;
        const lineColor = dark ? darkLine : line;
        const numeral = String(slide.chapter).padStart(2, '0');
        fill({ x: 0, y: 0, w: split, h: pitchCanvas.height }, bg, { shape: 'rectangle' });
        const fallback = colliersDefaultMedia(dark ? 'divider-midnight' : 'divider-light');
        photo(shellImage ?? fallback, { x: split, y: 0, w: width - split, h: pitchCanvas.height }, bg);
        marks.push({ kind: 'line', x1: split, y1: 0, x2: split, y2: pitchCanvas.height, color: accent, thickness: 1.5 });
        officialBadge(42, 38, 28);
        write(numeral, { x: 42, y: 120, w: 160, h: 78 }, 64, numColor, false);
        fill({ x: 42, y: 204, w: 28, h: 2.5 }, numColor, { shape: 'rectangle' });
        const verdictTop = dividerTitle(42, 220, leftW, 27, fg);
        write(slide.verdict, { x: 42, y: verdictTop, w: leftW, h: 456 - verdictTop }, 14, subColor);
        rule(42, 474, leftW, lineColor, .75);
        write(COLLIERS_TAGLINE, { x: 42, y: 486, w: 190, h: 24 }, 14, subColor);
        write(String(pageIndex + 1).padStart(2, '0'), { x: split - 42 - 48, y: 486, w: 48, h: 24 }, 14, subColor, false, 'right');
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      const split = slide.variant === 'dark-split';
      const numeral = String(slide.chapter).padStart(2, '0');
      const x = split ? 382 : margin;
      const w = split ? 530 : 502;
      const panelX = split ? 0 : 596;
      const panelWidth = split ? 332 : 364;
      fill({ x: panelX, y: 0, w: panelWidth, h: 461 }, split ? darkSurface : soft, { shape: 'rectangle' });
      write(numeral, { x: panelX + 14, y: split ? 102 : 73, w: panelWidth - 28, h: 252 }, split ? 150 : 184,
        split ? darkAccent : accent, true, 'center');
      if (slide.subtitle) write(slide.subtitle, { x, y: 76, w, h: 28 }, type.body, secondary);
      const verdictTop = dividerTitle(x, 115, w, 37, ink);
      write(slide.verdict, { x, y: verdictTop, w, h: 294 - verdictTop }, 25, accent, true);
      rule(x, 303, w);
      slide.agenda.filter(visiblePitchCopy).forEach((item, i) => {
        const y = 319 + i * 36;
        fill({ x, y: y + 5, w: 5, h: 5 }, accent, { shape: 'circle' });
        write(item, { x: x + 16, y, w: w - 16, h: 32 }, type.body, ink);
      });
      break;
    }
    case 'kpi-showcase': {
      const showConclusion = Boolean(visiblePitchCopy(slide.conclusion));
      const bottom = showConclusion ? 416 : 452;
      const top = showConclusion ? 183 : 203;
      const featured = slide.variant === 'featured-metric';
      const widths = slide.metrics.map((_, i) => featured && slide.metrics.length > 1
        ? contentWidth * (i === 0 ? .42 : .58 / (slide.metrics.length - 1)) : contentWidth / slide.metrics.length);
      let x = margin;
      slide.metrics.forEach((item, index) => {
        const column = widths[index];
        if (index) marks.push({ kind: 'line', x1: x, y1: top, x2: x, y2: bottom - 28, color: line, thickness: .65 });
        const left = x + (index ? 17 : 0);
        const w = column - (index ? 33 : 16);
        const valueSize = featured && index === 0 ? 50 : 36;
        write(item.label, { x: left, y: top + 14, w, h: 42 }, type.body, secondary, true, 'left', false, true, 12);
        centeredText(item.value, { x: left, y: top + 57, w, h: 85 }, valueSize, accent, true, 22);
        if (visiblePitchCopy(item.delta)) {
          const changes = item.delta!.split(' · ');
          changes.slice(0, 2).forEach((change, i) => write(change, { x: left, y: top + 138 + i * 18, w, h: 20 },
            type.caption, /[-−]\s*\d/.test(change) ? theme.negative : /\+\s*\d/.test(change) ? theme.positive : secondary, true,
            'left', false, true, 11));
        }
        if (visiblePitchCopy(item.detail)) write(item.detail!, { x: left, y: top + (item.delta ? 175 : 145), w, h: item.delta ? 48 : 69 },
          type.body, secondary, false, 'left', false, true, 11);
        x += column;
      });
      if (showConclusion) {
        rule(margin, bottom, contentWidth);
        write(slide.conclusion, { x: margin, y: bottom + 10, w: contentWidth, h: 53 }, type.body, ink, false, 'left', false, true, 11);
      }
      break;
    }
    case 'property-gallery': {
      const featured = slide.variant === 'featured-plus-two';
      const lead = Math.max(0, slide.properties.findIndex(({ recommended }) => recommended));
      const gap = 14;
      const available = contentWidth - (slide.properties.length - 1) * gap;
      const featuredWidth = available * .47;
      const baseWidth = featured ? (available - featuredWidth) / (slide.properties.length - 1) : available / slide.properties.length;
      const properties = featured ? [slide.properties[lead], ...slide.properties.filter((_, i) => i !== lead)] : slide.properties;
      let x = margin;
      properties.forEach(({ image, name, facts: details, recommended }, i) => {
        const w = featured && !i ? featuredWidth : baseWidth;
        const frame = { x, y: contentTop, w, h: 172 };
        fill({ x, y: contentTop, w, h: 307 }, recommended ? highlightSoft : surface, { shape: 'rectangle' });
        if (image) propertyPhoto(image, frame, i % 2 ? soft : darkSurface);
        if (recommended) {
          fill({ x: x + 12, y: contentTop + 12, w: 78, h: 24 }, darkSurface, { shape: 'rectangle' });
          write(tr('首选推荐', 'Preferred'), { x: x + 12, y: contentTop + 16, w: 78, h: 17 }, type.caption, darkInk, true, 'center');
        }
        write(name, { x: x + 13, y: image ? 320 : contentTop + 56, w: w - 26, h: image ? 27 : 58 }, 18, ink, true);
        details.forEach(({ label, value }, j) => {
          const y = image ? 351 + j * 27 : contentTop + 133 + j * 48;
          write(label, { x: x + 13, y, w: w * .46 - 9, h: 24 }, type.caption, secondary);
          write(value, { x: x + w * .46, y, w: w * .54 - 13, h: 24 }, type.caption, ink, true, 'right');
        });
        x += w + gap;
      });
      break;
    }
    case 'decision-matrix': {
      if (slide.variant === 'three-pillar-verdict' && slide.pillars) {
        const w = (contentWidth - 28) / 3;
        slide.pillars.forEach((item, i) => {
          const x = margin + i * (w + 14);
          fill({ x, y: contentTop, w, h: 245 }, i === 0 ? darkSurface : i === 1 ? soft : surface);
          write(item.heading, { x: x + 20, y: 165, w: w - 40, h: 46 }, 22, i === 0 ? darkAccent : accent, true);
          write(item.body, { x: x + 20, y: 221, w: w - 40, h: 139 }, 16, i === 0 ? darkInk : ink);
        });
      } else if (slide.matrix) {
        const { dimensions, options } = slide.matrix;
        const { weights, totals } = pitchDecisionScores(slide.matrix);
        const order = options.map((_, i) => i).sort((a, b) => totals[b] - totals[a]);
        const winner = Math.abs(totals[order[0]] - totals[order[1]]) > 1e-9 ? order[0] : -1;
        const left = 524, criteria = 145, weightCol = 72;
        const column = (left - criteria - weightCol) / options.length;
        const row = Math.min(42, 251 / (dimensions.length + 1));
        const top = 132;
        const right = margin + left + 29;
        const plotWidth = contentWidth - left - 29;
        if (winner >= 0) fill({ x: margin + criteria + weightCol + winner * column, y: top, w: column,
          h: 46 + row * (dimensions.length + 1) }, highlightSoft, { shape: 'rectangle' });
        write(tr('评估维度', 'Criteria'), { x: margin + 3, y: top + 11, w: criteria - 6, h: 31 }, type.caption, secondary, true);
        write(tr('权重', 'Weight'), { x: margin + criteria, y: top + 11, w: weightCol - 12, h: 31 }, type.caption, secondary, true, 'right');
        options.forEach(({ name }, i) => write(name,
          { x: margin + criteria + weightCol + i * column + 4, y: top + 4, w: column - 8, h: 40 },
          type.caption, i === winner ? accent : ink, true, 'center', false, true, 11));
        rule(margin, top + 43, left, secondary);
        dimensions.forEach(({ label }, i) => {
          const y = top + 46 + i * row;
          write(label, { x: margin + 3, y: y + 3, w: criteria - 5, h: row - 4 }, type.body, ink, false, 'left', false, true, 11);
          write(`${decimal(weights[i] * 100, 3)}%`, { x: margin + criteria, y: y + 3, w: weightCol - 12, h: row - 4 }, type.body, secondary, false, 'right');
          options.forEach(({ scores }, j) => write(String(scores[i]),
            { x: margin + criteria + weightCol + j * column + 4, y: y + 3, w: column - 14, h: row - 4 },
            type.body, j === winner ? accent : ink, false, 'right'));
          rule(margin, y + row, left);
        });
        const finish = top + 46 + dimensions.length * row;
        write(tr('加权综合得分', 'Weighted score'), { x: margin + 3, y: finish + 5, w: criteria - 5, h: row - 4 }, type.body, ink, true);
        write('100%', { x: margin + criteria, y: finish + 5, w: weightCol - 12, h: row - 4 }, type.body, ink, true, 'right');
        options.forEach((_, j) => write(decimal(totals[j], 4),
          { x: margin + criteria + weightCol + j * column + 4, y: finish + 5, w: column - 14, h: row - 4 },
          type.body, j === winner ? accent : ink, true, 'right'));
        write(tr('综合得分排名', 'Weighted score ranking'), { x: right, y: top + 5, w: plotWidth, h: 25 }, type.section, ink, true);
        rule(right, top + 34, plotWidth, secondary);
        chart({ type: 'horizontal-bar', unit: tr('得分', 'Points'),
          focusIndex: winner < 0 ? undefined : 0,
          categories: order.map(i => options[i].name), series: [{ name: tr('加权得分', 'Weighted score'), values: order.map(i => totals[i]) }],
        }, { x: right, y: top + 44, w: plotWidth, h: 212 });
      }
      band(slide.conclusion);
      break;
    }
    case 'scenario-options': {
      rule(margin, 32, contentWidth, accent, 1.5);
      write(slide.title, { x: margin, y: 40, w: contentWidth, h: 64 }, 23, ink, true, 'left', serifTitle);
      const count = slide.scenarios.length;
      if (slide.variant === 'decision-table') {
        const labelW = 160;
        const colW = (contentWidth - labelW) / count;
        const headerY = 112;
        write(tr('评估维度', 'Criteria'), { x: margin, y: headerY + 14, w: labelW - 12, h: 24 }, 14, secondary, true);
        slide.scenarios.forEach((sc, i) => {
          const x = margin + labelW + i * colW;
          if (sc.recommended) {
            fill({ x, y: headerY, w: colW - 8, h: 300 }, highlightSoft, { shape: 'rectangle' });
            fill({ x, y: headerY, w: colW - 8, h: 2.5 }, accent, { shape: 'rectangle' });
          } else {
            rule(x, headerY, colW - 8, line, .75);
          }
          write(sc.name, { x: x + 10, y: headerY + 10, w: colW - (sc.recommended ? 76 : 24), h: 22 }, 14, sc.recommended ? accent : ink, true);
          if (sc.recommended) write(tr('首选', 'Preferred'), { x: x + colW - 68, y: headerY + 10, w: 50, h: 20 }, 14, accent, true, 'right');
          write(sc.metric, { x: x + 10, y: headerY + 34, w: colW - 24, h: 22 }, 14, secondary);
        });
        const rows = slide.criteria?.length ? slide.criteria : [
          { label: tr('核心定位', 'Positioning'), values: slide.scenarios.map(s => s.headline) },
          { label: tr('核心收益', 'Key benefit'), values: slide.scenarios.map(s => s.benefits[0] ?? '—') },
          { label: tr('关键考量', 'Consideration'), values: slide.scenarios.map(s => s.considerations[0] ?? '—') },
          { label: tr('推进时间窗', 'Timing'), values: slide.scenarios.map(s => s.timing ?? '—') },
        ].filter(row => row.values.some(visiblePitchCopy));
        const rowH = Math.min(58, 236 / rows.length);
        rows.forEach((row, r) => {
          const y = 176 + r * rowH;
          rule(margin, y, contentWidth, line, .75);
          write(row.label, { x: margin, y: y + 12, w: labelW - 12, h: rowH - 16 }, 14, ink, true);
          slide.scenarios.forEach((sc, i) => {
            const x = margin + labelW + i * colW;
            write(row.values[i] ?? '—', { x: x + 10, y: y + 12, w: colW - 24, h: rowH - 16 }, 14, sc.recommended ? accent : ink, Boolean(sc.recommended));
          });
        });
        const preferred = slide.scenarios.find(s => s.recommended) ?? slide.scenarios[0];
        fill({ x: margin, y: 424, w: contentWidth, h: 40 }, highlightSoft, { shape: 'rectangle' });
        fill({ x: margin, y: 424, w: 2.5, h: 40 }, accent, { shape: 'rectangle' });
        brandIcon('building-star', margin + 12, 434, 20, 'cobalt');
        write(`${preferred.name} · ${preferred.headline}`, { x: margin + 40, y: 433, w: contentWidth - 280, h: 24 }, 14, ink, true);
        write(preferred.metric, { x: width - margin - 232, y: 433, w: 220, h: 24 }, 14, accent, true, 'right');
        rule(margin, 478, contentWidth, line, .75);
        write(slide.sourceNote ?? tr(`${COLLIERS_BRAND_ZH} · 战略情景比选`, `${COLLIERS_BRAND_EN} · Scenario Strategy`), { x: margin, y: 488, w: contentWidth - 60, h: 24 }, 14, secondary);
        write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      const gap = 22;
      const colW = (contentWidth - (count - 1) * gap) / count;
      const scenarioIcons: readonly ColliersIconId[] = ['office-tower', 'building-star', 'strategy-play'];
      slide.scenarios.forEach((sc, i) => {
        const x = margin + i * (colW + gap);
        const topY = 104;
        const colH = 362;
        if (sc.recommended) {
          fill({ x, y: topY, w: colW, h: colH }, highlightSoft, { shape: 'rectangle' });
          fill({ x, y: topY, w: colW, h: 2.5 }, accent, { shape: 'rectangle' });
        } else {
          rule(x, topY, colW, line, 1);
        }
        const padX = sc.recommended ? 14 : 2;
        const innerW = colW - padX * 2;
        brandIcon(sc.recommended ? 'building-star' : scenarioIcons[i % scenarioIcons.length], x + padX, topY + 11, 20, sc.recommended ? 'cobalt' : 'ink');
        write(sc.name, { x: x + padX + 26, y: topY + 12, w: innerW - 26 - (sc.recommended ? 52 : 0), h: 24 }, 15, sc.recommended ? accent : ink, true);
        if (sc.recommended) write(tr('首选', 'Preferred'), { x: x + colW - padX - 50, y: topY + 13, w: 50, h: 22 }, 14, accent, true, 'right');
        const benefits = sc.benefits.filter(visiblePitchCopy);
        const considerations = sc.considerations.filter(visiblePitchCopy);
        const hasDetails = benefits.length || considerations.length || visiblePitchCopy(sc.metric);
        write(sc.headline, { x: x + padX, y: topY + 40, w: innerW, h: hasDetails ? 42 : 280 }, 14, secondary, false, 'left', false, true, 12);
        write(sc.metric, { x: x + padX, y: topY + 84, w: innerW, h: 24 }, 14, ink, true);
        if (benefits.length || considerations.length) rule(x + padX, topY + 112, innerW, line, .75);
        if (benefits.length) write(tr('核心收益', 'Benefits'), { x: x + padX, y: topY + 118, w: innerW, h: 22 }, 14, sc.recommended ? accent : ink, true);
        benefits.slice(0, 2).forEach((item, bi) => {
          const by = topY + 144 + bi * 42;
          fill({ x: x + padX, y: by + 7, w: 4, h: 4 }, sc.recommended ? accent : secondary, { shape: 'circle' });
          write(item, { x: x + padX + 10, y: by, w: innerW - 10, h: 40 }, 14, ink);
        });
        const considerationTop = benefits.length ? 232 : 118;
        if (considerations.length) write(tr('关键考量', 'Considerations'), { x: x + padX, y: topY + considerationTop, w: innerW, h: 22 }, 14, secondary, true);
        considerations.slice(0, 2).forEach((item, ci) => {
          const cy = topY + considerationTop + 24 + ci * 38;
          fill({ x: x + padX, y: cy + 7, w: 4, h: 4 }, line, { shape: 'circle' });
          write(item, { x: x + padX + 10, y: cy, w: innerW - 10, h: 38 }, 14, secondary);
        });
        if (sc.timing) {
          rule(x + padX, topY + 332, innerW, line, .75);
          write(sc.timing, { x: x + padX, y: topY + 338, w: innerW, h: 22 }, 14, sc.recommended ? accent : ink, true);
        }
      });
      rule(margin, 478, contentWidth, line, .75);
      write(slide.sourceNote ?? tr(`${COLLIERS_BRAND_ZH} · 战略情景比选`, `${COLLIERS_BRAND_EN} · Scenario Strategy`), { x: margin, y: 488, w: contentWidth - 60, h: 24 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'case-study': {
      if (slide.variant === 'track-record') {
        rule(margin, 32, contentWidth, accent, 1.5);
        write(slide.title, { x: margin, y: 40, w: contentWidth, h: 64 }, 23, ink, true, 'left', serifTitle);
        const records = slide.records?.length ? slide.records : [{
          client: slide.client,
          location: slide.facts[0]?.value ?? '—',
          service: slide.facts[1]?.value ?? '—',
          scale: slide.facts[2]?.value ?? '—',
          highlight: slide.outcome,
        }];
        const kpiTop = 112;
        const scale = records[0]?.scale ?? slide.facts[2]?.value;
        const summaryCards = [
          { icon: 'trophy' as ColliersIconId, label: tr('案例数量', 'Case count'), value: String(records.length) },
          { icon: 'accelerate-up' as ColliersIconId, label: tr('代表成果', 'Headline outcome'), value: records[0]?.highlight ?? slide.outcome },
          ...(scale && scale !== '—' ? [{ icon: 'office-tower' as ColliersIconId, label: tr('项目规模', 'Project scale'), value: scale }] : []),
        ];
        summaryCards.forEach((card, ci) => {
          const cx = margin + ci * (contentWidth / summaryCards.length);
          const cw = contentWidth / summaryCards.length - 14;
          if (ci) marks.push({ kind: 'line', x1: cx - 10, y1: kpiTop + 4, x2: cx - 10, y2: kpiTop + 56, color: line, thickness: .75 });
          brandIcon(card.icon, cx, kpiTop + 4, 20, ci === 0 ? 'cobalt' : 'ink');
          write(card.label, { x: cx + 28, y: kpiTop + 4, w: cw - 28, h: 20 }, 14, secondary);
          write(card.value, { x: cx + 28, y: kpiTop + 27, w: cw - 28, h: 38 }, 15, ci === 0 ? accent : ink, true);
        });
        rule(margin, 178, contentWidth, line, .75);
        const cols: PitchTableColumn[] = [
          { label: tr('客户与项目', 'Client'), width: 204 },
          { label: tr('地点 / 规模', 'Location & scale'), width: 176 },
          { label: tr('服务类型', 'Service'), width: 180 },
          { label: tr('交付成果', 'Key outcome'), width: contentWidth - 560 },
        ];
        const rows = records.slice(0, 4).map(r => [r.client, [r.location, r.scale].filter(value => value !== '—').join(' · ') || '—', r.service, r.highlight]);
        table({ x: margin, y: 190, w: contentWidth, h: 274 }, cols, rows, Math.min(54, 268 / (rows.length + 1)), true, [0]);
        rule(margin, 478, contentWidth, line, .75);
        write(slide.sourceNote ?? tr(`${COLLIERS_BRAND_ZH} · 精选成交业绩`, `${COLLIERS_BRAND_EN} · Selected Track Record`), { x: margin, y: 488, w: contentWidth - 60, h: 24 }, 14, secondary);
        write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      const split = 384;
      const photoH = 342;
      fill({ x: 0, y: 0, w: split, h: pitchCanvas.height }, soft, { shape: 'rectangle' });
      photo(slide.image ?? colliersDefaultMedia(nonOffice ? 'brand-rings' : 'case-landmark'), { x: 0, y: 0, w: split, h: photoH }, soft);
      marks.push({ kind: 'line', x1: split, y1: 0, x2: split, y2: pitchCanvas.height, color: accent, thickness: 1.5 });
      const factList = slide.facts.slice(0, 4);
      factList.forEach((item, i) => {
        const fx = 28 + (i % 2) * 172;
        const fy = photoH + 22 + Math.floor(i / 2) * 76;
        rule(fx, fy, 152, line, .75);
        write(item.label, { x: fx, y: fy + 8, w: 152, h: 20 }, 14, secondary);
        write(item.value, { x: fx, y: fy + 30, w: 152, h: 38 }, 24, i ? ink : accent, true, 'left', false, true, 14);
      });
      const rx = split + 40;
      const rw = width - rx - 40;
      write(slide.client, { x: rx, y: 34, w: rw, h: 24 }, 14, accent, true);
      write(slide.title, { x: rx, y: 62, w: rw, h: 74 }, 22, ink, true, 'left', serifTitle);
      rule(rx, 144, rw, line, .75);
      const blocks = [
        { num: '01', icon: 'checklist' as ColliersIconId, heading: tr('背景与挑战', 'Situation'), body: slide.challenge, focus: false },
        { num: '02', icon: 'strategy-play' as ColliersIconId, heading: tr('关键行动', 'Action'), body: slide.strategy, focus: false },
        { num: '03', icon: 'trophy' as ColliersIconId, heading: tr('交付成果', 'Result'), body: slide.outcome, focus: true },
      ];
      blocks.forEach((b, i) => {
        const by = 160 + i * 102;
        if (b.focus) {
          fill({ x: rx, y: by - 6, w: rw, h: 98 }, highlightSoft, { shape: 'rectangle' });
          fill({ x: rx, y: by - 6, w: 2.5, h: 98 }, accent, { shape: 'rectangle' });
        }
        const bx = b.focus ? rx + 14 : rx;
        const bw = b.focus ? rw - 24 : rw;
        brandIcon(b.icon, bx, by + 2, 22, b.focus ? 'cobalt' : 'ink');
        write(`${b.num}  ${b.heading}`, { x: bx + 32, y: by + 2, w: bw - 32, h: 24 }, 15, b.focus ? accent : ink, true);
        write(b.body, { x: bx + 32, y: by + 28, w: bw - 32, h: 62 }, 14, b.focus ? ink : secondary, b.focus);
      });
      rule(rx, 482, rw, line, .75);
      write(tr(`${COLLIERS_BRAND_ZH} · 标杆案例`, `${COLLIERS_BRAND_EN} · Case Study`), { x: rx, y: 492, w: rw - 54, h: 24 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: width - 40 - 44, y: 492, w: 44, h: 24 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'fee-structure': {
      const side = 620;
      const leftW = side - margin - 24;
      const rightX = side + 26;
      const rightW = width - rightX - 32;
      fill({ x: side, y: 0, w: width - side, h: pitchCanvas.height }, soft, { shape: 'rectangle' });
      rule(margin, 32, leftW, accent, 1.5);
      write(slide.title, { x: margin, y: 40, w: leftW, h: 74 }, 22, ink, true, 'left', serifTitle);
      if (slide.basis) write(slide.basis, { x: margin, y: 118, w: leftW, h: 24 }, 14, secondary);
      const isTier = slide.variant === 'incentive-tiers';
      const cols: PitchTableColumn[] = [
        { label: isTier ? tr('节费档位', 'Savings tier') : tr('服务阶段', 'Stage'), width: 146 },
        { label: isTier ? tr('触发条件', 'Basis') : tr('核心交付', 'Deliverable'), width: 176 },
        { label: isTier ? tr('激励费率', 'Fee rate') : tr('费用安排', 'Fee'), width: 124 },
        { label: tr('结算节点', 'Milestone'), width: leftW - 446 },
      ];
      const rows = slide.rows.map(r => [r.stage, r.deliverable, r.fee, r.trigger]);
      const rowH = Math.min(54, 240 / (rows.length + 1));
      const tblTop = slide.basis ? 150 : 128;
      table({ x: margin, y: tblTop, w: leftW, h: (rows.length + 1) * rowH }, cols, rows, rowH, true);
      if (slide.totalLabel || slide.totalValue) {
        const sumY = Math.min(416, tblTop + (rows.length + 1) * rowH + 14);
        fill({ x: margin, y: sumY, w: leftW, h: 48 }, highlightSoft, { shape: 'rectangle' });
        fill({ x: margin, y: sumY, w: 2.5, h: 48 }, accent, { shape: 'rectangle' });
        brandIcon(isTier ? 'cost-savings' : 'cost-coins', margin + 12, sumY + 14, 20, 'cobalt');
        write(slide.totalLabel ?? tr('结算原则', 'Summary'), { x: margin + 38, y: sumY + 13, w: 136, h: 24 }, 14, accent, true);
        write(slide.totalValue ?? '', { x: margin + 178, y: sumY + 13, w: leftW - 190, h: 24 }, 14, ink, true, 'right');
      }
      write(tr('利益绑定与服务边界', 'Alignment & scope'), { x: rightX, y: 40, w: rightW, h: 24 }, 14, ink, true);
      rule(rightX, 68, rightW, accent, 1.5);
      const items = slide.commitments.slice(0, 3);
      const commitIcons: readonly ColliersIconId[] = ['handshake', 'cost-savings', 'checklist'];
      const step = Math.min(126, 384 / items.length);
      items.forEach((item, i) => {
        const iy = 86 + i * step;
        if (i) rule(rightX, iy - 12, rightW, line, .75);
        brandIcon(commitIcons[i % commitIcons.length], rightX, iy + 2, 20, 'cobalt');
        write(item.heading, { x: rightX + 28, y: iy, w: rightW - 28, h: 24 }, 14, ink, true);
        write(item.body, { x: rightX + 28, y: iy + 26, w: rightW - 28, h: step - 38 }, 14, secondary);
      });
      write(COLLIERS_TAGLINE, { x: rightX, y: 488, w: rightW - 44, h: 24 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: width - 32 - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'workstream-roadmap': {
      rule(margin, 32, contentWidth, accent, 1.5);
      write(slide.title, { x: margin, y: 40, w: contentWidth, h: 68 }, 23, ink, true, 'left', serifTitle);
      const periods = slide.periods.slice(0, 6);
      const streams = slide.streams.slice(0, 4);
      const labelW = 172;
      const gridX = margin + labelW;
      const gridW = contentWidth - labelW;
      const colW = gridW / periods.length;
      const headerY = 122;
      const bodyTop = 158;
      const rows = streams.map(stream => {
        const trackEnds: number[] = [];
        const tasks = [...stream.tasks].sort((a, b) => a.start - b.start).map(task => {
          const start = Math.min(periods.length - 1, task.start);
          const span = Math.min(periods.length - start, task.span);
          const track = trackEnds.findIndex(end => end <= start);
          const lane = track === -1 ? trackEnds.length : track;
          trackEnds[lane] = start + span;
          return { ...task, start, span, lane };
        });
        return { name: stream.name, owner: stream.owner, tasks, lanes: trackEnds.length };
      });
      const laneCount = rows.reduce((sum, row) => sum + row.lanes, 0);
      const laneH = Math.min(86, 268 / laneCount);
      const streamIcons: readonly ColliersIconId[] = ['contract-sign', 'blueprint-ruler', 'project-gear', 'key-handover'];
      write(tr('工作流', 'Workstream'), { x: margin, y: headerY + 4, w: labelW - 12, h: 24 }, 14, secondary, true);
      periods.forEach((period, pi) => {
        const px = gridX + pi * colW;
        write(period, { x: px + 4, y: headerY + 4, w: colW - 8, h: 24 }, 14, ink, true, 'center');
        marks.push({ kind: 'line', x1: px, y1: bodyTop, x2: px, y2: bodyTop + laneCount * laneH, color: line, thickness: .75, dashed: true });
      });
      rule(margin, bodyTop, contentWidth, ink, 1.25);
      let sy = bodyTop;
      rows.forEach((stream, si) => {
        const rowH = stream.lanes * laneH;
        if (si) rule(margin, sy, contentWidth, line, .75);
        const midY = sy + Math.round((rowH - 22) / 2);
        brandIcon(streamIcons[si % streamIcons.length], margin, midY, 18, si === 0 ? 'cobalt' : 'ink');
        write(stream.name, { x: margin + 24, y: midY - (stream.owner ? 10 : 0), w: labelW - 34, h: 26 }, 14, ink, true);
        if (stream.owner) write(stream.owner, { x: margin + 24, y: midY + 12, w: labelW - 34, h: 23 }, 14, secondary);
        stream.tasks.forEach((task) => {
          const bx = gridX + task.start * colW + 4;
          const bw = task.span * colW - 8;
          const trackY = sy + task.lane * laneH;
          const isFocus = Boolean(task.milestone);
          if (slide.variant === 'phased-workstreams') {
            const inset = Math.min(10, (laneH - 19) / 2);
            const h = laneH - 2 * inset;
            const y = trackY + inset;
            const padding = Math.min(8, (h - 17) / 2);
            fill({ x: bx, y, w: bw, h }, isFocus ? highlightSoft : soft, { shape: 'rectangle' });
            if (isFocus) fill({ x: bx, y, w: 2.5, h }, accent, { shape: 'rectangle' });
            write(task.label, { x: bx + 8, y: y + padding, w: bw - 14, h: h - 2 * padding }, 14, isFocus ? accent : ink, isFocus);
          } else {
            const barH = Math.min(38, laneH - 4);
            const barY = trackY + Math.round((laneH - barH) / 2);
            const padding = Math.min(9, (barH - 16) / 2);
            const barColor = isFocus ? accent : si === 0 ? darkSurface : soft;
            const barInk = isFocus || si === 0 ? darkInk : ink;
            fill({ x: bx, y: barY, w: bw, h: barH }, barColor, { shape: 'rectangle' });
            if (isFocus) {
              const dx = bx + bw - 9, dy = barY + barH / 2;
              marks.push({ kind: 'polygon', preset: 'diamond', color: darkInk, points: [{ x: dx, y: dy - 5 }, { x: dx + 5, y: dy }, { x: dx, y: dy + 5 }, { x: dx - 5, y: dy }] });
            }
            write(task.label, { x: bx + 4, y: barY + padding, w: bw - (isFocus ? 23 : 8), h: barH - 2 * padding }, 13, barInk, isFocus || si === 0, 'center');
          }
        });
        sy += rowH;
      });
      if (slide.checkpoint) {
        const cpY = 434;
        fill({ x: margin, y: cpY, w: contentWidth, h: 38 }, highlightSoft, { shape: 'rectangle' });
        fill({ x: margin, y: cpY, w: 2.5, h: 38 }, accent, { shape: 'rectangle' });
        brandIcon('key-handover', margin + 12, cpY + 9, 20, 'cobalt');
        write(slide.checkpoint.label, { x: margin + 38, y: cpY + 9, w: 160, h: 22 }, 14, accent, true);
        write(slide.checkpoint.value, { x: margin + 204, y: cpY + 9, w: contentWidth - 216, h: 22 }, 14, ink, true, 'right');
      }
      rule(margin, 480, contentWidth, line, .75);
      write(slide.sourceNote ?? tr(`${COLLIERS_BRAND_ZH} · 跨条线协同路线图`, `${COLLIERS_BRAND_EN} · Integrated Workstreams`), { x: margin, y: 490, w: contentWidth - 60, h: 24 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 490, w: 44, h: 24 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'market-overview': {
      rule(margin, 32, contentWidth, accent, 1.5);
      write(slide.title, { x: margin, y: 40, w: contentWidth, h: 62 }, 23, ink, true, 'left', serifTitle);
      const kpiIcons = colliersMarketIconIds;
      const metrics = slide.metrics.slice(0, 4);
      const parsePct = (raw: string) => {
        const m = raw.match(/(\d+(?:\.\d+)?)\s*%/);
        return m ? Math.max(0, Math.min(100, Number(m[1]))) : null;
      };
      const takeawayTag = tr('高力研判', 'Colliers View');
      const cleanTakeaway = slide.takeaway.replace(/^(?:高力研判[：:]\s*|Colliers View[：:]\s*)/i, '');
      if (slide.variant === 'trend-implications') {
        const leftW = 274;
        fill({ x: margin, y: 110, w: leftW, h: 356 }, soft, { shape: 'rectangle' });
        fill({ x: margin, y: 110, w: leftW, h: 2.5 }, accent, { shape: 'rectangle' });
        const step = Math.min(86, 344 / metrics.length);
        metrics.forEach((m, i) => {
          const my = 118 + i * step;
          if (i) rule(margin + 16, my, leftW - 32, line, .75);
          brandIcon(kpiIcons[i % kpiIcons.length], margin + 16, my + 10, 18, i === 0 ? 'cobalt' : 'ink');
          write(m.label, { x: margin + 40, y: my + 10, w: leftW - 56, h: 20 }, 13.5, secondary);
          write(m.value, { x: margin + 16, y: my + 34, w: leftW - 32, h: 28 }, 22, i === 0 ? accent : ink, true);
          if (m.delta) write(m.delta, { x: margin + 16, y: my + 62, w: leftW - 32, h: 18 }, 13, i === 0 ? accent : secondary, i === 0);
        });
        const rx = margin + 298;
        const rw = contentWidth - 298;
        write(tr('市场趋势信号', 'Market trend signal'), { x: rx, y: 112, w: 226, h: 22 }, 14, secondary, true);
        fill({ x: rx + 236, y: 108, w: rw - 236, h: 28 }, highlightSoft, { shape: 'rectangle' });
        write(tr('对客户的影响与高力策略', 'Client impact & Colliers strategy'), { x: rx + 248, y: 113, w: rw - 260, h: 22 }, 14, accent, true);
        rule(rx, 138, 226, ink, 1);
        rule(rx + 236, 138, rw - 236, accent, 1.5);
        const trends = slide.trends.slice(0, 4);
        const tStep = Math.min(90, 272 / trends.length);
        trends.forEach((item, ti) => {
          const ty = 146 + ti * tStep;
          if (ti) rule(rx, ty, 226, line, .75);
          write(String(ti + 1).padStart(2, '0'), { x: rx, y: ty + 10, w: 32, h: 28 }, 20, accent, true);
          write(item.trend, { x: rx + 36, y: ty + 12, w: 188, h: tStep - 16 }, 14, ink, true);
          fill({ x: rx + 236, y: ty + 6, w: rw - 236, h: tStep - 12 }, soft, { shape: 'rectangle' });
          fill({ x: rx + 236, y: ty + 6, w: 2, h: tStep - 12 }, accent, { shape: 'rectangle' });
          write(item.impact, { x: rx + 248, y: ty + 12, w: rw - 260, h: tStep - 18 }, 13.5, ink);
        });
        fill({ x: rx, y: 420, w: rw, h: 46 }, highlightSoft, { shape: 'rectangle' });
        fill({ x: rx, y: 420, w: 2.5, h: 46 }, accent, { shape: 'rectangle' });
        brandIcon('accelerate-up', rx + 12, 434, 18, 'cobalt');
        write(takeawayTag, { x: rx + 36, y: 433, w: 68, h: 22 }, 13.5, accent, true);
        write(cleanTakeaway, { x: rx + 106, y: 425, w: rw - 116, h: 38 }, 13.5, ink, true);
      } else {
        const gap = 14;
        const colW = (contentWidth - (metrics.length - 1) * gap) / metrics.length;
        metrics.forEach((m, i) => {
          const mx = margin + i * (colW + gap);
          const isLead = i === 0;
          fill({ x: mx, y: 110, w: colW, h: 86 }, isLead ? highlightSoft : soft, { shape: 'rectangle' });
          fill({ x: mx, y: 110, w: colW, h: isLead ? 2.5 : 1 }, isLead ? accent : line, { shape: 'rectangle' });
          brandIcon(kpiIcons[i % kpiIcons.length], mx + 12, 121, 18, isLead ? 'cobalt' : 'ink');
          write(m.label, { x: mx + 36, y: 121, w: colW - 46, h: 20 }, 13.5, secondary);
          write(m.value, { x: mx + 12, y: 145, w: colW - 24, h: 28 }, 22, isLead ? accent : ink, true);
          if (m.delta) write(m.delta, { x: mx + 12, y: 174, w: colW - 24, h: 18 }, 13, isLead ? accent : secondary, isLead);
        });
        const tY = 208;
        fill({ x: margin, y: tY, w: contentWidth, h: 32 }, soft, { shape: 'rectangle' });
        const cols: [string, number, number][] = [
          [tr('核心商圈', 'Submarket'), margin + 12, 114],
          [tr('净有效租金', 'Net Eff. Rent'), margin + 130, 124],
          [tr('空置率', 'Vacancy'), margin + 258, 108],
          [tr('未来供应', 'New Supply'), margin + 372, 112],
          [tr('高力议价研判', 'Colliers Advisory Signal'), margin + 488, contentWidth - 498],
        ];
        cols.forEach(([label, cx, cw], ci) => write(label, { x: cx, y: tY + 7, w: cw, h: 20 }, 13.5, ci === 4 ? accent : secondary, true));
        rule(margin, tY + 32, contentWidth, ink, 1);
        const rows = slide.submarkets.slice(0, 5);
        const rowH = Math.min(43, 174 / rows.length);
        const maxVac = Math.max(30, ...rows.map(r => parsePct(r.vacancy) ?? 0));
        rows.forEach((row, ri) => {
          const ry = tY + 34 + ri * rowH;
          if (ri % 2 === 1) fill({ x: margin, y: ry, w: contentWidth, h: rowH }, soft, { shape: 'rectangle' });
          if (ri) rule(margin, ry, contentWidth, line, .75);
          const pct = parsePct(row.vacancy);
          if (pct !== null && pct >= 24) fill({ x: margin, y: ry + 8, w: 2.5, h: rowH - 16 }, accent, { shape: 'rectangle' });
          write(row.name, { x: cols[0][1], y: ry + 11, w: cols[0][2], h: rowH - 14 }, 14, ink, true);
          write(row.rent, { x: cols[1][1], y: ry + 11, w: cols[1][2], h: rowH - 14 }, 14, ink);
          write(row.vacancy, { x: cols[2][1], y: ry + 7, w: cols[2][2], h: 20 }, 14, accent, true);
          if (pct !== null) {
            const trackW = 74;
            fill({ x: cols[2][1], y: ry + 29, w: trackW, h: 3.5 }, line, { shape: 'rectangle' });
            fill({ x: cols[2][1], y: ry + 29, w: Math.max(8, Math.round(trackW * pct / maxVac)), h: 3.5 }, accent, { shape: 'rectangle' });
          }
          write(row.supply, { x: cols[3][1], y: ry + 11, w: cols[3][2], h: rowH - 14 }, 13.5, secondary);
          write(row.signal, { x: cols[4][1], y: ry + 11, w: cols[4][2], h: rowH - 14 }, 13.5, ink);
        });
        fill({ x: margin, y: 424, w: contentWidth, h: 42 }, highlightSoft, { shape: 'rectangle' });
        fill({ x: margin, y: 424, w: 2.5, h: 42 }, accent, { shape: 'rectangle' });
        brandIcon('market-trend', margin + 12, 435, 20, 'cobalt');
        write(takeawayTag, { x: margin + 40, y: 434, w: 72, h: 22 }, 14, accent, true);
        write(cleanTakeaway, { x: margin + 116, y: 434, w: contentWidth - 128, h: 24 }, 14, ink, true);
      }
      rule(margin, 478, contentWidth, line, .75);
      write(slide.sourceNote ?? slide.periodLabel ?? tr(`${COLLIERS_BRAND_ZH} · 市场概览与洞察`, `${COLLIERS_BRAND_EN} · Market Overview`), { x: margin, y: 488, w: contentWidth - 60, h: 24 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'project-highlights': {
      const hlIcons = colliersHighlightIconIds;
      const specs = slide.specs.slice(0, 4);
      const highlights = slide.highlights.slice(0, 4);
      const pillBox = (text: string, rightEdge: number, y: number, maxW = 148) => {
        const estW = Math.min(maxW, Math.max(76, Math.round(Array.from(text).reduce((s, ch) => s + (/[\u3000-\u9fff㎡]/.test(ch) ? 13 : 7.5), 0) + 18)));
        const px = rightEdge - estW;
        fill({ x: px, y, w: estW, h: 22 }, highlightSoft, { shape: 'rectangle' });
        write(text, { x: px + 4, y: y + 2, w: estW - 8, h: 18 }, 13, accent, true, 'center');
        return estW;
      };
      if (slide.variant === 'spec-cards' || !slide.image) {
        rule(margin, 32, 514, accent, 1.5);
        write(slide.title, { x: margin, y: 40, w: 514, h: 66 }, 22, ink, true, 'left', serifTitle);
        write(slide.positioning, { x: margin, y: 112, w: 514, h: 24 }, 14, accent, true);
        const photoW = 318;
        const photoX = width - margin - photoW;
        if (slide.image) photo(slide.image, { x: photoX, y: 32, w: photoW, h: 114 }, surface);
        else write(slide.projectName, { x: photoX + 22, y: 32, w: photoW - 22, h: 114 }, 21, accent, true);
        marks.push({ kind: 'line', x1: photoX, y1: 32, x2: photoX, y2: 146, color: accent, thickness: 2.5 });
        const gapX = 22;
        const gapY = 14;
        const colW = (contentWidth - gapX) / 2;
        const cardH = 108;
        highlights.forEach((hl, i) => {
          const cx = margin + (i % 2) * (colW + gapX);
          const cy = 162 + Math.floor(i / 2) * (cardH + gapY);
          const isLead = i === 0;
          fill({ x: cx, y: cy, w: colW, h: cardH }, isLead ? highlightSoft : surface, { shape: 'rectangle' });
          fill({ x: cx, y: cy, w: colW, h: isLead ? 2 : 1 }, isLead ? accent : line, { shape: 'rectangle' });
          fill({ x: cx + 14, y: cy + 14, w: 30, h: 30 }, isLead ? '#FFFFFF' : highlightSoft, { shape: 'rectangle' });
          brandIcon(hlIcons[i % hlIcons.length], cx + 20, cy + 20, 18, 'cobalt');
          const pillW = hl.metric ? pillBox(hl.metric, cx + colW - 14, cy + 16, 142) : 0;
          write(hl.heading, { x: cx + 52, y: cy + 16, w: colW - 68 - (pillW ? pillW + 8 : 0), h: 24 }, 15, ink, true);
          write(hl.body, { x: cx + 52, y: cy + 46, w: colW - 66, h: 54 }, 13.5, secondary);
        });
        fill({ x: margin, y: 404, w: contentWidth, h: 62 }, soft, { shape: 'rectangle' });
        fill({ x: margin, y: 404, w: 2.5, h: 62 }, accent, { shape: 'rectangle' });
        const specW = (contentWidth - 20) / specs.length;
        specs.forEach((sp, si) => {
          const sx = margin + 16 + si * specW;
          if (si) marks.push({ kind: 'line', x1: sx - 8, y1: 414, x2: sx - 8, y2: 456, color: line, thickness: .75 });
          write(sp.label, { x: sx, y: 413, w: specW - 14, h: 18 }, 13.5, si === 0 ? accent : secondary, si === 0);
          write(sp.value, { x: sx, y: 434, w: specW - 14, h: 24 }, 15.5, ink, true);
        });
        rule(margin, 478, contentWidth, line, .75);
        write(slide.sourceNote ?? `${slide.projectName} · ${tr('项目核心亮点', 'Project Highlights')}`, { x: margin, y: 488, w: contentWidth - 60, h: 24 }, 14, secondary);
        write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
        return { language, palette, chartColors: theme.chart, highlightSoft, marks };
      }
      const splitX = 382;
      photo(slide.image, { x: 0, y: 0, w: splitX, h: 316 }, surface);
      fill({ x: 0, y: 316, w: splitX, h: pitchCanvas.height - 316 }, soft, { shape: 'rectangle' });
      marks.push({ kind: 'line', x1: splitX, y1: 0, x2: splitX, y2: pitchCanvas.height, color: accent, thickness: 2 });
      fill({ x: 34, y: 332, w: 30, h: 2.5 }, accent, { shape: 'rectangle' });
      write(slide.projectName, { x: 34, y: 342, w: splitX - 56, h: 26 }, 15.5, ink, true);
      specs.forEach((sp, si) => {
        const sx = 34 + (si % 2) * 166;
        const sy = 378 + Math.floor(si / 2) * 74;
        rule(sx, sy, 154, line, .75);
        write(sp.label, { x: sx, y: sy + 7, w: 154, h: 18 }, 13.5, secondary);
        write(sp.value, { x: sx, y: sy + 27, w: 158, h: 42 }, 15, ink, true);
      });
      const rx = 414;
      const rw = width - margin - rx;
      write(slide.positioning, { x: rx, y: 30, w: rw, h: 22 }, 14, accent, true);
      write(slide.title, { x: rx, y: 54, w: rw, h: 66 }, 21, ink, true, 'left', serifTitle);
      rule(rx, 124, rw, line, .75);
      const step = Math.min(84, 336 / highlights.length);
      highlights.forEach((hl, i) => {
        const py = 134 + i * step;
        const isLead = i === 0;
        if (isLead) {
          fill({ x: rx, y: py, w: rw, h: step - 6 }, highlightSoft, { shape: 'rectangle' });
          fill({ x: rx, y: py, w: 2.5, h: step - 6 }, accent, { shape: 'rectangle' });
        } else if (i > 1) {
          rule(rx, py - 3, rw, line, .75);
        }
        const padX = isLead ? 12 : 0;
        fill({ x: rx + padX, y: py + 8, w: 28, h: 28 }, isLead ? '#FFFFFF' : highlightSoft, { shape: 'rectangle' });
        brandIcon(hlIcons[i % hlIcons.length], rx + padX + 5, py + 13, 18, 'cobalt');
        const pillW = hl.metric ? pillBox(hl.metric, rx + rw - (isLead ? 10 : 0), py + 8, 140) : 0;
        write(hl.heading, { x: rx + padX + 36, y: py + 8, w: rw - padX - 42 - (pillW ? pillW + 8 : 0), h: 24 }, 15, ink, true);
        write(hl.body, { x: rx + padX + 36, y: py + 34, w: rw - padX - (isLead ? 46 : 36), h: step - 40 }, 13.5, secondary);
      });
      rule(rx, 478, rw, line, .75);
      write(slide.sourceNote ?? tr(`${COLLIERS_BRAND_ZH} · 项目亮点专页`, `${COLLIERS_BRAND_EN} · Project Highlights`), { x: rx, y: 488, w: rw - 54, h: 24 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'team-roster': {
      rule(margin, 32, contentWidth, accent, 1.5);
      write(slide.title, { x: margin, y: 40, w: contentWidth, h: 62 }, 23, ink, true, 'left', serifTitle);
      const members = slide.members.slice(0, 4);
      const monogram = (name: string) => Array.from(name.trim())[0] ?? 'C';
      const rolePill = (text: string, x: number, y: number, w: number, bg = highlightSoft, wrap = false) => {
        fill({ x, y, w, h: wrap ? 38 : 23 }, bg, { shape: 'rectangle' });
        write(text, { x: x + 8, y: y + 3, w: w - 16, h: wrap ? 34 : 18 }, 13, accent, true);
      };
      if (nonOffice) {
        const split = slide.variant === 'governance-split' && members.length > 1;
        const columns = bilingual ? Math.min(2, members.length) : pitchRosterColumns(members.map(member => member.experience));
        const gap = 24;
        const w = (contentWidth - gap * (columns - 1)) / columns;
        const rows = Math.ceil(members.length / columns);
        const step = rows > 1 ? 155 : 237;
        const top = rows > 1 || split ? 131 : 186;
        members.forEach((member, i) => {
          const side = split && i > 0;
          const x = split ? margin + (side ? 372 : 0) : margin + i % columns * (w + gap);
          const y = split ? top + (side ? (i - 1) * 112 : 0) : top + Math.floor(i / columns) * step;
          const span = split ? side ? contentWidth - 372 : 327 : w;
          const h = split && side ? 104 : step - 8;
          rule(x, y, span, member.lead ? accent : line);
          const badge = [member.title, member.roleTag].filter(visiblePitchCopy).join(' · ');
          if (badge) write(badge, { x, y: y + 10, w: span, h: 27 }, type.body, accent, true, 'left', false, true, 11);
          const offset = badge ? 40 : 12;
          note({ heading: member.name, body: [member.experience, ...member.credentials].filter(visiblePitchCopy).join(bilingual ? ' · ' : '\n') },
            { x, y: y + offset, w: span, h: h - offset }, false, true, 11);
        });
        const support = [slide.governanceNote, slide.supportNote].filter(visiblePitchCopy).join(' · ');
        if (support) write(support, { x: margin, y: 465, w: contentWidth, h: 28 }, type.body, secondary, false, 'left', false, true, 11);
      } else if (slide.variant === 'governance-split') {
        const lead = members.find(m => m.lead) ?? members[0];
        const others = members.filter(m => m !== lead);
        const leftW = 300;
        fill({ x: margin, y: 112, w: leftW, h: 352 }, highlightSoft, { shape: 'rectangle' });
        fill({ x: margin, y: 112, w: leftW, h: 2.5 }, accent, { shape: 'rectangle' });
        fill({ x: margin + 16, y: 128, w: 40, h: 40 }, accent, { shape: 'circle' });
        write(monogram(lead.name), { x: margin + 16, y: 137, w: 40, h: 24 }, 16, darkInk, true, 'center');
        write(lead.name, { x: margin + 64, y: 126, w: leftW - 80, h: 22 }, 16, ink, true);
        write(lead.title, { x: margin + 64, y: 149, w: leftW - 80, h: 34 }, 13, secondary);
        rolePill(lead.roleTag, margin + 16, 188, leftW - 32, '#FFFFFF');
        write(lead.experience, { x: margin + 16, y: 220, w: leftW - 32, h: 54 }, 13.5, ink, false, 'left', false, true);
        lead.credentials.slice(0, 2).forEach((cred, ci) => {
          fill({ x: margin + 16, y: 283 + ci * 34, w: 4, h: 4 }, accent, { shape: 'circle' });
          write(cred, { x: margin + 26, y: 278 + ci * 34, w: leftW - 42, h: 34 }, 13, secondary);
        });
        fill({ x: margin + 14, y: 348, w: leftW - 28, h: 102 }, '#FFFFFF', { shape: 'rectangle' });
        fill({ x: margin + 14, y: 348, w: 2.5, h: 102 }, accent, { shape: 'rectangle' });
        brandIcon('team-people', margin + 24, 359, 18, 'cobalt');
        write(tr('单一接口治理机制', 'SPOC Governance'), { x: margin + 48, y: 359, w: leftW - 70, h: 20 }, 13.5, accent, true);
        write(slide.governanceNote ?? tr('资深董事担任单一总对接人，直接统筹各专业条线与决策汇报', 'Single senior point of contact orchestrating all specialist streams'), { x: margin + 24, y: 384, w: leftW - 46, h: 62 }, 13, secondary);

        const rx = margin + 322;
        const rw = contentWidth - 322;
        const rStep = Math.min(108, 309 / Math.max(others.length, 1));
        others.forEach((m, oi) => {
          const ry = 112 + oi * rStep;
          if (oi % 2 === 1) fill({ x: rx, y: ry, w: rw, h: rStep }, soft, { shape: 'rectangle' });
          rule(rx, ry, rw, oi === 0 ? ink : line, oi === 0 ? 1 : .75);
          fill({ x: rx + 6, y: ry + 16, w: 36, h: 36 }, darkSurface, { shape: 'circle' });
          write(monogram(m.name), { x: rx + 6, y: ry + 24, w: 36, h: 22 }, 15, darkInk, true, 'center');
          write(m.name, { x: rx + 52, y: ry + 13, w: 170, h: 22 }, 15.5, ink, true);
          const tagW = Math.min(180, Math.max(118, Math.round(Array.from(m.roleTag).reduce((s, ch) => s + (/[\u3000-\u9fff]/.test(ch) ? 13 : 7.5), 0) + 20)));
          fill({ x: rx + rw - tagW, y: ry + 12, w: tagW, h: 22 }, highlightSoft, { shape: 'rectangle' });
          write(m.roleTag, { x: rx + rw - tagW + 4, y: ry + 14, w: tagW - 8, h: 18 }, 13, accent, true, 'center');
          write([m.title, m.experience].filter(visiblePitchCopy).join(' · '), { x: rx + 52, y: ry + 38, w: rw - 56, h: rStep - 70 }, 13, ink, false, 'left', false, true);
          write(m.credentials.join('；'), { x: rx + 52, y: ry + rStep - 33, w: rw - 56, h: 31 }, 13, secondary, false, 'left', false, true);
        });
        if (slide.supportNote) {
          fill({ x: rx, y: 424, w: rw, h: 40 }, soft, { shape: 'rectangle' });
          fill({ x: rx, y: 424, w: 2.5, h: 40 }, accent, { shape: 'rectangle' });
          brandIcon('global-network', rx + 10, 434, 18, 'cobalt');
          write(slide.supportNote, { x: rx + 34, y: 428, w: rw - 42, h: 34 }, 13, ink);
        }
      } else {
        const gap = 16;
        const colW = (contentWidth - (members.length - 1) * gap) / members.length;
        members.forEach((m, i) => {
          const cx = margin + i * (colW + gap);
          const isLead = Boolean(m.lead);
          if (!document) fill({ x: cx, y: 112, w: colW, h: 300 }, isLead ? highlightSoft : surface, { shape: 'rectangle' });
          fill({ x: cx, y: 112, w: colW, h: isLead ? 2.5 : 1 }, isLead ? accent : line, { shape: 'rectangle' });
          const pad = 12;
          const innerW = colW - pad * 2;
          fill({ x: cx + pad, y: 126, w: 36, h: 36 }, isLead ? accent : darkSurface, { shape: 'circle' });
          write(monogram(m.name), { x: cx + pad, y: 134, w: 36, h: 22 }, 15, darkInk, true, 'center');
          write(m.name, { x: cx + pad + 44, y: 124, w: innerW - 44, h: 22 }, 15.5, ink, true);
          write(m.title, { x: cx + pad + 44, y: 147, w: innerW - 44, h: 36 }, 13, secondary);
          rolePill(m.roleTag, cx + pad, 188, innerW, isLead ? '#FFFFFF' : highlightSoft, bilingual);
          const roleOffset = bilingual ? 15 : 0;
          write(m.experience, { x: cx + pad, y: 220 + roleOffset, w: innerW, h: 66 }, 13.5, ink, false, 'left', false, true);
          rule(cx + pad, 291 + roleOffset, innerW, line, .75);
          m.credentials.slice(0, 2).forEach((cred, ci) => {
            const by = 301 + roleOffset + ci * 60;
            fill({ x: cx + pad, y: by + 6, w: 4, h: 4 }, accent, { shape: 'circle' });
            write(cred, { x: cx + pad + 10, y: by, w: innerW - 10, h: 58 }, 13, secondary);
          });
        });
        if (slide.supportNote) {
          fill({ x: margin, y: 424, w: contentWidth, h: 40 }, soft, { shape: 'rectangle' });
          fill({ x: margin, y: 424, w: 2.5, h: 40 }, accent, { shape: 'rectangle' });
          brandIcon('global-network', margin + 12, 434, 20, 'cobalt');
          write(slide.supportNote, { x: margin + 40, y: 433, w: contentWidth - 52, h: 24 }, 14, ink);
        }
      }
      rule(margin, 478, contentWidth, line, .75);
      write(slide.sourceNote ?? tr(`${COLLIERS_BRAND_ZH} · 专属服务团队`, `${COLLIERS_BRAND_EN} · Dedicated Advisory Team`), { x: margin, y: 488, w: contentWidth - 60, h: 24 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
    case 'value-proposition': {
      rule(margin, 32, contentWidth, accent, 1.5);
      write(slide.title, { x: margin, y: 40, w: contentWidth, h: 62 }, 23, ink, true, 'left', serifTitle);
      const commitTag = tr('高力承诺', 'Colliers Promise');
      const cleanCommit = slide.commitment.replace(/^(?:高力承诺[：:]\s*|Colliers Commitment[：:]\s*)/i, '');
      if (slide.variant === 'colliers-difference') {
        fill({ x: margin, y: 108, w: contentWidth, h: 46 }, soft, { shape: 'rectangle' });
        fill({ x: margin, y: 108, w: 2.5, h: 46 }, accent, { shape: 'rectangle' });
        write(slide.clientContext, { x: margin + 16, y: 120, w: contentWidth - 196, h: 26 }, 14, ink, true);
        write(COLLIERS_TAGLINE, { x: width - margin - 174, y: 120, w: 162, h: 24 }, 14, accent, true, 'right');
        const diffIcons = colliersDiffIconIds;
        const pillars = slide.pillars.slice(0, 3);
        const gap = 20;
        const colW = (contentWidth - (pillars.length - 1) * gap) / pillars.length;
        pillars.forEach((p, i) => {
          const cx = margin + i * (colW + gap);
          const isLead = i === 0;
          fill({ x: cx, y: 170, w: colW, h: 242 }, isLead ? highlightSoft : soft, { shape: 'rectangle' });
          fill({ x: cx, y: 170, w: colW, h: isLead ? 2.5 : 1.5 }, isLead ? accent : ink, { shape: 'rectangle' });
          const pad = 18;
          const innerW = colW - pad * 2;
          fill({ x: cx + pad, y: 186, w: 36, h: 36 }, isLead ? '#FFFFFF' : highlightSoft, { shape: 'rectangle' });
          brandIcon(diffIcons[i % diffIcons.length], cx + pad + 7, 193, 22, 'cobalt');
          write(String(i + 1).padStart(2, '0'), { x: cx + colW - pad - 44, y: 192, w: 44, h: 28 }, 20, isLead ? accent : secondary, true, 'right');
          write(p.stat, { x: cx + pad, y: 236, w: innerW, h: 38 }, 26, accent, true);
          write(p.heading, { x: cx + pad, y: 278, w: innerW, h: 26 }, 15.5, ink, true);
          rule(cx + pad, 308, innerW, line, .75);
          write(p.body, { x: cx + pad, y: 318, w: innerW, h: 86 }, 13.5, secondary);
        });
      } else {
        write(slide.clientContext, { x: margin, y: 102, w: contentWidth, h: 24 }, 13.5, secondary);
        const leftW = 386;
        const rightX = margin + 420;
        const rightW = contentWidth - 420;
        write(tr('客户核心诉求与现实约束', 'Client priorities & constraints'), { x: margin, y: 134, w: leftW, h: 22 }, 14, ink, true);
        fill({ x: rightX, y: 130, w: rightW, h: 30 }, highlightSoft, { shape: 'rectangle' });
        write(tr('高力定制破局动作与交付标准', 'Colliers tailored response & deliverables'), { x: rightX + 14, y: 136, w: rightW - 24, h: 22 }, 14, accent, true);
        rule(margin, 160, leftW, ink, 1);
        rule(rightX, 160, rightW, accent, 1.5);
        const demands = slide.demands.slice(0, 4);
        const step = Math.min(62, 248 / demands.length);
        demands.forEach((d, i) => {
          const ry = 166 + i * step;
          if (i) rule(margin, ry, leftW, line, .75);
          write(String(i + 1).padStart(2, '0'), { x: margin, y: ry + 10, w: 28, h: 24 }, 16, accent, true);
          write(d.need, { x: margin + 32, y: ry + 10, w: leftW - 36, h: step - 14 }, 13.5, ink);
          const arrowY = ry + 12;
          fill({ x: margin + 393, y: arrowY, w: 20, h: 20 }, highlightSoft, { shape: 'circle' });
          write('→', { x: margin + 393, y: arrowY + 1, w: 20, h: 18 }, 13, accent, true, 'center');
          fill({ x: rightX, y: ry + 5, w: rightW, h: step - 10 }, highlightSoft, { shape: 'rectangle' });
          fill({ x: rightX, y: ry + 5, w: 2.5, h: step - 10 }, accent, { shape: 'rectangle' });
          write(d.response, { x: rightX + 14, y: ry + 10, w: rightW - 24, h: step - 14 }, 13.5, ink, true);
        });
      }
      fill({ x: margin, y: 424, w: contentWidth, h: 42 }, highlightSoft, { shape: 'rectangle' });
      fill({ x: margin, y: 424, w: 2.5, h: 42 }, accent, { shape: 'rectangle' });
      brandIcon('handshake', margin + 12, 435, 20, 'cobalt');
      write(commitTag, { x: margin + 40, y: 434, w: 72, h: 22 }, 14, accent, true);
      write(cleanCommit, { x: margin + 116, y: 434, w: contentWidth - 128, h: 24 }, 14, ink, true);
      rule(margin, 478, contentWidth, line, .75);
      write(slide.sourceNote ?? tr(`${COLLIERS_BRAND_ZH} · 项目理解与高力优势`, `${COLLIERS_BRAND_EN} · Project Understanding & Colliers Advantage`), { x: margin, y: 488, w: contentWidth - 60, h: 24 }, 14, secondary);
      write(String(pageIndex + 1).padStart(2, '0'), { x: width - margin - 44, y: 488, w: 44, h: 24 }, 14, secondary, false, 'right');
      return { language, palette, chartColors: theme.chart, highlightSoft, marks };
    }
  }

  if (isBidKind(slide.kind) || ['cost-waterfall', 'positioning-matrix', 'location-schematic', 'stacking-plan', 'credentials-team'].includes(slide.kind)) {
    if (slide.sourceNote) write(slide.sourceNote, { x: margin, y: 506, w: 805, h: 24 }, 14, secondary);
    write(String(pageIndex + 1).padStart(2, '0'), { x: 876, y: 506, w: 36, h: 24 }, 14, secondary, false, 'right');
    return { language, palette, chartColors: theme.chart, highlightSoft, marks };
  }

  const footerColor = fullBleed ? darkMuted : secondary;
  if (source) {
    write(source, { x: margin, y: sourceTop, w: contentWidth, h: multilineSource ? 36 : 26 },
      type.caption, footerColor, false, 'left', false, true, 12);
  }
  rule(margin, 478, contentWidth, fullBleed ? darkMuted : line);
  write(document ? tr(COLLIERS_BRAND_ZH, COLLIERS_BRAND_EN) : deck.title, { x: margin, y: 484, w: 740, h: 18 }, type.footer, footerColor);
  write(String(pageIndex + 1).padStart(2, '0'), { x: 872, y: 484, w: 40, h: 18 }, type.footer, footerColor, false, 'right');
  return { language, palette, chartColors: theme.chart, highlightSoft, marks, ...(diagram && { diagram }) };
}

export function pitchChartScale(chart: PitchChart) {
  chart = normalizePitchChart(chart);
  const safe = (value: number) => Number.isFinite(value) ? value : 0;
  const values = chart.stacked || chart.type === 'stacked-bar'
    ? chart.categories.flatMap((_, i) => [
      chart.series.reduce((sum, { values }) => sum + Math.max(0, safe(values[i])), 0),
      chart.series.reduce((sum, { values }) => sum + Math.min(0, safe(values[i])), 0),
    ])
    : chart.series.flatMap(({ values }) => values.map(safe));
  if (!values.length || values.every(value => value === 0)) return { min: 0, max: 1, unit: .2 };
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const pad = (maximum - minimum || Math.abs(maximum) || 1) * .12;
  const lower = chart.type !== 'line' ? Math.min(0, minimum) : minimum - pad;
  const upper = chart.type !== 'line' ? Math.max(0, maximum) : maximum + pad;
  const interval = (upper - lower || 1) / 5;
  const order = 10 ** Math.floor(Math.log10(interval));
  const unit = ([1, 2, 2.5, 5, 10].find(factor => factor * order >= interval) ?? 10) * order;
  return { min: Math.floor(lower / unit) * unit, max: upper || lower ? Math.ceil(upper / unit) * unit : 1, unit };
}
