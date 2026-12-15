import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { stripQueryEnd } from '../../business-core/queries/question';
import { Decimal } from '../../business-core/queries/decimal';
import { parseQueryPlan } from '../../business-core/queries/plan';
import type { QueryResult, ResultCell } from '../../business-core/queries/result';

export type RankingIntent = { kind: 'compare_top_two' } | { kind: 'export_name'; rank: number };
export const rankingSourceSchema = z.strictObject({ requestId: z.uuid(), rankingSourceResultId: z.uuid() });
export type RankingSource = z.infer<typeof rankingSourceSchema>;

export function readRankingIntent(question: string): RankingIntent | undefined {
  const text = stripQueryEnd(question.normalize('NFKC')).replace(/\s+/gu, '');
  const top = '排名前(?:两|二|2)(?:栋|座)(?:楼)?';
  const compare = '(?:对比|比较)(?:一下)?';
  if (new RegExp(`^(?:请)?(?:(?:把|将)?${top}${compare}|${compare}${top})$`, 'u').test(text))
    return { kind: 'compare_top_two' };
  const match = /^(?:请)?(?:我)?(?:只|仅)?导出(?:排名?第|第)([一二两三四五六七八九十]|[1-9]\d?)(?:名)?(?:那|这)?(?:一)?(?:栋|座)?(?:楼宇|楼)?的?(?:楼宇)?(?:名称|名字)(?:为|成)?(?:Excel|XLSX)?$/iu.exec(text);
  if (!match) return undefined;
  const rank = /^[一二两三四五六七八九十]$/u.test(match[1])
    ? '一二三四五六七八九十'.indexOf(match[1].replace('两', '二')) + 1 : Number(match[1]);
  return { kind: 'export_name', rank };
}

export function rankResultFromArchive(result: QueryResult | undefined): QueryResult | undefined {
  if (result?.operation !== 'rank' || !result.parameters.executedPlan) return undefined;
  return parseQueryPlan(result.parameters.executedPlan).operation === 'rank' ? result : undefined;
}

const rankAnalysis = z.object({ tiesIncluded: z.literal(true),
  rows: z.array(z.object({ entityId: z.uuid(), rank: z.number().int().positive() })).max(20000) });
const number = (cell: Extract<ResultCell, { kind: 'number' }>) =>
  Decimal.fraction(BigInt(cell.value.exact.numerator), BigInt(cell.value.exact.denominator));

/** Slice the sealed rank positions, preserving only their rows/columns and
 * referenced evidence. Display sorting, charts and old downloads play no role. */
export function bindRankingIntent(source: QueryResult, intent: RankingIntent, candidateId?: string) {
  const plan = parseQueryPlan(source.parameters.executedPlan);
  if (source.operation !== 'rank' || plan.operation !== 'rank') throw new Error('QUERY_DENIED');
  const analysis = rankAnalysis.parse(source.analysis);
  const rowsById = new Map(source.table.rows.map(row => [row.entityId, row]));
  const entries = intent.kind === 'export_name' ? analysis.rows.filter(row => row.rank === intent.rank)
    : analysis.rows.filter(row => row.rank <= 2);
  const candidates = entries.map(entry => {
    const row = rowsById.get(entry.entityId);
    if (!row || row.cells.name?.kind !== 'text' || row.cells[plan.field]?.kind !== 'number'
      || !source.sources.some(ref => ref.entityId === row.entityId && ref.field === 'name'
        && ref.table === 'buildings' && row.cells.name.sourceIds.includes(ref.id))) throw new Error('QUERY_DENIED');
    return row;
  });
  if (intent.kind === 'export_name' && candidates.length > 1 && !candidateId)
    return { choices: candidates.map(row => ({ id: `rank:${row.entityId}`, label: row.cells.name.kind === 'text' ? row.cells.name.value : '' })) };
  const selected = candidateId ? candidates.filter(row => `rank:${row.entityId}` === candidateId) : candidates;
  if (candidateId && selected.length !== 1) throw new Error('QUERY_DENIED');
  if (selected.length !== (intent.kind === 'compare_top_two' ? 2 : 1)) return {};
  const compare = intent.kind === 'compare_top_two';
  const field = source.table.columns.find(column => column.key === plan.field)!;
  const columns = source.table.columns.filter(column => column.key === 'name' || compare && column.key === plan.field);
  if (compare) columns.push({ key: 'differenceFromFirst', label: '首名减本楼', unit: field.unit });
  const first = selected[0].cells[plan.field];
  const tableRows = selected.map(row => {
    const cells: Record<string, ResultCell> = { name: row.cells.name };
    const value = row.cells[plan.field];
    if (compare && first.kind === 'number' && value.kind === 'number') {
      const diff = number(first).subtract(number(value));
      cells[plan.field] = value;
      cells.differenceFromFirst = { kind: 'number', value: { numeric: diff.toNumber(), exact: diff.exact() },
        sourceIds: [...new Set([...first.sourceIds, ...value.sourceIds])] };
    }
    return { entityId: row.entityId, cells };
  });
  const used = new Set(tableRows.flatMap(row => Object.values(row.cells).flatMap(cell => cell.sourceIds)));
  const result: QueryResult = { ...source, resultId: randomUUID(), operation: 'list', analysis: null,
    parameters: { scope: source.parameters.scope ?? plan.scope, period: plan.period, executedPlan: plan,
      rankingSourceResultId: source.resultId },
    table: { id: 'rank-selection', columns, rows: tableRows },
    sources: source.sources.filter(ref => used.has(ref.id)),
    limitations: [...source.limitations, compare ? '沿用原榜单的获权样本、期间及排序。差值为首名减本楼的精确值。'
      : `选自原榜单第 ${intent.rank} 名，沿用其获权样本、期间和排序口径。`] };
  return { result };
}
