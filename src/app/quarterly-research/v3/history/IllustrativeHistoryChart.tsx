'use client';

import { useChartWidth } from '@/src/components/research-studio/reader/useChartWidth';
import type { ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import type { HistoryPoint, IllustrativeHistory } from '@/src/lib/quarterly-research/reading/types';
import base from '@/src/components/research-studio/reader/reader.module.css';
import { amount, axisNumber, domain, percent } from '../format';
import styles from './history.module.css';

type Observation = HistoryPoint<'illustrative' | 'reported'>;
const measures = [
  { key: 'rent', label: '净有效租金', unit: '元/㎡/月' },
  { key: 'vacancy', label: '空置率', unit: '%' },
  { key: 'absorption', label: '净吸纳量', unit: '万㎡' },
  { key: 'supply', label: '新增供应', unit: '万㎡' },
  { key: 'stock', label: '存量', unit: '万㎡' },
] as const;

type Measure = typeof measures[number];

function Plot({ points, metric, width, selected }: {
  points: Observation[]; metric: Measure; width: number; selected: string;
}) {
  const { key, label, unit } = metric;
  const values = points.map(point => point[key]).filter(value => value !== null);
  const bar = key === 'absorption' || key === 'supply';
  const [min, max] = domain(values, bar);
  const left = 58;
  const step = (width - left) / points.length;
  const x = (i: number) => left + (i + .5) * step;
  const y = (value: number) => 42 + (max - value) * 174 / (max - min);
  const first = points.findIndex(point => point.status === 'reported');
  const boundary = first === -1 ? width : x(first) - step / 2;
  const color = key === 'vacancy' ? '#326A78' : '#003E7E';
  if (!values.length) return <p>所选期间未提供{label}数据。</p>;
  return (
    <svg role="img" aria-label={label + '（' + unit + '）历史示意与正式披露'} width={width} height={284}>
      {boundary > left && <rect data-series="illustrative" x={left} y={8} width={boundary - left} height={246}
        fill="var(--reading-group)" />}
      {first !== -1 && <rect data-series="reported" x={boundary} width={width - boundary}
        y={8} height={246} fill="var(--reading-selected)" />}
      {first > 0 && <line x1={boundary} x2={boundary} y1={8} y2={254} data-boundary={points[first].period}
        stroke="var(--reading-ink)" strokeDasharray="4 4" />}
      {[0, .25, .5, .75, 1].map(fraction => {
        const value = min + (max - min) * fraction;
        return <g key={fraction}>
          <text x={left - 6} textAnchor="end" y={y(value) + 5}>{axisNumber(value)}</text>
          <line x1={left} x2={width} y1={y(value)} y2={y(value)} stroke="var(--reading-border)" />
        </g>;
      })}
      {bar && <line x1={left} x2={width} y1={y(0)} y2={y(0)} stroke="var(--reading-ink)" />}
      {points.map((point, i) => {
        const value = point[key];
        const previous = points[i - 1];
        const prevValue = previous?.[key];
        const reported = point.status === 'reported';
        const ink = reported ? color : '#55616D';
        return <g key={point.period} data-period={point.period} data-status={point.status}>
          <text x={x(i)} y={246} textAnchor="middle" style={{ fill: ink }}>{reported ? '正式' : '示意'}</text>
          <text x={x(i)} y={276} textAnchor="middle" style={{ fontWeight: selected === point.period ? 600 : 400 }}>
            {point.period}
          </text>
          {value !== null ? <>
            {!bar && previous?.status === point.status && prevValue != null &&
              <line data-segment={point.status} x1={x(i - 1)} y1={y(prevValue)} x2={x(i)} y2={y(value)} stroke={ink}
                strokeWidth={2} strokeDasharray={reported ? undefined : '3 4'} />}
            {bar
              ? <rect x={x(i) - 12} y={Math.min(y(0), y(value))} height={Math.abs(y(0) - y(value))} width={24} fill={ink} />
              : <circle cx={x(i)} cy={y(value)} r={5} strokeWidth={2} stroke={ink}
                fill={reported ? ink : 'var(--reading-paper)'} />}
            <text x={x(i)} y={y(value) + (bar && value < 0 ? 17 : -13)} textAnchor="middle"
              stroke={reported ? 'var(--reading-selected)' : 'var(--reading-group)'} strokeWidth={5} paintOrder="stroke">
              {key === 'vacancy' ? percent(value) : amount(value)}
            </text>
          </> : <text x={x(i)} y={132} textAnchor="middle">未披露</text>}
        </g>;
      })}
    </svg>
  );
}

export function IllustrativeHistoryChart({ report, reading }: { report: IllustrativeHistory; reading: ReadingControl }) {
  const { ref, width } = useChartWidth();
  const { illustrative, reported } = report;
  const areas = ['全市', ...Object.keys(illustrative.submarketSeries)];
  const area = areas.find(name => name === reading.state.region) ?? '全市';
  const series: Observation[] = area === '全市' ? [...illustrative.citySeries, ...reported.citySeries]
    : [...illustrative.submarketSeries[area], ...(reported.submarketSeries[area] ?? [])];
  const available = measures.filter(measure => series.some(point => point[measure.key] !== null));
  const metric = available.find(item => item.key === reading.state.metric) ?? available[0];
  const point = series.find(row => row.period === reading.state.point) ?? series.at(-1);
  if (!point || !metric) return <p>该区域暂无可用数据。</p>;

  // 每个季度留出独立的年份和数值空间，窄屏移动窗口，不压缩文字。
  const count = Math.min(Math.max(2, Math.floor((width - 58) / 70)), series.length);
  const end = Math.max(count, series.indexOf(point) + 1);
  const start = end - count;
  const windowPoints = series.slice(start, end);
  const changePoint = (period: string) => reading.change({ point: period, section: 'history-trends' });
  return (
    <div className={base.stack}>
      <div className={styles.controls}>
        <label>区域
          <select value={area} onChange={event => {
            const region = event.target.value;
            const reset = region !== '全市' && (metric.key === 'supply' || metric.key === 'absorption');
            reading.change({ region, metric: reset ? 'rent' : metric.key, section: 'history-trends' });
          }}>{areas.map(name => <option key={name}>{name}</option>)}</select>
        </label>
        <label>指标
          <select value={metric.key} onChange={event => reading.change({ metric: event.target.value, section: 'history-trends' })}>
            {available.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <label>观察季度
          <select value={point.period} onChange={event => changePoint(event.target.value)}>
            {series.map(item => <option key={item.period}>{item.period}</option>)}
          </select>
        </label>
      </div>
      <p aria-live="polite" className={base.row}><strong>{point.period} {area} · {point.status === 'reported' ? '正式披露' : '历史示意'}</strong>
        <span>{metric.label} {point[metric.key] == null ? '未披露' :
          metric.key === 'vacancy' ? percent(point.vacancy) : amount(point[metric.key], ' ' + metric.unit)}</span></p>
      <div ref={ref} className={base.chart}>
        <Plot width={width} points={windowPoints} metric={metric} selected={point.period} />
      </div>
      <div className={base.row}>
        <button type="button" className={base.action} disabled={start === 0}
          onClick={() => changePoint(series[Math.max(count, start) - 1].period)}>查看更早季度</button>
        <button type="button" className={base.action} disabled={end === series.length}
          onClick={() => changePoint(series[Math.min(series.length, end + count) - 1].period)}>查看更晚季度</button>
      </div>
      <p className={base.muted}>{metric.label}以{metric.unit === '%' ? '百分比' : metric.unit}计。
        {metric.key === 'stock' && '示意期间没有存量数据。'}</p>
    </div>
  );
}
