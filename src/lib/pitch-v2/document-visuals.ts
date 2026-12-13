import { markdownBlockText, pitchDocumentPair, pitchNoteCopy, pitchSectionTitle } from './document-copy';
import type { MarkdownBlock } from './markdown-deck';
import { pitchCopy, type PitchLanguage } from './locale';
import { pitchSlideSchema, type PitchChart, type PitchSlide } from './types';
import { balancedTableRows, commercialTableCharts, kpiTable, waterfallTable, weightedMatrix, weightLabel } from './commercial-table';
import { hasConsultingDiagramOverflow } from './visual-audit';
import { consultingNarrative, consultingTable } from './consulting-source';
import { chartNumber, signedChartNumber } from './commercial-graphics';

type Table = Extract<MarkdownBlock, { kind: 'table' }>;
const number = (value: string) => {
  const normalized = value.trim().normalize('NFKC').replace(/−/g, '-');
  return /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(normalized)
    ? Number(normalized.replaceAll(',', '')) : NaN;
};

function waterfall(blocks: MarkdownBlock[]): PitchChart | undefined {
  const rows = blocks.flatMap(block => {
    if (block.kind === 'table' || block.kind === 'heading') return [];
    const match = /^(起点|调整项\s*\d*|终点)\s*[|｜]\s*([^：:]+)[：:]\s*([+−-]?[\d,.]+)\s*(万元|亿元|元)/u.exec(block.text);
    return match ? [{ role: match[1], label: match[2].trim(), value: number(match[3]), unit: match[4] }] : [];
  });
  const start = rows[0], end = rows.at(-1);
  const adjustments = rows.slice(1, -1);
  if (!start || !end || start.role !== '起点' || end.role !== '终点' || !adjustments.length || adjustments.length > 5
    || adjustments.some(item => !item.role.startsWith('调整项'))
    || rows.some(item => item.unit !== start.unit || !Number.isFinite(item.value))
    || Math.abs(adjustments.reduce((sum, item) => sum + item.value, start.value) - end.value) > 1e-8) return;
  return { type: 'waterfall', unit: start.unit, categories: rows.map(item => item.label),
    series: [{ name: '成本', values: rows.map(item => item.value) }] };
}

function itemPairs(blocks: MarkdownBlock[]) {
  return blocks.flatMap(block => {
    if (block.kind !== 'text' && block.kind !== 'bullet') return [];
    const match = pitchDocumentPair.exec(block.text);
    return match ? [{ heading: match[1], body: match[3].replace(/。$/u, '') }] : [];
  });
}

