'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { formatVacancyChange } from '@/src/lib/quarterly-research/formatVacancyChange';
import type { QuarterlyFlagshipPayload, SubmarketMetricRow } from '@/src/lib/quarterly-research/flagshipTypes';
import { useReadingParam } from '../../useReadingParam';
import styles from '../flagship.module.css';

type RentVacancyMatrixProps = {
  payload: QuarterlyFlagshipPayload;
  selectedArea: string;
  compareArea: string;
  onSelectArea: (area: string) => void;
  onCompareAreaChange: (area: string) => void;
  onTrackControl: (control: string) => void;
};

const PAD_T = 38;
const PAD_B = 48;

// Generously calibrated collision-free offsets for Beijing 8 Grade A submarkets
const LABEL_OFFSETS: Record<string, { dx: number; dy: number; anchor: 'start' | 'middle' | 'end' }> = {
  金融街: { dx: -14, dy: -14, anchor: 'end' },
  CBD: { dx: 18, dy: -14, anchor: 'start' },
  东城商务区: { dx: -12, dy: -10, anchor: 'end' },
  燕莎: { dx: 14, dy: 4, anchor: 'start' },
  中关村: { dx: 14, dy: 5, anchor: 'start' },
  亚奥: { dx: 14, dy: 5, anchor: 'start' },
  丽泽: { dx: 12, dy: 16, anchor: 'start' },
  '望京-酒仙桥': { dx: 12, dy: -10, anchor: 'start' },
};

