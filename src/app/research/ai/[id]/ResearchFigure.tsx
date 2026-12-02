import type { CSSProperties } from 'react';
import Link from 'next/link';
import type { AiWebReportPayload } from '@/src/lib/research-studio/aiReportTypes';
import styles from './aiReport.module.css';

type Chart = AiWebReportPayload['chart'];

function Measure({ value, max, color }: { value?: number | null; max: number; color: string }) {
  if (value == null) return <span className={styles.missing}>未披露</span>;
  return (
    <span className={styles.measure}>
      <span>{value.toLocaleString('zh-CN', { maximumFractionDigits: 3 })}</span>
      <span aria-hidden="true" className={styles.track}>
        <span style={{ width: `${max > 0 ? Math.max(0, value) / max * 100 : 0}%`, background: color }} />
      </span>
    </span>
  );
}

export function ResearchFigure({ chart, saved }: { chart: Chart; saved: boolean }) {
  const max = Math.max(0, ...chart.items.map(item => item.primaryValue ?? 0));
  const maxSecondary = Math.max(0, ...chart.items.map(item => item.secondaryValue ?? 0));
  if (!chart.items.some(item => item.primaryValue != null || item.secondaryValue != null)) {
    return <p className={styles.empty}>当前样本没有披露可用于这张图的数值。</p>;
  }

  if (chart.kind === 'supply_bars' && chart.items.length <= 6) {
    return (
      <figure aria-label={chart.title} className={styles.supplyFigure}>
        <figcaption>{chart.primaryLabel}（{chart.primaryUnit}）</figcaption>
        <div className={styles.supplyPlot} style={{ '--columns': chart.items.length } as CSSProperties}>
          {chart.items.map(item => (
            <div key={item.label} className={styles.supplyColumn}>
              <div className={styles.columnRange}>
                <span>{item.primaryValue ?? '未披露'}</span>
                {item.primaryValue != null && item.primaryValue > 0 && (
                  <i aria-hidden="true" style={{ height: `${item.primaryValue / max * 73}%` }} />
                )}
              </div>
              <strong>{item.label}</strong>
              {item.badge && <small>{item.badge}</small>}
            </div>
          ))}
        </div>
      </figure>
    );
  }

  const thinMetrics = chart.kind === 'comparison_bars' ? [
    chart.items.filter(item => item.primaryValue != null).length < 2 && chart.primaryLabel,
    chart.secondaryLabel && chart.items.filter(item => item.secondaryValue != null).length < 2 && chart.secondaryLabel,
  ].filter(Boolean) : [];
  return (
    <figure aria-label={chart.title} className={styles.comparisonFigure}>
      <table className={styles.figureTable}>
        <thead>
          <tr>
            <th scope="col">{saved ? '问答轮次' : chart.kind === 'asset_rank' ? '项目' : '片区'}</th>
            <th scope="col">{chart.primaryLabel}<small>{chart.primaryUnit}</small></th>
            {chart.secondaryLabel && <th scope="col">{chart.secondaryLabel}<small>{chart.secondaryUnit}</small></th>}
          </tr>
        </thead>
        <tbody>
          {chart.items.map((item, index) => (
            <tr key={item.buildingId || `${index}-${item.label}`}>
              <th scope="row">
                {item.buildingId ? <Link href={`/research/buildings/${encodeURIComponent(item.buildingId)}`}>{item.label}</Link> : item.label}
                {item.badge && <small>{item.badge}</small>}
              </th>
              <td><Measure value={item.primaryValue} max={max} color="var(--rs-brand)" /></td>
              {chart.secondaryLabel && <td><Measure value={item.secondaryValue} max={maxSecondary} color="var(--rs-warm)" /></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {thinMetrics.length > 0 && <figcaption className={styles.chartNote}>
        {thinMetrics.join('、')}缺少两个片区的可比数值。
      </figcaption>}
    </figure>
  );
}

export function ResearchDataTable({ table }: { table: AiWebReportPayload['table'] }) {
  if (!table.rows.length || !table.columns.length) return <p className={styles.empty}>此报告暂无可列示的明细。</p>;
  return (
    <div tabIndex={0} role="region" aria-label={table.title} className={styles.tableWrap}>
      <table className={styles.dataTable}>
        <caption>{table.title}</caption>
        <thead><tr>{table.columns.map(col => <th key={col.key} scope="col">{col.label}</th>)}</tr></thead>
        <tbody>
          {table.rows.map(row => (
            <tr key={row.id}>
              {table.columns.map((col, index) => {
                const display = String(row.cells[col.key] ?? '').trim() || '—';
                if (index === 0) return (
                  <th key={col.key} scope="row">
                    {row.buildingId ? <Link href={`/research/buildings/${encodeURIComponent(row.buildingId)}`}>{display}</Link> : display}
                  </th>
                );
                return <td key={col.key}>{display}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
