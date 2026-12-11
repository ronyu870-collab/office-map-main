import { markdownBlockText, pitchDocumentPair, pitchNoteCopy, pitchSectionTitle } from './document-copy';
import type { MarkdownBlock } from './markdown-deck';
import { pitchCopy, type PitchLanguage } from './locale';
import { pitchSlideSchema, type PitchChart, type PitchSlide } from './types';
import { documentTrendCharts } from './chart-grounding';

type Table = Extract<MarkdownBlock, { kind: 'table' }>;
const number = (value: string) => {
  const normalized = value.trim().normalize('NFKC').replace(/−/g, '-');
  return /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(normalized)
    ? Number(normalized.replaceAll(',', '')) : NaN;
};

function weightedMatrix(table: Table) {
  if (table.headers.length < 3 || !/权重|weight/i.test(table.headers[0])) return;
  const total = table.rows.find(row => /^(?:加权总分|综合总分|weighted (?:total|score))$/i.test(row[0]));
  const rows = table.rows.filter(row => row !== total);
  const dimensions = rows.flatMap(([label]) => {
    const weight = /^(.+?)\s*[（(]\s*(\d+(?:\.\d+)?)\s*[%％]\s*[)）]$/.exec(label);
    return weight ? [{ label: weight[1], weight: Number(weight[2]) }] : [];
  });
  if (!dimensions.length || dimensions.length !== rows.length
    || Math.abs(dimensions.reduce((sum, dimension) => sum + dimension.weight, 0) - 100) > 1e-9) return;
  const options = table.headers.slice(1).map((name, index) => ({
    name, scores: rows.map(row => number(row[index + 1])),
  }));
  if (options.some(option => option.scores.some(score => !Number.isFinite(score) || score < 0 || score > 100))) return;
  const totals = options.map(option => dimensions.reduce((sum, { weight }, index) => sum + weight * option.scores[index] / 100, 0));
  if (total && totals.some((value, index) => Math.abs(value - number(total[index + 1])) > .050000001
    || !Number.isFinite(number(total[index + 1])))) return;
  return { dimensions, options, totals, total };
}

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

