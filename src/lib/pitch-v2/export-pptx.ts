import { estimatePitchTextWidth, fitCompletePitchText, keepPitchAmountsTogether, wrapPitchParagraph, wrapPitchTextRuns } from './text-layout';
import { pitchCoverWindow, pitchPhotoFocus } from './photo-framing';
import { encodePitchRuns, pitchTextRuns, plainPitchText, slicePitchRuns } from './emphasis';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import sharp from 'sharp';
import type PptxGenJS from 'pptxgenjs';
import { createOfficePresentation } from '@/src/lib/intelligence/query/officePresentation';
import { layoutChartGraphic, pitchBarSeriesColor, pitchChartPointColor, stackedLegendColors, supportsPitchChartFocus, waterfallBudgetLabel, waterfallBudgetName, waterfallScale } from './commercial-graphics';
import { layoutPitchPage, pitchAtelierShade, pitchCanvas, pitchChartScale, pitchHeroBrand, pitchHeroShade, pitchTypography, type PitchBox, type PitchMark, type PitchPage } from './themes';
import type { PitchDeck, PitchMedia } from './types';
import { pitchCopy } from './locale';
import { cleanPitchXmlText, preparePitchExportDeck } from './export-content';
import { readBoundedBody } from '@/src/lib/media-library/bounded-body';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { localPitchImagePath, maxPitchImageBytes, pitchDataImage, pitchMediaFallback, UnsafePitchImagePath } from './image-source';

const hex = (color: string) => color.slice(1);
const inches = (points: number) => points / 72;
const toInches = ({ x, y, w, h }: PitchBox) => ({ x: inches(x), y: inches(y), w: inches(w), h: inches(h) });
const { zh, latin } = pitchTypography.fonts;
const eastAsian = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;
const fontFor = (text: string, serif = false) => eastAsian.test(text)
  ? (serif ? pitchTypography.fonts.serifZh : zh) : (serif ? pitchTypography.fonts.serifLatin : latin);

function textRuns(text: string, serif?: boolean, accent?: string): PptxGenJS.TextProps[] {
  const runs = pitchTextRuns(keepPitchAmountsTogether(text.replace(/\r\n?/g, '\n')));
  const lines = runs.map(run => run.text).join('').split('\n');
  let offset = 0;
  return lines.flatMap((line, index) => {
    const segments = slicePitchRuns(runs, offset, offset + line.length);
    offset += line.length + 1;
    const parts = segments.flatMap(({ text, emphasis }) =>
      (text.match(/[\p{Script=Han}\u3000-\u303f\uff00-\uffef]+|[^\p{Script=Han}\u3000-\u303f\uff00-\uffef]+/gu) ?? []).map(text => ({
        text, options: { fontFace: fontFor(text, serif), lang: eastAsian.test(text) ? 'zh-CN' : 'en-US',
          ...(emphasis && accent && { bold: true, color: hex(accent) }) },
      } as PptxGenJS.TextProps)));
    if (!parts.length) parts.push({ text: '', options: {} });
    parts[parts.length - 1].options!.breakLine = index < lines.length - 1;
    return parts;
  });
}

type RemotePitchImage = { buffer: Buffer; format: 'png' | 'jpeg' | 'webp' };
const remoteImages = new Map<string, RemotePitchImage & { expires: number }>();
const remoteImageTtlMs = 10 * 60 * 1000;
const maxCachedBytes = 32 * 1024 * 1024;
let cachedBytes = 0;

export function createPitchRemoteImageBudget() {
  return Date.now() + 14_000;
}

async function downloadPitchImage(src: string, timeout: number): Promise<RemotePitchImage> {
  const response = await fetch(src, {
    signal: AbortSignal.timeout(timeout), redirect: 'error', credentials: 'omit', cache: 'no-store',
  });
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const format = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpeg' : mime === 'image/webp' ? 'webp' : undefined;
  if (!response.ok || response.redirected || !format) {
    await response.body?.cancel();
    throw new Error('素材库图片不可用或格式不受支持');
  }
  const buffer = Buffer.from(await readBoundedBody(response, maxPitchImageBytes));
  const signature = format === 'webp' ? buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP'
    : format === 'jpeg' ? buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const decoder = sharp(buffer, { limitInputPixels: 32_000_000, failOn: 'warning' });
  if (!signature || (await decoder.metadata()).format !== format) {
    throw new Error('素材库图片内容与声明的格式不一致');
  }
  // Header inspection can accept truncated files. Decode all pixels before caching the input.
  await decoder.stats();
  return { buffer, format };
}

