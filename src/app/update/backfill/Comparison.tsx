import * as React from 'react';
import { quarterlyPresentation } from '../quarterlyPresentation';
import s from './backfill.module.css';

export type Comparisons = Record<string, Record<string, number | null>>;
export const comparisonLabels = [
  '总面积', '报价', '物业费', '表面租金', '免租期', '净有效租金', '空置面积', '空置率',
];

// Skip reformatting every historical value while someone types in the current row.
export const Comparison = React.memo(function Comparison({
  periods, metrics,
}: { periods: string[]; metrics?: Comparisons }) {
  const columns = periods.map((period) => {
    const row = metrics?.[period];
    const { historical: h } = quarterlyPresentation({}, 0, row);
    return [
      row?.total_area?.toLocaleString('zh-CN') ?? '—', h.asking_rent, h.management_fee,
      h.face_rent, h.rent_free_period, h.net_effective_rent, h.vacant_area, h.vacancy_rate,
    ];
  });
  return (
    <>
      {columns.map((values, column) =>
        values.map((value, i) => (
          <td className={s.history} data-start={i === 0} key={periods[column] + i}>
            {value}
          </td>
        )),
      )}
      <td className={s.mobileComparison}>
        <strong>指标</strong>
        {periods.map((period) => <strong key={period}>{period}</strong>)}
        {comparisonLabels.map((label, i) => (
          <React.Fragment key={label}>
            <span>{label}</span>
            {columns.map((values, j) => <span key={periods[j]}>{values[i]}</span>)}
          </React.Fragment>
        ))}
      </td>
    </>
  );
});
