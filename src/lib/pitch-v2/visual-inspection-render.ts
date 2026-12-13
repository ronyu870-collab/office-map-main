import 'server-only';
import sharp from 'sharp';
import { loadMediaCatalog, mediaSnapshot } from '@/src/lib/media-library/catalog';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { COLLIERS_LOGO_PATH } from '@/src/lib/presentation/colliers-brand';
import { isAdvancedChart, layoutChartGraphic, pitchChartPointColor } from './commercial-graphics';
import { themeCoverPhoto } from './theme-covers';
import { pitchThemeIds } from './types';
import { pitchPhotos } from './media-catalog';
import { isPinnedPitchSourcePage } from './source-replay';
import { estimatePitchTextWidth, fitCompletePitchText, pitchTextLeading, wrapPitchTextRuns } from './text-layout';
import { layoutPitchPage, pitchAtelierShade, pitchCanvas, pitchChartScale, pitchHeroShade, pitchTypography, type PitchBox,
  type PitchMark, type PitchPage } from './themes';
import type { PitchChart, PitchDeck, PitchSlide } from './types';

const tileWidth = 768;
const tileHeight = 432;
const tileGap = 16;
const tileCaption = 28;
const { width, height } = pitchCanvas;

const denseKinds = [
  'comparison', 'process-flow', 'funnel-stages', 'matrix-2x2', 'layered-architecture', 'pros-cons-split',
] as const;
const densityKinds = new Set<PitchSlide['kind']>(denseKinds);
const inspectionKinds = [
  'cover', 'executive-summary', 'chart-insight', 'key-points', 'freeform', 'timeline',
  'decision-matrix', 'cost-waterfall', 'positioning-matrix', ...denseKinds,
] as const satisfies readonly PitchSlide['kind'][];
const eligibleKinds = new Set<PitchSlide['kind']>(inspectionKinds);
const trustedImages = new Set([COLLIERS_LOGO_PATH, ...pitchThemeIds.map(id => themeCoverPhoto(id).src), ...Object.values(pitchPhotos).map(({ src }) => src)]);
const trustedPublicPhotos = new Set(mediaSnapshot.map(({ publicUrl }) => publicUrl));

type Sample = { slide: PitchSlide; index: number };
type InspectionSlide = Extract<PitchSlide, { kind: typeof inspectionKinds[number] }>;

function eligibleSlide(slide: PitchSlide): slide is InspectionSlide {
  return eligibleKinds.has(slide.kind) && !slide.locked && !slide.sourcePageIds?.length && !isPinnedPitchSourcePage(slide);
}

export function selectPitchVisualInspectionSlides(deck: PitchDeck): Sample[] {
  if (deck.modelWithheld || deck.privateBrief) return [];
  const eligible = deck.slides.flatMap((slide, index) => eligibleSlide(slide) ? [{ slide, index }] : []);
  const density = ({ slide }: Sample) => slide.kind === 'comparison' ? slide.columns.length * slide.options.length
    : 'diagram' in slide ? slide.diagram.nodes.length : 0;
  const representatives = [eligible.find(({ slide }) => slide.kind === 'cover'),
    eligible.find(({ slide }) => slide.kind === 'executive-summary'),
    eligible.find(({ slide }) => slide.kind === 'chart-insight'),
    eligible.filter(({ slide }) => densityKinds.has(slide.kind)).sort((a, b) => density(b) - density(a))[0]];
  return [...new Set([...representatives.filter(sample => sample !== undefined), ...eligible])].slice(0, 4);
}

const n = (value: number) => Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
const color = (value: string) => /^#[a-f\d]{6}$/i.test(value) ? value : '#172033';
const bounds = ({ x, y, w, h }: PitchBox) => `x="${n(x)}" y="${n(y)}" width="${n(Math.max(0, w))}" height="${n(Math.max(0, h))}"`;
const rect = (box: PitchBox, fill: string, attributes = '') => `<rect ${bounds(box)} fill="${fill}" ${attributes}/>`;
const line = ({ x1, y1, x2, y2, color: stroke, thickness = .75, dashed }: Extract<PitchMark, { kind: 'line' }>) =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color(stroke)}" stroke-width="${n(thickness)}"${dashed ? ' stroke-dasharray="4 3"' : ''}/>`;

