import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fontkit, { type Subset } from '@pdf-lib/fontkit';
import {
  PDFDocument, TextRenderingMode, clip, endPath, popGraphicsState, pushGraphicsState,
  rectangle, rgb, setLineWidth, setStrokingColor, setTextRenderingMode,
  type PDFFont, type PDFPage,
} from 'pdf-lib';
import { preparePitchExportImage } from './export-pptx';
import { isAdvancedChart, layoutChartGraphic } from './commercial-graphics';
import { layoutPitchPage, pitchCanvas, pitchChartScale, pitchTypography, type PitchBox, type PitchMark, type PitchPage } from './themes';
import { pitchDeckSchema, type PitchDeck } from './types';

const { width, height } = pitchCanvas;
const color = (hex: string) => rgb(
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
);
const closing = /^[，。！？；：、）】》〉」』％…,.!?;:%)\]}]/u;
const opening = /[（【《〈「『(\[{]$/u;
const wordOrGlyph = /[\p{Script=Latin}\d]+(?:[.\-/'’][\p{Script=Latin}\d]+)*|[^\S\n]+|./gu;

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

function wrapParagraph(text: string, available: number, measure: (text: string) => number): string[] {
  const words = (text.match(wordOrGlyph) ?? []).flatMap(word => measure(word) > available ? Array.from(word) : [word]);
  const lines: string[] = [];
  let start = 0;
  while (start < words.length) {
    let candidate = '';
    let end = start;
    let breakAt = start;
    for (; end < words.length; end++) {
      candidate += words[end];
      const trimmed = candidate.trim();
      if (measure(trimmed) > available) break;
      if (!opening.test(trimmed) && !closing.test(words[end + 1] ?? '')) breakAt = end + 1;
    }
    const next = end === words.length ? end : Math.max(breakAt > start ? breakAt : end, start + 1);
    lines.push(words.slice(start, next).join('').trim());
    start = next;
    while (start < words.length && !words[start].trim()) start++;
  }
  return lines.length ? lines : [''];
}

function pdfPainter(page: PDFPage, font: PDFFont) {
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
    const size = mark.size;
    const leading = size * 1.31;
    const baseline = size * 1.02;
    const maxLines = 1 + Math.floor((box.h - baseline - size * .19) / leading);
    if (maxLines < 1) return;
    const available = box.w - (bold ? .5 : .1);
    const lineWidth = (line: string) => measure(line, size);
    const lines = mark.text.replace(/\r\n?/g, '\n').split('\n').flatMap(line => wrapParagraph(line, available, lineWidth));
    if (lines.length > maxLines) {
      lines.length = maxLines;
      const last = Array.from(lines[maxLines - 1]);
      while (last.length && lineWidth(last.join('') + '…') > available) last.pop();
      lines[maxLines - 1] = last.join('').trimEnd() + '…';
    }
    const fill = color(mark.color);
    page.pushOperators(pushGraphicsState(), rectangle(box.x, height - box.y - box.h, box.w, box.h), clip(), endPath());
    if (bold) page.pushOperators(setStrokingColor(fill), setLineWidth(.23), setTextRenderingMode(TextRenderingMode.FillAndOutline));
    lines.forEach((line, i) => {
      if (!line) return;
      const lineW = lineWidth(line);
      const offset = align === 'center' ? (box.w - lineW) / 2 : align === 'right' ? box.w - lineW : 0;
      page.drawText(line, { font, size, color: fill, x: box.x + offset, y: height - box.y - baseline - i * leading });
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
  function surface({ box, color: shade, opacity, shape: kind }: Extract<PitchMark, { kind: 'surface' }>) {
    const { x, y, w, h } = box;
    if (kind === 'rectangle') return fill(box, shade, opacity);
    if (kind === 'circle') {
      return page.drawEllipse({ x: x + w / 2, y: height - y - h / 2, xScale: w / 2, yScale: h / 2, color: color(shade), opacity });
    }
    const r = Math.min(7, w / 2, h / 2);
    const shape = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
    page.drawSvgPath(shape, { x, y: height - y, color: color(shade), opacity, borderWidth: 0 });
  }

  function table(mark: Extract<PitchMark, { kind: 'table' }>, { palette }: PitchPage) {
    const { box, columns, rows, rowHeight, showHeader, highlightRows } = mark;
    const grid = showHeader ? [columns.map(({ label }) => label), ...rows] : rows;
    const size = showHeader && rowHeight >= 36 ? pitchTypography.table : pitchTypography.caption;
    const inset = showHeader ? 8 : 4;
    grid.forEach((row, i) => {
      const top = box.y + i * rowHeight;
      const header = showHeader && !i;
      const highlighted = highlightRows?.includes(i - Number(showHeader));
      let x = box.x;
      row.forEach((cell, j) => {
        const { width, numeric } = columns[j];
        const lines = cell.split('\n').flatMap(value => wrapParagraph(value, width - 2 * inset, line => measure(line, size)));
        const textHeight = size * 1.21 + (lines.length - 1) * size * 1.31;
        const padding = Math.max((rowHeight - textHeight) / 2, 1);
        write(cell, { x: x + inset, y: top + padding, w: width - 2 * inset, h: rowHeight - 2 * padding + .1 },
          highlighted && !j ? palette.accent : palette.ink, size, numeric ? 'right' : 'left', header || Boolean(highlighted && !j));
        x += width;
      });
      line(box.x, top + rowHeight, box.x + box.w, top + rowHeight, palette.line, .75);
    });
  }

  function chart(mark: Extract<PitchMark, { kind: 'chart' }>, { palette, chartColors }: PitchPage) {
    const { chart, box } = mark;
    const { min, max, unit } = pitchChartScale(chart);
    const plot = { x: box.x + 48, y: box.y + 9, w: box.w - 57, h: box.h - 73 };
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
      write(axisLabel(value), { x: box.x, y: top - 7, w: 40, h: 15 }, palette.secondary, labelSize, 'right');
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
          if (value !== 0) fill({ x, y: Math.min(y(start), y(end)), w: barWidth, h: Math.abs(y(end) - y(start)) }, chartColors[j]);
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
            write(axisLabel(value), { x: position(i) - step / 2, y: labelY, w: step, h: 16 }, palette.ink, labelSize, 'center');
          }
        });
      });
    }

    const legendStep = box.w / chart.series.length;
    chart.series.forEach(({ name }, i) => {
      const w = Math.min(legendStep - 26, measure(name, labelSize));
      const x = box.x + legendStep * (i + .5) - (w + 18) / 2;
      const top = box.y + box.h - 23;
      fill({ x, y: top + 4, w: 10, h: 7 }, chartColors[i]);
      write(name, { x: x + 17, y: top, w: legendStep - 20, h: 28 }, palette.ink, labelSize);
    });
  }
  return { text, line, fill, surface, table, chart };
}

export async function exportPitchV2Pdf(deck: PitchDeck): Promise<Uint8Array> {
  const model = pitchDeckSchema.parse(deck);
  const document = await PDFDocument.create();
  document.registerFontkit(pitchFontkit);
  document.setTitle(model.title);
  document.setSubject(model.language === 'en' ? 'Office selection and leasing' : model.language === 'bilingual' ? '选址与租赁 / Office selection and leasing' : '选址与租赁提案');
  document.setLanguage(model.language === 'en' ? 'en-US' : 'zh-CN');
  const prefix = Array.from({ length: 6 }, () => String.fromCharCode(65 + randomInt(26))).join('');
  const font = await document.embedFont(await readFile(path.join(process.cwd(), 'private/chart-fonts/NotoSansSC-PdfRegular.ttf')), {
    subset: true, customName: `${prefix}+NotoSansSC-Regular`,
  });
  for (const [index, slide] of model.slides.entries()) {
    const layout = layoutPitchPage(model, slide, index);
    const page = document.addPage([width, height]);
    const draw = pdfPainter(page, font);
    draw.fill({ x: 0, y: 0, w: width, h: height }, layout.palette.canvas);
    const marks = layout.marks.flatMap(mark => mark.kind === 'chart' && isAdvancedChart(mark.chart)
      ? layoutChartGraphic(mark.chart, mark.box, layout, mark.showLegend) : [mark]);
    for (const mark of marks) {
      switch (mark.kind) {
        case 'text': draw.text(mark); break;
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
          const { data, box } = await preparePitchExportImage(mark.media, mark.box, mark.background ?? layout.palette.canvas, mark.shade, mark.shadeDirection);
          page.drawImage(await document.embedJpg(data), { x: box.x, y: height - box.y - box.h, width: box.w, height: box.h });
          break;
        }
      }
    }
  }
  return document.save();
}
