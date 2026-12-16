import { safeTextWidth } from '@/src/lib/shared-intelligence/design/spec';
import { pitchTextRuns, plainPitchText, slicePitchRuns } from './emphasis';
import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fontkit, { type Subset } from '@pdf-lib/fontkit';
import {
  PDFDocument, TextRenderingMode, clip, endPath, popGraphicsState, pushGraphicsState,
  rectangle, rgb, setLineWidth, setStrokingColor, setTextRenderingMode,
  type PDFFont, type PDFPage,
} from 'pdf-lib';
import { createPitchRemoteImageBudget, preparePitchImageMark } from './export-pptx';
import { layoutPitchExportPage, preparePitchExportDeck, type PitchExportOptions } from './export-content';
import { isAdvancedChart, layoutChartGraphic, pitchBarSeriesColor, pitchChartPointColor } from './commercial-graphics';
import { pitchCanvas, pitchChartScale, pitchTypography, type PitchBox, type PitchMark, type PitchPage } from './themes';
import { estimatePitchTextWidth, fitCompletePitchText, pitchTextLeading, wrapPitchParagraph } from './text-layout';
import type { PitchDeck } from './types';
import { pitchCopy } from './locale';
import { paginatePitchTimelines } from './visual-audit';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { configuredPdfAdapter, findChrome } from '@/src/lib/pdf/wysiwygPdf';
import { pitchSlideImages } from './image-source';

const { width, height } = pitchCanvas;
const color = (hex: string) => rgb(
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
);
type TextMark = Extract<PitchMark, { kind: 'text' }>;

interface GlyphBytes extends Uint8Array {
  constructor: { alloc(length: number): GlyphBytes };
}

interface TrueTypeSubset extends Subset {
  offset: number;
  glyf: GlyphBytes[];
  _addGlyph(id: number): number;
}

const pitchFontkit = {
  create(bytes: Uint8Array, postscriptName?: string) {
    const font = fontkit.create(bytes, postscriptName);
    const createSubset = font.createSubset.bind(font);
    font.createSubset = () => {
      const subset = createSubset() as TrueTypeSubset;
      const addGlyph = subset._addGlyph;
      // Fontkit 1.1.1 emits short loca offsets for small subsets. Those offsets
      // are in two-byte units, while the source's long loca permits odd glyph lengths.
      // Pad each outline before fontkit records the next offset.
      subset._addGlyph = function (id) {
        const index = addGlyph.call(this, id);
        if (this.offset % 2) {
          const unpadded = this.glyf[index];
          const padded = unpadded.constructor.alloc(unpadded.length + 1);
          padded.set(unpadded);
          this.glyf[index] = padded;
          this.offset++;
        }
        return index;
      };
      return subset;
    };
    return font;
  },
};

