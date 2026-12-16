import { normalizePitchSlideSource, normalizePitchSourceCopy } from './provenance';
import { officeGeometry, officeTableInset } from './office-geometry';
import { pitchOfficeSeries } from './chart-safety';
import { designSpec, safeTextWidth, safeOfficeFonts } from '../shared-intelligence/design/spec';
import { randomUUID } from 'node:crypto';
import { linkWaterfallWorkbook, waterfallRangeExtension } from './waterfall-workbook';
import { estimatePitchTextWidth, fitCompletePitchText, keepPitchAmountsTogether, pitchProtectedRanges, pitchTextLeading, wrapPitchParagraph, wrapPitchTextRuns } from './text-layout';
import { pitchCoverWindow, pitchPhotoFocus } from './photo-framing';
import { encodePitchRuns, pitchTextRuns, plainPitchText, slicePitchRuns } from './emphasis';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import sharp from 'sharp';
import type PptxGenJS from 'pptxgenjs';
import { createOfficePresentation } from '@/src/lib/intelligence/query/officePresentation';
import { chartNumber, signedChartNumber, isNativeVectorChart, layoutChartGraphic, pitchBarSeriesColor, pitchChartPointColor, stackedLegendColors, supportsPitchChartFocus, waterfallAxisCaption, waterfallBudgetLabel, waterfallBudgetName, waterfallScale } from './commercial-graphics';
import { pitchAtelierShade, pitchCanvas, pitchChartScale, pitchHeroBrand, pitchHeroShade, pitchThemes, pitchTypography, type PitchBox, type PitchMark, type PitchPage } from './themes';
import type { PitchDeck, PitchMedia } from './types';
import { pitchCopy } from './locale';
import { cleanPitchXmlText, layoutPitchExportPage, preparePitchExportDeck, type PitchExportOptions } from './export-content';
import { readBoundedBody } from '@/src/lib/media-library/bounded-body';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { localPitchImagePath, maxPitchImageBytes, pitchDataImage, pitchImageFormat, pitchMediaFallback, UnsafePitchImagePath } from './image-source';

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

class RetryablePitchImageError extends Error {}

