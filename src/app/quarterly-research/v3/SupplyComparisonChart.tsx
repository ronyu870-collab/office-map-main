'use client';

import type { CityObservation, OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import { useChartWidth } from '@/src/components/research-studio/reader/useChartWidth';
import styles from '@/src/components/research-studio/reader/reader.module.css';
import { QuarterlyChartAction } from './QuarterlyChartAction';
import { amount, axisNumber, domain, percent } from './format';

type ChartProps = { periods: CityObservation[]; edition?: OfficialReport['edition'] };

function SupplyBars({ periods, edition }: ChartProps) {
  const { ref, width } = useChartWidth();
  const measures = ['supply', 'absorption'] as const;
  const values = periods.flatMap(point => [point.supply, point.absorption]).filter(v => v !== null);
  const [min, max] = domain(values, true);
  const left = 44;
  const slot = (width - left - 4) / 2;
  const size = Math.min(52, slot * .24);
  const y = (v: number) => 32 + 166 * (max - v) / (max - min);
  const zero = y(0);
  return (
    <figure className={styles.stack} data-reading-chart="supply">
      <figcaption><strong>新增供应与净吸纳量</strong>（万㎡）</figcaption>
      <div className={styles.row}>
        <span><i className="inline-block mr-2 size-3 bg-[#9CAFBF]" />新增供应</span>
        <span><i className="inline-block mr-2 size-3 bg-[#003E7E]" />净吸纳量</span>
      </div>
      <div ref={ref} className={styles.chart}>
        {values.length > 0 && <svg width={width} height={250} role="img" aria-label="两期新增供应与净吸纳量，单位万平方米">
          {[0, 1, 2, 3, 4].map(i => {
            const tick = min + (max - min) * i / 4;
            if (Math.abs(tick) < 1e-6 || Math.abs(y(tick) - zero) < 18) return null;
            return <g key={i}>
              <line x1={left} x2={width} y1={y(tick)} y2={y(tick)} stroke="var(--reading-border)" />
              <text x={left - 8} y={y(tick) + 5} textAnchor="end">{axisNumber(tick)}</text>
            </g>;
          })}
          <line x1={left} x2={width} y1={zero} y2={zero} data-zero="true" stroke="var(--reading-ink)" />
          <text x={left - 8} y={zero + 5} textAnchor="end">0</text>
          {periods.map((point, i) => {
            const center = left + slot * (i + .5);
            return <g key={point.period}>
              <text x={center} y={241} textAnchor="middle">{point.period}</text>
              {measures.map((metric, j) => {
                const value = point[metric];
                const x = center + (j === 0 ? -1 : 1) * Math.min(36, slot * .215);
                const top = y(value ?? 0);
                return <g key={metric}>
                  {value !== null && <rect data-metric={metric} data-period={point.period}
                    x={x - size / 2} y={Math.min(top, zero)} width={size} height={Math.abs(top - zero)}
                    fill={metric === 'supply' ? '#9CAFBF' : '#003E7E'} />}
                  <text textAnchor="middle" x={x} y={top + ((value ?? 0) < 0 ? 20 : -8)}>{amount(value)}</text>
                </g>;
              })}
            </g>;
          })}
        </svg>}
        {periods.filter(point => point.supply === null).map(point =>
          <p key={point.period} className={styles.muted}>{point.period} {point.newProjects === 0
            ? '无新增项目' : '未披露新增供应面积'}</p>)}
        {!values.length && <p>两期净吸纳量均未披露。</p>}
      </div>
      {edition && <QuarterlyChartAction edition={edition} unit="supply" />}
    </figure>
  );
}

function LevelDots({ periods, edition }: ChartProps) {
  const { ref, width } = useChartWidth();
  const metrics = [
    { key: 'rent', title: '净有效租金（元/㎡/月）', color: '#003E7E' },
    { key: 'vacancy', title: '空置率（%）', color: '#326A78' },
  ] as const;
  return (
    <figure className={styles.stack} data-reading-chart="rent-vacancy">
      <figcaption><strong>净有效租金与空置率</strong></figcaption>
      <div ref={ref} className={styles.chart}>
        <svg role="img" aria-label="两期净有效租金与空置率水平对比" width={width} height={300}>
          {metrics.map(({ key, title, color }, index) => {
            const values = periods.map(point => point[key]).filter(v => v !== null);
            const [min, max] = domain(values);
            const start = 76;
            const end = width - 72;
            return <g key={key} transform={'translate(0,' + index * 156 + ')'}>
              <text x={0} y={20}>{title}</text>
              {periods.map((point, i) => {
                const v = point[key];
                const x = v !== null ? start + (end - start) * (v - min) / (max - min) : 0;
                const y = 54 + i * 40;
                return <g key={point.period}>
                  <text x={0} y={y + 5}>{point.period}</text>
                  <text x={width - 1} y={y + 5} textAnchor="end">{key === 'rent' ? amount(v) : percent(v)}</text>
                  {v !== null && <>
                    <line x1={start} x2={end} y1={y} y2={y} stroke="var(--reading-border)" />
                    {key === 'rent'
                      ? <circle cx={x} cy={y} r={6} fill={color} />
                      : <polygon points="0,-8 8,0 0,8 -8,0" transform={'translate(' + x + ',' + y + ')'} fill={color} />}
                  </>}
                </g>;
              })}
              {values.length > 0 && <>
                <text x={start} y={130} textAnchor="middle">{axisNumber(min)}</text>
                <text x={end} y={130} textAnchor="middle">{axisNumber(max)}</text>
              </>}
            </g>;
          })}
        </svg>
      </div>
      {edition && <QuarterlyChartAction edition={edition} unit="rent-vacancy" />}
    </figure>
  );
}

export function SupplyComparisonChart({ comparison, edition }: {
  comparison: OfficialReport['cityComparison']; edition?: OfficialReport['edition'];
}) {
  const periods = [comparison.previous, comparison.current];
  return <div className={styles.pair}><SupplyBars periods={periods} edition={edition} /><LevelDots periods={periods} edition={edition} /></div>;
}
