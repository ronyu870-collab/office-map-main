import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type PptxGenJS from 'pptxgenjs';
import { createOfficePresentation } from '@/src/lib/intelligence/query/officePresentation';
import { layoutPitchPage, pitchCanvas, pitchChartScale, pitchHeroShade, pitchTypography, type PitchBox, type PitchMark, type PitchPage } from './themes';
import { pitchDeckSchema, type PitchDeck, type PitchMedia } from './types';

const hex = (color: string) => color.slice(1);
const inches = (points: number) => points / 72;
const toInches = ({ x, y, w, h }: PitchBox) => ({ x: inches(x), y: inches(y), w: inches(w), h: inches(h) });
const { zh, latin } = pitchTypography.fonts;
const eastAsian = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;
const fontFor = (text: string) => eastAsian.test(text) ? zh : latin;

function textRuns(text: string): PptxGenJS.TextProps[] {
  return text.split(/\r?\n/).flatMap((line, index, lines) => {
    const parts = line.match(/[\p{Script=Han}\u3000-\u303f\uff00-\uffef]+|[^\p{Script=Han}\u3000-\u303f\uff00-\uffef]+/gu) ?? [''];
    return parts.map((part, i) => ({
      text: part,
      options: { fontFace: fontFor(part), lang: eastAsian.test(part) ? 'zh-CN' : 'en-US', breakLine: i === parts.length - 1 && index < lines.length - 1 },
    }));
  });
}

const maxImageBytes = 20 * 1024 * 1024;
const dataImage = /^data:image\/(png|jpeg|webp);base64,([a-z\d+/]+={0,2})$/i;

