import { normalizePitchSlideSource, normalizePitchSourceCopy } from './provenance';
import { PDFDocument } from 'pdf-lib';
import { preservePrintedChinese } from './pdf-text';
import { pitchChartPointColor, stackedLegendColors } from './commercial-graphics';
import { boxStyle, displaySize, slideTextLayout } from './slide-style';
import { pitchTextRuns, plainPitchText } from './emphasis';
import { withLocalChromePrinter, wysiwygPdf } from '@/src/lib/pdf/wysiwygPdf';
import { pitchCanvas, pitchTypography, type PitchPage, type PitchMark, type PitchBox } from './themes';
import { presentationPageFromSlide, type PresentationDeck } from './presentation';
import { createPitchRemoteImageBudget, pitchEmbeddedImage, preparePitchImageMark } from './export-pptx';
import type { PitchDeck } from './types';
import { layoutPitchExportPage, type PitchExportOptions } from './export-content';

export const pitchPrintCss = '<style>@page { size: 13.333in 7.5in; margin: 0; }*{box-sizing:border-box}body{margin:0}' +
  // Keep Latin words searchable instead of splitting fi/fl ligatures into independent text runs.
  'article{font-variant-ligatures:none;position:relative;width:13.333in;height:7.5in;container-type:inline-size;overflow:hidden;break-inside:avoid}article+article{break-before:page}' +
  '.mark,.copy{position:absolute;overflow:hidden}.copy{white-space:pre-wrap;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}' +
  'article img,article>svg{position:absolute;inset:0;width:100%;height:100%}img{object-fit:contain}' +
  'table{width:100%;table-layout:fixed;border-collapse:collapse;line-height:1.2;white-space:pre-line}' +
  'td,th{text-align:left;padding:0 .6cqw;border-bottom:.075cqw solid var(--page-rule);overflow-wrap:anywhere}' +
  '[data-numeric=true]{text-align:right}tr[data-highlight=true] td:first-child{color:var(--page-accent);font-weight:600}' +
  // Inline SVG reserves the font descender below its baseline in Chrome.
  '.plot{line-height:0}.plot>svg{display:block;width:100%;height:100%}</style>';

const css = pitchPrintCss;
// macOS Chrome splits PingFang into many Type 3 fonts. Prefer a single CJK
// TrueType face when present so a title remains one searchable line.
const printFonts = pitchTypography.fonts.web.replace('"PingFang SC"', '"STHeiti", "PingFang SC"');
const escape = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const position = (box: PitchBox) => Object.entries(boxStyle(box)).map(([key, value]) => key + ':' + value).join(';');
function frame(page: PresentationDeck['slides'][number], charts = '') {
  const { palette } = page;
  const copy = (value: string, accent = palette.accent) => pitchTextRuns(value).map(run => run.emphasis
    ? '<strong style="color:' + accent + '">' + escape(run.text) + '</strong>' : escape(run.text)).join('');
  const html = page.marks.map(mark => {
    if (mark.kind === 'line' || mark.kind === 'polygon') {
      const svg = mark.kind === 'line' ? '<line x1="' + mark.x1 + '" y1="' + mark.y1 + '" x2="' + mark.x2
        + '" y2="' + mark.y2 + '" stroke="' + mark.color + '" stroke-width="' + (mark.thickness ?? .75)
        + '"' + (mark.dashed ? ' stroke-dasharray="4 3"' : '') + '/>' :
        '<polygon fill="' + mark.color + '" points="' + mark.points.map(p => p.x + ',' + p.y).join(' ') + '"/>';
      return '<svg viewBox="0 0 960 540">' + svg + '</svg>';
    }
    const style = position(mark.box);
    if (mark.kind === 'text') {
      const { text, leading } = slideTextLayout(mark);
      return '<div class="copy" style="' + style + ';font-size:' + displaySize(mark.size) + ';line-height:' + leading
        + ';color:' + mark.color + ';text-align:' + mark.align + ';font-weight:' + (mark.bold ? 600 : 400) + '">'
        + copy(text, mark.emphasisColor) + '</div>';
    }
    if (mark.kind === 'image') {
      if (!/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(mark.media.src)) throw Error('INVALID_PRINT_IMAGE');
      return '<div class="mark" style="' + style + '"><img alt="" src="' + mark.media.src + '"></div>';
    }
    if (mark.kind === 'surface') return '<div class="mark" style="' + style + ';background:' + mark.color
      + ';opacity:' + (mark.opacity ?? 1) + (mark.stroke ? ';outline:1px solid ' + mark.stroke + ';outline-offset:-1px' : '')
      + (mark.shape === 'circle' ? ';border-radius:50%' : '') + '"></div>';
    const row = (cells: string[], i: number) => {
      const tag = i < 0 ? 'th' : 'td';
      return '<tr data-highlight="' + !!mark.highlightRows?.includes(i) + '" style="height:' + displaySize(mark.rowHeight) + '">'
        + cells.map((v, j) => '<' + tag + ' data-numeric="' + !!mark.columns[j]?.numeric + '">' + copy(v) + '</' + tag + '>').join('') + '</tr>';
    };
    return '<div class="mark" style="' + style + ';font-size:' + displaySize(pitchTypography.table) + '"><table><colgroup>'
      + mark.columns.map(c => '<col style="width:' + c.width / mark.box.w * 100 + '%">').join('') + '</colgroup>'
      + (mark.showHeader === false ? '' : '<thead>' + row(mark.columns.map(c => c.label), -1) + '</thead>')
      + '<tbody>' + mark.rows.map(row).join('') + '</tbody></table></div>';
  }).join('');
  return '<article style="font-family:' + escape(printFonts) + ';background:' + palette.canvas + ';color:' + palette.ink
    + ';--page-rule:' + palette.line + ';--page-accent:' + palette.accent + '">' + html + charts + '</article>';
}

