import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  getPreviousResearchEdition, isResearchEdition, researchEditions, type ResearchEdition,
} from '@/src/config/quarterlyResearch';
import { readSource, reportedCell, type QuarterSource } from './readSource';
import type { HistoryPoint, IllustrativeHistory } from './types';

const number = z.number().nullable();
const demoSchema = z.object({
  periods: z.array(z.string().regex(/^\d{4}Q[1-4]$/)),
  rows: z.array(z.object({
    area: z.string(), period: z.string(), status: z.enum(['illustrative', 'reported']),
    rent: number, vacancy: number, stock: number, absorption: number, supply: number,
  })),
});

async function readIllustration() {
  const file = join(process.cwd(), 'private', 'quarterly-research', 'source', '2026Q3', '季度内容包', 'demo.js');
  const match = (await readFile(file, 'utf8')).match(/^\s*window\.DEMO\s*=\s*(\{[\s\S]*\})\s*;\s*$/);
  if (!match) throw new Error('历史示意资料格式有误');
  return demoSchema.parse(JSON.parse(match[1]));
}

// 示例文件中的披露段不能反向补齐正式资料，如 Q2 的项目数不能当作供应面积。
function reportedPoint({ edition, pack, report }: QuarterSource, area: string): HistoryPoint<'reported'> {
  const row = pack.metrics.find(item => item.area === area);
  return {
    area, period: edition, status: 'reported',
    rent: reportedCell(row, 'rent'), vacancy: reportedCell(row, 'vacancy'),
    stock: reportedCell(row, 'stock_10k_sqm'),
    supply: area === '全市' ? report.city.supply ?? null : null,
    absorption: area === '全市' ? report.city.absorption ?? null : null,
  };
}

export async function buildIllustrativeHistory(edition: ResearchEdition): Promise<IllustrativeHistory> {
  if (!isResearchEdition(edition)) throw new Error('不支持的季报期次');
  const reportedPeriods = researchEditions.filter(period => period <= edition).sort();
  const [demo, sources] = await Promise.all([
    readIllustration(), Promise.all(reportedPeriods.map(readSource)),
  ]);
  const reportedStart = reportedPeriods[0];
  const periods = demo.periods.filter(period => period < reportedStart);
  const illustrativeEnd = periods.at(-1);
  if (!illustrativeEnd || periods.length !== 29 || getPreviousResearchEdition(reportedStart) !== illustrativeEnd
    || periods.some((period, index) => index > 0 && getPreviousResearchEdition(period) !== periods[index - 1])) {
    throw new Error('历史示意季度不连续');
  }

  const areas = sources[sources.length - 1].pack.areas;
  const illustrated = (area: string) => periods.map((period): HistoryPoint<'illustrative'> => {
    const rows = demo.rows.filter(row => row.area === area && row.period === period);
    if (rows.length !== 1 || rows[0].status !== 'illustrative') throw new Error('历史示意点缺失或性质不符');
    return { ...rows[0], status: 'illustrative' };
  });
  const reported = (area: string) => sources.map(source => reportedPoint(source, area));
  const range = reportedStart === edition ? edition : reportedStart + '—' + edition;
  return {
    edition, reportedStart, illustrativeEnd, historyEnd: edition, outputs: ['reading'],
    note: periods[0] + '—' + illustrativeEnd + ' 为历史示意，' + range + ' 为正式披露。',
    illustrative: {
      periods, citySeries: illustrated('全市'),
      submarketSeries: Object.fromEntries(areas.map(area => [area, illustrated(area)])),
    },
    reported: {
      periods: reportedPeriods, citySeries: reported('全市'),
      submarketSeries: Object.fromEntries(areas.map(area => [area, reported(area)])),
    },
  };
}
