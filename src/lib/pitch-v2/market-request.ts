import { z } from 'zod';
import type { PitchMarketSnapshot } from './outline-types';

const quarter = /^20\d{2}-Q[1-4]$/;
export const pitchMarketRequestSchema = z.object({
  submarkets: z.array(z.string().trim().min(1).max(100)).max(8),
  period: z.string().regex(quarter).optional(),
});

export const pitchMarketSourceSchema = pitchMarketRequestSchema.extend({
  series: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    metric: z.enum(['rent', 'vacancy']),
    periods: z.array(z.string().trim().min(1).max(40)).min(1).max(8),
  })).min(1).max(8),
});
export type PitchMarketSource = z.infer<typeof pitchMarketSourceSchema>;
export type PitchMarketUse = PitchMarketSource['series'][number];
export type RecordPitchMarketUse = (use: PitchMarketUse) => void;

export function pitchMarketSource(submarkets: string[], uses: PitchMarketUse[], period: string): PitchMarketSource | undefined {
  const grouped = new Map<string, PitchMarketUse>();
  for (const use of uses) {
    const key = JSON.stringify([use.name, use.metric]);
    grouped.set(key, { ...use, periods: [...new Set([...(grouped.get(key)?.periods ?? []), ...use.periods])].sort() });
  }
  const series = [...grouped.values()];
  if (series.length) return { submarkets, period, series };
}

export function matchesPitchMarketSource(snapshot: PitchMarketSnapshot | undefined, source: PitchMarketSource) {
  return source.series.every(({ name, metric, periods }) =>
    snapshot?.series.some(item => item.name === name && (item.metric ?? 'rent') === metric
      && periods.every(period => item.values[item.categories.indexOf(period)] !== undefined)));
}

export function pitchMarketHeadlineUse(snapshot: PitchMarketSnapshot, { label, detail }: PitchMarketSnapshot['headlineMetrics'][number]) {
  const row = snapshot.series.find(item => label === item.name + (item.metric === 'vacancy' ? '空置率' : '净有效租金')
    && item.categories.includes(detail));
  if (row) return { name: row.name, metric: row.metric ?? 'rent' as const, periods: [detail] };
}

export function requestedPitchQuarter(text: string) {
  const numbers = { 一: '1', 二: '2', 三: '3', 四: '4' } as Record<string, string>;
  const yearFirst = /(20\d{2})\s*年?\s*[–-]?\s*(?:Q([1-4])|第?([1-4一二三四])\s*季度?)/i.exec(text);
  if (yearFirst) return `${yearFirst[1]}-Q${yearFirst[2] ?? numbers[yearFirst[3]] ?? yearFirst[3]}`;
  const quarterFirst = /\bQ([1-4])\s*[–-]?\s*(20\d{2})\b/i.exec(text);
  return quarterFirst ? `${quarterFirst[2]}-Q${quarterFirst[1]}` : undefined;
}

export function pitchMarketRequest(text: string, submarkets: string[], period?: string, pinnedMarket?: string) {
  const citywide = /全市|citywide/i.test(text);
  const combined = /全市与重点子市场|citywide and selected submarkets/i.test(text);
  const markets = pinnedMarket ? [pinnedMarket] : combined ? ['北京', ...submarkets] : citywide ? [] : submarkets;
  return { submarkets: [...new Set(markets)].slice(0, 8), period: period ?? requestedPitchQuarter(text) };
}

export function matchesPitchMarketPeriod(snapshot: PitchMarketSnapshot | undefined, period?: string) {
  return snapshot && (!period || snapshot.quarterLabel === period) ? snapshot : undefined;
}