/** Use authored labels and exact values when a section has a complete visual structure. */
export function documentVisuals(title: string, blocks: MarkdownBlock[], language: PitchLanguage): PitchSlide[] {
  const heading = pitchSectionTitle(title);
  const base = { id: 'document-visual', title: heading, speakerNotes: blocks.map(markdownBlockText).join('\n\n') };
  const tables = blocks.filter(block => block.kind === 'table');
  const table = tables.length === 1 ? tables[0] : undefined;
  const pairs = itemPairs(blocks);
  const statements = blocks.flatMap(block => block.kind === 'text' ? [block.text.replace(/。$/u, '')] : []);
  const lead = statements[0];
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const checked = (proposal: object): PitchSlide[] => {
    const parsed = pitchSlideSchema.safeParse({ ...base, ...proposal });
    if (!parsed.success) return [];
    const page = parsed.data;
    if (!('diagram' in page) || !hasConsultingDiagramOverflow(page, language)) return [page];
    // A dense ordered sequence can retain every sentence in wider columns on two slides.
    const { nodes, focusIndex } = page.diagram;
    if (nodes.length >= 4 && (page.kind === 'layered-architecture' || page.variant === 'stage-sequence')) {
      const half = Math.ceil(nodes.length / 2);
      const parts = [0, half].map(start => {
        const group = nodes.slice(start, start ? nodes.length : half);
        const focus = focusIndex !== undefined && focusIndex >= start && focusIndex < start + group.length
          ? focusIndex - start : undefined;
        return { ...page, title: page.title + ' · ' + group[0].heading,
          diagram: { ...page.diagram, nodes: group, focusIndex: focus,
            ...(page.kind === 'process-flow' && { startAt: start + 1 }) } };
      });
      if (parts.every(part => !hasConsultingDiagramOverflow(part, language))) return parts;
    }
    // Retain complete clauses on the graphic and the complete source in the speaker notes.
    page.diagram.nodes = nodes.map(node => ({
      ...node, body: node.body.split(/[。；;]|(?<=\.)\s+/u).find(clause => clause.trim())?.trim() || node.body,
    }));
    return hasConsultingDiagramOverflow(page, language) ? [] : [page];
  };
  const amount = (value: number, unit: string) => chartNumber(value) + (unit === '无单位' ? '' : unit === '%' ? '%' : ' ' + unit);
  const delta = (value: number, unit: string) => signedChartNumber(value) + (unit === '%' ? tr(' 个百分点', ' pp') : unit === '无单位' ? '' : ' ' + unit);
  const chart = (data: PitchChart, title: string, insights: { heading: string; body: string }[], variant = 'dual-split') => checked({
    title, kind: 'chart-insight', variant, chart: variant === 'dual-split' || data.type !== 'waterfall' ? { ...data, labelStyle: 'direct' } : data, insights,
  });
  function comparisonTable(table: Table, focus?: string, subtitle?: string, transpose = false) {
    const groups = balancedTableRows(table.rows);
    return groups.flatMap((rows, index) => {
      const labels = transpose ? rows.map(row => row[0]) : table.headers.slice(1);
      const columns = labels.map((label, i) => ({ key: `cell-${i}`, label }));
      const options = transpose ? table.headers.slice(1).map((name, col) => ({
        name, values: Object.fromEntries(columns.map(({ key }, row) => [key, rows[row][col + 1] || '—'])),
      })) : rows.map(([name, ...values]) => ({
        name, values: Object.fromEntries(columns.map(({ key }, i) => [key, values[i] || '—'])),
        recommended: focus ? name === focus : /首选|推荐|preferred/i.test(name),
      }));
      return checked({ title: groups.length === 1 ? heading : transpose ? `${heading} · ${rows[0][0]}`
          : heading + tr(`（${index + 1}/${groups.length}）`, ` (${index + 1}/${groups.length})`), kind: 'comparison',
        variant: transpose ? 'matrix-transposed' : 'matrix-table', rowHeading: table.headers[0], columns, options,
        subtitle: index === 0 ? subtitle : undefined });
    });
  }
  if (table) {
    if (blocks.some(block => block.kind === 'heading')) return [];
    const diagram = consultingTable(heading, table, language);
    if (diagram) {
      const slides = checked(diagram);
      if (slides.length) return slides;
    }
    const matrix = weightedMatrix(table);
    if (matrix) {
      const { dimensions, options, totals } = matrix;
      const best = totals.indexOf(Math.max(...totals));
      const score = chartNumber(totals[best]);
      const verdict = tr(`${options[best].name}加权得分 ${score}，位列首位`, `${options[best].name} ranks first with a weighted score of ${score}`);
      const tied = totals.filter(value => Math.abs(value - totals[best]) < 1e-9).length > 1;
      return checked({ title: tied ? heading : verdict,
        kind: 'decision-matrix', variant: 'weighted-bars', matrix: { dimensions, options },
        conclusion: lead ?? (tied ? tr(`最高加权得分 ${score}，多个方案并列`, `Joint highest weighted score: ${score}`)
          : tr(`权重合计 100%，${options[best].name}综合得分领先`, `Weights total 100%; ${options[best].name} leads on the weighted criteria`)) });
    }
    if (table.headers.slice(1).some(label => weightLabel.test(label))
      || table.rows.some(row => /[（(]\s*\d+(?:\.\d+)?\s*[%％]\s*[)）]$/u.test(row[0]))) {
      return comparisonTable(table, undefined, tr('请核对权重与加权分数', 'Review the weights and weighted scores'));
    }
    const bridge = waterfallTable(table, heading);
    if (bridge?.chart) {
      const data = bridge.chart;
      const values = data.series[0].values;
      const start = values[0], end = values.at(-1)!;
      const move = end - start;
      const largest = values.slice(1, -1).reduce((a, _, index) => Math.abs(values[a]) >= Math.abs(values[index + 1]) ? a : index + 1, 1);
      return chart(data, tr(`${bridge.end}为 ${amount(end, data.unit)}，较基准 ${delta(move, data.unit)}`,
        `${bridge.end} reaches ${amount(end, data.unit)} (${delta(move, data.unit)})`), [
        { heading: tr('最大调整项', 'Largest adjustment'), body: `${data.categories[largest]} ${delta(values[largest], data.unit)}` },
        { heading: tr('起终核对', 'Opening and closing'), body: `${amount(start, data.unit)} → ${amount(end, data.unit)}` },
        ...(data.budget !== undefined ? [{ heading: data.budgetLabel ?? tr('预算上限', 'Budget cap'),
          body: tr(`终值与参考线相差 ${delta(end - data.budget, data.unit)}`, `Closing value vs. reference: ${delta(end - data.budget, data.unit)}`) }]
          : lead ? [pitchNoteCopy(lead)] : []),
      ]);
    }
    if (bridge) return comparisonTable(table, bridge.end, tr('拆解合计与终值待核对', 'Reconcile the bridge against the closing value'));
    const metrics = kpiTable(table);
    if (metrics) return checked({
      title: lead && lead.length <= 55 ? lead : heading, kind: 'kpi-showcase', variant: metrics.length >= 3 ? 'hero-four-up' : 'featured-metric', metrics,
      conclusion: (lead && statements[1]) || metrics.find(metric => metric.detail)?.detail || `${metrics[0].label} ${metrics[0].value}`,
    });
    const charts = commercialTableCharts(table, heading);
    if (charts.length) {
      const slides = charts.flatMap(data => {
        const first = data.categories[0], last = data.categories.at(-1)!;
        const isTrend = ['line', 'area', 'combo'].includes(data.type);
        const findings = data.series.map(({ name, values }, i) => {
          const unit = data.type === 'combo' && i === data.series.length - 1 ? data.secondaryUnit! : data.unit;
          return { heading: name, body: `${first} ${amount(values[0], unit)} → ${last} ${amount(values.at(-1)!, unit)}（${delta(values.at(-1)! - values[0], unit)}）` };
        });
        if (isTrend) {
          const series = data.series[0];
          const change = series.values.at(-1)! - series.values[0];
          const end = amount(series.values.at(-1)!, data.unit);
          const direction = change < 0 ? tr('降至', ' falls to ') : change > 0 ? tr('升至', ' rises to ') : tr('持平于', ' holds at ');
          return chart(data, `${series.name}${direction} ${end}（${delta(change, data.unit)}）`, [
            findings[0], ...findings.slice(1, data.type === 'combo' ? 2 : 3),
            ...(findings.length === 1 ? [{ heading: tr('区间峰值', 'Period high'),
              body: `${data.categories[series.values.indexOf(Math.max(...series.values))]} · ${amount(Math.max(...series.values), data.unit)}` }] : []),
            ...(data.type === 'combo' ? (findings.length > 2 ? findings.slice(-1) : lead ? [pitchNoteCopy(lead)] : [])
              : findings.length === 1 && lead ? [pitchNoteCopy(lead)] : []),
          ]);
        }
        if (data.type === 'stacked-bar') {
          const sums = data.categories.map((_, i) => data.series.reduce((sum, item) => sum + item.values[i], 0));
          const index = sums.indexOf(Math.max(...sums));
          return chart(data, tr(`${data.categories[index]}合计 ${amount(sums[index], data.unit)}，为表中峰值`,
            `${data.categories[index]} leads with a total of ${amount(sums[index], data.unit)}`), [
            ...data.series.slice(0, 2).map(item => ({ heading: item.name, body: `${data.categories[index]} · ${amount(item.values[index], data.unit)}` })),
            ...(lead ? [pitchNoteCopy(lead)] : []),
          ]);
        }
        if (data.type === 'horizontal-bar' || data.type === 'donut') {
          const [series] = data.series;
          return chart(data, tr(`${first}以 ${amount(series.values[0], data.unit)}居首`, `${first} leads at ${amount(series.values[0], data.unit)}`),
            data.categories.slice(0, 3).map((name, index) => ({ heading: name, body: [
              `${series.name} ${amount(series.values[index], data.unit)}`,
              data.changes && `${data.changes.name} ${delta(data.changes.values[index], data.changes.unit)}`,
            ].filter(Boolean).join(' · ') })), 'wide-chart');
        }
        return chart(data, lead ?? heading, data.xAxis ? [
          { heading: tr('横轴', 'Horizontal axis'), body: `${data.xAxis.name} · ${data.xAxis.unit}` },
          { heading: tr('纵轴', 'Vertical axis'), body: `${data.series[0].name} · ${data.unit}` },
          ...(data.size ? [{ heading: tr('气泡大小', 'Bubble size'), body: `${data.size.name} · ${data.size.unit}` }] : []),
        ] : data.series.slice(0, 3).map(series => {
          const peak = Math.max(...series.values);
          return { heading: series.name, body: `${data.categories[series.values.indexOf(peak)]} · ${amount(peak, data.unit)}` };
        }));
      });
      if (slides.length === charts.length) return slides;
    }
    if (table.rows.length >= 5 && table.headers.length >= 3 && table.headers.length <= 5
      && /对比|比选|compar/i.test(heading)) {
      return comparisonTable(table, undefined, lead, true);
    }
    if (table.rows.length > 6 || table.rows.some(row => /首选|推荐|preferred/i.test(row[0]))) return comparisonTable(table);
    return [];
  }
  if (/降本桥|成本桥|瀑布|waterfall/i.test(heading)) {
    const data = waterfall(blocks);
    if (data) return chart(data, tr(
      `目标净成本 ${data.series[0].values.at(-1)?.toLocaleString('en-US')} ${data.unit}`, heading,
    ), lead ? [pitchNoteCopy(lead)] : [{ heading: data.series[0].name, body: heading }], 'wide-chart');
  }
  if (!blocks.some(block => block.kind === 'heading') && pairs.length) {
    const diagram = consultingNarrative(heading, pairs, language);
    if (diagram) {
      const slides = checked(diagram);
      if (slides.length) return slides;
    }
  }
  if (/权衡|优劣|利弊|trade.off|pros and cons/i.test(heading)) {
    const sides: { heading: string; body: string }[] = [];
    for (const block of blocks) {
      if (block.kind === 'heading') sides.push({ heading: block.text.replace(/^选择/u, '').replace(/的(?:优势与考量|优势与局限)$/u, ''), body: '' });
      else if (block.kind !== 'table' && sides.length) {
        const side = sides.at(-1)!;
        side.body = [side.body, block.text.replace(/。$/u, '')].filter(Boolean).join('\n');
      } else return [];
    }
    if (sides.every(item => item.body)) return checked({
      kind: 'pros-cons-split', variant: 'paired-columns', diagram: { nodes: sides },
    });
  }
  if (lead && statements.length === 1 && /^(?:建议|优先|推荐|在.{1,26}(?:窗口期|背景)下[，,]\s*建议)/u.test(lead)
    && pairs.length === blocks.length - 1 && pairs.length >= 2 && pairs.length <= 4) {
    const recommendation = lead.replace(/^在.{1,26}(?:窗口期|背景)下[，,]\s*/u, '');
    const firstBreak = recommendation.search(/[，,](?!\d)/u);
    const title = firstBreak > 15 ? recommendation.slice(0, firstBreak) : recommendation;
    const subtitle = firstBreak > 15 ? recommendation.slice(firstBreak + 1).trim() : undefined;
    return checked({ title, subtitle, kind: 'key-points', variant: 'anchor-split', points: pairs });
  }
  if (/三项行动|待决事项|待拍板|next steps|decisions required/i.test(heading)
    && pairs.length === blocks.length && pairs.length >= 2 && pairs.length <= 4) {
    return checked({ kind: 'key-points', variant: 'numbered-brief', points: pairs });
  }
  return [];
}