function textGeometry(mark: Extract<PitchMark, { kind: 'text' }>) {
  const { text, box, align, bold, color: fill, emphasisColor } = mark;
  if (box.w <= 0 || box.h <= 0) return '';
  const size = mark.complete ? fitCompletePitchText(text, box.w, box.h, mark.size, estimatePitchTextWidth,
    mark.balanced, mark.minSize ?? mark.size).size : mark.size;
  const measure = (text: string) => estimatePitchTextWidth(text, size);
  const lines = wrapPitchTextRuns(text, box.w, measure, mark.balanced);
  const weight = size * (bold ? .56 : .40);
  return lines.slice(0, Math.ceil(height / (size * pitchTextLeading))).map((runs, index) => {
    const length = runs.reduce((total, run) => total + measure(run.text), 0);
    let x = align === 'right' ? box.x + box.w - length : align === 'center' ? box.x + (box.w - length) / 2 : box.x;
    const y = box.y + size * .24 + index * size * pitchTextLeading;
    return runs.flatMap(run => (run.text.match(/\s+|\S+/gu) ?? []).map(word => {
      const span = measure(word);
      const bar = word.trim() ? rect({ x, y, w: Math.max(1, span - .6), h: weight },
        color(run.emphasis ? emphasisColor ?? fill : fill), 'rx="1"') : '';
      x += span;
      return bar;
    })).join('');
  }).join('');
}

function tableGeometry(mark: Extract<PitchMark, { kind: 'table' }>, { palette }: PitchPage) {
  const { box, columns, rows, rowHeight, showHeader, highlightRows } = mark;
  const grid = showHeader ? [columns.map(({ label }) => label), ...rows] : rows;
  const inset = showHeader ? 8 : 4;
  return grid.map((row, i) => {
    const y = box.y + i * rowHeight;
    const header = showHeader && i === 0;
    const highlighted = highlightRows?.includes(i - Number(showHeader));
    let x = box.x;
    const cells = columns.map(({ width: w, numeric }, j) => {
      const text = textGeometry({ kind: 'text', text: row[j] ?? '', size: pitchTypography.table, color: highlighted && !j ? palette.accent : palette.ink,
        align: numeric ? 'right' : 'left', bold: Boolean(header || highlighted && !j),
        box: { x: x + inset, y: y + Math.max((rowHeight - pitchTypography.table) / 2, 0), w: w - inset * 2, h: rowHeight } });
      x += w;
      return text;
    });
    return cells.join('') + line({ kind: 'line', x1: box.x, y1: y + rowHeight, x2: box.x + box.w, y2: y + rowHeight,
      color: header ? palette.secondary : palette.line });
  }).join('');
}

const decimalQuantity = /(?:\p{Nd}+(?:[,，.．]\p{Nd}+|[ \u00a0\u202f]\p{Nd}{3}(?!\p{Nd}))*|[.．]\p{Nd}+)(?:[eEｅＥ][+−-]?\p{Nd}+)?/u.source;
const hanDigits = '[〇零一壹二贰貳两兩三叁參四肆五伍六陆陸七柒八捌九玖十拾百佰千仟万萬亿億兆]';
const hanQuantity = hanDigits + '+(?:[点點]' + hanDigits + '+)?';
const currency = /(?:\p{Sc}|(?:RMB|CNY|USD|EUR|HKD|GBP)\b)[ \t]*/u.source;
const sign = /[+−＋－负負-][ \t]*/u.source;
const quantityPrefix = '(?:' + sign + '(?:' + currency + ')?|' + currency + '(?:' + sign + ')?)?';
const quantity = quantityPrefix + '(?:' + decimalQuantity + '|' + hanQuantity
  + ')(?:[ \\t]*[万萬亿億](?=[ \\t]*元))?(?:[%％‰]|\\p{Sc})?';
const numericCopy = new RegExp('\\([ \\t]*' + quantity + '[ \\t]*\\)|（[ \\t]*' + quantity + '[ \\t]*）|' + quantity, 'giu');
const structuralKeys = new Set(['id', 'kind', 'variant', 'key', 'src', 'fallbackSrc']);
const maskQuantities = (text: string) => text.replace(numericCopy, '00');

