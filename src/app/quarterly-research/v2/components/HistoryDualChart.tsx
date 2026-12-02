'use client';

import { useMemo } from 'react';
import type { HistoryPoint, QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import { useReadingParam } from '../../useReadingParam';
import styles from '../flagship.module.css';

type HistoryDualChartProps = {
  payload: QuarterlyFlagshipPayload;
  selectedArea: string;
  onSelectArea: (area: string) => void;
  onTrackControl: (control: string) => void;
};

type ViewMode = 'city' | 'multiples';
type SmallMultipleMetric = 'vacancy' | 'rent';

const CHART_W = 920;
const TOP_H = 195;
const BOT_H = 215;
const PAD_L = 52;
const PAD_R = 54;
const PAD_T = 26;
const PAD_B = 28;

export function HistoryDualChart({
  payload,
  selectedArea,
  onSelectArea,
  onTrackControl,
}: HistoryDualChartProps) {
  const [viewMode, setViewMode] = useReadingParam<ViewMode>('mode', 'city', ['city','multiples']);
  const [smMetric, setSmMetric] = useReadingParam<SmallMultipleMetric>('historyMetric', 'vacancy', ['vacancy','rent']);
  const [unifiedScale, setUnifiedScale] = useReadingParam<boolean>('unified', true);
  const series = payload.history.citySeries;
  const [activePeriod, setActivePeriod] = useReadingParam('point', series.at(-1)?.period ?? '');
  const pointIndex = series.findIndex(point => point.period === activePeriod);
  const activeIndex = pointIndex < 0 ? series.length - 1 : pointIndex;
  const setActiveIndex = (index: number) => setActivePeriod(series[index]?.period ?? activePeriod);

  const safeIndex = Math.min(Math.max(activeIndex, 0), Math.max(0, series.length - 1));
  const activePoint: HistoryPoint | null = series[safeIndex] ?? null;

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

  return (
    <section id="scene-history" className={`${styles.section} ${styles.sectionDivider}`}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeadingGroup}>
          <span className={styles.sectionKicker}>02 · 市场历史变化</span>
          <h2 className={styles.sectionTitle}>{payload.edition === '2026Q3' ? '新增供应集中释放，去化速度未能同步。' : '北京甲级写字楼供需、租金与空置率走势'}</h2>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.segmented} role="tablist" aria-label="历史视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'city'}
              className={`${styles.segmentBtn} ${viewMode === 'city' ? styles.segmentBtnActive : ''}`}
              onClick={() => {
                setViewMode('city');
                onTrackControl('history_city_dual');
              }}
            >
              全市供需与租空
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'multiples'}
              className={`${styles.segmentBtn} ${viewMode === 'multiples' ? styles.segmentBtnActive : ''}`}
              onClick={() => {
                setViewMode('multiples');
                onTrackControl('history_submarket_multiples');
              }}
            >
              分区域历史走势（8区）
            </button>
          </div>

          {viewMode === 'multiples' && (
            <>
              <div className={styles.segmented} role="group" aria-label="小多图指标">
                <button
                  type="button"
                  className={`${styles.segmentBtn} ${smMetric === 'vacancy' ? styles.segmentBtnActive : ''}`}
                  onClick={() => setSmMetric('vacancy')}
                >
                  空置率
                </button>
                <button
                  type="button"
                  className={`${styles.segmentBtn} ${smMetric === 'rent' ? styles.segmentBtnActive : ''}`}
                  onClick={() => setSmMetric('rent')}
                >
                  净有效租金
                </button>
              </div>
              <button
                type="button"
                className={`${styles.toggleButton} ${unifiedScale ? styles.toggleButtonActive : ''}`}
                aria-pressed={unifiedScale}
                onClick={() => setUnifiedScale(v => !v)}
              >
                {unifiedScale ? '统一纵轴尺度' : '各区独立尺度'}
              </button>
            </>
          )}
        </div>
      </div>

      {viewMode === 'city' ? (
        <div className={styles.panel}>
          {activePoint && (
            <div className={styles.readoutStrip} aria-live="polite">
              <strong>{activePoint.period}</strong>
              <span
                className={
                  activePoint.status === 'reported'
                    ? styles.statusPillReported
                    : styles.statusPillIllustrative
                }
              >
                {activePoint.status === 'reported' ? '正式披露' : '历史交互示意（非原件底表）'}
              </span>
              <span>新增供应：{activePoint.supply ?? '—'} 万㎡</span>
              <span>净吸纳：{activePoint.absorption ?? '—'} 万㎡</span>
              <span>空置率：{activePoint.vacancy != null ? `${activePoint.vacancy}%` : '—'}</span>
              <span>净有效租金：{activePoint.rent != null ? `${activePoint.rent} 元/㎡/月` : '—'}</span>
            </div>
          )}

          {/* Top Chart: Supply vs Net Absorption */}
          <div data-report-chart="supply">
            <div className={styles.panelCaption}>
              <span>上图：全市新增供应与净吸纳量（万平方米）</span>
              <span>
                浅灰底纹为 2019Q1—2026Q1 交互示意 · 竖线右侧为 {payload.history.reportedStartPeriod}—
                {payload.history.historyEnd} 正式披露
              </span>
            </div>
            <svg
              viewBox={`0 0 ${CHART_W} ${TOP_H}`}
              className={styles.chartSvg}
              role="img"
              aria-label="全市新增供应与净吸纳量历史走势图"
            >
              {/* Illustrative shaded region */}
              <rect
                x={PAD_L}
                y={PAD_T}
                width={Math.max(0, boundaryX - PAD_L)}
                height={topPlotH}
                fill="#eceae3"
                opacity="0.65"
              />
              {/* Boundary divider */}
              <line
                x1={boundaryX}
                y1={PAD_T - 6}
                x2={boundaryX}
                y2={TOP_H - PAD_B}
                stroke="#0a4a84"
                strokeWidth="1.25"
                strokeDasharray="4 3"
              />
              <text x={PAD_L + 8} y={PAD_T + 14} fontSize="12" fill="#5a636b">
                历史交互示意（非原件底表）
              </text>
              <text
                x={CHART_W - PAD_R}
                y={PAD_T - 10}
                textAnchor="end"
                fontSize="12"
                fontWeight="600"
                fill="#0a4a84"
              >
                正式披露段（右侧）
              </text>

              {/* Y gridlines */}
              {[0, Math.round(maxSupplyAbs / 2), maxSupplyAbs].map(tick => (
                <g key={tick}>
                  <line
                    x1={PAD_L}
                    y1={ySupply(tick)}
                    x2={CHART_W - PAD_R}
                    y2={ySupply(tick)}
                    stroke={tick === 0 ? '#c8c3b6' : '#e2dfd7'}
                    strokeWidth="1"
                  />
                  <text x={PAD_L - 8} y={ySupply(tick) + 4} textAnchor="end" fontSize="11" fill="#5a636b">
                    {tick}
                  </text>
                </g>
              ))}

              {/* Active vertical guide */}
              {activePoint && (
                <line
                  x1={xAt(safeIndex)}
                  y1={PAD_T}
                  x2={xAt(safeIndex)}
                  y2={TOP_H - PAD_B}
                  stroke="#1e252b"
                  strokeWidth="1"
                  opacity="0.25"
                />
              )}

              {/* Bars */}
              {series.map((point, idx) => {
                const cx = xAt(idx);
                const isRep = point.status === 'reported';
                const sup = point.supply ?? 0;
                const abs = point.absorption ?? 0;
                const supY = ySupply(Math.max(0, sup));
                const supH = Math.abs(zeroY - ySupply(sup));
                const absY = abs >= 0 ? ySupply(abs) : zeroY;
                const absH = Math.abs(zeroY - ySupply(abs));

                return (
                  <g
                    key={point.period}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => setActiveIndex(idx)}
                  >
                    <rect
                      x={cx - barStep / 2}
                      y={PAD_T}
                      width={barStep}
                      height={topPlotH}
                      fill="transparent"
                    />
                    {sup > 0 && (
                      <rect
                        x={cx - barW - 0.5}
                        y={supY}
                        width={barW}
                        height={Math.max(1, supH)}
                        fill={isRep ? '#0a4a84' : '#9ca5ae'}
                        opacity={idx === safeIndex ? 1 : isRep ? 0.92 : 0.65}
                      />
                    )}
                    {abs !== 0 && (
                      <rect
                        x={cx + 0.5}
                        y={absY}
                        width={barW}
                        height={Math.max(1, absH)}
                        fill={isRep ? '#2d6a54' : '#b7c4be'}
                        opacity={idx === safeIndex ? 1 : isRep ? 0.92 : 0.72}
                      />
                    )}
                  </g>
                );
              })}

              {/* Legend inside top-right, clear of reported tag */}
              <g transform={`translate(${CHART_W - PAD_R - 300}, 15)`}>
                <rect x="0" y="-8" width="10" height="10" fill="#0a4a84" />
                <text x="15" y="1" fontSize="12" fill="#1e252b">
                  新增供应
                </text>
                <rect x="86" y="-8" width="10" height="10" fill="#2d6a54" />
                <text x="101" y="1" fontSize="12" fill="#1e252b">
                  净吸纳量
                </text>
              </g>
            </svg>
          </div>

          {/* Bottom Chart: Vacancy & Rent on Aligned X-Axis */}
          <div data-report-chart="rent-vacancy">
            <div className={styles.panelCaption}>
              <span>下图：全市空置率（左轴，%）与净有效租金（右轴，元/㎡/月）</span>
              <span>点击或悬停任意季度查看同步读数</span>
            </div>
            <svg
              viewBox={`0 0 ${CHART_W} ${BOT_H}`}
              className={styles.chartSvg}
              role="img"
              aria-label="全市空置率与净有效租金历史走势图"
            >
              <rect
                x={PAD_L}
                y={PAD_T}
                width={Math.max(0, boundaryX - PAD_L)}
                height={botPlotH}
                fill="#eceae3"
                opacity="0.65"
              />
              <line
                x1={boundaryX}
                y1={PAD_T - 4}
                x2={boundaryX}
                y2={BOT_H - PAD_B}
                stroke="#0a4a84"
                strokeWidth="1.25"
                strokeDasharray="4 3"
              />

              {/* Left Y axis (Vacancy %) & Right Y axis (Rent) */}
              {[vacRange.min, Math.round((vacRange.min + vacRange.max) / 2), vacRange.max].map(tick => (
                <g key={`v-${tick}`}>
                  <line
                    x1={PAD_L}
                    y1={yVac(tick)}
                    x2={CHART_W - PAD_R}
                    y2={yVac(tick)}
                    stroke="#e2dfd7"
                    strokeWidth="1"
                  />
                  <text x={PAD_L - 8} y={yVac(tick) + 4} textAnchor="end" fontSize="11" fill="#a65233">
                    {tick}%
                  </text>
                </g>
              ))}
              {[rentRange.min, Math.round((rentRange.min + rentRange.max) / 2), rentRange.max].map(tick => (
                <text
                  key={`r-${tick}`}
                  x={CHART_W - PAD_R + 8}
                  y={yRent(tick) + 4}
                  textAnchor="start"
                  fontSize="11"
                  fill="#0a4a84"
                >
                  {tick}
                </text>
              ))}

              {/* Active guide */}
              {activePoint && (
                <line
                  x1={xAt(safeIndex)}
                  y1={PAD_T}
                  x2={xAt(safeIndex)}
                  y2={BOT_H - PAD_B}
                  stroke="#1e252b"
                  strokeWidth="1"
                  opacity="0.25"
                />
              )}

              {/* Illustrative dashed lines */}
              <path d={vacPaths.illusPath} fill="none" stroke="#b98a78" strokeWidth="1.8" strokeDasharray="4 3" />
              <path d={rentPaths.illusPath} fill="none" stroke="#7f9bb4" strokeWidth="1.8" strokeDasharray="4 3" />

              {/* Reported solid dark lines */}
              <path d={vacPaths.repPath} fill="none" stroke="#a65233" strokeWidth="2.6" />
              <path d={rentPaths.repPath} fill="none" stroke="#0a4a84" strokeWidth="2.6" />

              {/* Reported data points + direct latest labels */}
              {series.map((point, idx) => {
                const isRep = point.status === 'reported';
                const isSelected = idx === safeIndex;
                const cx = xAt(idx);
                return (
                  <g
                    key={`pt-${point.period}`}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => setActiveIndex(idx)}
                  >
                    <rect
                      x={cx - barStep / 2}
                      y={PAD_T}
                      width={barStep}
                      height={botPlotH}
                      fill="transparent"
                    />
                    {point.vacancy !== null && (isRep || isSelected) && (
                      <circle
                        cx={cx}
                        cy={yVac(point.vacancy)}
                        r={isSelected ? 4.5 : 3.5}
                        fill={isRep ? '#a65233' : '#b98a78'}
                        stroke="#faf9f6"
                        strokeWidth="1.5"
                      />
                    )}
                    {point.rent !== null && (isRep || isSelected) && (
                      <circle
                        cx={cx}
                        cy={yRent(point.rent)}
                        r={isSelected ? 4.5 : 3.5}
                        fill={isRep ? '#0a4a84' : '#7f9bb4'}
                        stroke="#faf9f6"
                        strokeWidth="1.5"
                      />
                    )}
                  </g>
                );
              })}

              {/* X-axis ticks (every Q1 + final reported period) */}
              {series.map((point, idx) => {
                const show = point.period.endsWith('Q1') || idx === series.length - 1;
                if (!show) return null;
                return (
                  <text
                    key={`x-${point.period}`}
                    x={xAt(idx)}
                    y={BOT_H - 8}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight={point.status === 'reported' ? '600' : '400'}
                    fill={point.status === 'reported' ? '#0a4a84' : '#5a636b'}
                  >
                    {point.period}
                  </text>
                );
              })}

              {/* Legend */}
              <g transform={`translate(${CHART_W - PAD_R - 235}, 12)`}>
                <line x1="0" y1="-3" x2="14" y2="-3" stroke="#a65233" strokeWidth="2.4" />
                <text x="19" y="1" fontSize="12" fill="#1e252b">
                  空置率（左）
                </text>
                <line x1="108" y1="-3" x2="122" y2="-3" stroke="#0a4a84" strokeWidth="2.4" />
                <text x="127" y="1" fontSize="12" fill="#1e252b">
                  净有效租金（右）
                </text>
              </g>
            </svg>
          </div>

          <div className={styles.panelCaption}>
            <span>口径说明：{payload.history.provenanceNote}</span>
          </div>
        </div>
      ) : (
        <div className={styles.panel} data-report-chart="regional">
          <div className={styles.smallMultiplesGrid}>
            {payload.coreAreas.map(area => {
              const pts = payload.history.submarketSeries[area] ?? [];
              const vals = pts
                .map(p => (smMetric === 'vacancy' ? p.vacancy : p.rent))
                .filter((v): v is number => v !== null);
              const localMin = vals.length ? Math.floor(Math.min(...vals) * 0.92) : 0;
              const localMax = vals.length ? Math.ceil(Math.max(...vals) * 1.06) : 100;
              const min = unifiedScale ? globalSmallMultipleBounds.min : localMin;
              const max = unifiedScale ? globalSmallMultipleBounds.max : localMax;
              const latest = pts[pts.length - 1];
              const latestVal = latest ? (smMetric === 'vacancy' ? latest.vacancy : latest.rent) : null;
              const repIdx = pts.findIndex(p => p.status === 'reported');

              const w = 220;
              const h = 84;
              const pL = 8;
              const pR = 8;
              const pT = 10;
              const pB = 14;
              const sx = (i: number) => pL + (i / Math.max(1, pts.length - 1)) * (w - pL - pR);
              const sy = (v: number) => pT + ((max - v) / (max - min || 1)) * (h - pT - pB);

              const illusPts: string[] = [];
              const repPts: string[] = [];
              pts.forEach((pt, idx) => {
                const v = smMetric === 'vacancy' ? pt.vacancy : pt.rent;
                if (v === null) return;
                const coord = `${sx(idx).toFixed(1)} ${sy(v).toFixed(1)}`;
                if (repIdx < 0 || idx < repIdx) {
                  illusPts.push(`${illusPts.length ? 'L' : 'M'}${coord}`);
                } else {
                  if (repPts.length === 0 && idx > 0) {
                    illusPts.push(`L${coord}`);
                  }
                  repPts.push(`${repPts.length ? 'L' : 'M'}${coord}`);
                }
              });

              const bX = repIdx > 0 ? (sx(repIdx - 1) + sx(repIdx)) / 2 : w - pR;
              const isSelected = selectedArea === area;

              return (
                <button
                  key={area}
                  type="button"
                  className={`${styles.smallMultipleCard} ${isSelected ? styles.smallMultipleCardSelected : ''}`}
                  onClick={() => {
                    onSelectArea(area);
                    onTrackControl(`small_multiple_${area}`);
                  }}
                >
                  <div className={styles.smallMultipleTop}>
                    <span className={styles.smallMultipleName}>{area}</span>
                    <span className={styles.smallMultipleValue}>
                      {latestVal !== null
                        ? smMetric === 'vacancy'
                          ? `${latestVal}%`
                          : `${latestVal}元`
                        : '—'}
                    </span>
                  </div>
                  <svg viewBox={`0 0 ${w} ${h}`} className={styles.chartSvg} aria-hidden="true">
                    <rect x={pL} y={pT} width={Math.max(0, bX - pL)} height={h - pT - pB} fill="#eceae3" opacity="0.7" />
                    <line x1={bX} y1={pT} x2={bX} y2={h - pB} stroke="#0a4a84" strokeWidth="1" strokeDasharray="3 2" />
                    <path d={illusPts.join(' ')} fill="none" stroke="#8a929a" strokeWidth="1.4" strokeDasharray="3 2" />
                    <path
                      d={repPts.join(' ')}
                      fill="none"
                      stroke={smMetric === 'vacancy' ? '#a65233' : '#0a4a84'}
                      strokeWidth="2.4"
                    />
                    <text x={pL} y={h - 2} fontSize="10" fill="#5a636b">
                      {pts[0]?.period ?? ''}
                    </text>
                    <text x={w - pR} y={h - 2} textAnchor="end" fontSize="10" fill="#0a4a84" fontWeight="600">
                      {latest?.period ?? ''}
                    </text>
                  </svg>
                </button>
              );
            })}
          </div>
          <div className={styles.panelCaption}>
            <span>点击任一子市场卡片即可联动下方空间分布图与二维矩阵；虚线段为历史交互示意，实线段为正式披露。</span>
          </div>
        </div>
      )}
    </section>
  );
}
