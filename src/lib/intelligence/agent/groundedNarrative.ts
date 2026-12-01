import { z } from 'zod';
import { quarterSchema } from '../query/contracts';
import { Decimal } from '../query/decimal';
import { cellText, formatExact, resultViewSchema, units, type QueryResultView } from '../query/presentation';
import { resultMetricAnalysis, resultMetricColumns, resultMetrics, metricLabels } from '../query/multiMetricView';
import { projectResultTable } from '../query/tableView';
import type { AgentMessage } from './modelProtocol';

type FactRef = { row: number; field: string };
type Reading = { text: string; refs: FactRef[] };
const scopeSchema = z.object({ submarkets: z.array(z.string()).optional() });
const readingChoice = z.strictObject({ resultId: z.uuid(), observation: z.enum(['difference', 'level', 'sample']),
  followUp: z.enum(['check_same_buildings', 'check_building_mix']) });

const asDecimal = (value: { exact: { numerator: string; denominator: string } }) =>
  Decimal.fraction(BigInt(value.exact.numerator), BigInt(value.exact.denominator));

/** The model may select an angle and a check. Text, identities and values
 * always come from the sealed result, never from the supplier's JSON. */
export async function groundedNarrative(result: QueryResultView, options: {
  question: string;
  interpret?: (messages: AgentMessage[]) => Promise<string | null>;
}): Promise<{ text: string; refs: FactRef[] } | null> {
  const view = resultViewSchema.parse(result);
  const projected = projectResultTable(view).table;
  const rows = projected.rows;
  const sourceIds = new Set(view.sources.map(source => source.id));
  const title = (key: string) => projected.columns.find(column => column.key === key);
  const cell = (row: number, field: string) => {
    const value = rows[row]?.cells[field];
    return value && value.kind !== 'unknown' && value.sourceIds.length && value.sourceIds.every(id => sourceIds.has(id)) ? value : null;
  };
  const text = (row: number, key: string) => {
    const value = cell(row, key);
    return value?.kind === 'text' ? value.value : undefined;
  };
  const number = (row: number, field: string) => {
    const value = cell(row, field), col = title(field);
    if (value?.kind !== 'number' || !col) return null;
    const unit = col.unit;
    return { value, ref: { row, field }, label: col.label, unit,
      display: [cellText(value, unit), unit ? units[unit] ?? unit : ''].filter(Boolean).join(' ') };
  };
  const period = quarterSchema.safeParse(view.parameters.period).data;
  const firstCellPeriod = (row: number, field: string) => {
    const ids = new Set(cell(row, field)?.sourceIds ?? []);
    return view.sources.find(source => ids.has(source.id) && source.period)?.period ?? undefined;
  };
  const formatPeriod = (value: typeof period) => value ? `${value.year}Q${value.quarter}` : '';
  const plan = z.object({ scope: scopeSchema }).safeParse(view.parameters.executedPlan).data;
  const markets = (scopeSchema.safeParse(view.parameters.scope).data?.submarkets ?? plan?.scope.submarkets)?.join('、');
  const intro = [formatPeriod(period), markets].filter(Boolean).join(' ');
  const metrics = resultMetrics(view);
  const metricKey = metrics.length ? resultMetricColumns(view, metrics[0]).value : undefined;
  const key = typeof view.parameters.field === 'string' ? view.parameters.field : metricKey ?? projected.columns.find(col => col.unit && col.unit !== 'building_count')?.key;
  const readings = new Map<'difference' | 'level' | 'sample', Reading>();
  const describe = (n: NonNullable<ReturnType<typeof number>>, row: number) => {
    const nameKey = ['name', 'group', 'period', 'submarket'].find(key => text(row, key));
    return { subject: nameKey ? text(row, nameKey) : undefined, refs: [...(nameKey ? [{ row, field: nameKey }] : []), n.ref] };
  };

  if (view.operation === 'compare' && metrics.length) {
    const { base, current, difference } = resultMetricColumns(view, metrics[0]);
    const first = number(0, base), last = number(0, current), delta = difference && number(0, difference);
    if (first && last) {
      const value = delta && formatExact(delta.value.value, delta.unit).replace(/^-/, '');
      const gap = delta && value && value !== '0' ? `，相差 ${value} ${units[delta.unit ?? ''] ?? delta.unit ?? ''}` : '';
      const basis = view.parameters.mode === 'paired' ? '两期使用同一批有效楼宇。' : '两期有效样本可能不同，比较时需要留意楼宇构成。';
      readings.set('difference', {
        text: `${markets ? markets + '的' : ''}${metricLabels[metrics[0]]}从 ${first.label} 的 ${first.display} 变为 ${last.label} 的 ${last.display}${gap}。${basis}`,
        refs: [first.ref, last.ref, ...(delta ? [delta.ref] : [])],
      });
    }
  } else if (key && (['rank', 'group_aggregate', 'list', 'trend'].includes(view.operation))) {
    const values = rows.flatMap((_, index) => {
      const item = number(index, key);
      if (!item) return [];
      const topic = describe(item, index);
      const subject = topic.subject ?? (view.operation === 'trend' ? formatPeriod(firstCellPeriod(index, key)) : '');
      return subject ? [{ ...item, ...topic, subject }] : [];
    });
    const site = !!view.parameters.siteSelection || !!view.parameters.metroScreening;
    if (values.length) {
      const order = [...values].sort((a, b) => asDecimal(b.value.value).compare(asDecimal(a.value.value)));
      const high = order[0], low = order.at(-1)!;
      const lead = values[0], second = values[1];
      const when = intro || formatPeriod(firstCellPeriod(lead.ref.row, key));
      readings.set('level', { text: `${when ? when + '，' : ''}${lead.subject}的${lead.label}为 ${lead.display}。`, refs: lead.refs });
      if (site) {
        const candidates = values.slice(0, 3).map(item => {
          const row = item.ref.row;
          const details = [number(row, 'vacantArea'), number(row, 'metroStraightLine')].filter(value => value !== null);
          const grade = text(row, 'grade');
          return { text: `${item.subject}${grade ? `（目录等级 ${grade}）` : ''}的${item.label}为 ${item.display}${details.map(detail => `，${detail.label} ${detail.display}`).join('')}`,
            refs: [...item.refs, ...details.map(detail => detail.ref), ...(grade ? [{ row, field: 'grade' }] : [])] };
        });
        readings.set('difference', { text: `${when ? when + '，' : ''}可优先核对${candidates[0].text}${second ? '；备选中' + candidates.slice(1).map(item => item.text).join('；') : ''}。下一步请经纪人分别确认当前报价、连续可租面积和实际步行路线。`,
          refs: candidates.flatMap(item => item.refs) });
      } else if (values.length > 1 && view.operation === 'trend') {
        const dated = [...values].sort((a, b) => a.subject.localeCompare(b.subject));
        const start = dated[0], end = dated.at(-1)!;
        const basis = view.parameters.mode === 'paired' ? '各期使用同一批有效楼宇。' : '各期有效楼宇可能不同。';
        readings.set('difference', { text: `${markets ? markets + '的' : ''}${end.label}从 ${start.subject} 的 ${start.display} 变为 ${end.subject} 的 ${end.display}。${basis}`,
          refs: [...start.refs, ...end.refs] });
      } else if (values.length > 1) {
        const diff = asDecimal(high.value.value).subtract(asDecimal(low.value.value));
        const vacancy = high.unit === 'ratio';
        const amount = vacancy ? diff.multiply(Decimal.parse(100)!) : diff;
        const unit = vacancy ? '个百分点' : units[high.unit ?? ''] ?? high.unit ?? '';
        const difference = formatExact({ numeric: amount.toNumber(), exact: amount.exact() }, vacancy ? 'percentage_point' : high.unit);
        readings.set('difference', { text: `${when ? when + '，' : ''}${high.subject}的${high.label}为 ${high.display}，${low.subject}为 ${low.display}${diff.compare(Decimal.zero()) ? `，本次结果中的两端相差 ${difference} ${unit}` : '，两个数值相同'}。`,
          refs: [...high.refs, ...low.refs] });
      }
    }
  }

  const aggregateValue = view.operation === 'aggregate' && metricKey ? number(0, metricKey) : null;
  const usedSources = new Set(aggregateValue?.value.sourceIds);
  const contributions = aggregateValue && z.object({
    contributions: z.array(z.object({ entityId: z.string(), sourceIds: z.array(z.string()).min(1) })),
  }).safeParse(resultMetricAnalysis(view, metrics[0])).data?.contributions;
  const sampleSize = contributions?.length && contributions.every(row => row.sourceIds.every(id => usedSources.has(id)))
    ? new Set(contributions.map(row => row.entityId)).size : undefined;
  if (view.operation === 'aggregate' || view.operation === 'list' && rows.length === 1) {
    const fields = view.operation === 'aggregate' ? metrics.map(metric => resultMetricColumns(view, metric).value)
      : projected.columns.filter(col => col.unit && col.unit !== 'building_count').map(col => col.key);
    const observed = fields.flatMap(field => number(0, field) ?? []).slice(0, 3);
    if (observed.length) {
      const name = text(0, 'name'), market = text(0, 'submarket');
      const context = [market ?? markets, name].filter(Boolean).join(' ');
      const grouped = observed.map(value => {
        const when = value.ref.field && firstCellPeriod(0, value.ref.field);
        return `${when ? formatPeriod(when) + ' ' : ''}${value.label}为 ${value.display}`;
      });
      const count = observed.length === 1 && sampleSize;
      readings.set('level', { text: `${context ? context + ' 的' : ''}${grouped.join('，')}。${count && !options.interpret ? `本次采用 ${count} 栋有效楼宇。` : ''}`,
        refs: [...observed.map(value => value.ref), ...(name ? [{ row: 0, field: 'name' }] : []), ...(market ? [{ row: 0, field: 'submarket' }] : [])] });
    } else if (view.operation === 'list' && text(0, 'name') && text(0, 'submarket')) {
      readings.set('level', { text: `${text(0, 'name')}位于${text(0, 'submarket')}子市场。`, refs: [{ row: 0, field: 'name' }, { row: 0, field: 'submarket' }] });
    }
  }
  const sample = number(0, 'usedCount');
  if (sample) readings.set('sample', { text: `这项指标使用了 ${cellText(sample.value, null)} 栋有效楼宇，解读时应以本次样本为界。`, refs: [sample.ref] });
  else if (sampleSize && aggregateValue) readings.set('sample', {
    text: `这项指标使用了 ${sampleSize} 栋有效楼宇，解读时应以本次样本为界。`, refs: [aggregateValue.ref] });
  const base = readings.get('difference') ?? readings.get('level') ?? readings.get('sample');
  if (!base) return null;
  if (!options.interpret) return base;

  const choices = [...readings].map(([observation, value]) => ({ observation, summary: value.text, refs: value.refs }));
  const raw = await options.interpret([
    { role: 'system', content: '为商业地产顾问选解读角度。只返回 JSON 对象 {resultId,observation,followUp}。observation 必须从给定观察标签中选一个；followUp 只能是 check_same_buildings 或 check_building_mix。不要生成正文、数字或因果判断。' },
    { role: 'user', content: JSON.stringify({ question: options.question, resultId: view.resultId, operation: view.operation, choices }) },
  ]);
  let choice: z.infer<typeof readingChoice> | undefined;
  try { choice = readingChoice.safeParse(JSON.parse(raw ?? '')).data; } catch { /* Use the verified business lead. */ }
  const supporting = choice?.resultId === view.resultId ? readings.get(choice.observation) : undefined;
  const followUp = supporting && choice?.followUp === 'check_building_mix'
    ? '这是数据观察。下一步可以按等级或体量拆开，再核对楼宇结构是否影响了结果。'
    : '这是数据观察。判断原因前，建议进一步核对同一批楼宇，确认差异是否仍然存在。';
  return { text: [base.text, supporting && supporting !== base ? supporting.text : undefined, followUp].filter(Boolean).join('\n\n'),
    refs: [...base.refs, ...(supporting && supporting !== base ? supporting.refs : [])] };
}