function quadrants(title: string, nodes: ReturnType<typeof itemPairs>) {
  const axes = /(?:横轴|X\s*轴)\s*[：:]\s*([^；;，,）)]+)[；;，,]\s*(?:纵轴|Y\s*轴)\s*[：:]\s*([^；;）)]+)/iu.exec(title);
  if (!axes || nodes.length !== 4) return;
  const positions = nodes.map(item => {
    const literal = /^(左上|右上|左下|右下)/u.exec(item.heading);
    if (literal) return ['左上', '右上', '左下', '右下'].indexOf(literal[1]);
    const direction = /^(高|中|低)[^×]+×\s*(超高|高|中低|低)/u.exec(item.heading);
    return direction ? (direction[2].includes('高') ? 0 : 2) + Number(direction[1] !== '低') : -1;
  });
  if (positions.includes(-1) || new Set(positions).size !== 4) return;
  return { axes: { x: axes[1].trim(), y: axes[2].trim() }, nodes: positions.map((_, index) => nodes[positions.indexOf(index)]) };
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
  const checked = (proposal: object) => {
    const parsed = pitchSlideSchema.safeParse({ ...base, ...proposal });
    return parsed.success ? [parsed.data] : [];
  };
  const chart = (data: PitchChart, title: string, insight?: string) => checked({
    title, kind: 'chart-insight', variant: 'wide-chart', chart: data,
    insights: [insight ? pitchNoteCopy(insight) : { heading: '—', body: '—' }],
  });
  if (table) {
    if (blocks.some(block => block.kind === 'heading')) return [];
    const matrix = weightedMatrix(table);
    if (matrix) {
      const { dimensions, options, totals, total } = matrix;
      const best = totals.indexOf(Math.max(...totals));
      const score = total?.[best + 1] ?? String(Number(totals[best].toFixed(2)));
      const verdict = tr(`${options[best].name}加权得分 ${score}，位列首位`, `${options[best].name} ranks first with a weighted score of ${score}`);
      return checked({ title: totals.filter(value => value === totals[best]).length === 1 ? verdict : heading,
        kind: 'decision-matrix', variant: 'weighted-bars', matrix: { dimensions, options }, conclusion: '—' });
    }
    const charts = documentTrendCharts(table);
    if (charts.length) {
      const slides = charts.flatMap(data => {
        const vacancies = data.series.every(series => /空置率|vacancy/i.test(series.name));
        const rents = data.series.every(series => /租金|rent/i.test(series.name));
        const effective = data.series.every(series => /净有效|net effective/i.test(series.name));
        const falls = data.series.every(({ values }) => values.slice(1).every((value, index) => value < values[index]));
        const rises = data.series.every(({ values }) => values.slice(1).every((value, index) => value > values[index]));
        const chartTitle = vacancies && rises ? tr('空置率持续上升', 'Vacancy rose')
          : rents && falls ? tr(effective ? '净有效租金持续回调' : '租金持续回调', effective ? 'Net effective rents declined' : 'Rents declined')
            : data.series.length > 1 && charts.length > 1 ? data.series.map(({ name }) => name).join(' · ') : heading;
        return chart(data, chartTitle, rents ? statements.at(-1) : undefined);
      });
      if (slides.length === charts.length) return slides;
    }
    if (table.rows.length >= 5 && table.headers.length >= 3 && table.headers.length <= 5
      && /对比|比选|compar/i.test(heading)) {
      const groups = Math.ceil(table.rows.length / 8);
      return Array.from({ length: groups }, (_, index) => {
        const rows = table.rows.slice(Math.floor(index * table.rows.length / groups), Math.floor((index + 1) * table.rows.length / groups));
        const columns = rows.map(([label], rowIndex) => ({ key: `criterion-${rowIndex}`, label }));
        const options = table.headers.slice(1).map((name, column) => ({
          name, values: Object.fromEntries(columns.map(({ key }, row) => [key, rows[row][column + 1] || '—'])),
        }));
        const costTitle = /候选|短名单/u.test(heading) && /全口径成本/u.test(heading);
        const title = groups === 1 ? heading : costTitle && rows.some(([label]) => /全口径总成本/u.test(label)) ? '候选楼宇全口径总成本与交付条件'
          : costTitle && rows.some(([label]) => /报价租金/u.test(label)) ? '候选楼宇租赁报价与免租条件' : `${heading} · ${rows[0][0]}`;
        return checked({ title, kind: 'comparison', variant: 'matrix-transposed',
          rowHeading: table.headers[0], columns, options,
          ...(index === 0 && lead && { subtitle: lead }),
        });
      }).flat();
    }
    return [];
  }
  if (/降本桥|成本桥|瀑布|waterfall/i.test(heading)) {
    const data = waterfall(blocks);
    if (data) return chart(data, tr(
      `目标净成本 ${data.series[0].values.at(-1)?.toLocaleString('en-US')} ${data.unit}`, heading,
    ), lead);
  }
  if (/漏斗|funnel/i.test(heading)) {
    const stages = pairs.map(({ heading, body }) => {
      const count = /^(.*?)\s*[（(]\s*([\d,]+)\s*(栋|家|个|项|人|sites?|buildings?)\s*[)）]$/iu.exec(heading);
      return { heading: count?.[1] ?? heading, body, unit: count?.[3], value: count && number(count[2]) };
    });
    const unit = stages[0]?.unit;
    if (unit && stages.length >= 2 && stages.every(stage => stage.unit === unit && typeof stage.value === 'number')) {
      const values = stages.map(stage => Number(stage.value));
      return checked({ title: tr(`候选由 ${values[0]} ${unit}收敛至 ${values.at(-1)} ${unit}`, heading),
        kind: 'funnel-stages', variant: 'stage-taper',
        diagram: { nodes: stages.map(({ heading, body }) => ({ heading, body })), measure: { label: tr('候选数量', 'Candidates'), unit, values }, focusIndex: stages.length - 1 },
      });
    }
  }
  if (/四象限|quadrants?/i.test(heading)) {
    const diagram = quadrants(heading, pairs);
    if (diagram) return checked({ title: heading.replace(/\s*[（(].*$/u, ''),
      kind: 'matrix-2x2', variant: 'strategy-quadrants', diagram });
  }
  if (/架构|治理|governance|architecture/i.test(heading) && pairs.length === blocks.length
    && pairs.every(node => /层|tier|level/i.test(node.heading))) {
    return checked({ kind: 'layered-architecture', variant: 'layer-stack', diagram: { nodes: pairs } });
  }
  if (/流程|process|steps/i.test(heading) && pairs.length === blocks.length && blocks.every(block => block.kind === 'bullet')) {
    const nodes = pairs.map(({ heading, body }) => {
      const action = pitchDocumentPair.exec(body);
      return { heading: action ? `${heading} · ${action[1]}` : heading, body: action?.[3] ?? body };
    });
    return checked({ kind: 'process-flow', variant: 'stage-sequence', diagram: { nodes } });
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
