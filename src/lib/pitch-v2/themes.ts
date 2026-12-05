import { computeLeaseCostModel, YUAN_PER_WAN } from './cost-model';
import type { PitchChart, PitchDeck, PitchMedia, PitchSlide, PitchThemeId } from './types';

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
  chart: readonly [string, string, string, string];
  cover?: PitchPalette;
}

export const pitchThemes: Record<PitchThemeId, PitchTheme> = {
  'warm-editorial': {
    canvas: '#F6F4EE', surface: '#FCFBF8', soft: '#EDE9DF', ink: '#1C2028',
    secondary: '#575E6B', accent: '#003E7E', line: '#DFD9CC',
    chart: ['#003E7E', '#3A6EA5', '#7B8FA6', '#B38B59'],
  },
  'modern-slate': {
    canvas: '#F3F5F8', surface: '#FFFFFF', soft: '#E9EEF4', ink: '#172033',
    secondary: '#566174', accent: '#0B4F8A', line: '#D8E0EA',
    chart: ['#0B4F8A', '#3B7EA1', '#6E859E', '#3D8B7A'],
  },
  'executive-navy': {
    canvas: '#F7F7F5', surface: '#FCFCFA', soft: '#EDECE7', ink: '#172033',
    secondary: '#535E6D', accent: '#003E7E', line: '#DCDAD3',
    chart: ['#003E7E', '#4D708D', '#74838F', '#A38C64'],
    cover: {
      canvas: '#162436', surface: '#202E40', soft: '#27364A', ink: '#F5F3EE',
      secondary: '#DADED9', accent: '#C8B899', line: '#465465',
    },
  },
};

export const pitchTypography = {
  fonts: { web: 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif', zh: 'DengXian', latin: 'Arial' },
  title: 28, section: 15, body: 13, table: 12, caption: 11, footer: 10,
} as const;

export const pitchCanvas = { width: 960, height: 540, margin: 48 } as const;
const { width, margin } = pitchCanvas;
const contentWidth = width - margin * 2;
const contentTop = 135;

export type PitchBox = { x: number; y: number; w: number; h: number };
type Alignment = 'left' | 'center' | 'right';
export type PitchMark =
  | { kind: 'text'; box: PitchBox; text: string; size: number; color: string; align: Alignment; bold: boolean }
  | { kind: 'surface'; box: PitchBox; color: string }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: string }
  | { kind: 'image'; box: PitchBox; media: PitchMedia }
  | { kind: 'table'; box: PitchBox; columns: PitchTableColumn[]; rows: string[][]; rowHeight: number; showHeader: boolean }
  | { kind: 'chart'; box: PitchBox; chart: PitchChart };

interface PitchTableColumn {
  label: string;
  width: number;
  numeric?: boolean;
}

export interface PitchPage {
  palette: PitchPalette;
  chartColors: PitchTheme['chart'];
  marks: PitchMark[];
}

type Note = { heading: string; body: string };
type Fact = { label: string; value: string };
const decimal = (value: number, digits = 1) => value.toLocaleString('en-US', { maximumFractionDigits: digits });
export const pitchCostDecimal = (value: number) => value.toLocaleString('en-US', {
  minimumFractionDigits: 1, maximumFractionDigits: 1,
});
export const pitchCostWan = (yuan: number) => pitchCostDecimal(yuan / YUAN_PER_WAN);

export function pitchCostChart(rows: ReturnType<typeof computeLeaseCostModel>['rows']): PitchChart {
  return {
    type: 'bar', unit: '成本构成（万元）', stacked: true, categories: rows.map(row => row.buildingName),
    series: [
      { name: '租金与物业费', values: rows.map(row => row.recurringCost / YUAN_PER_WAN) },
      { name: '一次性装修', values: rows.map(row => row.fitOutCost / YUAN_PER_WAN) },
    ],
  };
}

export function resolveSpotlightVariant(slide: Extract<PitchSlide, { kind: 'spotlight' }>) {
  return slide.image ? slide.variant : 'data-only';
}

