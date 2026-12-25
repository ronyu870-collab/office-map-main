'use client';

import * as React from 'react';
import { quarterlyPresentation } from '../quarterlyPresentation';

export type ComparisonPeriod = { year: number; quarter: number; label: string };
export type ComparisonMetric = Record<string, unknown> & {
  record_year?: number | null;
  record_quarter?: number | null;
  is_draft?: boolean | null;
  total_area?: number | string | null;
  asking_rent?: number | string | null;
  management_fee?: number | string | null;
  face_rent?: number | string | null;
  rent_free_period?: number | string | null;
  net_effective_rent?: number | string | null;
  vacant_area?: number | string | null;
  vacancy_rate?: number | string | null;
};

export const THREE_QUARTER_LABELS = [
  '总面积',
  '报价',
  '物业费',
  '表面租金',
  '免租期',
  '净有效租金',
  '空置面积',
  '空置率',
] as const;

export const THREE_QUARTER_COL_COUNT = 3 * THREE_QUARTER_LABELS.length;

function prevPeriod(year: number, quarter: number) {
  return quarter === 1 ? { year: year - 1, quarter: 4 } : { year, quarter: quarter - 1 };
}

export function periodLabel(year: number, quarter: number) {
  return `${year} Q${quarter}`;
}

// Chronological order: Q-3, Q-2, Q-1 relative to the active submission quarter.
export function previousThreePeriods(year: number, quarter: number): ComparisonPeriod[] {
  const q1 = prevPeriod(year, quarter);
  const q2 = prevPeriod(q1.year, q1.quarter);
  const q3 = prevPeriod(q2.year, q2.quarter);
  return [q3, q2, q1].map((p) => ({ ...p, label: periodLabel(p.year, p.quarter) }));
}

export function indexMetricsByPeriod(
  history: readonly ComparisonMetric[] | undefined,
  periods: readonly ComparisonPeriod[],
): Record<string, ComparisonMetric | undefined> {
  const out: Record<string, ComparisonMetric | undefined> = {};
  if (!history?.length) return out;
  const wanted = new Set(periods.map((p) => p.label));
  for (const row of history) {
    if (row.is_draft === true) continue;
    const y = Number(row.record_year);
    const q = Number(row.record_quarter);
    if (!Number.isInteger(y) || !Number.isInteger(q)) continue;
    const key = periodLabel(y, q);
    if (wanted.has(key) && !out[key]) out[key] = row;
  }
  return out;
}

export function formatQuarterMetrics(row?: ComparisonMetric | null): readonly string[] {
  const { historical: h } = quarterlyPresentation({}, 0, row ?? null);
  const area = row?.total_area !== null && row?.total_area !== undefined && String(row.total_area).trim() !== ''
    ? Number(row.total_area)
    : Number.NaN;
  const totalArea = Number.isFinite(area) && area > 0 ? Math.round(area).toLocaleString('zh-CN') : '—';
  return [
    totalArea,
    h.asking_rent,
    h.management_fee,
    h.face_rent,
    h.rent_free_period,
    h.net_effective_rent,
    h.vacant_area,
    h.vacancy_rate,
  ];
}

export const ThreeQuarterGroupHeaders = React.memo(function ThreeQuarterGroupHeaders({
  periods,
}: {
  periods: readonly ComparisonPeriod[];
}) {
  return (
    <>
      {periods.map((period, idx) => (
        <th
          key={period.label}
          scope="colgroup"
          colSpan={THREE_QUARTER_LABELS.length}
          className={`border-r border-slate-200 px-2.5 py-1.5 text-center font-semibold text-slate-700 ${
            idx > 0 ? 'border-l-2 border-l-slate-300' : ''
          } ${idx % 2 === 1 ? 'bg-slate-100/80' : 'bg-slate-50'}`}
        >
          {period.label}
        </th>
      ))}
    </>
  );
});

export const ThreeQuarterColumnHeaders = React.memo(function ThreeQuarterColumnHeaders({
  periods,
}: {
  periods: readonly ComparisonPeriod[];
}) {
  return (
    <>
      {periods.map((period, pIdx) =>
        THREE_QUARTER_LABELS.map((label, cIdx) => (
          <th
            key={`${period.label}-${label}`}
            data-quarter-comparison-header={period.label}
            className={`whitespace-nowrap px-2 py-2 text-right font-semibold text-slate-600 ${
              cIdx === 0 && pIdx > 0 ? 'border-l-2 border-l-slate-300' : ''
            } ${
              cIdx === THREE_QUARTER_LABELS.length - 1 ? 'border-r border-slate-200' : 'border-r border-slate-100'
            } ${pIdx % 2 === 1 ? 'bg-slate-100/50' : 'bg-slate-50/70'}`}
          >
            {label}
          </th>
        )),
      )}
    </>
  );
});

export const ThreeQuarterCells = React.memo(function ThreeQuarterCells({
  periods,
  metricsByPeriod,
  isFuture = false,
}: {
  periods: readonly ComparisonPeriod[];
  metricsByPeriod?: Record<string, ComparisonMetric | undefined>;
  isFuture?: boolean;
}) {
  return (
    <>
      {periods.map((period, pIdx) => {
        const values = isFuture ? Array(THREE_QUARTER_LABELS.length).fill('—') : formatQuarterMetrics(metricsByPeriod?.[period.label]);
        return values.map((value, cIdx) => (
          <td
            key={`${period.label}-${cIdx}`}
            data-quarter-comparison={period.label}
            className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${
              cIdx === 0 && pIdx > 0 ? 'border-l-2 border-l-slate-300' : ''
            } ${
              cIdx === THREE_QUARTER_LABELS.length - 1 ? 'border-r border-slate-200' : ''
            } ${pIdx % 2 === 1 ? 'bg-slate-100/40' : 'bg-slate-50/70'} ${
              cIdx === 5 || cIdx === 7 ? 'font-medium text-slate-600' : 'text-slate-500'
            }`}
          >
            {value}
          </td>
        ));
      })}
    </>
  );
});

export const MobileThreeQuarterComparison = React.memo(function MobileThreeQuarterComparison({
  periods,
  metricsByPeriod,
  name,
}: {
  periods: readonly ComparisonPeriod[];
  metricsByPeriod?: Record<string, ComparisonMetric | undefined>;
  name: string;
}) {
  const columns = periods.map((p) => formatQuarterMetrics(metricsByPeriod?.[p.label]));
  return (
    <div className="my-2 overflow-hidden rounded-lg border border-slate-200 bg-slate-50/80">
      <table className="w-full table-fixed border-collapse text-xs" aria-label={`${name} 前三季度对比`}>
        <thead>
          <tr className="border-b border-slate-200 bg-slate-100/80 text-slate-600">
            <th scope="col" className="w-[28%] px-2 py-1.5 text-left font-medium">前三季度</th>
            {periods.map((period) => (
              <th key={period.label} scope="col" className="px-1.5 py-1.5 text-right font-semibold tabular-nums">
                {period.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {THREE_QUARTER_LABELS.map((label, rowIdx) => (
            <tr key={label} className="border-b border-slate-200/70 last:border-b-0">
              <th scope="row" className="px-2 py-1 text-left font-medium text-slate-600">
                {label}
              </th>
              {columns.map((values, colIdx) => (
                <td
                  key={`${periods[colIdx].label}-${label}`}
                  className={`px-1.5 py-1 text-right tabular-nums ${
                    rowIdx === 5 || rowIdx === 7 ? 'font-medium text-slate-700' : 'text-slate-600'
                  }`}
                >
                  {values[rowIdx]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