// Keep text and charts as vectors. Only downsample images if one page alone exceeds the print transport limit.
async function boundedFrame(page: PresentationDeck['slides'][number], charts = '') {
  const original = frame(page, charts);
  if (css.length + original.length <= 2_000_000) return original;
  const { default: sharp } = await import('sharp');
  for (const scale of [2, 1.5, 1]) {
    const marks: typeof page.marks = [];
    for (const mark of page.marks) {
      if (mark.kind !== 'image' || mark.media.src.length < 32_000) { marks.push(mark); continue; }
      const data = Buffer.from(mark.media.src.split(',')[1], 'base64');
      const bytes = await sharp(data, { limitInputPixels: 32_000_000 })
        .resize({ width: Math.ceil(mark.box.w * scale), height: Math.ceil(mark.box.h * scale), fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 86 }).toBuffer();
      marks.push({ ...mark, media: { ...mark.media, src: 'data:image/webp;base64,' + bytes.toString('base64') } });
    }
    const output = frame({ ...page, marks }, charts);
    if (css.length + output.length <= 2_000_000) return output;
  }
  throw Error('PITCH_PRINT_PAGE_TOO_LARGE');
}

type ChartMark = Extract<PitchMark, { kind: 'chart' }>;
async function plot(mark: ChartMark, page: PitchPage) {
  const { init } = await import('echarts');
  const { box, chart } = mark;
  const instance = init(null, undefined, { renderer: 'svg', ssr: true, width: box.w, height: box.h });
  const horizontal = chart.type === 'horizontal-bar';
  const slot = (box.w - 64) / Math.max(1, chart.categories.length);
  const category = { type: 'category', data: chart.categories, axisLabel: {
    hideOverlap: true, ...(!horizontal && slot >= 88 && { interval: 0 }),
    width: horizontal ? 110 : Math.min(160, Math.max(64, slot - 6)), overflow: 'break',
  } };
  const isLine = chart.type === 'line' || chart.type === 'area';
  const legend = mark.showLegend ?? chart.series.length > 1;
  const stacked = chart.type === 'stacked-bar' || chart.stacked;
  const showPointLabels = chart.categories.length <= 6 && chart.series.length <= 2 && !stacked;
  const pctUnit = chart.unit.includes('%');
  const numeric = {
    type: 'value',
    scale: chart.type === 'line',
    splitLine: { lineStyle: { color: page.palette.line } },
    axisLabel: { color: page.palette.secondary, fontSize: 13 },
  };
  const colors = stacked && !legend ? stackedLegendColors(page) : page.chartColors;
  try {
    instance.setOption({
      animation: false, color: [...colors], textStyle: { color: page.palette.ink, fontSize: 13.5 },
      legend: { show: legend, top: 0, right: 8, textStyle: { color: page.palette.ink, fontSize: 13 } },
      grid: { left: 8, right: 22, bottom: 10, top: legend ? 34 : 26, containLabel: true },
      xAxis: horizontal ? numeric : { ...category, axisLabel: { ...category.axisLabel, color: page.palette.secondary, fontSize: 13 } },
      yAxis: horizontal ? { ...category, axisLabel: { ...category.axisLabel, color: page.palette.secondary, fontSize: 13 } } : numeric,
      series: chart.series.map(({ name, values }, i) => ({
        name, type: isLine ? 'line' : 'bar', barMaxWidth: 42,
        symbolSize: isLine ? 8 : undefined,
        lineStyle: isLine ? { width: 2.8 } : undefined,
        areaStyle: chart.type === 'area' ? { opacity: .14 } : undefined,
        stack: stacked ? 'total' : undefined,
        label: showPointLabels ? {
          show: true,
          position: horizontal ? 'right' : 'top',
          distance: 8,
          fontSize: 13.5,
          fontWeight: 600,
          color: page.palette.ink,
          formatter: (param: { value?: number }) => {
            const val = typeof param.value === 'number' ? param.value : Number(param.value ?? 0);
            if (!Number.isFinite(val)) return '';
            const formatted = val.toLocaleString('en-US', { maximumFractionDigits: 2 });
            return pctUnit ? `${formatted}%` : formatted;
          },
        } : undefined,
        data: values.map((value, j) => ({ value, itemStyle: { color: chart.focusIndex === undefined || stacked
          ? colors[i] : pitchChartPointColor(chart, page, j, i) } })),
      })),
    });
    return '<div class="mark plot" style="' + position(box) + '">' + instance.renderToSVGString() + '</div>';
  } finally { instance.dispose(); }
}