function maskNumericCopy(value: unknown): unknown {
  if (typeof value === 'string') return maskQuantities(value);
  if (Array.isArray(value)) return value.map(maskNumericCopy);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, structuralKeys.has(key) ? item : maskNumericCopy(item)]));
}

const sampleFocus = (focus?: number) => focus === undefined ? undefined : 0;
type InspectionMetric = Extract<InspectionSlide, { kind: 'executive-summary' }>['metrics'][number];
const sampleMetric = (metric: InspectionMetric): InspectionMetric => ({
  ...metric, value: '00', delta: metric.delta === undefined ? undefined : '00',
});

function sampleChart(chart: PitchChart): PitchChart {
  const maskedAxes = Object.fromEntries((['xAxis', 'size', 'changes'] as const).flatMap((key, j) => chart[key]
    ? [[key, { ...chart[key], values: chart[key]!.values.map((_, i) => 12 + (i * 13 + j * 7) % 31) }]] : []));
  return { ...chart, ...maskedAxes, budget: chart.budget === undefined ? undefined : 72, focusIndex: sampleFocus(chart.focusIndex),
    series: chart.series.map(({ name, values }, j) => {
      const synthetic = values.map((_, i) => 12 + (i * 13 + j * 7) % 31);
      if (chart.type === 'waterfall') synthetic[synthetic.length - 1] = synthetic.slice(0, -1).reduce((sum, value) => sum + value, 0);
      return { name, values: synthetic };
    }) };
}

// Project before layout. Text silhouettes alone cannot hide data-driven dimensions,
// labels, highlights, or layout branches such as zero-only executive summaries.
function inspectionLayoutSlide(source: InspectionSlide): InspectionSlide {
  const slide = maskNumericCopy(source) as InspectionSlide;
  switch (slide.kind) {
    case 'executive-summary':
      return { ...slide, metrics: slide.metrics.map(sampleMetric), target: slide.target && { ...slide.target, value: '00' },
        bars: slide.bars?.map((bar, index) => ({ ...bar, primary: 45, secondary: 15, muted: index !== 0, totalLabel: '00' })) };
    case 'chart-insight':
      return { ...slide, metrics: slide.metrics?.map(sampleMetric), chart: sampleChart(slide.chart) };
    case 'comparison': {
      const highlighted = slide.options.some(option => option.recommended);
      const numericColumns = new Set(slide.columns.filter(column => column.numeric).map(column => column.key));
      return { ...slide, options: slide.options.map((option, index) => ({
        ...option, score: option.score === undefined ? undefined : 50, recommended: highlighted && index === 0,
        values: Object.fromEntries(Object.entries(option.values).map(([key, value]) => [key,
          typeof value === 'number' || numericColumns.has(key) ? '00' : maskQuantities(value)])),
      })) };
    }
    case 'decision-matrix': {
      const { matrix } = slide;
      if (!matrix) return slide;
      return { ...slide, matrix: {
        dimensions: matrix.dimensions.map(dimension => ({ ...dimension, weight: 100 / matrix.dimensions.length })),
        options: matrix.options.map(option => ({ ...option, scores: option.scores.map(() => 50) })),
      } };
    }
    case 'cost-waterfall':
      return { ...slide, start: { ...slide.start, value: 120 }, budget: slide.budget === undefined ? undefined : 110,
        adjustments: slide.adjustments.map((item, i) => ({ ...item, value: i % 2 ? 18 : -24 })) };
    case 'positioning-matrix':
      return { ...slide, preferred: 'upper-right', points: slide.points.map((point, i) => ({
        ...point, x: 23 + (i % 2) * 50, y: 23 + Math.floor(i / 2) * 27,
      })) };
    case 'funnel-stages':
      return { ...slide, diagram: { ...slide.diagram, focusIndex: sampleFocus(slide.diagram.focusIndex),
        measure: slide.diagram.measure && { ...slide.diagram.measure, values: slide.diagram.nodes.map((_, i) => 80 - i * 15) } } };
    case 'matrix-2x2':
      return { ...slide, diagram: { ...slide.diagram, focusIndex: sampleFocus(slide.diagram.focusIndex) } };
    case 'process-flow':
    case 'layered-architecture':
    case 'pros-cons-split':
      return { ...slide, diagram: { ...slide.diagram, focusIndex: sampleFocus(slide.diagram.focusIndex) } };
    default:
      return slide;
  }
}