function pdfPainter(page: PDFPage, font: PDFFont, accent: string) {
  const sizes = new Map<string, number>();
  const measure = (text: string, size: number) => {
    let unscaled = sizes.get(text);
    if (unscaled === undefined) {
      unscaled = font.widthOfTextAtSize(text, 1);
      sizes.set(text, unscaled);
    }
    return size * unscaled;
  };

  function text(mark: TextMark) {
    const { box, bold, align } = mark;
    const available = mark.fixedLines || mark.balanced ? safeTextWidth(box.w) : box.w - (bold ? .5 : .1);
    // Match the presentation line breaks unless the embedded font needs more room.
    const shared = mark.fixedLines || mark.balanced
      ? fitCompletePitchText(mark.text, available, box.h, mark.size, estimatePitchTextWidth, mark.balanced, mark.minSize ?? Math.min(12, mark.size))
      : undefined;
    const fit = shared?.fits && shared.lines.every(line => measure(line, shared.size) <= available)
      ? shared : fitCompletePitchText(mark.text, available, box.h, mark.size, measure, mark.balanced, mark.minSize ?? Math.min(12, mark.size));
    // A reserved width is a preference. Try the full box before refusing
    // export, never discard the final lines or append an ellipsis.
    const measured = fit.fits ? fit : fitCompletePitchText(mark.text, box.w - (bold ? .5 : .1), box.h,
      mark.size, measure, mark.balanced, mark.minSize ?? Math.min(12, mark.size));
    if (!measured.fits) throw Error('PITCH_TEXT_OVERFLOW');
    const { size, lines } = measured;
    const leading = size * pitchTextLeading;
    const baseline = size * 1.02;
    const lineWidth = (line: string) => measure(line, size);
    const runs = pitchTextRuns(mark.text.replace(/\r\n?/g, '\n'));
    const plain = runs.map(run => run.text).join('');
    page.pushOperators(pushGraphicsState(), rectangle(box.x, height - box.y - box.h, box.w, box.h), clip(), endPath());
    let start = 0;
    lines.forEach((line, i) => {
      const offset = plain.indexOf(line, start);
      const segments = slicePitchRuns(runs, offset, offset + line.length);
      start = offset + line.length;
      const lineW = segments.reduce((total, run) => total + lineWidth(run.text), 0);
      let x = box.x + (align === 'center' ? (box.w - lineW) / 2 : align === 'right' ? box.w - lineW : 0);
      for (const run of segments) {
        const fill = color(run.emphasis ? mark.emphasisColor ?? accent : mark.color);
        page.pushOperators(pushGraphicsState());
        if (mark.outline) page.pushOperators(setStrokingColor(color(mark.outline)), setLineWidth(.8), setTextRenderingMode(TextRenderingMode.Outline));
        else if (bold || run.emphasis) page.pushOperators(setStrokingColor(fill), setLineWidth(Math.min(.85, size * .025)), setTextRenderingMode(TextRenderingMode.FillAndOutline));
        page.drawText(run.text, { font, size, color: fill, x, y: height - box.y - baseline - i * leading });
        page.pushOperators(popGraphicsState());
        x += lineWidth(run.text);
      }
    });
    page.pushOperators(popGraphicsState());
  }

  function write(value: string, box: PitchBox, fill: string, size: number, align: TextMark['align'] = 'left', bold = false) {
    text({ kind: 'text', text: value, box, color: fill, align, size, bold });
  }
  function line(x1: number, y1: number, x2: number, y2: number, fill: string, thickness = .75, dashed = false) {
    page.drawLine({ start: { x: x1, y: height - y1 }, end: { x: x2, y: height - y2 }, color: color(fill), thickness,
      ...(dashed && { dashArray: [4, 3] }) });
  }
  function fill({ x, y, w, h }: PitchBox, shade: string, opacity?: number) {
    page.drawRectangle({ x, y: height - y - h, width: w, height: h, color: color(shade), opacity });
  }
  function surface({ box, color: shade, opacity, shape: kind, stroke }: Extract<PitchMark, { kind: 'surface' }>) {
    const { x, y, w, h } = box;
    if (kind === 'rectangle') return fill(box, shade, opacity);
    if (kind === 'circle') {
      return page.drawEllipse({ x: x + w / 2, y: height - y - h / 2, xScale: w / 2, yScale: h / 2, color: color(shade), opacity,
        ...(stroke && { borderColor: color(stroke), borderWidth: .75 }) });
    }
    const r = Math.min(7, w / 2, h / 2);
    const shape = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
    page.drawSvgPath(shape, { x, y: height - y, color: color(shade), opacity, borderWidth: 0 });
  }

  function table(mark: Extract<PitchMark, { kind: 'table' }>, { palette, highlightSoft }: PitchPage) {
    const { box, columns, rows, rowHeight, showHeader, highlightRows } = mark;
    const grid = showHeader ? [columns.map(({ label }) => label), ...rows] : rows;
    const size = showHeader ? pitchTypography.table : pitchTypography.caption;
    const inset = showHeader ? 8 : 4;
    grid.forEach((row, i) => {
      const top = box.y + i * rowHeight;
      const header = showHeader && !i;
      const highlighted = highlightRows?.includes(i - Number(showHeader));
      if (highlighted) fill({ x: box.x, y: top, w: box.w, h: rowHeight }, highlightSoft);
      let x = box.x;
      row.forEach((cell, j) => {
        const { width, numeric } = columns[j];
        const bold = header || Boolean(highlighted && !j);
        const usableWidth = width - 2 * inset - (bold ? .5 : .1);
        const value = plainPitchText(cell);
        const normalized = value.normalize('NFKC').trim();
        const amount = !header && /^[+−-]?\s*(?:[¥$€£]|人民币|RMB|CNY|USD)?\s*[+−-]?\d[\d,]*(?:\.\d+)?(?:\s*(?:%|‰|元|万元|人民币|CNY|RMB|USD))?$/iu.test(normalized);
        // Numeric tokens are indivisible, including their sign and precision.
        const fittedSize = amount && value ? Math.min(size, usableWidth / measure(value, 1)) : size;
        const lines = amount ? [value] : value.split('\n').flatMap(line => wrapPitchParagraph(line, usableWidth, word => measure(word, size)));
        const textHeight = fittedSize * (1.21 + (lines.length - 1) * 1.31);
        const padding = Math.max((rowHeight - textHeight) / 2, 1);
        write(cell, { x: x + inset, y: top + padding, w: width - 2 * inset, h: rowHeight - 2 * padding + .1 },
          highlighted && !j ? palette.accent : palette.ink, fittedSize, numeric || amount ? 'right' : 'left', bold);
        x += width;
      });
      line(box.x, top + rowHeight, box.x + box.w, top + rowHeight, header ? palette.secondary : palette.line, .75);
    });
  }

  function chart(mark: Extract<PitchMark, { kind: 'chart' }>, layout: PitchPage) {
    const { chart, box } = mark;
    const { palette, chartColors } = layout;
    const { min, max, unit } = pitchChartScale(chart);
    const axisWidth = Math.max(40, ...[min, max].map(value =>
      Math.ceil(measure(value.toLocaleString('en-US'), pitchTypography.caption)) + 8));
    const plot = { x: box.x + axisWidth + 8, y: box.y + 9, w: box.w - axisWidth - 17, h: box.h - 73 };
    const bottom = plot.y + plot.h;
    const step = plot.w / chart.categories.length;
    const position = (i: number) => plot.x + step * (i + .5);
    const y = (value: number) => plot.y + plot.h * (max - value) / (max - min);
    const axisLabel = (value: number) => Number(value.toPrecision(12)).toLocaleString('en-US', {
      maximumFractionDigits: Math.min(20, Math.max(2, 2 - Math.floor(Math.log10(unit)))),
    });
    const labelSize = pitchTypography.caption;
    const ticks = Math.round((max - min) / unit);
    for (let tick = 0; tick <= ticks; tick++) {
      const value = min + tick * unit;
      const top = y(value);
      line(plot.x, top, plot.x + plot.w, top, palette.line);
      write(axisLabel(value), { x: box.x, y: top - 9, w: axisWidth, h: 20 }, palette.secondary, labelSize, 'right');
    }

    chart.categories.forEach((category, i) => {
      write(category, { x: plot.x + i * step + 2, y: bottom + 9, w: step - 4, h: 32 }, palette.secondary, labelSize, 'center');
    });
    if (chart.type === 'bar') {
      const groupWidth = step * .64;
      const barWidth = chart.stacked ? groupWidth : groupWidth / chart.series.length;
      chart.categories.forEach((_, i) => {
        let positive = 0;
        let negative = 0;
        chart.series.forEach(({ values }, j) => {
          const value = values[i];
          const start = chart.stacked ? (value < 0 ? negative : positive) : 0;
          const end = start + value;
          const x = position(i) - groupWidth / 2 + (chart.stacked ? 0 : barWidth * j);
          if (value !== 0) fill({ x, y: Math.min(y(start), y(end)), w: barWidth, h: Math.abs(y(end) - y(start)) }, pitchChartPointColor(chart, layout, i, j));
          if (value < 0) negative += value;
          else positive += value;
        });
      });
    } else {
      chart.series.forEach(({ values }, j) => {
        values.forEach((value, i) => {
          if (i) line(position(i - 1), y(values[i - 1]), position(i), y(value), chartColors[j], 2.1);
        });
        values.forEach((value, i) => {
          page.drawCircle({ x: position(i), y: height - y(value), size: 2.8, color: color(chartColors[j]) });
          if (chart.categories.length <= 4 && chart.series.length <= 2) {
            const near = chart.series.some((series, k) => j !== k && Math.abs(y(series.values[i]) - y(value)) < 20);
            const labelY = y(value) + (near && j === 1 ? 5 : -19);
            write(axisLabel(value), { x: position(i) - step / 2, y: labelY, w: step, h: 20 }, palette.ink, labelSize, 'center');
          }
        });
      });
    }

    const legendStep = box.w / chart.series.length;
    chart.series.forEach(({ name }, i) => {
      const w = Math.min(legendStep - 26, measure(name, labelSize));
      const x = box.x + legendStep * (i + .5) - (w + 18) / 2;
      const top = box.y + box.h - 23;
      fill({ x, y: top + 4, w: 10, h: 7 }, chart.type === 'bar' ? pitchBarSeriesColor(chart, layout, i) : chartColors[i]);
      write(name, { x: x + 17, y: top, w: legendStep - 20, h: 28 }, palette.ink, labelSize);
    });
  }
  return { text, line, fill, surface, table, chart };
}

