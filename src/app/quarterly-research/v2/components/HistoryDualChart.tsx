'use client';

import { useMemo, useState } from 'react';
import { formatVacancyChange } from '@/src/lib/quarterly-research/formatVacancyChange';
import type { HistoryPoint, QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import styles from '../flagship.module.css';

type HistoryDualChartProps = {
  payload: QuarterlyFlagshipPayload;
  selectedArea: string;
  onSelectArea: (area: string) => void;
  onTrackControl: (control: string) => void;
};

type ViewMode = 'reported' | 'city' | 'multiples';
type SmallMultipleMetric = 'vacancy' | 'rent';

const CHART_W = 920;
const TOP_H = 195;
const BOT_H = 215;
const PAD_L = 52;
const PAD_R = 54;
const PAD_T = 26;
const PAD_B = 28;

function parsePercentDelta(raw: string): number | null {
  const m = raw.match(/([+-]?\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

export function HistoryDualChart({
  payload,
  selectedArea,
  onSelectArea,
  onTrackControl,
}: HistoryDualChartProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('reported');
  const [smMetric, setSmMetric] = useState<SmallMultipleMetric>('vacancy');
  const [unifiedScale, setUnifiedScale] = useState(true);
  const series = payload.history.citySeries;
  const [activeIndex, setActiveIndex] = useState<number>(() => Math.max(0, series.length - 1));

  const safeIndex = Math.min(Math.max(activeIndex, 0), Math.max(0, series.length - 1));
  const activePoint: HistoryPoint | null = series[safeIndex] ?? null;

  const currentPoint = series.find(p => p.period === payload.edition && p.status === 'reported');
  const priorPoint = series.find(p => p.period === payload.previousId && p.status === 'reported');

  const submarketQoqChanges = useMemo(() => {
    return payload.metrics
      .filter(row => row.isCoreSubmarket)
      .map(row => ({
        area: row.area,
        vacancy: row.vacancyDisplay,
        rent: row.rentDisplay,
        vacDelta: parsePercentDelta(row.vacancyQoqReported),
        vacDeltaText: formatVacancyChange(row.vacancyQoqReported, 'number'),
        rentDeltaText: row.rentQoqReported,
      }))
      .sort((a, b) => (b.vacDelta ?? 0) - (a.vacDelta ?? 0));
  }, [payload.metrics]);

  const maxAbsVacDelta = useMemo(() => {
    const vals = submarketQoqChanges.map(item => Math.abs(item.vacDelta ?? 0));
    return Math.max(2, ...vals);
  }, [submarketQoqChanges]);

  const reportedStartIndex = useMemo(() => {
    const idx = series.findIndex(p => p.status === 'reported');
    return idx >= 0 ? idx : series.length;
  }, [series]);

  const innerW = CHART_W - PAD_L - PAD_R;
  const xAt = (idx: number) =>
    series.length <= 1 ? PAD_L : PAD_L + (idx / (series.length - 1)) * innerW;

  const boundaryX =
    reportedStartIndex > 0 && reportedStartIndex < series.length
      ? (xAt(reportedStartIndex - 1) + xAt(reportedStartIndex)) / 2
      : xAt(Math.max(0, series.length - 1));

  const maxSupplyAbs = useMemo(() => {
    const values = series.flatMap(p => [Math.abs(p.supply ?? 0), Math.abs(p.absorption ?? 0)]);
    return Math.max(20, Math.ceil(Math.max(...values, 60) / 10) * 10);
  }, [series]);

  const minAbsorption = useMemo(() => {
    const negs = series.map(p => p.absorption ?? 0).filter(v => v < 0);
    if (!negs.length) return 0;
    return Math.floor(Math.min(...negs) / 10) * 10;
  }, [series]);

  const topPlotH = TOP_H - PAD_T - PAD_B;
  const ySupply = (val: number) => {
    const span = maxSupplyAbs - minAbsorption || 1;
    return PAD_T + ((maxSupplyAbs - val) / span) * topPlotH;
  };
  const zeroY = ySupply(0);

  const rentRange = useMemo(() => {
    const vals = series.map(p => p.rent).filter((v): v is number => v !== null);
    const min = vals.length ? Math.floor((Math.min(...vals) - 15) / 20) * 20 : 160;
    const max = vals.length ? Math.ceil((Math.max(...vals) + 15) / 20) * 20 : 420;
    return { min, max };
  }, [series]);

  const vacRange = useMemo(() => {
    const vals = series.map(p => p.vacancy).filter((v): v is number => v !== null);
    const min = vals.length ? Math.max(0, Math.floor((Math.min(...vals) - 2) / 5) * 5) : 0;
    const max = vals.length ? Math.ceil((Math.max(...vals) + 2) / 5) * 5 : 25;
    return { min, max };
  }, [series]);

  const botPlotH = BOT_H - PAD_T - PAD_B;
  const yVac = (val: number) => PAD_T + ((vacRange.max - val) / (vacRange.max - vacRange.min || 1)) * botPlotH;
  const yRent = (val: number) => PAD_T + ((rentRange.max - val) / (rentRange.max - rentRange.min || 1)) * botPlotH;

  const buildSplitPaths = (accessor: (p: HistoryPoint) => number | null, yFn: (v: number) => number) => {
    const illusParts: string[] = [];
    const repParts: string[] = [];
    series.forEach((p, idx) => {
      const val = accessor(p);
      if (val === null) return;
      const x = xAt(idx).toFixed(1);
      const y = yFn(val).toFixed(1);
      if (idx < reportedStartIndex) {
        illusParts.push(`${illusParts.length === 0 ? 'M' : 'L'}${x} ${y}`);
      } else {
        if (repParts.length === 0 && idx > 0) {
          const prevVal = accessor(series[idx - 1]);
          if (prevVal !== null) {
            illusParts.push(`L${x} ${y}`);
          }
        }
        repParts.push(`${repParts.length === 0 ? 'M' : 'L'}${x} ${y}`);
      }
    });
    return { illusPath: illusParts.join(' '), repPath: repParts.join(' ') };
  };

  const vacPaths = buildSplitPaths(p => p.vacancy, yVac);
  const rentPaths = buildSplitPaths(p => p.rent, yRent);

  const globalSmallMultipleBounds = useMemo(() => {
    const allVals = payload.coreAreas.flatMap(area =>
      (payload.history.submarketSeries[area] ?? [])
        .map(p => (smMetric === 'vacancy' ? p.vacancy : p.rent))
        .filter((v): v is number => v !== null),
    );
    if (!allVals.length) return { min: 0, max: 100 };
    return {
      min: Math.floor(Math.min(...allVals) * 0.92),
      max: Math.ceil(Math.max(...allVals) * 1.06),
    };
  }, [payload.coreAreas, payload.history.submarketSeries, smMetric]);

  const barStep = innerW / Math.max(1, series.length);
  const barW = Math.max(4, Math.min(11, barStep * 0.38));

  const comparison = [
    {
      label: payload.previousShortTitle,
      supply: priorPoint?.supply ?? null,
      absorption: payload.citySummary.absorptionPrevious ?? priorPoint?.absorption ?? null,
    },
    {
      label: payload.shortTitle,
      supply: payload.citySummary.supply ?? currentPoint?.supply ?? null,
      absorption: payload.citySummary.absorption ?? currentPoint?.absorption ?? null,
    },
  ];
  const comparisonValues = comparison.flatMap(group => [group.supply, group.absorption]).filter(v => v !== null);
  const high = Math.max(0, ...comparisonValues);
  const low = Math.min(0, ...comparisonValues);
  const comparisonScale = 112 / (high - low || 1);
  const comparisonBaseline = 142 + low * comparisonScale;

  return (
    <section id="scene-history" className={`${styles.section} ${styles.sectionDivider}`}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeadingGroup}>
          <h2 className={styles.sectionTitle}>{payload.edition === '2026Q3' ? '新增供应集中释放，去化速度未能同步。' : '净吸纳量回升，空置率降至 17.5%。'}</h2>
          <p className={styles.sectionLead}>
            对照 {payload.previousShortTitle} 与 {payload.shortTitle} 的供需、租金和空置率。
          </p>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.segmented} role="tablist" aria-label="历史走势视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'reported'}
              className={`${styles.segmentBtn} ${viewMode === 'reported' ? styles.segmentBtnActive : ''}`}
              onClick={() => {
                setViewMode('reported');
                onTrackControl('history_reported_focus');
              }}
            >
              当期正式对照
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'city'}
              className={`${styles.segmentBtn} ${viewMode === 'city' ? styles.segmentBtnActive : ''}`}
              onClick={() => {
                setViewMode('city');
                onTrackControl('history_city_view');
              }}
            >
              长期趋势参考
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'multiples'}
              className={`${styles.segmentBtn} ${viewMode === 'multiples' ? styles.segmentBtnActive : ''}`}
              onClick={() => {
                setViewMode('multiples');
                onTrackControl('history_multiples_view');
              }}
            >
              8 区走势小图
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'reported' ? (
        <div className={styles.reportedCompareGrid}>
          {/* Left: Real Reported Q2 vs Q3 Supply, Absorption, Rent, Vacancy */}
          <div className={styles.panel}>
            <div className={styles.sectionHeadingGroup}>
              <strong>全市甲级供需与租空对照（{payload.previousShortTitle} → {payload.shortTitle}）</strong>
              <span className={styles.sectionLead}>新增供应及净吸纳量，单位为万平方米</span>
            </div>

            <svg
              viewBox="0 0 460 190"
              className={styles.chartSvg}
              role="img"
              aria-label="当期与上期全市供需正式对照柱图"
            >
              <line x1="36" y1={comparisonBaseline} x2="424" y2={comparisonBaseline} stroke="rgba(24,34,44,0.24)" />
              {comparison.map((group, index) => {
                const cx = 125 + index * 200;
                return (
                  <g key={group.label}>
                    {[
                      { value: group.supply, x: cx - 29, color: '#0b4b85' },
                      { value: group.absorption, x: cx + 29, color: '#266650' },
                    ].map(({ value, x, color }) => {
                      const tip = comparisonBaseline - (value ?? 0) * comparisonScale;
                      const labelY = value !== null && value < 0 ? tip + 15 : tip - 8;
                      return (
                        <g key={x}>
                          {value !== null && value !== 0 && (
                            <rect x={x - 18} y={Math.min(tip, comparisonBaseline)} width={36}
                              height={Math.abs(value) * comparisonScale} rx={3} fill={color} />
                          )}
                          <text x={x} y={labelY} textAnchor="middle" fontSize="13" fontWeight="600" fill={color}>
                            {value === null ? '未披露' : value}
                          </text>
                        </g>
                      );
                    })}
                    <text x={cx} y={178} textAnchor="middle" fontSize="13" fontWeight="600" fill="#55616d">
                      {group.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className={styles.legendItems} style={{ fontSize: 13.5, color: 'var(--rs-ink-muted)' }}>
              <span className={styles.legendItem}>
                <span className={styles.legendSwatch} style={{ background: '#0b4b85' }} />
                新增供应
              </span>
              <span className={styles.legendItem}>
                <span className={styles.legendSwatch} style={{ background: '#266650' }} />
                净吸纳量
              </span>
            </div>

            <div className={styles.qoqStatList}>
              <div className={styles.qoqStatCard}>
                <span className={styles.kpiLabel}>全市净有效租金</span>
                <strong>
                  {payload.citySummary.priorRentDisplay ? `${payload.citySummary.priorRentDisplay} → ` : ''}
                  {payload.citySummary.rentDisplay} 元/㎡/月
                </strong>
                <span className={styles.kpiDelta}>环比 {payload.citySummary.rentQoqReported}</span>
              </div>
              <div className={styles.qoqStatCard}>
                <span className={styles.kpiLabel}>全市甲级空置率</span>
                <strong>
                  {payload.citySummary.priorVacancyDisplay ? `${payload.citySummary.priorVacancyDisplay} → ` : ''}
                  {payload.citySummary.vacancyDisplay}
                </strong>
                <span
                  className={`${styles.kpiDelta} ${
                    payload.citySummary.vacancyQoqReported.startsWith('+')
                      ? styles.kpiDeltaPressure
                      : styles.kpiDeltaPositive
                  }`}
                >
                  环比 {formatVacancyChange(payload.citySummary.vacancyQoqReported)}
                </span>
              </div>
            </div>
          </div>

          {/* Right: 8 Submarkets Real QoQ Vacancy Delta Diverging Bars */}
          <div className={styles.panel}>
            <div className={styles.sectionHeadingGroup}>
              <strong>8 个子市场的空置率环比变化</strong>
              <span className={styles.sectionLead}>按当季报告列示的百分点变动。向左为下降，向右为上升。</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {submarketQoqChanges.map(item => {
                const delta = item.vacDelta ?? 0;
                const halfPct = Math.min(48, (Math.abs(delta) / maxAbsVacDelta) * 46);
                const isUp = delta > 0;
                const isSelected = selectedArea === item.area;
                return (
                  <button
                    key={item.area}
                    type="button"
                    className={`${styles.qoqBarRow} ${isSelected ? styles.qoqBarRowActive : ''}`}
                    onClick={() => {
                      onSelectArea(item.area);
                      onTrackControl(`qoq_select_${item.area}`);
                    }}
                  >
                    <span className={styles.rankArea}>{item.area}</span>
                    <div className={styles.divergeTrack} aria-hidden="true">
                      <div className={styles.divergeZero} />
                      <div
                        className={styles.divergeFill}
                        style={{
                          left: isUp ? '50%' : `${50 - halfPct}%`,
                          width: `${halfPct}%`,
                          background: isUp ? 'var(--rs-warm)' : 'var(--rs-sage)',
                        }}
                      />
                    </div>
                    <span
                      style={{
                        textAlign: 'right',
                        fontSize: 13.5,
                        fontWeight: 600,
                        color: isUp ? 'var(--rs-warm)' : delta < 0 ? 'var(--rs-sage)' : 'var(--rs-ink-muted)',
                      }}
                    >
                      {item.vacDeltaText}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : viewMode === 'city' ? (
        <div className={styles.panel}>
          {activePoint && (
            <div className={styles.chartReadout} aria-live="polite">
              <div className={styles.legendItems}>
                <strong>{activePoint.period}</strong>
                <span
                  className={`${styles.statusBadge} ${
                    activePoint.status === 'reported' ? styles.statusReported : styles.statusIllustrative
                  }`}
                >
                  {activePoint.status === 'reported' ? '正式披露' : '历史参考序列'}
                </span>
                <span>新增供应：{activePoint.supply ?? '—'} 万㎡</span>
                <span>净吸纳：{activePoint.absorption ?? '—'} 万㎡</span>
                <span>空置率：{activePoint.vacancy !== null ? `${activePoint.vacancy}%` : '—'}</span>
                <span>净有效租金：{activePoint.rent !== null ? `${activePoint.rent} 元/㎡/月` : '—'}</span>
              </div>
            </div>
          )}

          <div>
            <div className={styles.chartLegend} style={{ marginBottom: 6 }}>
              <span>全市新增供应与净吸纳量（万平方米）</span>
              <div className={styles.legendItems}>
                <span className={styles.legendItem}>
                  <span className={styles.legendSwatch} style={{ background: '#0b4b85' }} />
                  新增供应
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendSwatch} style={{ background: '#266650' }} />
                  净吸纳量
                </span>
                <span style={{ color: '#0b4b85', fontWeight: 600 }}>竖线右侧为正式披露</span>
              </div>
            </div>

            <svg
              viewBox={`0 0 ${CHART_W} ${TOP_H}`}
              className={styles.chartSvg}
              role="img"
              aria-label="全市新增供应与净吸纳量历史柱状图"
            >
              {reportedStartIndex > 0 && (
                <rect
                  x={PAD_L}
                  y={PAD_T}
                  width={Math.max(0, boundaryX - PAD_L)}
                  height={topPlotH}
                  fill="#f0ede6"
                  rx="6"
                />
              )}
              {reportedStartIndex > 0 && reportedStartIndex < series.length && (
                <g>
                  <line
                    x1={boundaryX}
                    y1={PAD_T - 4}
                    x2={boundaryX}
                    y2={TOP_H - PAD_B}
                    stroke="#0b4b85"
                    strokeDasharray="3 3"
                    strokeWidth="1.2"
                  />
                  <text x={PAD_L + 10} y={PAD_T + 16} fontSize="11.5" fill="#6c7783">
                    2019—2026Q1 历史趋势参考
                  </text>
                  <text x={boundaryX - 8} y={PAD_T - 8} textAnchor="end" fontSize="11.5" fontWeight="600" fill="#0b4b85">
                    正式披露段 →
                  </text>
                </g>
              )}

              {[minAbsorption, 0, Math.round(maxSupplyAbs / 2), maxSupplyAbs].map(tick => (
                <g key={tick}>
                  <line
                    x1={PAD_L}
                    y1={ySupply(tick)}
                    x2={CHART_W - PAD_R}
                    y2={ySupply(tick)}
                    stroke={tick === 0 ? '#b7b2a6' : '#e8e4db'}
                    strokeWidth={tick === 0 ? 1.2 : 1}
                  />
                  <text x={PAD_L - 8} y={ySupply(tick) + 4} textAnchor="end" fontSize="11" fill="#55616d">
                    {tick}
                  </text>
                </g>
              ))}

              {series.map((point, idx) => {
                const cx = xAt(idx);
                const isRep = point.status === 'reported';
                const isActive = idx === safeIndex;
                const supVal = point.supply ?? 0;
                const absVal = point.absorption ?? 0;
                const supY = ySupply(Math.max(0, supVal));
                const supH = Math.abs(zeroY - ySupply(supVal));
                const absTop = absVal >= 0 ? ySupply(absVal) : zeroY;
                const absH = Math.abs(zeroY - ySupply(absVal));

                return (
                  <g
                    key={point.period}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      setActiveIndex(idx);
                      onTrackControl(`history_point_${point.period}`);
                    }}
                  >
                    {isActive && (
                      <line x1={cx} y1={PAD_T} x2={cx} y2={TOP_H - PAD_B} stroke="#0b4b85" strokeWidth="1" opacity="0.35" />
                    )}
                    <rect
                      x={cx - barW - 0.5}
                      y={supY}
                      width={barW}
                      height={supH}
                      rx={2}
                      fill={isRep ? '#0b4b85' : '#b7bec6'}
                      opacity={isActive ? 1 : isRep ? 0.92 : 0.72}
                    />
                    <rect
                      x={cx + 0.5}
                      y={absTop}
                      width={barW}
                      height={absH}
                      rx={2}
                      fill={isRep ? '#266650' : '#c6ccd2'}
                      opacity={isActive ? 1 : isRep ? 0.92 : 0.72}
                    />
                    <rect x={cx - barStep / 2} y={PAD_T} width={barStep} height={topPlotH} fill="transparent" />
                  </g>
                );
              })}
            </svg>
          </div>

          <div>
            <div className={styles.chartLegend} style={{ marginBottom: 6 }}>
              <span>全市空置率（左轴，%）与净有效租金（右轴，元/㎡/月）</span>
              <div className={styles.legendItems}>
                <span className={styles.legendItem}>
                  <span className={styles.legendLine} style={{ background: '#b05337' }} />
                  空置率
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendLine} style={{ background: '#0b4b85' }} />
                  净有效租金
                </span>
              </div>
            </div>

            <svg
              viewBox={`0 0 ${CHART_W} ${BOT_H}`}
              className={styles.chartSvg}
              role="img"
              aria-label="全市空置率与净有效租金历史折线图"
            >
              {reportedStartIndex > 0 && reportedStartIndex < series.length && (
                <line
                  x1={boundaryX}
                  y1={PAD_T - 4}
                  x2={boundaryX}
                  y2={BOT_H - PAD_B}
                  stroke="#0b4b85"
                  strokeDasharray="3 3"
                  strokeWidth="1.2"
                />
              )}

              {[vacRange.min, Math.round((vacRange.min + vacRange.max) / 2), vacRange.max].map(tick => (
                <g key={`v-${tick}`}>
                  <line x1={PAD_L} y1={yVac(tick)} x2={CHART_W - PAD_R} y2={yVac(tick)} stroke="#ece8df" />
                  <text x={PAD_L - 8} y={yVac(tick) + 4} textAnchor="end" fontSize="11" fill="#b05337">
                    {tick}%
                  </text>
                </g>
              ))}
              {[rentRange.min, Math.round((rentRange.min + rentRange.max) / 2), rentRange.max].map(tick => (
                <text key={`r-${tick}`} x={CHART_W - PAD_R + 8} y={yRent(tick) + 4} fontSize="11" fill="#0b4b85">
                  {tick}
                </text>
              ))}

              {vacPaths.illusPath && (
                <path d={vacPaths.illusPath} fill="none" stroke="#b05337" strokeWidth="1.6" strokeDasharray="4 4" opacity="0.65" />
              )}
              {rentPaths.illusPath && (
                <path d={rentPaths.illusPath} fill="none" stroke="#0b4b85" strokeWidth="1.6" strokeDasharray="4 4" opacity="0.65" />
              )}
              {vacPaths.repPath && <path d={vacPaths.repPath} fill="none" stroke="#b05337" strokeWidth="2.8" />}
              {rentPaths.repPath && <path d={rentPaths.repPath} fill="none" stroke="#0b4b85" strokeWidth="2.8" />}

              {series.map((point, idx) => {
                const cx = xAt(idx);
                const isRep = point.status === 'reported';
                const isActive = idx === safeIndex;
                const showTick = idx === 0 || idx === series.length - 1 || point.period.endsWith('Q1');
                return (
                  <g
                    key={`b-${point.period}`}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      setActiveIndex(idx);
                      onTrackControl(`history_point_${point.period}`);
                    }}
                  >
                    {isActive && (
                      <line x1={cx} y1={PAD_T} x2={cx} y2={BOT_H - PAD_B} stroke="#0b4b85" strokeWidth="1" opacity="0.35" />
                    )}
                    {point.vacancy !== null && (isRep || isActive) && (
                      <circle cx={cx} cy={yVac(point.vacancy)} r={isActive ? 4.5 : 3.2} fill="#b05337" />
                    )}
                    {point.rent !== null && (isRep || isActive) && (
                      <circle cx={cx} cy={yRent(point.rent)} r={isActive ? 4.5 : 3.2} fill="#0b4b85" />
                    )}
                    {showTick && (
                      <text
                        x={cx}
                        y={BOT_H - 8}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight={idx === series.length - 1 ? '600' : '400'}
                        fill={idx === series.length - 1 ? '#0b4b85' : '#55616d'}
                      >
                        {point.period}
                      </text>
                    )}
                    <rect x={cx - barStep / 2} y={PAD_T} width={barStep} height={botPlotH} fill="transparent" />
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      ) : (
        <div className={styles.panel}>
          <div className={styles.chartLegend}>
            <div className={styles.toolbar}>
              <div className={styles.segmented} role="group" aria-label="分区域小图指标切换">
                <button
                  type="button"
                  aria-pressed={smMetric === 'vacancy'}
                  className={`${styles.segmentBtn} ${smMetric === 'vacancy' ? styles.segmentBtnActive : ''}`}
                  onClick={() => {
                    setSmMetric('vacancy');
                    onTrackControl('multiples_metric_vacancy');
                  }}
                >
                  空置率（%）
                </button>
                <button
                  type="button"
                  aria-pressed={smMetric === 'rent'}
                  className={`${styles.segmentBtn} ${smMetric === 'rent' ? styles.segmentBtnActive : ''}`}
                  onClick={() => {
                    setSmMetric('rent');
                    onTrackControl('multiples_metric_rent');
                  }}
                >
                  净有效租金（元）
                </button>
              </div>
              <button
                type="button"
                aria-pressed={unifiedScale}
                className={`${styles.toggleButton} ${unifiedScale ? styles.toggleButtonActive : ''}`}
                onClick={() => setUnifiedScale(v => !v)}
              >
                {unifiedScale ? '统一纵轴' : '独立纵轴'}
              </button>
            </div>
            <span>点击任一片区卡片，同步联动下方格局与对比</span>
          </div>

          <div className={styles.smallMultiplesGrid}>
            {payload.coreAreas.map(area => {
              const pts = payload.history.submarketSeries[area] ?? [];
              const vals = pts
                .map(p => (smMetric === 'vacancy' ? p.vacancy : p.rent))
                .filter((v): v is number => v !== null);
              const latest = pts[pts.length - 1];
              const latestVal = smMetric === 'vacancy' ? latest?.vacancy : latest?.rent;
              const bounds = unifiedScale
                ? globalSmallMultipleBounds
                : {
                    min: vals.length ? Math.floor(Math.min(...vals) * 0.92) : 0,
                    max: vals.length ? Math.ceil(Math.max(...vals) * 1.06) : 100,
                  };
              const w = 180;
              const h = 68;
              const repIdx = pts.findIndex(p => p.status === 'reported');
              const px = (i: number) => 6 + (i / Math.max(1, pts.length - 1)) * (w - 12);
              const py = (v: number) => 8 + ((bounds.max - v) / (bounds.max - bounds.min || 1)) * (h - 16);

              const illus: string[] = [];
              const rep: string[] = [];
              pts.forEach((p, idx) => {
                const v = smMetric === 'vacancy' ? p.vacancy : p.rent;
                if (v === null) return;
                const cmd = `${px(idx).toFixed(1)} ${py(v).toFixed(1)}`;
                if (repIdx >= 0 && idx >= repIdx) {
                  if (rep.length === 0 && idx > 0) illus.push(`L${cmd}`);
                  rep.push(`${rep.length === 0 ? 'M' : 'L'}${cmd}`);
                } else {
                  illus.push(`${illus.length === 0 ? 'M' : 'L'}${cmd}`);
                }
              });

              const color = smMetric === 'vacancy' ? '#b05337' : '#0b4b85';
              const isSelected = selectedArea === area;

              return (
                <button
                  key={area}
                  type="button"
                  className={`${styles.smallMultipleCard} ${isSelected ? styles.smallMultipleCardActive : ''}`}
                  onClick={() => {
                    onSelectArea(area);
                    onTrackControl(`multiples_select_${area}`);
                  }}
                >
                  <div className={styles.smallMultipleHead}>
                    <span className={styles.smallMultipleArea}>{area}</span>
                    <span className={styles.smallMultipleVal} style={{ color }}>
                      {latestVal !== null && latestVal !== undefined
                        ? smMetric === 'vacancy'
                          ? `${latestVal}%`
                          : `${latestVal}元`
                        : '—'}
                    </span>
                  </div>
                  <svg viewBox={`0 0 ${w} ${h}`} className={styles.chartSvg} aria-hidden="true">
                    {illus.length > 0 && (
                      <path d={illus.join(' ')} fill="none" stroke={color} strokeWidth="1.4" strokeDasharray="3 3" opacity="0.55" />
                    )}
                    {rep.length > 0 && <path d={rep.join(' ')} fill="none" stroke={color} strokeWidth="2.4" />}
                    {latestVal !== null && latestVal !== undefined && (
                      <circle cx={px(pts.length - 1)} cy={py(latestVal)} r="3.2" fill={color} />
                    )}
                  </svg>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