/** Builds one layout in points for both native export formats. */
export function layoutPitchPage(deck: PitchDeck, slide: PitchSlide, pageIndex: number): PitchPage {
  const theme = pitchThemes[deck.themeId];
  const palette = slide.kind === 'cover' ? theme.cover ?? theme : theme;
  const { ink, secondary, accent, line, soft, surface } = palette;
  const type = pitchTypography;
  const marks: PitchMark[] = [];

  function write(text: string, box: PitchBox, size: number = type.body, color = ink, bold = false, align: Alignment = 'left') {
    marks.push({ kind: 'text', text, box, size, color, bold, align });
  }
  function rule(x: number, y: number, w: number) {
    marks.push({ kind: 'line', x1: x, y1: y, x2: x + w, y2: y, color: line });
  }
  function fill(box: PitchBox, color: string) { marks.push({ kind: 'surface', box, color }); }
  function photo(media: PitchMedia, box: PitchBox) { marks.push({ kind: 'image', media, box }); }
  function table(box: PitchBox, columns: PitchTableColumn[], rows: string[][], rowHeight: number, showHeader = true) {
    marks.push({ kind: 'table', box, columns, rows, rowHeight, showHeader });
  }
  function chart(data: PitchChart, box: PitchBox) {
    write(data.unit, { ...box, h: 19 }, type.caption, secondary);
    marks.push({ kind: 'chart', chart: data, box: { ...box, y: box.y + 21, h: box.h - 21 } });
  }
  function note(item: Note, { x, y, w, h }: PitchBox) {
    const gap = h < 70 ? 21 : 29;
    write(item.heading, { x, y, w, h: gap }, type.section, ink, true);
    write(item.body, { x, y: y + gap, w, h: h - gap }, gap === 21 ? type.table : type.body, secondary);
  }
  function notes(items: Note[], box: PitchBox, showRules = true) {
    const step = box.h / items.length;
    items.forEach((item, i) => {
      const y = box.y + i * step;
      if (i && showRules) rule(box.x, y - 12, box.w);
      note(item, { ...box, y, h: step - (showRules ? 13 : 0) });
    });
  }
  function facts(items: Fact[], box: PitchBox, columns: number) {
    const stepX = box.w / columns;
    const stepY = box.h / Math.ceil(items.length / columns);
    items.forEach((item, i) => {
      const x = box.x + i % columns * stepX;
      const y = box.y + Math.floor(i / columns) * stepY;
      rule(x, y, stepX - 16);
      write(item.label, { x, y: y + 9, w: stepX - 16, h: 17 }, type.caption, secondary);
      write(item.value, { x, y: y + 28, w: stepX - 16, h: stepY - 30 }, type.section, ink, true);
    });
  }

  if (slide.kind !== 'cover') {
    write(slide.title, { x: margin, y: 46, w: contentWidth, h: slide.subtitle ? 40 : 75 }, type.title, ink, true);
    if (slide.subtitle) write(slide.subtitle, { x: margin, y: 92, w: contentWidth, h: 33 }, type.body, secondary);
  }

  switch (slide.kind) {
    case 'cover': {
      if (slide.variant === 'editorial-split' && slide.image) {
        photo(slide.image, { x: 517, y: 55, w: 395, h: 391 });
        write(slide.title, { x: margin, y: 118, w: 437, h: 112 }, type.title, ink, true);
        if (slide.subtitle) write(slide.subtitle, { x: margin, y: 239, w: 437, h: 33 }, type.body, secondary);
        rule(margin, 292, 395);
        write(slide.recommendation, { x: margin, y: 320, w: 395, h: 100 }, type.section, accent, true);
      } else {
        const titleTop = slide.image ? 59 : 127;
        write(slide.title, { x: 116, y: titleTop, w: 728, h: 82 }, type.title, ink, true, 'center');
        if (slide.subtitle) write(slide.subtitle, { x: 116, y: titleTop + 83, w: 728, h: 24 }, type.body, secondary, false, 'center');
        write(slide.recommendation, { x: 131, y: titleTop + 116, w: 698, h: 57 }, type.section, accent, true, 'center');
        if (slide.image) photo(slide.image, { x: 154, y: 246, w: 652, h: 193 });
      }
      break;
    }
    case 'key-points': {
      const numbered = slide.variant === 'numbered-brief';
      const columns = numbered && slide.points.length <= 4 ? 1 : 2;
      const rows = Math.ceil(slide.points.length / columns);
      const w = (contentWidth - (columns - 1) * 34) / columns;
      const step = 306 / rows;
      slide.points.forEach((item, i) => {
        const x = margin + (i % columns) * (w + 34);
        const y = contentTop + Math.floor(i / columns) * step;
        rule(x, y, w);
        if (numbered) write(String(i + 1).padStart(2, '0'), { x, y: y + 13, w: 34, h: 23 }, type.section, accent, true);
        note(item, { x: x + (numbered ? 48 : 0), y: y + 13, w: w - (numbered ? 48 : 4), h: step - 15 });
      });
      break;
    }
    case 'chart-insight': {
      if (slide.variant === 'dual-split') {
        chart(slide.chart, { x: margin, y: contentTop, w: 552, h: 302 });
        fill({ x: 630, y: contentTop, w: 282, h: 302 }, surface);
        notes(slide.insights, { x: 653, y: 155, w: 236, h: 278 });
      } else {
        chart(slide.chart, { x: margin, y: 122, w: contentWidth, h: 209 });
        const step = contentWidth / slide.insights.length;
        slide.insights.forEach((item, i) => {
          const x = margin + i * step;
          rule(x, 344, step - 20);
          note(item, { x, y: 354, w: step - 20, h: 89 });
        });
      }
      break;
    }
    case 'spotlight': {
      const variant = resolveSpotlightVariant(slide);
      if (variant === 'photo-left' && slide.image) {
        photo(slide.image, { x: margin, y: contentTop, w: 411, h: 299 });
        const factHeight = slide.facts.length > 4 ? 147 : 132;
        facts(slide.facts, { x: 486, y: contentTop, w: 426, h: factHeight }, 2);
        notes(slide.highlights, { x: 486, y: contentTop + factHeight + 6, w: 426, h: 305 - factHeight }, false);
      } else if (variant === 'photo-top' && slide.image) {
        photo(slide.image, { x: margin, y: 125, w: contentWidth, h: 126 });
        facts(slide.facts, { x: margin, y: 268, w: 421, h: 170 }, 2);
        notes(slide.highlights, { x: 500, y: 268, w: 412, h: 179 }, false);
      } else {
        const factHeight = Math.ceil(slide.facts.length / 2) * 67;
        fill({ x: margin, y: contentTop, w: 444, h: 86 + factHeight }, surface);
        write(slide.buildingName, { x: 72, y: 157, w: 398, h: 34 }, type.section, accent, true);
        facts(slide.facts, { x: 72, y: 204, w: 405, h: factHeight }, 2);
        notes(slide.highlights, { x: 529, y: 149, w: 383, h: 293 });
      }
      break;
    }
    case 'comparison': {
      const label = (value: string | number | undefined) => typeof value === 'number' ? decimal(value, 2) : value ?? '—';
      const count = slide.columns.length;
      const optionRows = slide.options.map(({ name, values }) => [name, ...slide.columns.map(({ key }) => label(Object.hasOwn(values, key) ? values[key] : undefined))]);
      if (slide.variant === 'matrix-table') {
        const weights = slide.columns.map(({ numeric, label }) => numeric ? 1 : label.length <= 2 ? .85 : 1.55);
        const nameWidth = 156;
        const remaining = contentWidth - nameWidth;
        const totalWeight = weights.reduce((a, b) => a + b, 0);
        const columns = [{ label: '楼宇', width: nameWidth }, ...slide.columns.map((column, i) => ({
          ...column, width: remaining * weights[i] / totalWeight,
        }))];
        table({ x: margin, y: contentTop, w: contentWidth, h: (optionRows.length + 1) * 55 }, columns, optionRows, 55);
      } else {
        const wrap = slide.options.length === 4;
        const columns = wrap ? 2 : slide.options.length;
        const w = (contentWidth - (columns - 1) * 20) / columns;
        const h = wrap ? 144 : 283;
        optionRows.forEach(([name, ...values], index) => {
          const x = margin + index % columns * (w + 20);
          const y = contentTop + Math.floor(index / columns) * (h + 12);
          fill({ x, y, w, h }, surface);
          write(name, { x: x + 15, y: y + 12, w: w - 30, h: 23 }, type.section, accent, true);
          const step = Math.min(wrap ? 19 : 36, (h - 39) / count);
          const labelWidth = (w - 30) * .48;
          const cells = slide.columns.map(({ label }, i) => [label.replace('\n', ' '), values[i]]);
          table({ x: x + 13, y: y + 37, w: w - 26, h: step * cells.length }, [
            { label: '项目', width: labelWidth }, { label: '条件', width: w - 26 - labelWidth, numeric: true },
          ], cells, step, false);
        });
      }
      break;
    }
    case 'cost-model': {
      const { assumptions, candidates } = slide;
      const { rows, summary } = computeLeaseCostModel(assumptions, candidates);
      const ledger = slide.variant === 'assumption-ledger';
      const roof = `${decimal(assumptions.areaSqm)} ㎡  ·  ${decimal(assumptions.termMonths)} 个月  ·  默认装修 ${decimal(assumptions.fitOutPerSqm)} 元/㎡  ·  押金 ${decimal(assumptions.depositMonths)} 个月`;
      write(roof, { x: margin, y: slide.subtitle ? 113 : 92, w: contentWidth, h: 21 }, type.caption, secondary);
      const chartWidth = ledger ? 356 : 386;
      chart(pitchCostChart(rows), { x: margin, y: 151, w: chartWidth, h: 273 });
      const x = margin + chartWidth + 20;
      const tableWidth = width - margin - x;
      const heading = ledger ? '楼宇条款' : '方案支出与排名';
      write(heading, { x, y: 151, w: tableWidth, h: 21 }, type.section, ink, true);
      const headers = ledger
        ? ['楼宇', '报价\n元/㎡/天', '物业费\n元/㎡/月', '免租\n月', '递增\n%/年', '装修\n元/㎡', '押金\n万元']
        : ['楼宇', '经常性\n万元', '装修\n万元', '三年合计\n万元', '月均\n万元', '较最低\n万元'];
      if (!ledger && assumptions.termMonths !== 36) headers[3] = '租期合计\n万元';
      const nameWidth = 112;
      const columns = headers.map((label, i) => ({ label, width: i ? (tableWidth - nameWidth) / (headers.length - 1) : nameWidth, numeric: i > 0 }));
      const cells = rows.map(row => ledger
        ? [row.buildingName, pitchCostDecimal(row.quoteRentPerSqmDay), pitchCostDecimal(row.managementFeePerSqmMonth), decimal(row.rentFreeMonths, 2), decimal(row.annualEscalationPct, 2), pitchCostDecimal(row.appliedFitOutPerSqm), pitchCostWan(row.estimatedDeposit)]
        : [row.buildingName, pitchCostWan(row.recurringCost), pitchCostWan(row.fitOutCost), pitchCostWan(row.totalCost), pitchCostWan(row.monthlyAverageCost), row.rank === 1 ? '—' : pitchCostDecimal(row.differenceToLowestWan)]);
      const rowHeight = rows.length > 4 ? 31 : 40;
      table({ x, y: 181, w: tableWidth, h: (cells.length + 1) * rowHeight }, columns, cells, rowHeight);
      if (summary.lowestTotalCost !== null) {
        write(`${summary.lowestCostBuilding}最低，为 ${pitchCostWan(summary.lowestTotalCost)} 万元`, { x, y: 186 + (cells.length + 1) * rowHeight, w: tableWidth, h: 23 }, type.body, accent, true);
      }
      break;
    }
    case 'timeline': {
      if (slide.variant === 'horizontal-milestones') {
        rule(margin, 187, contentWidth);
        const step = contentWidth / slide.milestones.length;
        slide.milestones.forEach((item, i) => {
          const x = margin + i * step;
          write(item.period, { x, y: 150, w: step - 13, h: 27 }, type.body, accent, true);
          note(item, { x, y: 211, w: step - 20, h: 168 });
        });
      } else {
        const step = 304 / slide.milestones.length;
        slide.milestones.forEach((item, i) => {
          const y = contentTop + i * step;
          rule(margin, y, contentWidth);
          write(item.period, { x: margin, y: y + 11, w: 105, h: step - 12 }, type.body, accent, true);
          write(item.heading, { x: 158, y: y + 11, w: 168, h: step - 12 }, type.section, ink, true);
          write(item.body, { x: 339, y: y + 11, w: 573, h: step - 12 }, type.body, secondary);
        });
      }
      break;
    }
    case 'freeform': {
      const photos = slide.images ?? [];
      if (photos.length) {
        const story = slide.variant === 'two-column-story';
        const photoX = story ? 550 : margin;
        const photoWidth = story ? 362 : 445;
        const photoHeight = photos.length === 1 ? 289 : 182;
        photos.forEach((item, index) => photo(item, index === 0
          ? { x: photoX, y: contentTop, w: photoWidth, h: photoHeight }
          : { x: photoX, y: contentTop + photoHeight + 12, w: photoWidth, h: 105 }));
        notes(slide.sections, { x: story ? margin : 525, y: 145, w: story ? 472 : 387, h: 298 });
      } else if (slide.variant === 'two-column-story') {
        const step = contentWidth / Math.min(2, slide.sections.length);
        slide.sections.forEach((item, i) => note(item, {
          x: margin + i % 2 * step, y: contentTop + Math.floor(i / 2) * 146, w: step - 24, h: 130,
        }));
      } else {
        fill({ x: margin, y: 126, w: contentWidth, h: 310 }, soft);
        notes(slide.sections, { x: margin + 24, y: 145, w: contentWidth - 48, h: 289 });
      }
      break;
    }
  }

  const costNote = slide.kind === 'cost-model' ? '测算按 365 天/年，物业费计全租期。报价为情景假设，押金单列且不计入成本。' : undefined;
  const source = [slide.sourceNote, costNote].filter(Boolean).join(' ');
  if (source) write(source, { x: margin, y: 447, w: contentWidth, h: 26 }, type.caption, secondary);
  rule(margin, 478, contentWidth);
  write(deck.title, { x: margin, y: 484, w: 740, h: 13 }, type.footer, secondary);
  write(String(pageIndex + 1).padStart(2, '0'), { x: 872, y: 484, w: 40, h: 13 }, type.footer, secondary, false, 'right');
  return { palette, chartColors: theme.chart, marks };
}

export function pitchChartScale(chart: PitchChart) {
  const values = chart.stacked
    ? chart.categories.flatMap((_, i) => [
      chart.series.reduce((sum, { values }) => sum + Math.max(0, values[i]), 0),
      chart.series.reduce((sum, { values }) => sum + Math.min(0, values[i]), 0),
    ])
    : chart.series.flatMap(({ values }) => values);
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const pad = (maximum - minimum || Math.abs(maximum) || 1) * .12;
  const lower = chart.type === 'bar' ? Math.min(0, minimum) : minimum - pad;
  const upper = chart.type === 'bar' ? Math.max(0, maximum) : maximum + pad;
  const interval = (upper - lower || 1) / 5;
  const order = 10 ** Math.floor(Math.log10(interval));
  const unit = ([1, 2, 2.5, 5, 10].find(factor => factor * order >= interval) ?? 10) * order;
  return { min: Math.floor(lower / unit) * unit, max: upper || lower ? Math.ceil(upper / unit) * unit : 1, unit };
}