async function readRemotePitchImage(src: string, deadline?: number) {
  const cached = remoteImages.get(src);
  if (cached && Date.now() < cached.expires) {
    remoteImages.delete(src);
    remoteImages.set(src, cached);
    return cached;
  }
  if (cached) {
    remoteImages.delete(src);
    cachedBytes -= cached.buffer.length;
  }
  const remaining = deadline === undefined ? 8000 : Math.min(8000, deadline - Date.now());
  if (remaining <= 0) throw new Error('已达素材库图片读取时限');
  const image = await downloadPitchImage(src, remaining);

  const previous = remoteImages.get(src);
  if (previous) {
    remoteImages.delete(src);
    cachedBytes -= previous.buffer.length;
  }
  while (remoteImages.size >= 64 || cachedBytes + image.buffer.length > maxCachedBytes) {
    const oldest = remoteImages.keys().next().value!;
    cachedBytes -= remoteImages.get(oldest)!.buffer.length;
    remoteImages.delete(oldest);
  }
  remoteImages.set(src, { ...image, expires: Date.now() + remoteImageTtlMs });
  cachedBytes += image.buffer.length;
  return image;
}

export async function readPitchImage(src: string, deadline?: number) {
  if (/^data:/i.test(src)) {
    const match = pitchDataImage.exec(src);
    if (!match || match[2].length > Math.ceil(maxPitchImageBytes / 3) * 4 || match[2].length % 4) {
      throw new Error('图片须为有效的 PNG、JPEG 或 WebP data URL');
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.toString('base64') !== match[2] || buffer.length > maxPitchImageBytes) throw new Error('图片编码无效或过大');
    return { buffer, format: match[1].toLowerCase() };
  }

  if (isMediaImageUrl(src)) return readRemotePitchImage(src, deadline);
  const relative = localPitchImagePath(src);
  const root = await realpath(path.join(process.cwd(), 'public'));
  const file = await realpath(path.join(root, relative));
  const fromRoot = path.relative(root, file);
  if (!fromRoot || fromRoot === '..' || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
    throw new UnsafePitchImagePath();
  }
  const info = await stat(file);
  if (!info.isFile() || info.size > maxPitchImageBytes) throw new Error('图片文件无效或过大');
  return { buffer: await readFile(file) };
}

export function preparePitchImageMark(mark: Extract<PitchMark, { kind: 'image' }>, page: PitchPage, remoteDeadline?: number) {
  return preparePitchExportImage(mark.media, mark.box, mark.background ?? page.palette.canvas,
    mark.shade, mark.shadeDirection, mark.logo, mark.shadeStops, remoteDeadline).catch(error => {
    if (error instanceof UnsafePitchImagePath) throw error;
  });
}

async function outlineLogo(data: Buffer, width: number, height: number) {
  const original = await sharp(data).ensureAlpha().raw().toBuffer();
  const mask = Buffer.alloc(width * height);
  for (let i = 0; i < mask.length; i++) {
    const start = i * 4;
    const luminance = original[start] * .213 + original[start + 1] * .715 + original[start + 2] * .072;
    mask[i] = Math.round(original[start + 3] * Math.min(1, Math.max(0, (luminance - 150) / 70)));
  }
  // Sharp's erosion shrinks the black background, widening the bright parts of the alpha mask.
  const alpha = await sharp(mask, { raw: { width, height, channels: 1 } })
    .erode(1).toColourspace('b-w').raw().toBuffer();
  const ink = Buffer.from(pitchHeroBrand.ink.slice(1), 'hex');
  const rgba = Buffer.alloc(width * height * 4);
  alpha.forEach((opacity, index) => {
    ink.copy(rgba, index * 4);
    rgba[index * 4 + 3] = opacity;
  });
  return sharp(rgba, { raw: { width, height, channels: 4 } }).composite([{ input: data }]).png().toBuffer();
}