function basicChartGeometry(chart: PitchChart, box: PitchBox, page: PitchPage) {
  const { min, max, unit } = pitchChartScale(chart);
  const plot = { x: box.x + 48, y: box.y + 9, w: box.w - 57, h: box.h - 73 };
  const step = plot.w / chart.categories.length;
  const center = (i: number) => plot.x + step * (i + .5);
  const at = (v: number) => plot.y + plot.h * (max - v) / (max - min);
  const { palette } = page;
  const out: PitchMark[] = [];
  const addLine = (x1: number, y1: number, x2: number, y2: number, color: string, thickness?: number) =>
    out.push({ kind: 'line', x1, y1, x2, y2, color, thickness });
  const addLabel = (text: string, x: number, y: number, w: number, align: 'center' | 'right' = 'center') =>
    out.push({ kind: 'text', text, box: { x, y, w, h: 32 }, size: pitchTypography.caption, color: palette.secondary, bold: false, align });
  for (let i = 0; i <= Math.round((max - min) / unit); i++) {
    const v = min + i * unit;
    const y = at(v);
    addLine(plot.x, y, plot.x + plot.w, y, palette.line);
    addLabel(String(v), box.x, y - 9, 40, 'right');
  }
  chart.categories.forEach((category, i) => addLabel(category, plot.x + i * step + 2, plot.y + plot.h + 9, step - 4));
  const groupWidth = step * .64;
  const barWidth = chart.stacked ? groupWidth : groupWidth / chart.series.length;
  chart.categories.forEach((_, i) => {
    let total = 0;
    chart.series.forEach(({ values }, j) => {
      const color = pitchChartPointColor(chart, page, i, j);
      if (chart.type === 'line') {
        if (i) addLine(center(i - 1), at(values[i - 1]), center(i), at(values[i]), color, 2.1);
        out.push({ kind: 'surface', shape: 'circle', color, box: { x: center(i) - 2.8, y: at(values[i]) - 2.8, w: 5.6, h: 5.6 } });
        return;
      }
      const y = at(total + values[i]);
      out.push({ kind: 'surface', shape: 'rectangle', color, box: { x: center(i) - groupWidth / 2 + (chart.stacked ? 0 : barWidth * j),
        y, w: barWidth, h: at(total) - y } });
      if (chart.stacked) total += values[i];
    });
  });
  const legendStep = box.w / chart.series.length;
  chart.series.forEach(({ name }, i) => addLabel(name, box.x + legendStep * i, box.y + box.h - 23, legendStep));
  return out;
}

function maskedImage(mark: Extract<PitchMark, { kind: 'image' }>, page: PitchPage, index: number) {
  const { box, shade, shadeDirection, shadeStops } = mark;
  const background = rect(box, color(mark.background ?? page.palette.soft));
  if (!shade) return background;
  const horizontal = shadeDirection === 'horizontal';
  const stops = shadeStops ?? (horizontal ? pitchAtelierShade : pitchHeroShade);
  return background + `<defs><linearGradient id="shade-${index}" x2="${horizontal ? 1 : 0}" y2="${horizontal ? 0 : 1}">${stops.map(([offset, opacity]) =>
    `<stop offset="${n(offset)}%" stop-color="${color(shade)}" stop-opacity="${n(opacity)}"/>`).join('')}</linearGradient></defs>`
    + rect(box, `url(#shade-${index})`);
}