export async function pitchPrintPage(deck: PitchDeck, index: number, deadline: number, options: PitchExportOptions = {}) {
  const slide = normalizePitchSlideSource(deck.slides[index], deck.language);
  const page = layoutPitchExportPage(deck, slide, index, options);
  const plots: ChartMark[] = [];
  const scene = presentationPageFromSlide(deck, index, slide, mark => {
    if (!['bar', 'line', 'area', 'stacked-bar', 'horizontal-bar'].includes(mark.chart.type) || mark.chart.changes) return false;
    plots.push(mark);
    return true;
  }, page);
  const marks: PresentationDeck['slides'][number]['marks'] = [];
  for (const mark of scene.marks) {
    if (mark.kind !== 'image') { marks.push(mark); continue; }
    const image = await preparePitchImageMark(mark, page, deadline);
    if (!image) continue;
    marks.push({ kind: 'image', box: image.box, media: { alt: mark.media.alt,
      src: pitchEmbeddedImage(image.data), fit: 'contain' } });
  }
  const html = await boundedFrame({ ...scene, marks }, (await Promise.all(plots.map(item => plot(item, page)))).join(''));
  return html.replace('<article ', '<article data-pitch-page="' + (index + 1) + '" ');
}

export type PitchPdfPageProgress = (completed: number) => void | Promise<void>;

async function printPages(pages: AsyncIterable<string>, title: string, language?: string,
  print: (html: string) => Promise<Uint8Array> = wysiwygPdf, progress?: PitchPdfPageProgress) {
  const doc = await PDFDocument.create();
  doc.setTitle(plainPitchText(title));
  doc.setSubject(language === 'en' ? 'Business presentation' : '商务演示');
  doc.setLanguage(language === 'en' ? 'en-US' : 'zh-CN');
  let html = css, count = 0;
  async function flush() {
    if (!count) return;
    const batch = await PDFDocument.load(await print(html));
    if (batch.getPageCount() !== count) throw Error('PITCH_PRINT_PAGINATION');
    preservePrintedChinese(batch, html);
    const copies = await doc.copyPages(batch, batch.getPageIndices());
    for (const page of copies) {
      page.setSize(pitchCanvas.width, pitchCanvas.height);
      doc.addPage(page);
    }
    await progress?.(doc.getPageCount());
    html = css;
    count = 0;
  }
  for await (const slide of pages) {
    if (html.length + slide.length > 2_000_000 || (progress && count >= 12)) await flush();
    html += slide;
    count++;
  }
  await flush();
  return doc.save();
}

export function printPitchDeck(deck: PitchDeck, options: PitchExportOptions = {},
  background?: { container: boolean; onProgress?: PitchPdfPageProgress }) {
  async function* pages() {
    const deadline = createPitchRemoteImageBudget();
    for (let i = 0; i < deck.slides.length; i++) yield await pitchPrintPage(deck, i, deadline, options);
  }
  const title = normalizePitchSourceCopy(deck.title, undefined, deck.language);
  if (background) {
    return withLocalChromePrinter(print => printPages(pages(), title, deck.language, print, background.onProgress), background.container);
  }
  return printPages(pages(), title, deck.language);
}

export async function printSharedDeck(deck: PresentationDeck) {
  // Both renderers consume exactly the same approved, full-page snapshots.
  // A second layer must never appear only in one version of a shared PDF.
  const { width, height } = pitchCanvas;
  const images = deck.slides.map(({ marks }) => {
    const [mark] = marks;
    if (marks.length !== 1 || mark.kind !== 'image' || mark.box.x !== 0 || mark.box.y !== 0
      || mark.box.w !== width || mark.box.h !== height
      || !/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(mark.media.src)) {
      throw Error('INVALID_SHARED_PAGE');
    }
    return mark.media.src;
  });
  async function* pages() {
    for (const page of deck.slides) yield await boundedFrame(page);
  }
  try {
    return await printPages(pages(), normalizePitchSourceCopy(deck.title, undefined, deck.language), deck.language);
  } catch (error) {
    if (!(error instanceof Error && error.message === 'CHROME_NOT_INSTALLED')) throw error;
    const { default: sharp } = await import('sharp');
    const doc = await PDFDocument.create();
    for (const image of images) {
      const data = Buffer.from(image.split(',')[1], 'base64');
      const png = await sharp(data, { limitInputPixels: 8_000_000 }).png().toBuffer();
      doc.addPage([width, height]).drawImage(await doc.embedPng(png), { x: 0, y: 0, width, height });
    }
    return doc.save();
  }
}