function formatSigned(diff: number | null, suffix: string): string {
  if (diff === null) return '—';
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff.toFixed(1)}${suffix}`;
}

export function RentVacancyMatrix({
  payload,
  selectedArea,
  compareArea,
  onSelectArea,
  onCompareAreaChange,
  onTrackControl,
}: RentVacancyMatrixProps) {
  const [showTrajectory, setShowTrajectory] = useReadingParam<boolean>('trajectory', false);

  const chartRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.min(720, Math.round(entry.contentRect.width)));
    });
    observer.observe(chart);
    return () => observer.disconnect();
  }, []);
  const compact = width < 480;
  const W = width;
  const H = compact ? 285 : 430;
  const PAD_L = compact ? 35 : 56;
  const PAD_R = compact ? 16 : 44;

  const coreRows = useMemo(
    () => payload.metrics.filter(row => row.isCoreSubmarket && row.rent !== null && row.vacancy !== null),
    [payload.metrics],
  );
  const cityRow = payload.metrics.find(row => row.isCitywide);
  const rowByArea = useMemo(
    () => new Map(payload.metrics.map(row => [row.area, row])),
    [payload.metrics],
  );

  const bounds = useMemo(() => {
    const rents = coreRows.flatMap(r => [r.rent!, ...(showTrajectory && r.priorRent !== null ? [r.priorRent] : [])]);
    const vacs = coreRows.flatMap(r => [r.vacancy!, ...(showTrajectory && r.priorVacancy !== null ? [r.priorVacancy] : [])]);
    const minRent = Math.floor((Math.min(...rents, 125) - 20) / 20) * 20;
    const maxRent = Math.ceil((Math.max(...rents, 360) + 24) / 20) * 20;
    const minVac = Math.max(0, Math.floor((Math.min(...vacs, 6) - 3) / 5) * 5);
    const maxVac = Math.ceil((Math.max(...vacs, 31) + 4) / 5) * 5;
    return { minRent, maxRent, minVac, maxVac };
  }, [coreRows, showTrajectory]);

  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const xPos = (rent: number) => PAD_L + ((rent - bounds.minRent) / (bounds.maxRent - bounds.minRent || 1)) * plotW;
  const yPos = (vac: number) => PAD_T + ((bounds.maxVac - vac) / (bounds.maxVac - bounds.minVac || 1)) * plotH;

  const avgRent = cityRow?.rent ?? 199.66;
  const avgVac = cityRow?.vacancy ?? 19.8;
  const avgX = xPos(avgRent);
  const avgY = yPos(avgVac);

  const primaryRow: SubmarketMetricRow | undefined = rowByArea.get(selectedArea) ?? coreRows[0];
  const secondaryRow: SubmarketMetricRow | undefined =
    compareArea === '全市' ? cityRow : rowByArea.get(compareArea) ?? cityRow;

  const rentTicks = useMemo(() => {
    const step = 50;
    const list: number[] = [];
    for (let v = Math.ceil(bounds.minRent / step) * step; v <= bounds.maxRent; v += step) list.push(v);
    return list;
  }, [bounds.minRent, bounds.maxRent]);

  const vacTicks = useMemo(() => {
    const step = 5;
    const list: number[] = [];
    for (let v = Math.ceil(bounds.minVac / step) * step; v <= bounds.maxVac; v += step) list.push(v);
    return list;
  }, [bounds.minVac, bounds.maxVac]);

  const buildDumbbell = (
    label: string,
    valA: number | null,
    valB: number | null,
    min: number,
    max: number,
    unit: string,
    suffix: string,
  ) => {
    const diff = valA !== null && valB !== null ? valA - valB : null;
    const pct = (v: number | null) =>
      v === null ? 50 : Math.min(96, Math.max(4, ((v - min) / (max - min || 1)) * 100));
    const pA = pct(valA);
    const pB = pct(valB);
    const left = Math.min(pA, pB);
    const width = Math.abs(pA - pB);

    return (
      <div className={styles.compareMetricRow} key={label}>
        <div className={styles.compareMetricTop}>
          <span>{label}</span>
          <span className={styles.compareDelta}>差值 {formatSigned(diff, suffix)}</span>
        </div>
        <div className={styles.compareValues}>
          <span style={{ color: 'var(--rs-brand)' }}>
            {primaryRow?.area} {valA !== null ? `${valA}${unit}` : '—'}
          </span>
          <span style={{ color: 'var(--rs-ink-muted)' }}>
            {secondaryRow?.area} {valB !== null ? `${valB}${unit}` : '—'}
          </span>
        </div>
        <div className={styles.dumbbellTrack} aria-hidden="true">
          <div className={styles.dumbbellRail} />
          <div className={styles.dumbbellSpan} style={{ left: `${left}%`, width: `${width}%` }} />
          <div className={styles.dumbbellDotB} style={{ left: `${pB}%` }} />
          <div className={styles.dumbbellDotA} style={{ left: `${pA}%` }} />
        </div>
      </div>
    );
  };

  return (
    <section id="scene-matrix" className={`${styles.section} ${styles.sectionDivider}`}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeadingGroup}>
          <h2 className={styles.sectionTitle}>金融街维持高租低空置，丽泽与望京以低价换去化。</h2>
          <p className={styles.sectionLead}>横轴为净有效租金，纵轴为空置率，圆点面积按甲级存量规模缩放</p>
        </div>

        <div className={styles.toolbar}>
          {payload.priorDisclosed.length > 0 && (
            <button
              type="button"
              aria-pressed={showTrajectory}
              className={`${styles.toggleButton} ${showTrajectory ? styles.toggleButtonActive : ''}`}
              onClick={() => {
                setShowTrajectory(prev => !prev);
                onTrackControl('matrix_toggle_trajectory');
              }}
            >
              {showTrajectory ? `隐藏 ${payload.previousShortTitle} 轨迹` : `叠加 ${payload.previousShortTitle} 位移轨迹`}
            </button>
          )}
        </div>
      </div>

      <div className={styles.twoColMatrix}>
        <div className={styles.panel}>
          <svg
            ref={chartRef}
            viewBox={`0 0 ${W} ${H}`}
            className={styles.chartSvg}
            role="img"
            aria-label="北京 8 大子市场租金与空置率二维散点矩阵"
          >
            {rentTicks.map(t => (
              <g key={`rx-${t}`}>
                <line x1={xPos(t)} y1={PAD_T} x2={xPos(t)} y2={H - PAD_B} stroke="#ece8df" />
                <text x={xPos(t)} y={H - PAD_B + 18} textAnchor="middle" fontSize="11.5" fill="#55616d">
                  {t}
                </text>
              </g>
            ))}
            {vacTicks.map(t => (
              <g key={`vy-${t}`}>
                <line x1={PAD_L} y1={yPos(t)} x2={W - PAD_R} y2={yPos(t)} stroke="#ece8df" />
                <text x={PAD_L - 8} y={yPos(t) + 4} textAnchor="end" fontSize="11.5" fill="#55616d">
                  {t}%
                </text>
              </g>
            ))}

            {/* Quadrant average reference lines */}
            <line x1={avgX} y1={PAD_T} x2={avgX} y2={H - PAD_B} stroke="#909aa3" strokeDasharray="4 4" />
            <line x1={PAD_L} y1={avgY} x2={W - PAD_R} y2={avgY} stroke="#909aa3" strokeDasharray="4 4" />

            <text x={avgX + 6} y={PAD_T + 12} fontSize="11.5" fill="#6c7783">
              全市均值 {avgRent}元
            </text>
            <text x={W - PAD_R - 4} y={avgY - 8} textAnchor="end" fontSize="11.5" fill="#6c7783">
              {compact ? '全市 ' : '全市空置 '}{avgVac}%
            </text>
            {!compact && (<>
            <text x={W - PAD_R - 6} y={H - PAD_B - 8} textAnchor="end" fontSize="11.5" fill="#266650">
              高租 · 低空置（稳健）
            </text>
            <text x={PAD_L + 6} y={H - PAD_B - 8} fontSize="11.5" fill="#6c7783">
              低租 · 低空置
            </text>
            </>)}

            {/* Optional Q2 -> Q3 Trajectory vectors */}
            {showTrajectory &&
              coreRows.map(row => {
                if (row.priorRent === null || row.priorVacancy === null) return null;
                const x1 = xPos(row.priorRent);
                const y1 = yPos(row.priorVacancy);
                const x2 = xPos(row.rent!);
                const y2 = yPos(row.vacancy!);
                const isSelected = row.area === selectedArea;
                return (
                  <g key={`traj-${row.area}`}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={isSelected ? '#0b4b85' : '#8a949e'}
                      strokeWidth={isSelected ? 2 : 1.3}
                      strokeDasharray="3 2"
                    />
                    <circle cx={x1} cy={y1} r="3.5" fill="#fcfbf8" stroke={isSelected ? '#0b4b85' : '#8a949e'} strokeWidth="1.5" />
                  </g>
                );
              })}

            {/* Submarket bubbles */}
            {coreRows.map(row => {
              const cx = xPos(row.rent!);
              const cy = yPos(row.vacancy!);
              const radius = Math.max(6.5, Math.min(16, Math.sqrt(row.stock10kSqm ?? 90) * 0.8)) * (compact ? 0.65 : 1);
              const isSelected = row.area === selectedArea;
              const isCompared = row.area === compareArea;
              const fill = isSelected
                ? '#0b4b85'
                : isCompared
                  ? '#266650'
                  : (row.vacancy ?? 0) >= 20
                    ? '#c67d66'
                    : '#7b9ab8';
              const offset = LABEL_OFFSETS[row.area] ?? { dx: 12, dy: 4, anchor: 'start' as const };

              return (
                <g
                  key={row.area}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    onSelectArea(row.area);
                    onTrackControl(`scatter_select_${row.area}`);
                  }}
                >
                  <title>{`${row.area}，净有效租金 ${row.rent} 元/㎡/月，空置率 ${row.vacancy}%`}</title>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={radius}
                    fill={fill}
                    fillOpacity={isSelected || isCompared ? 0.94 : 0.78}
                    stroke="#fcfbf8"
                    strokeWidth={isSelected ? 2.5 : 1.5}
                  />
                  {(!compact || isSelected || isCompared) && <text
                    x={cx + offset.dx}
                    y={cy + offset.dy}
                    textAnchor={offset.anchor}
                    fontSize={isSelected ? '13' : '12'}
                    fontWeight={isSelected ? '600' : '400'}
                    fill={isSelected ? '#0b4b85' : '#18222c'}
                  >
                    {row.area}
                  </text>}
                </g>
              );
            })}

            <text x={W / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="#55616d">
              净有效租金（元/㎡/月）
            </text>
          </svg>
          {compact && (
            <div className={styles.chartAreaPicker} role="group" aria-label="在图上查看片区">
              {coreRows.map(row => (
                <button
                  key={row.area}
                  type="button"
                  aria-pressed={row.area === selectedArea}
                  onClick={() => {
                    onSelectArea(row.area);
                    onTrackControl(`scatter_select_${row.area}`);
                  }}
                >
                  {row.area}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Dual-Submarket Precision Comparison */}
        <div className={styles.panel}>
          <div className={styles.comparePickers}>
            <label className={styles.pickerGroup}>
              主选区域
              <select
                aria-label="对比主选区域"
                className={styles.select}
                value={selectedArea}
                onChange={e => {
                  onSelectArea(e.target.value);
                  onTrackControl(`compare_primary_${e.target.value}`);
                }}
              >
                {payload.coreAreas.map(area => (
                  <option key={area} value={area}>
                    {area}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.pickerGroup}>
              对照对象
              <select
                aria-label="对比目标区域"
                className={styles.select}
                value={compareArea}
                onChange={e => {
                  onCompareAreaChange(e.target.value);
                  onTrackControl(`compare_secondary_${e.target.value}`);
                }}
              >
                <option value="全市">全市甲级均值</option>
                {payload.coreAreas
                  .filter(a => a !== selectedArea)
                  .map(area => (
                    <option key={area} value={area}>
                      {area}
                    </option>
                  ))}
              </select>
            </label>
          </div>

          {primaryRow && secondaryRow && (
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, justifyContent: 'space-between' }}>
              <div>
                {buildDumbbell('净有效租金', primaryRow.rent, secondaryRow.rent, 100, 380, '元', '元')}
                {buildDumbbell('空置率', primaryRow.vacancy, secondaryRow.vacancy, 0, 35, '%', ' 个百分点')}
                {buildDumbbell('甲级存量', primaryRow.stock10kSqm, secondaryRow.stock10kSqm, 0, 1450, '万㎡', '万㎡')}
              </div>

              <div className={styles.focusSummaryCard}>
                <span className={styles.focusSummaryTitle}>季度变化对照</span>
                <span className={styles.sectionLead}>
                  <strong>{primaryRow.area}</strong>：租金环比 {primaryRow.rentQoqReported} · 空置率环比{' '}
                  {formatVacancyChange(primaryRow.vacancyQoqReported)}
                </span>
                <span className={styles.sectionLead}>
                  <strong>{secondaryRow.area}</strong>：租金环比 {secondaryRow.rentQoqReported} · 空置率环比{' '}
                  {formatVacancyChange(secondaryRow.vacancyQoqReported)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