function localPitchImagePath(src: string) {
  const relative = decodeURIComponent(src).replace(/^\/(?!\/)/, '');
  if (/[:\\?#\x00-\x1f]/.test(relative) || relative.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('图片路径必须位于 public 目录下');
  }
  return relative;
}

export function isPitchExportImageSource(src: string) {
  if (/^data:/i.test(src)) {
    const match = dataImage.exec(src);
    return !!match && match[2].length <= Math.ceil(maxImageBytes / 3) * 4 && match[2].length % 4 === 0;
  }
  try { return !!localPitchImagePath(src); } catch { return false; }
}

async function readPitchImage(src: string) {
  if (/^data:/i.test(src)) {
    const match = dataImage.exec(src);
    if (!match || match[2].length > Math.ceil(maxImageBytes / 3) * 4 || match[2].length % 4) {
      throw new Error('图片须为有效的 PNG、JPEG 或 WebP data URL');
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.toString('base64') !== match[2] || buffer.length > maxImageBytes) throw new Error('图片编码无效或过大');
    return { buffer, format: match[1].toLowerCase() };
  }

  const relative = localPitchImagePath(src);
  const root = await realpath(path.join(process.cwd(), 'public'));
  const file = await realpath(path.join(root, relative));
  const fromRoot = path.relative(root, file);
  if (!fromRoot || fromRoot === '..' || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
    throw new Error('图片路径必须位于 public 目录下');
  }
  const info = await stat(file);
  if (!info.isFile() || info.size > maxImageBytes) throw new Error('图片文件无效或过大');
  return { buffer: await readFile(file) };
}

/** Prepare the same proportionate embedded photo for both Office and PDF. */
export async function preparePitchExportImage(media: PitchMedia, box: PitchBox, background: string, shade?: string) {
  const { buffer, format } = await readPitchImage(media.src);
  const input = sharp(buffer, { limitInputPixels: 32_000_000 });
  const metadata = await input.metadata();
  if (!['png', 'jpeg', 'webp'].includes(metadata.format ?? '') || (format && format !== metadata.format)) {
    throw new Error('图片内容必须为 PNG、JPEG 或 WebP');
  }
  const fit = media.fit ?? 'cover';
  const width = Math.round(box.w * 2);
  const height = Math.round(box.h * 2);
  const resized = input.autoOrient().resize({ width, height, fit: fit === 'contain' ? 'inside' : 'cover' }).flatten({ background });
  if (shade && fit === 'cover') {
    const stops = pitchHeroShade.map(([offset, opacity]) => `<stop offset="${offset}%" stop-color="${shade}" stop-opacity="${opacity}"/>`).join('');
    const gradient = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="shade" x2="0" y2="1">${stops}</linearGradient></defs><rect width="100%" height="100%" fill="url(#shade)"/></svg>`);
    const photo = await resized.png().toBuffer();
    const data = await sharp(photo).composite([{ input: gradient }]).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
    return { data, box };
  }
  const { data, info } = await resized.jpeg({ quality: 88, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  if (fit === 'cover') return { data, box };
  const scale = Math.min(box.w / info.width, box.h / info.height);
  const w = info.width * scale;
  const h = info.height * scale;
  return { data, box: { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h } };
}

function addTable(slide: PptxGenJS.Slide, mark: Extract<PitchMark, { kind: 'table' }>, { palette, highlightSoft }: PitchPage) {
  const { box, columns, rows, rowHeight, showHeader, highlightRows } = mark;
  const header = columns.map(({ label }) => label);
  const grid = (showHeader ? [header, ...rows] : rows).map((row, i) => {
    const isHeader = showHeader && !i;
    const highlighted = highlightRows?.includes(i - Number(showHeader));
    return row.map((cell, j) => ({
      text: textRuns(cell),
      options: {
        align: columns[j].numeric ? 'right' as const : 'left' as const,
        bold: isHeader || (highlighted && !j),
        color: hex(highlighted && !j ? palette.accent : palette.ink),
        fill: { color: hex(isHeader ? palette.soft : highlighted ? highlightSoft : i % 2 ? palette.surface : palette.canvas) },
      },
    }));
  });
  const border: PptxGenJS.BorderProps = { type: 'none' };
  slide.addTable(grid, {
    ...toInches(box), colW: columns.map(column => inches(column.width)), rowH: inches(rowHeight),
    border: [border, border, { type: 'solid', color: hex(palette.line), pt: .5 }, border],
    color: hex(palette.ink), fontFace: zh,
    autoPage: false, fontSize: showHeader ? pitchTypography.table : pitchTypography.caption,
    margin: showHeader ? [2, 8, 2, 8] : [1, 4, 1, 4], valign: 'middle',
  });
}

function addChart(slide: PptxGenJS.Slide, mark: Extract<PitchMark, { kind: 'chart' }>, { palette, chartColors }: PitchPage) {
  const { chart, box } = mark;
  const { min, max, unit } = pitchChartScale(chart);
  const formatCode = unit >= 1 ? '#,##0.##' : '0.###';
  slide.addChart(chart.type, chart.series.map(({ name, values }) => ({
    name, values, labels: chart.categories,
  })), {
    ...toInches(box),
    chartColors: chartColors.map(hex),
    chartArea: { fill: { color: hex(palette.canvas) } },
    plotArea: { fill: { color: hex(palette.canvas) } },
    showLegend: true, legendPos: 'b', legendFontFace: fontFor(chart.series.map(({ name }) => name).join('')),
    legendColor: hex(palette.secondary), legendFontSize: pitchTypography.caption,
    catAxisLabelColor: hex(palette.secondary), catAxisLabelFontSize: pitchTypography.caption,
    catAxisLabelFontFace: fontFor(chart.categories.join('')), catAxisLabelPos: 'low',
    catAxisLineColor: hex(palette.line), catAxisMajorTickMark: 'none',
    valAxisLabelColor: hex(palette.secondary), valAxisLabelFontSize: pitchTypography.caption, valAxisLabelFontFace: latin,
    valAxisMinVal: min, valAxisMaxVal: max, valAxisMajorUnit: unit, valAxisLabelFormatCode: formatCode,
    valAxisLineShow: false, valAxisMajorTickMark: 'none',
    valGridLine: { color: hex(palette.line), size: .6 },
    catGridLine: { style: 'none' },
    barDir: 'col', barGrouping: chart.stacked ? 'stacked' : 'clustered', barGapWidthPct: 75,
    lineSize: 2.3, lineDataSymbol: 'circle', lineDataSymbolSize: 5,
    ...(chart.type === 'line' && chart.categories.length <= 4 && chart.series.length <= 2 ? {
      showValue: true, dataLabelPosition: 't', dataLabelFontFace: latin,
      dataLabelFontSize: pitchTypography.caption, dataLabelColor: hex(palette.ink), dataLabelFormatCode: formatCode,
    } : {}),
  });
}

export async function exportPitchV2Pptx(deck: PitchDeck): Promise<Uint8Array> {
  const model = pitchDeckSchema.parse(deck);
  const pptx = await createOfficePresentation({ author: 'Colliers Pitch Studio', title: model.title, subject: '选址与租赁提案', font: zh });
  pptx.defineLayout({ name: 'PITCH_WIDE', width: inches(pitchCanvas.width), height: inches(pitchCanvas.height) });
  pptx.layout = 'PITCH_WIDE';
  for (const [index, data] of model.slides.entries()) {
    const page = layoutPitchPage(model, data, index);
    const slide = pptx.addSlide();
    slide.background = { color: hex(page.palette.canvas) };
    for (const mark of page.marks) {
      switch (mark.kind) {
        case 'text':
          slide.addText(textRuns(mark.text), {
            ...toInches(mark.box), fontFace: fontFor(mark.text), fontSize: mark.size, color: hex(mark.color),
            margin: 0, align: mark.align, bold: mark.bold, valign: 'top', fit: 'shrink', lineSpacingMultiple: 1.13,
          });
          break;
        case 'surface': {
          const shape = mark.shape === 'circle' ? pptx.ShapeType.ellipse
            : mark.shape === 'rectangle' ? pptx.ShapeType.rect : pptx.ShapeType.roundRect;
          slide.addShape(shape, {
            ...toInches(mark.box), rectRadius: .09,
            line: { transparency: 100 },
            fill: { color: hex(mark.color), transparency: mark.opacity === undefined ? undefined : Math.round(100 * (1 - mark.opacity)) },
          });
          break;
        }
        case 'line':
          slide.addShape(pptx.ShapeType.line, {
            x: inches(mark.x1), y: inches(mark.y1), w: inches(mark.x2 - mark.x1), h: inches(mark.y2 - mark.y1),
            line: { color: hex(mark.color), width: .65 },
          });
          break;
        case 'image': {
          const image = await preparePitchExportImage(mark.media, mark.box, mark.background ?? page.palette.canvas, mark.shade);
          slide.addImage({ ...toInches(image.box), data: `data:image/jpeg;base64,${image.data.toString('base64')}`, altText: mark.media.alt });
          break;
        }
        case 'table': addTable(slide, mark, page); break;
        case 'chart': addChart(slide, mark, page); break;
      }
    }
  }
  return new Uint8Array(await pptx.write({ outputType: 'uint8array', compression: true }) as Uint8Array);
}
