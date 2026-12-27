'use client';

import { useChartWidth } from '@/src/components/research-studio/reader/useChartWidth';
import { ReaderJump } from '@/src/components/research-studio/reader/ReaderChrome';
import type { ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import type { OfficialMetric, OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import base from '@/src/components/research-studio/reader/reader.module.css';
import { QuarterlyChartAction } from './QuarterlyChartAction';
import { amount, axisNumber, domain, percent } from './format';
import styles from './quarterly.module.css';

type Props = { report: OfficialReport; reading: ReadingControl };

function areas(report: OfficialReport, reading: ReadingControl) {
  const core = report.coreAreas;
  const a = [reading.state.area, ...report.defaultRegions, ...core].find(name => name && core.includes(name));
  const b = [reading.state.peer, ...report.defaultRegions, ...core].find(name => name && name !== a && core.includes(name));
  return { a, b };
}

export function MarketLevels({ report, reading }: Props) {
  const { a, b } = areas(report, reading);
  const levels = report.submarketLevels.filter(row => report.coreAreas.includes(row.area)
    && row.area !== '全市' && row.period === report.edition);
  const absorption = report.regionalAbsorption;
  const rows = absorption?.period === report.edition ? absorption.rows : [];
  const observations = new Map(rows.map(row => [row.area, row.value]));
  const maximum = Math.max(...levels.map(row => row.vacancy ?? 0), 1);
  const positive = Math.max(...rows.map(row => row.value ?? 0), 0);
  const negative = Math.min(...rows.map(row => row.value ?? 0), 0);
  const range = positive - negative || 1;
  const zero = -negative / range * 100;
  const other = observations.get('其他');

  return (
    <>
      <p>全市甲级写字楼空置率为 <strong>{percent(report.cityComparison.current.vacancy)}</strong>。
        八个核心子市场按本季空置率从高到低排列。</p>
      <div className={styles.market} data-reading-chart="regional">
        <div className={styles.marketRow}><strong>子市场</strong><strong>空置率</strong><strong>净吸纳量（千㎡）</strong></div>
        {levels.map(row => {
          const value = observations.get(row.area);
          return (
            <div key={row.area} className={styles.marketRow} data-area={row.area}>
              <button type="button" aria-pressed={a === row.area}
                onClick={() => reading.change({ area: row.area, peer: b === row.area ? a : b, section: 'scene-spatial' })}>{row.area}</button>
              <div className={styles.strip}>
                <span aria-hidden="true" className={styles.track}>
                  {row.vacancy !== null && <i style={{ width: row.vacancy / maximum * 100 + '%' }} />}
                </span>
                <span>{row.vacancyDisplay}</span>
              </div>
              <div className={styles.strip}>
                <span aria-hidden="true" className={styles.track}>
                  <b style={{ left: zero + '%' }} />
                  {value != null && <i className={styles.absorption} style={{
                    left: (zero + Math.min(value, 0) / range * 100) + '%',
                    width: Math.abs(value) / range * 100 + '%',
                  }} />}
                </span>
                <span>{amount(value)}</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className={base.row}>
        <QuarterlyChartAction edition={report.edition} unit="vacancy" subject="空置率" filters={a ? { area: a } : {}} />
        <QuarterlyChartAction edition={report.edition} unit="absorption" subject="净吸纳量" filters={a ? { area: a } : {}} />
        {other != null && <span className={base.muted}>其他区域净吸纳量 {other} 千㎡</span>}
        {a && <ReaderJump id="scene-matrix">对比{a}与{b}</ReaderJump>}
        {(a === 'CBD' || a === '丽泽') && <ProjectJump area={a} />}
      </div>
    </>
  );
}

function ProjectJump({ area }: { area: string }) {
  return (
    <ReaderJump id="scene-outlook" choice={{ zone: area === 'CBD' ? 'cbd' : 'lize', project: undefined, chart: 'projects' }}>
      查看{area}项目
    </ReaderJump>
  );
}

type Box = { x: number; y: number; w: number; h: number };
function intersects(a: Box, b: Box) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// 预留点位，再按可用空间排标签。放不下的名称仍可通过独立选区器读取。
function labels(points: { area: string; x: number; y: number }[], width: number, height: number) {
  const placed: Box[] = points.map(({ x, y }) => ({ x: x - 7, y: y - 7, w: 14, h: 14 }));
  return points.map(({ area, x, y }) => {
    const w = Array.from(area).reduce((sum, char) => sum + (char.charCodeAt(0) > 127 ? 15 : 10), 4);
    const positions = [
      [x + 9, y - 10], [x - w - 9, y - 10], [x - w / 2, y - 30], [x - w / 2, y + 10],
      [x + 6, y - 30], [x - w - 6, y + 10], [x - w - 6, y - 30], [x + 6, y + 10],
    ];
    const next = positions.map(([left, top]) => ({ x: left, y: top, w, h: 20 }))
      .find(box => box.x >= 40 && box.x + w < width && box.y >= 0 && box.y + 20 < height
        && placed.every(other => !intersects(box, other)));
    if (next) placed.push(next);
    return next;
  });
}

function Scatter({ metrics, city, a, b }: {
  metrics: readonly OfficialMetric[];
  city?: OfficialMetric;
  a?: string;
  b?: string;
}) {
  const { ref, width } = useChartWidth();
  const right = width - 22;
  const left = 46;
  const bottom = width < 500 ? 316 : 356;
  const valid = metrics.flatMap(m => m.rent !== null && m.vacancy !== null
    ? [{ area: m.area, rent: m.rent, vacancy: m.vacancy }] : []);
  const [xmin, xmax] = domain([...valid.map(m => m.rent), ...(city?.rent != null ? [city.rent] : [])]);
  const [ymin, ymax] = domain([...valid.map(m => m.vacancy), ...(city?.vacancy != null ? [city.vacancy] : [])]);
  const x = (v: number) => left + (right - left) * (v - xmin) / (xmax - xmin);
  const y = (v: number) => bottom - (bottom - 24) * (v - ymin) / (ymax - ymin);
  const points = valid.map(m => ({ ...m, x: x(m.rent), y: y(m.vacancy) }));
  const positions = labels(points, width, bottom);
  const ticks = width < 330 ? [0, .5, 1] : [0, .25, .5, .75, 1];
  return (
    <figure className={base.stack}>
      <figcaption><strong>空置率（%）</strong></figcaption>
      <div className={base.chart} ref={ref}>
        {points.length === 0 ? <p>本季未同时披露分区租金和空置率。</p> :
          <svg width={width} height={bottom + 36} role="img" aria-label="八区净有效租金与空置率散点图">
            {ticks.map(t => {
              const rent = xmin + (xmax - xmin) * t;
              const vacancy = ymin + (ymax - ymin) * t;
              return <g key={t}>
                <line x1={left} x2={right} y1={y(vacancy)} y2={y(vacancy)} stroke="var(--reading-border)" />
                <text x={left - 8} y={y(vacancy) + 5} textAnchor="end">{axisNumber(vacancy)}</text>
                <text x={x(rent)} y={bottom + 25} textAnchor="middle">{axisNumber(rent)}</text>
              </g>;
            })}
            {city?.rent != null && <line data-reference="rent" x1={x(city.rent)} x2={x(city.rent)}
              y1={14} y2={bottom} stroke="#003E7E" strokeDasharray="5 5" />}
            {city?.vacancy != null && <line data-reference="vacancy" y1={y(city.vacancy)} y2={y(city.vacancy)}
              x1={left} x2={right} stroke="#326A78" strokeDasharray="5 5" />}
            {points.map((point, index) => {
              const color = a === point.area ? '#003E7E' : b === point.area ? '#326A78' : '#55616D';
              const position = positions[index];
              return <g key={point.area}>
                <title>{point.area}，{point.rent} 元/㎡/月，{percent(point.vacancy)}</title>
                <circle cx={point.x} cy={point.y} r={point.area === a || point.area === b ? 7 : 4}
                  fill={color} stroke="var(--reading-paper)" strokeWidth={1.5} />
                {position && <text x={position.x + 2} y={position.y + 15} style={{ fill: color }}
                  stroke="var(--reading-paper)" strokeWidth={4} paintOrder="stroke">{point.area}</text>}
              </g>;
            })}
          </svg>}
      </div>
      <p className={styles.xLabel}>净有效租金（元/㎡/月）</p>
    </figure>
  );
}

export function MarketMatrix({ report, reading }: Props) {
  const { a, b } = areas(report, reading);
  const rows = report.metrics.filter(item => item.period === report.edition);
  const city = rows.find(item => item.isCitywide && item.area === '全市');
  const core = rows.filter(item => item.isCoreSubmarket && !item.isCitywide && report.coreAreas.includes(item.area));
  const first = core.find(row => row.area === a);
  const second = core.find(row => row.area === b);
  const fields = [
    ['净有效租金（元/㎡/月）', amount(first?.rent), amount(second?.rent)],
    ['空置率', percent(first?.vacancy), percent(second?.vacancy)],
    ['存量（万㎡）', amount(first?.stock10kSqm), amount(second?.stock10kSqm)],
  ];
  return (
    <div className={base.pair}>
      <div className={base.stack}>
        <Scatter metrics={core} city={city} a={a} b={b} />
        {a && b && <QuarterlyChartAction edition={report.edition} unit="scatter" filters={{ area: a, peer: b }} />}
      </div>
      <div className={base.stack}>
        <div className={styles.areas}>
          {[a, b].map((selected, index) => <label key={index}>
            {index === 0 ? '关注区域' : '对照区域'}
            <select value={selected} onChange={event => {
              const next = event.target.value;
              reading.change({
                section: 'scene-matrix',
                area: index === 0 ? next : next === a ? b : a,
                peer: index === 1 ? next : next === b ? a : b,
              });
            }}>{report.coreAreas.map(area => <option key={area}>{area}</option>)}</select>
          </label>)}
        </div>
        <table className={styles.matrix}>
          <thead><tr><th scope="col">本季指标</th><th scope="col" className={base.brand}>{a}</th>
            <th scope="col" className={base.vacancy}>{b}</th></tr></thead>
          <tbody>{fields.map(([name, left, right]) => <tr key={name}>
            <th scope="row">{name}</th><td>{left}</td><td>{right}</td>
          </tr>)}</tbody>
        </table>
        {(city?.rent != null || city?.vacancy != null) && <p className={base.muted}>
          虚线标出全市水平。{city.rent != null && '净有效租金 ' + amount(city.rent, ' 元/㎡/月') + '。'}
          {city.vacancy != null && '空置率 ' + percent(city.vacancy) + '。'}
        </p>}
        <div className={base.row}>
          {[a, b].map(area => (area === 'CBD' || area === '丽泽')
            ? <ProjectJump key={area} area={area} /> : null)}
        </div>
      </div>
    </div>
  );
}