async function downloadPitchImage(src: string, timeout: number): Promise<RemotePitchImage> {
  const response = await fetch(src, {
    signal: AbortSignal.timeout(timeout), redirect: 'error', credentials: 'omit', cache: 'no-store',
  }).catch(() => { throw new RetryablePitchImageError('素材库图片暂时无法连接'); });
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const format = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpeg' : mime === 'image/webp' ? 'webp' : undefined;
  if (!response.ok || response.redirected || !format) {
    await response.body?.cancel();
    if (!response.redirected && (response.status >= 500 || [408, 429].includes(response.status))) throw new RetryablePitchImageError('素材暂时不可用');
    throw new Error('素材库图片不可用或格式不受支持');
  }
  const buffer = Buffer.from(await readBoundedBody(response, maxPitchImageBytes).catch(error => {
    if (error instanceof TypeError || ['AbortError', 'TimeoutError'].includes(error?.name)) throw new RetryablePitchImageError();
    throw error;
  }));
  const signature = pitchImageFormat(buffer) === format;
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
  const expires = Date.now() + remaining;
  async function attempt(left: number): Promise<RemotePitchImage> {
    const budget = expires - Date.now();
    if (budget <= 0) throw new Error('已达素材库图片读取时限');
    try { return await downloadPitchImage(src, Math.max(1, Math.floor(budget / left))); }
    catch (error) {
      if (left === 1 || !(error instanceof RetryablePitchImageError)) throw error;
      return attempt(left - 1);
    }
  }
  const image = await attempt(3);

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
    const format = pitchImageFormat(buffer);
    if (!format) throw new Error('图片内容必须为 PNG、JPEG 或 WebP');
    return { buffer, format };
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
    mark.shade, mark.shadeDirection, mark.logo, mark.shadeStops, remoteDeadline).then(async image => {
    if (!mark.iconColor) return image;
    const [r, g, b] = Buffer.from(hex(mark.iconColor), 'hex');
    return { ...image, data: await sharp(image.data).ensureAlpha().linear([0, 0, 0, 1], [r, g, b, 0]).png().toBuffer() };
  }).catch(async error => {
    if (error instanceof UnsafePitchImagePath) throw error;
    if (!mark.logo && isMediaImageUrl(mark.media.src)) {
      const background = mark.shade || mark.background || page.palette.soft;
      const placeholder = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">
        <rect width="640" height="360" fill="${background}"/>
        <path d="M0 300L175 134L290 240L400 160L640 350" stroke="${page.palette.line}" fill="none" stroke-width="3"/>
        <circle cx="474" cy="80" r="19" fill="${page.palette.line}"/></svg>`);
      return { data: await sharp(placeholder).jpeg().toBuffer(), box: mark.box };
    }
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
  if (!metadata.format || pitchImageFormat(buffer) !== metadata.format || (format && format !== metadata.format)) {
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

function addTable(slide: PptxGenJS.Slide, mark: Extract<PitchMark, { kind: 'table' }>, { palette, highlightSoft }: PitchPage) {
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
        margin: [1, officeTableInset(columns[j].width), 1, officeTableInset(columns[j].width)] as [number, number, number, number],
        align: columns[j].numeric ? 'right' as const : 'left' as const,
        bold: isHeader || (highlighted && !j),
        color: hex(highlighted && !j ? palette.accent : palette.ink),
        fill: { color: hex(highlighted ? highlightSoft : palette.canvas) },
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

const waterfallLabelSeries = 'Waterfall label positions';
const invisibleWaterfallBase = 'Waterfall position (hidden)';

function nativeWaterfall(slide: PptxGenJS.Slide, mark: Extract<PitchMark, { kind: 'chart' }>, page: PitchPage) {
  const { chart, box } = mark;
  const { steps, broken, floor, ceiling, majorUnit } = waterfallScale(chart);
  const { palette, chartColors } = page;
  const tr = (zh: string, en: string) => pitchCopy(page.language, zh, en);
  const lower = steps.map(step => Math.min(step.start, step.end));
  const upper = steps.map(step => Math.max(step.start, step.end));
  const base = steps.map((_, index) => Math.max(0, lower[index]) + Math.min(0, upper[index]));
  const span = (index: number, sign: 1 | -1) => sign === 1
    ? Math.max(0, upper[index]) - Math.max(0, lower[index])
    : Math.min(0, lower[index]) - Math.min(0, upper[index]);
  const labelWidth = (box.w - 70) / chart.categories.length;
  // The stacked native chart stores positive spans even for decreases. Its labels
  // must come from the signed source measures, never from the rendered heights.
  const amounts = steps.map(step => step.boundary ? chartNumber(step.amount) : signedChartNumber(step.amount));
  const labels = chart.categories.map(label =>
    wrapPitchParagraph(label, labelWidth, line => estimatePitchTextWidth(line, pitchTypography.caption)).join('\n'));
  const data = [{ name: invisibleWaterfallBase, labels, values: base }];
  let closingSeries = -1;
  for (const [name, matches] of [
    [tr('起值与终值', 'Opening and closing'), (index: number) => steps[index].boundary],
    [tr('增加', 'Increase'), (index: number) => !steps[index].boundary && steps[index].amount >= 0],
    [tr('减少', 'Decrease'), (index: number) => !steps[index].boundary && steps[index].amount < 0],
  ] as const) {
    for (const sign of [1, -1] as const) {
      const values = steps.map((_, index) => matches(index) ? span(index, sign) : 0);
      // Keep both signs in the workbook even when one is initially empty:
      // editing a signed amount may reverse a change or cross the zero axis.
      if (values.at(-1)) closingSeries = data.length;
      data.push({ name: name + (sign < 0 ? ' (−)' : ''), labels, values });
    }
  }
  const colors = [hex(palette.canvas), ...data.slice(1).map(({ name }) => name.startsWith(tr('起值与终值', 'Opening and closing'))
    ? hex(palette.ink) : name.startsWith(tr('增加', 'Increase')) ? hex(chartColors[2]) : hex(palette.accent))];
  const budget = chart.budget;
  const options: PptxGenJS.IChartOpts = {
    ...toInches({ ...box, y: box.y + 21, h: box.h - 21 - (broken ? 24 : 0) }),
    barDir: 'col', barGrouping: 'stacked', barOverlapPct: 100, barGapWidthPct: 85, chartColors: colors,
    ...(broken && { valAxisMinVal: floor, valAxisMaxVal: ceiling, valAxisMajorUnit: majorUnit }),
    valAxisLabelFormatCode: majorUnit >= 1 && Number.isInteger(majorUnit) && Number.isInteger(floor) ? '#,##0' : 'General',
    showLegend: false, catAxisLabelColor: hex(palette.ink), valAxisLabelColor: hex(palette.secondary),
    catAxisLabelFontFace: fontFor(chart.categories.join('')), catAxisLabelFontSize: pitchTypography.caption,
    valAxisLabelFontFace: latin, valAxisLabelFontSize: pitchTypography.caption,
    catAxisLabelPos: 'low', valGridLine: { color: hex(palette.line), size: .6 },
    catAxisLineColor: hex(palette.line), valAxisLineColor: hex(palette.line),
  };
  const name = waterfallBudgetName(page.language);
  // Use one shared value axis. The markerless series anchors editable labels at
  // the tops of both positive and negative stacks, including spans crossing zero.
  const lines = [{ name: waterfallLabelSeries, labels, values: upper }];
  if (budget !== undefined) lines.push({ name, labels, values: steps.map(() => budget) });
  slide.addChart([
    { type: 'bar', data, options },
    { type: 'line', data: lines, options: { chartColors: [hex(palette.accent)], lineSize: 1, lineDataSymbol: 'none' } },
  ], options as unknown as PptxGenJS.OptsChartData[]);
  const caption = (text: string, y: number, width: number, right = false) => slide.addText(text, {
    ...toInches({ x: box.x + 3 + (right ? box.w - width : 0), y, w: width - 6, h: 20 }),
    fontFace: fontFor(text), fontSize: pitchTypography.caption, color: hex(right ? palette.accent : palette.secondary),
    bold: right, margin: 0, align: right ? 'right' : 'left', valign: 'middle', fit: 'shrink',
  });
  caption(chart.unit, box.y, budget === undefined ? box.w : box.w * .35);
  if (budget !== undefined) caption(waterfallBudgetLabel(name, budget, chart.unit), box.y, box.w * .65, true);
  if (broken) caption(waterfallAxisCaption(page.language, floor, chart.unit), box.y + box.h - 22, box.w);
  return { amounts, steps, closingSeries, canvas: hex(palette.canvas), ink: hex(palette.ink), closing: hex(palette.accent) };
}

function addChart(slide: PptxGenJS.Slide, mark: Extract<PitchMark, { kind: 'chart' }>, page: PitchPage, ranking: boolean) {
  const { chart, box } = mark;
  if (chart.type === 'waterfall') {
    return nativeWaterfall(slide, mark, page);
  }
  const { palette, chartColors } = page;
  const stacked = chart.stacked || chart.type === 'stacked-bar';
  const horizontal = chart.type === 'horizontal-bar';
  const axis = (series: typeof chart.series, type: 'bar' | 'line', stacked = false) => {
    const { min, max, unit } = pitchChartScale({ ...chart, type, series, stacked });
    return { valAxisMinVal: min, valAxisMaxVal: max, valAxisMajorUnit: unit,
      valAxisLabelFormatCode: unit >= 1 ? '#,##0.##' : '0.###' };
  };
  const valAxis = axis(chart.type === 'combo' ? chart.series.slice(0, -1) : chart.series, chart.type === 'line' ? 'line' : 'bar', stacked);
  const data = pitchOfficeSeries(chart);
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
    ...(horizontal && { showValue: true, dataLabelFontFace: latin, dataLabelPosition: 'outEnd' as const, dataLabelFormatCode: '#,##0.####',
      dataLabelColor: hex(palette.ink), dataLabelFontSize: pitchTypography.caption,
      // PptxGenJS passes this OOXML value through; its declaration only lists minMax.
      catAxisOrientation: 'maxMin' as PptxGenJS.IChartOpts['catAxisOrientation'] }),
    showLegend: mark.showLegend ?? (!horizontal || data.length > 1), legendPos: 't', legendFontFace: fontFor(chart.series.map(({ name }) => name).join('')),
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
    // Match the 16pt decision-score bars on the shared canvas. Office measures
    // gaps as a percentage of bar thickness, not as a percentage of the row.
    ...(ranking && horizontal && {
      barGapWidthPct: Math.min(500, Math.max(40, Math.round(100 * ((box.h - 40) / chart.categories.length / 16 - 1)))),
      valAxisLabelPos: 'none', valGridLine: { style: 'none' as const },
    }),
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
        { ...axis(chart.series.slice(-1), 'line'), showValAxisTitle: true, valAxisTitle: chart.secondaryUnit, valGridLine: { style: 'none' } }],
    };
    slide.addChart([
      { type: 'bar', data: data.slice(0, -1), options: { chartColors: chartColors.slice(0, data.length - 1).map(hex) } },
      { type: 'line', data: data.slice(-1), options: { chartColors: [hex(chartColors[1])], secondaryCatAxis: true, secondaryValAxis: true } },
    ], comboOptions as unknown as PptxGenJS.OptsChartData[]);
  } else if (chart.type === 'donut') {
    slide.addChart('doughnut', data, { ...options, holeSize: 68,
      showPercent: true, dataLabelFontFace: latin, dataLabelPosition: 'bestFit', dataLabelFontSize: pitchTypography.body,
      dataLabelColor: hex(palette.ink) });
  } else {
    slide.addChart(chart.type === 'line' ? 'line' : 'bar', data, options);
  }
  if (chart.focusIndex !== undefined && chart.type !== 'donut' && supportsPitchChartFocus(chart.type)) {
    const coloredSeries = chart.type === 'stacked-bar' ? chart.series : chart.type === 'combo' ? chart.series.slice(0, -1) : chart.series.slice(0, 1);
    return coloredSeries.map((_, series) => chart.categories.map((_, category) =>
      hex(pitchChartPointColor(chart, page, category, series))));
  }
}

type NativeChartStyle = NonNullable<ReturnType<typeof addChart>>;

async function nativeChartParts(zip: JSZip, slides: ReadonlyMap<number, readonly (NativeChartStyle | undefined)[]>) {
  const parts = new Map<string, NativeChartStyle>();
  for (const [slide, styles] of slides) {
    // Native chart part numbers can advance across exports. Follow each slide's relationships.
    const rels = await zip.file(`ppt/slides/_rels/slide${slide}.xml.rels`)?.async('string');
    const targets = [...(rels ?? '').matchAll(/Type="[^"]+\/chart" Target="([^"]+)"/g)];
    for (const [index, colors] of styles.entries()) {
      if (!colors) continue;
      const target = targets[index]?.[1];
      const part = target?.startsWith('/') ? target.slice(1) : target && path.posix.join('ppt/slides', target);
      if (!part || !zip.file(part)) throw new Error('PITCH_CHART_HIGHLIGHT_INVALID');
      if (!Array.isArray(colors)) await linkWaterfallWorkbook(zip, part, colors.steps, colors.amounts);
      parts.set(part, colors);
    }
  }
  return parts;
}

function addNativeChartStyle(xml: string, colors: NativeChartStyle) {
  if (!Array.isArray(colors)) {
    const { amounts, closingSeries, canvas, ink, closing } = colors;
    // Office 2013+ resolves CELLRANGE fields via the embedded worksheet.
    // Preserve the same signed label as the cached text for offline readers.
    const labels = amounts.map((amount, i) =>
      `<c:dLbl><c:idx val="${i}"/><c:tx><c:rich><a:bodyPr lIns="0" rIns="0" tIns="0" bIns="0"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:fld id="{${randomUUID().toUpperCase()}}" type="CELLRANGE">` +
      `<a:rPr lang="en-US" sz="${pitchTypography.caption * 100}" b="1"><a:solidFill><a:srgbClr val="${ink}"/></a:solidFill>` +
      `<a:latin typeface="${latin}"/></a:rPr><a:t>${amount}</a:t></a:fld></a:p></c:rich></c:tx>` +
      `<c:spPr><a:solidFill><a:srgbClr val="${canvas}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>` +
      '<c:dLblPos val="t"/><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/></c:dLbl>').join('');
    const closingPoint = `<c:dPt><c:idx val="${amounts.length - 1}"/><c:spPr><a:solidFill><a:srgbClr val="${closing}"/></a:solidFill></c:spPr></c:dPt>`;
    let anchored = false;
    let index = -1;
    const result = xml.replace('<c:chartSpace ', '<c:chartSpace xmlns:c15="http://schemas.microsoft.com/office/drawing/2012/chart" ').replace(/<c:ser>[\s\S]*?<\/c:ser>/g, series => {
      index++;
      if (series.includes(`<c:v>${waterfallLabelSeries}</c:v>`)) {
        anchored = series.includes('<c:cat>');
        return series
          .replace('</c:ser>', waterfallRangeExtension(amounts) + '</c:ser>')
          .replace(/<c:spPr>[\s\S]*?<\/c:spPr>/, '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>')
          .replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/, '')
          .replace('<c:cat>', `<c:dLbls>${labels}<c:showVal val="0"/><c:extLst><c:ext uri="{CE6537A1-D6FC-4f65-9D91-7224C49458BB}"><c15:showDataLabelsRange val="1"/></c:ext></c:extLst></c:dLbls><c:cat>`);
      }
      if (index === closingSeries) return series.replace(/<c:(?:dLbls|cat)>/, tag => closingPoint + tag);
      return series;
    });
    if (!anchored) throw new Error('PITCH_WATERFALL_LABELS_INVALID');
    return result;
  }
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