/** Prepare the same proportionate embedded photo for both Office and PDF. */
export async function preparePitchExportImage(
  media: PitchMedia,
  box: PitchBox,
  background: string,
  shade?: string,
  shadeDirection?: 'horizontal',
  logo?: Extract<PitchMark, { kind: 'image' }>['logo'],
  shadeStops?: readonly (readonly [number, number])[],
  remoteDeadline?: number,
) {
  const render = (src: string) => renderPitchExportImage(src, media, box, background, shade, shadeDirection, logo, shadeStops, remoteDeadline);
  try {
    return await render(media.src);
  } catch (error) {
    const fallback = pitchMediaFallback(media);
    if (!fallback) throw error;
    return render(fallback);
  }
}

async function renderPitchExportImage(
  src: string, media: PitchMedia, box: PitchBox, background: string, shade: string | undefined,
  shadeDirection: 'horizontal' | undefined, logo: Extract<PitchMark, { kind: 'image' }>['logo'],
  shadeStops: readonly (readonly [number, number])[] | undefined, remoteDeadline: number | undefined,
) {
  const { buffer, format } = await readPitchImage(src, remoteDeadline);
  const input = sharp(buffer, { limitInputPixels: 32_000_000, failOn: 'warning' });
  const metadata = await input.metadata();
  if (!['png', 'jpeg', 'webp'].includes(metadata.format ?? '') || (format && format !== metadata.format)) {
    throw new Error('图片内容必须为 PNG、JPEG 或 WebP');
  }
  const fit = media.fit ?? 'cover';
  const width = Math.round(box.w * 2);
  const height = Math.round(box.h * 2);
  const focus = pitchPhotoFocus(media);
  const frame = { width, height };
  let resized = input.autoOrient();
  if (fit === 'cover') {
    const window = pitchCoverWindow(metadata.autoOrient, frame, focus);
    if (window.width * window.height <= 16_000_000) {
      // Sharp applies the crop in the resized coordinate system after decoding this intermediate.
      const scaled = await resized.resize(window.width, window.height, { fit: 'fill' }).png().toBuffer();
      resized = sharp(scaled).extract(window.crop);
    } else {
      // Bound the intermediate for panoramic images by extracting their visible region first.
      const original = metadata.autoOrient;
      const scale = Math.max(width / original.width, height / original.height);
      const crop = { width: Math.max(1, Math.round(width / scale)), height: Math.max(1, Math.round(height / scale)) };
      const left = Math.round((original.width - crop.width) * focus.x / 100);
      const top = Math.round((original.height - crop.height) * focus.y / 100);
      resized = resized.extract({ ...crop, left, top }).resize({ ...frame, fit: 'fill' });
    }
  } else {
    resized = resized.resize({ ...frame, fit: 'inside' });
  }
  if (!logo) resized = resized.flatten({ background });
  if (shade && fit === 'cover') {
    const horizontal = shadeDirection === 'horizontal';
    const stops = (shadeStops ?? (horizontal ? pitchAtelierShade : pitchHeroShade)).map(([offset, opacity]) => `<stop offset="${offset}%" stop-color="${shade}" stop-opacity="${opacity}"/>`).join('');
    const gradient = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="shade" x2="${horizontal ? 1 : 0}" y2="${horizontal ? 0 : 1}">${stops}</linearGradient></defs><rect width="100%" height="100%" fill="url(#shade)"/></svg>`);
    const photo = await resized.png().toBuffer();
    const data = await sharp(photo).composite([{ input: gradient }]).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
    return { data, box };
  }
  const encoded = logo ? resized.png() : resized.jpeg({ quality: 88, mozjpeg: true });
  const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
  if (fit === 'cover') return { data, box };
  const scale = Math.min(box.w / info.width, box.h / info.height);
  const w = info.width * scale;
  const h = info.height * scale;
  return {
    data: logo === 'outlined' && metadata.hasAlpha ? await outlineLogo(data, info.width, info.height) : data,
    box: { x: box.x + (box.w - w) * focus.x / 100, y: box.y + (box.h - h) * focus.y / 100, w, h },
  };

}

function addTable(slide: PptxGenJS.Slide, mark: Extract<PitchMark, { kind: 'table' }>, { palette }: PitchPage) {
  const { box, columns, rows, rowHeight, showHeader, highlightRows } = mark;
  const header = columns.map(({ label }) => label);
  const noBorder: PptxGenJS.BorderProps = { type: 'none' };
  const ruled = (color: string): [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps] =>
    [noBorder, noBorder, { type: 'solid', color: hex(color), pt: .75 }, noBorder];
  const grid = (showHeader ? [header, ...rows] : rows).map((row, i) => {
    const isHeader = showHeader && !i;
    const highlighted = highlightRows?.includes(i - Number(showHeader));
    return row.map((cell, j) => ({
      text: textRuns(cell, false, palette.accent),
      options: {
        align: columns[j].numeric ? 'right' as const : 'left' as const,
        bold: isHeader || (highlighted && !j),
        color: hex(highlighted && !j ? palette.accent : palette.ink),
        fill: { color: hex(palette.canvas) },
        ...(isHeader && { border: ruled(palette.secondary) }),
      },
    }));
  });
  slide.addTable(grid, {
    ...toInches(box), colW: columns.map(column => inches(column.width)), rowH: inches(rowHeight),
    border: ruled(palette.line),
    color: hex(palette.ink), fontFace: zh,
    autoPage: false, fontSize: showHeader ? pitchTypography.table : pitchTypography.caption,
    margin: showHeader ? [2, 8, 2, 8] : [1, 4, 1, 4], valign: 'middle',
  });
}

const invisibleWaterfallBase = 'Waterfall position (hidden)';

function nativeWaterfall(slide: PptxGenJS.Slide, mark: Extract<PitchMark, { kind: 'chart' }>, page: PitchPage) {
  const { chart, box } = mark;
  const { steps } = waterfallScale(chart);
  const { palette, chartColors } = page;
  const tr = (zh: string, en: string) => pitchCopy(page.language, zh, en);
  const lower = steps.map(step => Math.min(step.start, step.end));
  const upper = steps.map(step => Math.max(step.start, step.end));
  const base = steps.map((_, index) => Math.max(0, lower[index]) + Math.min(0, upper[index]));
  const span = (index: number, sign: 1 | -1) => sign === 1
    ? Math.max(0, upper[index]) - Math.max(0, lower[index])
    : Math.min(0, lower[index]) - Math.min(0, upper[index]);
  const labelWidth = (box.w - 70) / chart.categories.length;
  const labels = chart.categories.map(label => wrapPitchParagraph(label, labelWidth,
    line => estimatePitchTextWidth(line, pitchTypography.caption)).join('\n'));
  const data = [{ name: invisibleWaterfallBase, labels, values: base }];
  for (const [name, matches] of [
    [tr('起值与终值', 'Opening and closing'), (index: number) => steps[index].boundary],
    [tr('增加', 'Increase'), (index: number) => !steps[index].boundary && steps[index].amount >= 0],
    [tr('减少', 'Decrease'), (index: number) => !steps[index].boundary && steps[index].amount < 0],
  ] as const) {
    for (const sign of [1, -1] as const) {
      const values = steps.map((_, index) => matches(index) ? span(index, sign) : 0);
      if (values.some(Boolean)) data.push({ name: name + (sign < 0 ? ' (−)' : ''), labels, values });
    }
  }
  const colors = [hex(palette.canvas), ...data.slice(1).map(({ name }) => name.startsWith(tr('起值与终值', 'Opening and closing'))
    ? hex(palette.ink) : name.startsWith(tr('增加', 'Increase')) ? hex(chartColors[2]) : hex(palette.accent))];
  const budget = chart.budget;
  const budgetLabelHeight = budget === undefined ? 0 : 20;
  const options: PptxGenJS.IChartOpts = {
    ...toInches({ ...box, y: box.y + budgetLabelHeight, h: box.h - budgetLabelHeight }), barDir: 'col', barGrouping: 'stacked', barOverlapPct: 100, barGapWidthPct: 72, chartColors: colors,
    showLegend: false, showValAxisTitle: true, valAxisTitle: chart.unit,
    catAxisLabelFontFace: fontFor(chart.categories.join('')), catAxisLabelFontSize: pitchTypography.caption,
    valAxisLabelFontFace: latin, valAxisLabelFontSize: pitchTypography.caption,
    catAxisLabelPos: 'low', valGridLine: { color: hex(palette.line), size: .6 },
  };
  if (budget === undefined) {
    slide.addChart('bar', data, options);
    return;
  }
  const name = waterfallBudgetName(page.language);
  slide.addChart([
    { type: 'bar', data, options },
    { type: 'line', data: [{ name, labels, values: steps.map(() => budget) }],
      options: { chartColors: [hex(palette.accent)], lineSize: 1, lineDataSymbol: 'none' } },
  ], options as unknown as PptxGenJS.OptsChartData[]);
  const label = waterfallBudgetLabel(name, budget, chart.unit);
  slide.addText(label, {
    ...toInches({ ...box, h: budgetLabelHeight }), fontFace: fontFor(label), fontSize: pitchTypography.caption,
    color: hex(palette.accent), bold: true, margin: 0, align: 'right', valign: 'middle', fit: 'shrink',
  });
}

function addChart(slide: PptxGenJS.Slide, mark: Extract<PitchMark, { kind: 'chart' }>, page: PitchPage) {
  const { chart, box } = mark;
  if (chart.type === 'waterfall') {
    nativeWaterfall(slide, mark, page);
    return;
  }
  const { palette, chartColors } = page;
  const stacked = chart.stacked || chart.type === 'stacked-bar';
  const horizontal = chart.type === 'horizontal-bar';
  const axis = (series: typeof chart.series, type: 'bar' | 'line', stacked = false) => {
    const { min, max, unit } = pitchChartScale({ ...chart, type, series, stacked });
    return { valAxisMinVal: min, valAxisMaxVal: max, valAxisMajorUnit: unit,
      valAxisLabelFormatCode: unit >= 1 ? '#,##0.##' : '0.###' };
  };
  const valAxis = axis(chart.type === 'combo' ? chart.series.slice(0, 1) : chart.series, chart.type === 'line' ? 'line' : 'bar', stacked);
  const data = chart.series.map(({ name, values }) => ({ name, values, labels: chart.categories }));
  const paletteColors = mark.showLegend === false && stacked ? stackedLegendColors(page) : chartColors;
  const seriesColors = chart.focusIndex !== undefined && (chart.type === 'bar' || horizontal)
    ? data.map((_, series) => pitchBarSeriesColor(chart, page, series))
    : paletteColors.slice(0, data.length);
  const options: PptxGenJS.IChartOpts = {
    ...toInches(box),
    // PptxGenJS supports point palettes on doughnuts. Keep bars in series mode.
    chartColors: chart.type === 'donut'
      ? chart.categories.map((_, index) => hex(pitchChartPointColor(chart, page, index, 0)))
      : seriesColors.map(hex),
    showLegend: mark.showLegend ?? true, legendPos: 'b', legendFontFace: fontFor(chart.series.map(({ name }) => name).join('')),
    legendColor: hex(palette.secondary), legendFontSize: pitchTypography.caption,
    catAxisLabelColor: hex(palette.secondary), catAxisLabelFontSize: pitchTypography.caption,
    catAxisLabelFontFace: fontFor(chart.categories.join('')), catAxisLabelPos: 'low',
    catAxisLineColor: hex(palette.line), catAxisMajorTickMark: 'none',
    valAxisLabelColor: hex(palette.secondary), valAxisLabelFontSize: pitchTypography.caption, valAxisLabelFontFace: latin,
    ...valAxis,
    valAxisLineShow: false, valAxisMajorTickMark: 'none',
    valGridLine: { color: hex(palette.line), size: .6 },
    catGridLine: { style: 'none' },
    barDir: horizontal ? 'bar' : 'col', barGrouping: stacked ? 'stacked' : 'clustered', barGapWidthPct: 75,
    ...(stacked ? { barOverlapPct: 100 } : {}),
    lineSize: 2.3, lineDataSymbol: 'circle', lineDataSymbolSize: 5,
    ...(chart.type === 'line' && chart.categories.length <= 4 && chart.series.length <= 2 ? {
      showValue: true, dataLabelPosition: 't', dataLabelFontFace: latin,
      dataLabelFontSize: pitchTypography.caption, dataLabelColor: hex(palette.ink), dataLabelFormatCode: valAxis.valAxisLabelFormatCode,
    } : {}),
  };
  if (chart.type === 'combo') {
    // With per-series definitions, PptxGenJS consumes options as the second argument.
    const comboOptions: PptxGenJS.IChartOpts = {
      ...options,
      catAxes: [{ catAxisLabelPos: 'low' }, { catAxisLabelPos: 'none', catAxisHidden: true }],
      valAxes: [{ ...valAxis, showValAxisTitle: true, valAxisTitle: chart.unit },
        { ...axis(chart.series.slice(1), 'line'), showValAxisTitle: true, valAxisTitle: chart.secondaryUnit, valGridLine: { style: 'none' } }],
    };
    slide.addChart([
      { type: 'bar', data: data.slice(0, 1), options: { chartColors: [hex(chartColors[0])] } },
      { type: 'line', data: data.slice(1), options: { chartColors: [hex(chartColors[1])], secondaryCatAxis: true, secondaryValAxis: true } },
    ], comboOptions as unknown as PptxGenJS.OptsChartData[]);
  } else if (chart.type === 'donut') {
    slide.addChart('doughnut', data, { ...options, holeSize: 68,
      showPercent: true, dataLabelPosition: 'bestFit', dataLabelFontSize: pitchTypography.body,
      dataLabelColor: hex(palette.ink) });
  } else {
    slide.addChart(chart.type === 'line' ? 'line' : 'bar', data, options);
  }
  if (chart.focusIndex !== undefined && chart.type !== 'donut' && supportsPitchChartFocus(chart.type)) {
    const coloredSeries = chart.type === 'stacked-bar' ? chart.series : chart.series.slice(0, 1);
    return coloredSeries.map((_, series) => chart.categories.map((_, category) =>
      hex(pitchChartPointColor(chart, page, category, series))));
  }
}

type NativePointColors = NonNullable<ReturnType<typeof addChart>>;

async function nativePointColorParts(zip: JSZip, slides: ReadonlyMap<number, readonly (NativePointColors | undefined)[]>) {
  const parts = new Map<string, NativePointColors>();
  for (const [slide, styles] of slides) {
    // Native chart part numbers can advance across exports. Follow each slide's relationships.
    const rels = await zip.file(`ppt/slides/_rels/slide${slide}.xml.rels`)?.async('string');
    const targets = [...(rels ?? '').matchAll(/Type="[^"]+\/chart" Target="([^"]+)"/g)];
    for (const [index, colors] of styles.entries()) {
      if (!colors) continue;
      const target = targets[index]?.[1];
      const part = target?.startsWith('/') ? target.slice(1) : target && path.posix.join('ppt/slides', target);
      if (!part || !zip.file(part)) throw new Error('PITCH_CHART_HIGHLIGHT_INVALID');
      parts.set(part, colors);
    }
  }
  return parts;
}

function addNativePointColors(xml: string, colors: NativePointColors) {
  let applied = 0;
  const result = xml.replace(/<c:barChart>[\s\S]*?<\/c:barChart>/, chart => {
    let index = 0;
    return chart.replace(/<c:ser>[\s\S]*?<\/c:ser>/g, series => {
      const points = colors[index++];
      if (!points) return series;
      const overrides = points.map((color, category) =>
        `<c:dPt><c:idx val="${category}"/><c:invertIfNegative val="0"/><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr></c:dPt>`).join('');
      return series.replace(/<c:dPt>[\s\S]*?<\/c:dPt>/g, '').replace(/<c:(?:dLbls|cat)>/, opening => {
        applied++;
        return overrides + opening;
      });
    });
  });
  if (applied !== colors.length) throw new Error('PITCH_CHART_HIGHLIGHT_INVALID');
  return result;
}

const diagramShapeName = 'Pitch diagram element ';
const emu = (points: number) => Math.round(points * 12_700);

type NativeDiagramGroup = { box: PitchBox; count: number };

function groupDiagramShapes(xml: string, { box, count }: NativeDiagramGroup) {
  const shapes = [...xml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)].filter(match => match[0].includes(`name="${diagramShapeName}`));
  const first = shapes[0]?.index;
  const last = shapes.at(-1);
  if (first === undefined || !last || shapes.length !== count
    || shapes.some((shape, index) => index > 0 && shapes[index - 1].index + shapes[index - 1][0].length !== shape.index))
    throw new Error('PITCH_DIAGRAM_GROUP_INVALID');
  const id = Math.max(...Array.from(xml.matchAll(/<p:cNvPr\s+id="(\d+)"/g), match => Number(match[1]))) + 1;
  const { x, y, w, h } = box;
  const offset = `x="${emu(x)}" y="${emu(y)}"`;
  const extent = `cx="${emu(w)}" cy="${emu(h)}"`;
  const parts = shapes.map(([shape]) => shape).join('');
  const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="Consulting diagram"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off ${offset}/><a:ext ${extent}/><a:chOff ${offset}/><a:chExt ${extent}/></a:xfrm></p:grpSpPr>${parts}</p:grpSp>`;
  return xml.slice(0, first) + group + xml.slice(last.index + last[0].length);
}

async function packPitchPptx(bytes: Uint8Array, diagrams: ReadonlyMap<string, NativeDiagramGroup>,
  chartStyles: ReadonlyMap<number, readonly (NativePointColors | undefined)[]>) {
  const zip = await JSZip.loadAsync(bytes);
  const chartColors = await nativePointColorParts(zip, chartStyles);
  const xmlParts = zip.file(/\.(?:xml|rels)$/i);
  await Promise.all(xmlParts.map(async file => {
    const xml = await file.async('string');
    // PptxGenJS 4.0.1 repeats the paragraph properties before every formatted run.
    // DrawingML permits one a:pPr at the start of a paragraph, before its runs.
    const sanitized = cleanPitchXmlText(xml);
    const drawingPart = /^ppt\/(?:slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(file.name);
    const chartPart = /^ppt\/charts\/chart\d+\.xml$/.test(file.name);
    // PptxGenJS cannot emit a transparent fill for one series in a stacked plot.
    const chartXml = chartPart ? sanitized.replace(/<c:ser>[\s\S]*?<\/c:ser>/g, series =>
      series.includes(`<c:v>${invisibleWaterfallBase}</c:v>`)
        ? series.replace(/<c:spPr>[\s\S]*?<\/c:spPr>/, '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>')
        : series) : sanitized;
    const valid = drawingPart ? sanitized.replace(/<a:p>([\s\S]*?)<\/a:p>/g, (_, paragraph: string) => {
      let properties = '';
      const runs = paragraph.replace(/<a:pPr\b[^>]*(?:\/>|>[\s\S]*?<\/a:pPr>)/g, match => {
        if (!properties) properties = match;
        return '';
      });
      return `<a:p>${properties}${runs}</a:p>`;
    }) : chartXml;
    // PptxGenJS emits editable shapes but has no group API.
    const diagram = diagrams.get(file.name);
    const pointColors = chartColors.get(file.name);
    const grouped = diagram ? groupDiagramShapes(valid, diagram) : pointColors ? addNativePointColors(valid, pointColors) : valid;
    if (xml !== grouped) zip.file(file.name, grouped);
  }));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function exportPitchV2Pptx(deck: PitchDeck): Promise<Uint8Array> {
  const model = preparePitchExportDeck(deck);
  const pptx = await createOfficePresentation({ author: 'Colliers PPT Studio', title: plainPitchText(model.title), subject: pitchCopy(model.language, '商务演示', 'Business presentation'), font: model.language === 'en' ? latin : zh });
  pptx.defineLayout({ name: 'PITCH_WIDE', width: inches(pitchCanvas.width), height: inches(pitchCanvas.height) });
  pptx.layout = 'PITCH_WIDE';
  const remoteDeadline = createPitchRemoteImageBudget();
  const diagrams = new Map<string, NativeDiagramGroup>();
  const chartStyles = new Map<number, (NativePointColors | undefined)[]>();
  for (const [index, data] of model.slides.entries()) {
    const page = layoutPitchPage(model, data, index);
    const slide = pptx.addSlide();
    slide.background = { color: hex(page.palette.canvas) };
    if (data.speakerNotes?.trim()) slide.addNotes(plainPitchText(data.speakerNotes).trim());
    const newWaterfall = data.sourcePageIds?.length || model.generation?.pageSources?.[data.id] === 'ai'
      || model.scenario === 'general-document' && data.kind === 'chart-insight';
    const marks = newWaterfall ? page.marks : page.marks.flatMap(mark => mark.kind === 'chart' && mark.chart.type === 'waterfall'
      ? layoutChartGraphic(mark.chart, mark.box, page, mark.showLegend) : [mark]);
    const groupedMarks = new Map<PitchMark, number>(page.diagram?.marks.map((mark, index) => [mark, index]));
    const slideChartStyles: (NativePointColors | undefined)[] = [];
    if (page.diagram) diagrams.set(`ppt/slides/slide${index + 1}.xml`, {
      box: page.diagram.box, count: page.diagram.marks.length,
    });
    for (const mark of marks) {
      const member = groupedMarks.get(mark);
      const name = member === undefined ? {} : { objectName: `${diagramShapeName}${member + 1}` };
      switch (mark.kind) {
        case 'text': {
          const available = mark.box.w - (mark.bold ? .5 : .1);
          const size = mark.complete
            ? fitCompletePitchText(mark.text, available, mark.box.h, mark.size, estimatePitchTextWidth, mark.balanced, mark.minSize).size
            : mark.size;
          const text = mark.balanced
            ? wrapPitchTextRuns(mark.text, available, line => estimatePitchTextWidth(line, size), true).map(encodePitchRuns).join('\n')
            : mark.text;
          slide.addText(textRuns(text, mark.serif, mark.emphasisColor ?? page.palette.accent), {
            ...toInches(mark.box), fontFace: fontFor(text, mark.serif), fontSize: size, color: hex(mark.color),
            margin: 0, align: mark.align, bold: mark.bold, valign: 'top', ...name,
            ...(member !== undefined && { isTextBox: true }),
            ...(mark.complete ? {} : { fit: 'shrink' as const }), lineSpacingMultiple: 1.13,
          });
          break;
        }
        case 'surface': {
          const shape = mark.shape === 'circle' ? pptx.ShapeType.ellipse
            : mark.shape === 'rectangle' ? pptx.ShapeType.rect : pptx.ShapeType.roundRect;
          slide.addShape(shape, {
            ...toInches(mark.box), ...name, ...(shape === pptx.ShapeType.roundRect && { rectRadius: .09 }),
            line: mark.stroke ? { color: hex(mark.stroke), width: .75 } : { transparency: 100 },
            fill: { color: hex(mark.color), transparency: mark.opacity === undefined ? undefined : Math.round(100 * (1 - mark.opacity)) },
          });
          break;
        }
        case 'line':
          slide.addShape(pptx.ShapeType.line, {
            x: inches(Math.min(mark.x1, mark.x2)), y: inches(Math.min(mark.y1, mark.y2)),
            w: inches(Math.abs(mark.x2 - mark.x1)), h: inches(Math.abs(mark.y2 - mark.y1)),
            flipV: (mark.x2 - mark.x1) * (mark.y2 - mark.y1) < 0, ...name,
            line: { color: hex(mark.color), width: mark.thickness ?? .75, dashType: mark.dashed ? 'dash' : 'solid' },
          });
          break;
        case 'polygon': {
          const x = Math.min(...mark.points.map(point => point.x));
          const y = Math.min(...mark.points.map(point => point.y));
          const w = Math.max(...mark.points.map(point => point.x)) - x;
          const h = Math.max(...mark.points.map(point => point.y)) - y;
          if (w <= 0 || h <= 0) break;
          if (member !== undefined) {
            // The runtime supports custom geometry; the package enum types omit it.
            slide.addShape('custGeom' as PptxGenJS.ShapeType, {
              ...toInches({ x, y, w, h }), ...name,
              points: [...mark.points.map(point => ({ x: inches(point.x - x), y: inches(point.y - y) })), { close: true }],
              line: { transparency: 100 }, fill: { color: hex(mark.color) } });
            break;
          }
          const points = mark.points.map(point => `${point.x - x},${point.y - y}`).join(' ');
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="0 0 ${w} ${h}"><polygon points="${points}" fill="${mark.color}"/></svg>`;
          const data = Buffer.from(svg);
          slide.addImage({ ...toInches({ x, y, w, h }), data: `data:image/svg+xml;base64,${data.toString('base64')}` });
          break;
        }
        case 'image': {
          const image = await preparePitchImageMark(mark, page, remoteDeadline);
          if (!image) {
            if (!mark.logo && mark.background) slide.addShape(pptx.ShapeType.rect, {
              ...toInches(mark.box), line: { transparency: 100 }, fill: { color: hex(mark.background) },
            });
            break;
          }
          slide.addImage({ ...toInches(image.box), data: `data:image/${mark.logo ? 'png' : 'jpeg'};base64,${image.data.toString('base64')}`, altText: mark.media.alt });
          break;
        }
        case 'table': addTable(slide, mark, page); break;
        case 'chart': slideChartStyles.push(addChart(slide, mark, page)); break;
      }
    }
    if (slideChartStyles.some(Boolean)) chartStyles.set(index + 1, slideChartStyles);
  }
  return packPitchPptx(await pptx.write({ outputType: 'uint8array' }) as Uint8Array, diagrams, chartStyles);
}