export async function exportPitchV2Pdf(deck: PitchDeck, options: PitchExportOptions = {}): Promise<Uint8Array> {
  const model = preparePitchExportDeck(deck, options);
  try {
    // Avoid a second remote image budget when Chromium is absent.
    if (model.slides.some(slide => pitchSlideImages(slide).some(media => media && isMediaImageUrl(media.src)))
      && configuredPdfAdapter() === 'local_chrome') await findChrome();
    const { printPitchDeck } = await import('./print-slides');
    return await printPitchDeck(model, options);
  } catch (error) {
    if (!(error instanceof Error && error.message === 'CHROME_NOT_INSTALLED')) throw error;
    return drawPitchPdf(deck, options);
  }
}

export async function drawPitchPdf(deck: PitchDeck, options: PitchExportOptions = {}): Promise<Uint8Array> {
  const model = preparePitchExportDeck(deck, options);
  const document = await PDFDocument.create();
  document.registerFontkit(pitchFontkit);
  document.setTitle(plainPitchText(model.title));
  document.setSubject(pitchCopy(model.language, '商务演示', 'Business presentation'));
  document.setLanguage(model.language === 'en' ? 'en-US' : 'zh-CN');
  const prefix = Array.from({ length: 6 }, () => String.fromCharCode(65 + randomInt(26))).join('');
  const font = await document.embedFont(await readFile(path.join(process.cwd(), 'private/chart-fonts/NotoSansSC-PdfRegular.ttf')), {
    subset: true, customName: `${prefix}+NotoSansSC-Regular`,
  });
  const paged = paginatePitchTimelines(model, undefined, (text, size) => font.widthOfTextAtSize(text, size));
  let serif: { font: PDFFont; supported: Set<number> } | undefined;
  const remoteDeadline = createPitchRemoteImageBudget();
  for (const [index, slide] of paged.slides.entries()) {
    const layout = layoutPitchExportPage(model, slide, index, options);
    const page = document.addPage([width, height]);
    const draw = pdfPainter(page, font, layout.palette.accent);
    draw.fill({ x: 0, y: 0, w: width, h: height }, layout.palette.canvas);
    const marks = layout.marks.flatMap(mark => mark.kind === 'chart' && isAdvancedChart(mark.chart)
      ? layoutChartGraphic(mark.chart, mark.box, layout, mark.showLegend) : [mark]);
    let serifDraw: ReturnType<typeof pdfPainter> | undefined;
    for (const mark of marks) {
      switch (mark.kind) {
        case 'text': {
          if (!mark.serif) {
            draw.text(mark);
            break;
          }
          if (!serif) {
            const face = await document.embedFont(await readFile(path.join(process.cwd(), 'private/pitch-fonts/NotoSerifSC-Pitch.ttf')), {
              subset: true, customName: `${prefix}+NotoSerifSC-Regular`,
            });
            serif = { font: face, supported: new Set(face.getCharacterSet()) };
          }
          // Keep a whole title in one face and measure it with that same font.
          const { supported } = serif;
          if (Array.from(plainPitchText(mark.text)).every(c => /[\r\n]/.test(c) || supported.has(c.codePointAt(0)!))) {
            serifDraw ??= pdfPainter(page, serif.font, layout.palette.accent);
            serifDraw.text(mark);
          } else draw.text(mark);
          break;
        }
        case 'line': draw.line(mark.x1, mark.y1, mark.x2, mark.y2, mark.color, mark.thickness, mark.dashed); break;
        case 'surface': draw.surface(mark); break;
        case 'polygon': {
          const [first, ...rest] = mark.points;
          page.drawSvgPath(`M ${first.x} ${first.y} ${rest.map(point => `L ${point.x} ${point.y}`).join(' ')} Z`,
            { x: 0, y: height, color: color(mark.color), borderWidth: 0 });
          break;
        }
        case 'table': draw.table(mark, layout); break;
        case 'chart': draw.chart(mark, layout); break;
        case 'image': {
          const image = await preparePitchImageMark(mark, layout, remoteDeadline);
          if (!image) {
            if (!mark.logo && mark.background) draw.fill(mark.box, mark.background);
            break;
          }
          const { data, box } = image;
          page.drawImage(await (mark.logo ? document.embedPng(data) : document.embedJpg(data)), { x: box.x, y: height - box.y - box.h, width: box.w, height: box.h });
          break;
        }
      }
    }
  }
  return document.save();
}