function graphicGeometry(mark: Exclude<PitchMark, { kind: 'image' }>, page: PitchPage): string {
  switch (mark.kind) {
    case 'text': return textGeometry(mark);
    case 'line': return line(mark);
    case 'surface': {
      const fill = color(mark.color);
      const opacity = `opacity="${n(mark.opacity ?? 1)}"`;
      const { x, y, w, h } = mark.box;
      return mark.shape === 'circle' ? `<ellipse cx="${n(x + w / 2)}" cy="${n(y + h / 2)}" rx="${n(w / 2)}" ry="${n(h / 2)}" fill="${fill}" ${opacity}/>`
        : rect(mark.box, fill, `${opacity} rx="${mark.shape === 'rectangle' ? 0 : n(Math.min(7, w / 2, h / 2))}"`);
    }
    case 'polygon': return `<polygon points="${mark.points.map(({ x, y }) => `${n(x)},${n(y)}`).join(' ')}" fill="${color(mark.color)}"/>`;
    case 'table': return tableGeometry(mark, page);
    case 'chart': {
      const chart = mark.chart;
      const geometry = isAdvancedChart(chart) ? layoutChartGraphic(chart, mark.box, page, mark.showLegend) : basicChartGeometry(chart, mark.box, page);
      return geometry.filter(mark => mark.kind !== 'image').map(mark => graphicGeometry(mark, page)).join('');
    }
  }
}

export async function renderPitchVisualInspectionSvg(deck: PitchDeck, { slide, index }: Sample, remoteDeadline = Date.now() + 5_000) {
  if (deck.modelWithheld || deck.privateBrief || !eligibleSlide(slide)) throw new Error('PITCH_VISUAL_INSPECT_WITHHELD');
  const projected = inspectionLayoutSlide(slide);
  const { language, scenario, themeId, clientLogo, generation } = deck;
  const pageSource = generation?.pageSources?.[slide.id];
  const page = layoutPitchPage({ language, scenario, themeId, clientLogo, title: maskQuantities(deck.title), slides: [projected],
    generation: pageSource ? { engineMode: pageSource, pageSources: { [slide.id]: pageSource } } : undefined,
  }, projected, index);
  let maskedPhoto = false;
  const geometries = await Promise.all(page.marks.map(async (mark, index) => {
    if (mark.kind !== 'image') return graphicGeometry(mark, page);
    const { src } = mark.media;
    const publicPhoto = !mark.logo && isMediaImageUrl(src) && (trustedPublicPhotos.has(src)
      || (await loadMediaCatalog()).some(asset => asset.publicUrl === src));
    if (trustedImages.has(src) || publicPhoto) {
      const { preparePitchImageMark } = await import('./export-pptx');
      const image = await preparePitchImageMark({ ...mark, media: { ...mark.media, fallbackSrc: undefined } }, page, remoteDeadline);
      if (image) return `<image ${bounds(image.box)} href="data:image/${mark.logo ? 'png' : 'jpeg'};base64,${image.data.toString('base64')}"/>`;
    }
    if (!mark.logo) maskedPhoto = true;
    return maskedImage(mark, page, index);
  }));
  return { maskedPhoto, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + rect({ x: 0, y: 0, w: width, h: height }, color(page.palette.canvas)) + geometries.join('') + '</svg>' };
}

export async function buildPitchVisualInspectionMosaic(deck: PitchDeck, samples: readonly Sample[]) {
  const remoteDeadline = Date.now() + 5_000;
  const tiles = await Promise.all(samples.slice(0, 4).map(async (sample, index) => {
    const { svg, maskedPhoto } = await renderPitchVisualInspectionSvg(deck, sample, remoteDeadline);
    const photo = await sharp(Buffer.from(svg)).resize(tileWidth, tileHeight).png().toBuffer();
    const caption = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tileWidth}" height="${tileCaption}">`
      + `<text x="4" y="20" fill="#172033" font-family="sans-serif" font-size="17" font-weight="bold">${index + 1}</text></svg>`);
    const left = tileGap + (index % 2) * (tileWidth + tileGap);
    const top = tileGap + Math.floor(index / 2) * (tileHeight + tileGap + tileCaption);
    return { maskedPhoto, layers: [{ input: caption, left, top }, { input: photo, left, top: top + tileCaption }] };
  }));
  const image = await sharp({ create: { width: 2 * tileWidth + 3 * tileGap, height: 2 * (tileHeight + tileCaption) + 3 * tileGap,
    channels: 3, background: '#E5E9EF' } }).composite(tiles.flatMap(({ layers }) => layers)).png().toBuffer();
  return { image, maskedPhotos: new Set(tiles.flatMap(({ maskedPhoto }, index) => maskedPhoto ? [index + 1] : [])) };
}