type NativeDiagramGroup = { box: PitchBox; count: number; chart?: boolean };

function groupDiagramShapes(xml: string, { box, count, chart }: NativeDiagramGroup) {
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
  const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="${chart ? 'Business chart' : 'Consulting diagram'}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off ${offset}/><a:ext ${extent}/><a:chOff ${offset}/><a:chExt ${extent}/></a:xfrm></p:grpSpPr>${parts}</p:grpSp>`;
  return xml.slice(0, first) + group + xml.slice(last.index + last[0].length);
}

export function pitchEmbeddedImage(data: Buffer) {
  const format = pitchImageFormat(data);
  // renderPitchExportImage decodes WebP and encodes JPEG or PNG before this boundary.
  if (!format || format === 'webp') throw Error('INVALID_PITCH_EMBEDDED_IMAGE');
  return `data:image/${format};base64,${data.toString('base64')}`;
}

// PptxGenJS names background parts .png regardless of the data URI. Rebind
// relationships from the actual encoded bytes, including master backgrounds.
async function normalizeOfficeMedia(zip: JSZip) {
  const renamed = new Map<string, string>();
  for (const file of zip.file(/^ppt\/media\/[^/]+$/)) {
    const bytes = await file.async('uint8array');
    const format = pitchImageFormat(bytes);
    if (!format || format === 'webp') throw Error('INVALID_PITCH_EMBEDDED_IMAGE');
    const name = path.posix.basename(file.name);
    const target = name.replace(/\.[^.]+$/, format === 'jpeg' ? '.jpg' : '.png');
    if (name === target) continue;
    if (zip.file('ppt/media/' + target)) throw Error('PITCH_MEDIA_NAME_CONFLICT');
    zip.file('ppt/media/' + target, bytes);
    zip.remove(file.name);
    renamed.set(name, target);
  }
  return (xml: string) => xml.replace(/((?:Target|PartName)="[^"]*\/media\/)([^/"]+)"/g,
    (_, prefix: string, name: string) => prefix + (renamed.get(name) ?? name) + '"');
}

async function packPitchPptx(bytes: Uint8Array, diagrams: ReadonlyMap<string, NativeDiagramGroup>,
  chartStyles: ReadonlyMap<number, readonly (NativeChartStyle | undefined)[]>, themeId: PitchDeck['themeId']) {
  const zip = await JSZip.loadAsync(bytes);
  const rebind = await normalizeOfficeMedia(zip);
  const chartColors = await nativeChartParts(zip, chartStyles);
  const xmlParts = zip.file(/\.(?:xml|rels)$/i);
  await Promise.all(xmlParts.map(async file => {
    const content = await file.async('string');
    const xml = file.name.endsWith('.rels') || file.name === '[Content_Types].xml' ? rebind(content) : content;
    // PptxGenJS 4.0.1 repeats the paragraph properties before every formatted run.
    // DrawingML permits one a:pPr at the start of a paragraph, before its runs.
    const sanitized = safeOfficeFonts(cleanPitchXmlText(xml)).replaceAll('typeface="PingFang SC"', 'typeface="Microsoft YaHei"');
    if (file.name === '[Content_Types].xml') {
      // The writer declares one master per slide even when all slides share a single master.
      zip.file(file.name, sanitized.replaceAll('ContentType="image/jpg"', 'ContentType="image/jpeg"').replace(/<Override PartName="\/([^"]+)"[^>]*\/>/g,
        (entry, part: string) => zip.file(part) ? entry : ''));
      return;
    }
    if (file.name === 'ppt/presentation.xml') {
      // The notes master precedes the slide list in PresentationML.
      zip.file(file.name, sanitized.replace(/(<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>)(<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>)/, '$2$1'));
      return;
    }
    if (/^ppt\/theme\/theme\d+\.xml$/.test(file.name)) {
      const palette = pitchThemes[themeId];
      const colors: Record<string, string> = { dk1: palette.ink, lt1: palette.canvas, dk2: palette.darkSurface,
        lt2: palette.soft, accent1: palette.accent, accent2: palette.chart[1], accent3: palette.chart[2],
        accent4: palette.chart[3], accent5: palette.positive, accent6: palette.negative, hlink: palette.accent, folHlink: palette.secondary };
      zip.file(file.name, sanitized.replace(/<a:clrScheme\b[^>]*>[\s\S]*?<\/a:clrScheme>/, scheme =>
        scheme.replace(/<a:(dk1|lt1|dk2|lt2|accent[1-6]|hlink|folHlink)>[\s\S]*?<\/a:\1>/g,
          (_, key: string) => `<a:${key}><a:srgbClr val="${hex(colors[key])}"/></a:${key}>`)));
      return;
    }
    const drawingPart = /^ppt\/(?:slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(file.name);
    const chartPart = /^ppt\/charts\/chart\d+\.xml$/.test(file.name);
    // PptxGenJS cannot emit a transparent fill for one series in a stacked plot.
    const chartXml = chartPart ? sanitized
      // A line plot requires grouping even for the unstacked default (CT_LineChart).
      .replace(/<c:lineChart>(?!\s*<c:grouping\b)/g, '<c:lineChart><c:grouping val="standard"/>')
      // CT_LineSer excludes the bar-only invert flag and orders markers before labels.
      .replace(/<c:lineChart>[\s\S]*?<\/c:lineChart>/g, plot => plot
        .replace(/<c:invertIfNegative\b[^>]*\/>/g, '')
        .replace(/(<c:dLbls>[\s\S]*?<\/c:dLbls>)\s*(<c:marker>[\s\S]*?<\/c:marker>)/g, '$2$1'))
      .replace(/<c:ser>[\s\S]*?<\/c:ser>/g, series =>
      series.includes(`<c:v>${invisibleWaterfallBase}</c:v>`)
        ? series.replace(/<c:spPr>[\s\S]*?<\/c:spPr>/, '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>')
        : series) : sanitized;
    // The writer adds a depth-axis reference even to 2D plots. Preserve each actual
    // category/value axis, including both pairs in secondary-axis combination charts.
    const axes = new Set(Array.from(chartXml.matchAll(/<c:(?:catAx|valAx|dateAx|serAx)>\s*<c:axId val="(\d+)"\s*\/>/g), m => m[1]));
    const resolvedChart = chartPart && axes.size ? chartXml.replace(/<c:(barChart|lineChart)>[\s\S]*?<\/c:\1>/g,
      plot => plot.replace(/<c:axId val="(\d+)"\s*\/>/g, (ref, id: string) => axes.has(id) ? ref : '')) : chartXml;
    const valid = drawingPart ? sanitized.replace(/<a:p>([\s\S]*?)<\/a:p>/g, (_, paragraph: string) => {
      let properties = '';
      const runs = paragraph.replace(/<a:pPr\b[^>]*(?:\/>|>[\s\S]*?<\/a:pPr>)/g, match => {
        if (!properties) properties = match;
        return '';
      });
      return `<a:p>${properties}${runs}</a:p>`;
    }) : resolvedChart;
    // PptxGenJS emits editable shapes but has no group API.
    const diagram = diagrams.get(file.name);
    const pointColors = chartColors.get(file.name);
    const grouped = diagram ? groupDiagramShapes(valid, diagram) : pointColors ? addNativeChartStyle(valid, pointColors) : valid;
    let packed = grouped;
    if (drawingPart) {
      const seen = new Set<number>();
      let max = Math.max(0, ...Array.from(grouped.matchAll(/<p:cNvPr id="(\d+)"/g), m => Number(m[1])));
      packed = grouped.replace(/<p:cNvPr id="(\d+)"/g, (attr, id: string) => {
        if (seen.has(Number(id))) return `<p:cNvPr id="${++max}"`;
        seen.add(Number(id));
        return attr;
      });
    }
    if (content !== packed) zip.file(file.name, packed);
  }));
  // PowerPoint for Mac repairs packages when the slide and notes masters own
  // the same theme part. Give the notes master its own copy of the final palette.
  const notesRels = zip.file('ppt/notesMasters/_rels/notesMaster1.xml.rels');
  const theme = zip.file('ppt/theme/theme1.xml');
  const manifest = zip.file('[Content_Types].xml');
  if (notesRels && theme && manifest && !zip.file('ppt/theme/theme2.xml')) {
    const rels = await notesRels.async('string');
    if (rels.includes('Target="../theme/theme1.xml"')) {
      zip.file('ppt/theme/theme2.xml', await theme.async('uint8array'));
      zip.file(notesRels.name, rels.replace('Target="../theme/theme1.xml"', 'Target="../theme/theme2.xml"'));
      zip.file(manifest.name, (await manifest.async('string')).replace('</Types>',
        '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>'));
    }
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function exportPitchV2Pptx(deck: PitchDeck, options: PitchExportOptions = {}): Promise<Uint8Array> {
  const model = preparePitchExportDeck(deck, options);
  const pptx = await createOfficePresentation({ author: 'Colliers PPT Studio', title: plainPitchText(normalizePitchSourceCopy(model.title, undefined, model.language)), subject: pitchCopy(model.language, '商务演示', 'Business presentation'), font: model.language === 'en' ? latin : zh });
  pptx.defineLayout({ name: 'PITCH_WIDE', width: inches(pitchCanvas.width), height: inches(pitchCanvas.height) });
  pptx.layout = 'PITCH_WIDE';
  const remoteDeadline = createPitchRemoteImageBudget();
  const diagrams = new Map<string, NativeDiagramGroup>();
  const chartStyles = new Map<number, (NativeChartStyle | undefined)[]>();
  for (const [index, original] of model.slides.entries()) {
    const data = normalizePitchSlideSource(original, model.language);
    const page = layoutPitchExportPage(model, data, index, options);
    const slide = pptx.addSlide();
    slide.background = { color: hex(page.palette.canvas) };
    if (data.speakerNotes?.trim()) slide.addNotes(plainPitchText(data.speakerNotes).trim());
    const newWaterfall = data.sourcePageIds?.length || model.generation?.pageSources?.[data.id] === 'ai'
      || (model.scenario === 'general-business' || model.scenario === 'general-document') && data.kind === 'chart-insight';
    const editableChart = page.marks.find(mark => mark.kind === 'chart' && isNativeVectorChart(mark.chart));
    const chartParts = editableChart?.kind === 'chart' ? layoutChartGraphic(editableChart.chart, editableChart.box, page, editableChart.showLegend)
      .filter(mark => mark.kind !== 'polygon' || new Set(mark.points.map(point => point.x)).size > 1
        && new Set(mark.points.map(point => point.y)).size > 1) : undefined;
    const originals = page.marks.flatMap(mark => mark === editableChart && chartParts ? chartParts
      : mark.kind === 'chart' && !newWaterfall && mark.chart.type === 'waterfall'
        ? layoutChartGraphic(mark.chart, mark.box, page, mark.showLegend) : [mark]);
    const { marks, project } = officeGeometry(data.kind, originals);
    // A full-height agenda or signature photograph sits behind a logo or caption.
    // Use the native background plane so editing foreground objects cannot select it.
    const backdrop = originals.findIndex(mark => mark.kind === 'image' && !mark.logo
      && mark.box.h === pitchCanvas.height && mark.box.x === 0 && mark.box.y === 0
      && (data.kind === 'agenda' || data.kind === 'closing-contact' && mark.box.w === pitchCanvas.width));
    const photo = originals[backdrop];
    const background = photo?.kind === 'image' ? await preparePitchImageMark(photo, page, remoteDeadline) : undefined;
    if (background) {
      const box = project(background.box);
      const layer = await sharp(background.data).resize(Math.round(box.w * 2), Math.round(box.h * 2), { fit: 'fill' }).toBuffer();
      const canvas = await sharp({ create: { width: pitchCanvas.width * 2, height: pitchCanvas.height * 2,
        channels: 3, background: page.palette.canvas } }).composite([{ input: layer, left: Math.round(box.x * 2),
        top: Math.round(box.y * 2) }]).jpeg({ quality: 94 }).toBuffer();
      slide.background = { data: pitchEmbeddedImage(canvas) };
    }
    const group = page.diagram ?? (editableChart?.kind === 'chart' && chartParts?.length
      ? { box: editableChart.box, marks: chartParts } : undefined);
    const groupedMarks = new Map<PitchMark, number>(group?.marks.map((mark, index) => [mark, index]));
    const slideChartStyles: (NativeChartStyle | undefined)[] = [];
    if (group) diagrams.set(`ppt/slides/slide${index + 1}.xml`, { box: project(group.box), count: group.marks.length, chart: Boolean(editableChart) });
    for (const [position, mark] of marks.entries()) {
      const previous = originals[position];
      if (background && (position === backdrop || position < backdrop && previous.kind === 'surface'
        && previous.box.x === 0 && previous.box.y === 0 && previous.box.h === pitchCanvas.height)) continue;
      const member = groupedMarks.get(originals[position]);
      const name = member === undefined ? {} : { objectName: `${diagramShapeName}${member + 1}` };
      switch (mark.kind) {
        case 'text': {
          const available = safeTextWidth(mark.box.w);
          const size = fitCompletePitchText(mark.text, available, safeTextWidth(mark.box.h),
            mark.size, estimatePitchTextWidth, mark.balanced, designSpec.minFontPx).size;
          const typeset = mark.fixedLines || mark.balanced || pitchProtectedRanges(plainPitchText(mark.text)).length > 0;
          const text = typeset
            ? wrapPitchTextRuns(mark.text, available, line => estimatePitchTextWidth(line, size), mark.balanced).map(encodePitchRuns).join('\n')
            : mark.text;
          slide.addText(textRuns(text, mark.serif, mark.emphasisColor ?? page.palette.accent), {
            ...toInches(mark.box), fontFace: fontFor(text, mark.serif), fontSize: Math.max(designSpec.minFontPx, size), color: hex(mark.color),
            ...(mark.outline && { outline: { color: hex(mark.outline), size: .75 } }),
            wrap: true, margin: 0, align: mark.align, bold: mark.bold, valign: 'top', ...name,
            ...(member !== undefined && { isTextBox: true }),
            fit: 'shrink', ...(typeset && text.includes('\n')
              ? { lineSpacing: size * pitchTextLeading, paraSpaceBefore: 0, paraSpaceAfter: 0 }
              : { lineSpacingMultiple: 1.13 }),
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
          // A zero-height connector can acquire a second diagonal in presentation viewers.
          if (!mark.dashed && (mark.y1 === mark.y2 || mark.x1 === mark.x2)) {
            const thickness = mark.thickness ?? .75;
            const horizontal = mark.y1 === mark.y2;
            slide.addShape(pptx.ShapeType.rect, {
              ...toInches({
                x: Math.min(mark.x1, mark.x2) - (horizontal ? 0 : thickness / 2),
                y: Math.min(mark.y1, mark.y2) - (horizontal ? thickness / 2 : 0),
                w: horizontal ? Math.abs(mark.x2 - mark.x1) : thickness,
                h: horizontal ? thickness : Math.abs(mark.y2 - mark.y1),
              }), ...name, line: { transparency: 100 }, fill: { color: hex(mark.color) },
            });
            break;
          }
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
          if (mark.preset) {
            // PptxGenJS writes rectRadius as the DrawingML 'adj' guide, in inches.
            slide.addShape(pptx.ShapeType[mark.preset], {
              ...toInches({ x, y, w, h }), ...name, rectRadius: mark.inset && inches(mark.inset),
              flipH: mark.flipH, flipV: mark.flipV, line: { transparency: 100 }, fill: { color: hex(mark.color) },
            });
            break;
          }
          {
            // The runtime supports custom geometry; the package enum types omit it.
            slide.addShape('custGeom' as PptxGenJS.ShapeType, {
              ...toInches({ x, y, w, h }), ...name,
              points: [...mark.points.map(point => ({ x: inches(point.x - x), y: inches(point.y - y) })), { close: true }],
              line: { transparency: 100 }, fill: { color: hex(mark.color) } });
            break;
          }
        }
        case 'image': {
          const original = originals[position];
          if (original.kind !== 'image') throw Error('PITCH_IMAGE_ORDER');
          const image = await preparePitchImageMark(original, page, remoteDeadline);
          if (!image) {
            if (!mark.logo && mark.background) slide.addShape(pptx.ShapeType.rect, {
              ...toInches(mark.box), line: { transparency: 100 }, fill: { color: hex(mark.background) },
            });
            break;
          }
          slide.addImage({ ...toInches(project(image.box)), data: pitchEmbeddedImage(image.data), altText: mark.media.alt });
          break;
        }
        case 'table': addTable(slide, mark, page); break;
        case 'chart': slideChartStyles.push(addChart(slide, mark, page, data.kind === 'decision-matrix')); break;
      }
    }
    if (slideChartStyles.some(Boolean)) chartStyles.set(index + 1, slideChartStyles);
  }
  return packPitchPptx(await pptx.write({ outputType: 'uint8array' }) as Uint8Array, diagrams, chartStyles, model.themeId);
}
