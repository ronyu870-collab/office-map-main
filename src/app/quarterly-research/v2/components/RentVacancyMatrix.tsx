'use client';

import { useMemo } from 'react';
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

const W = 680;
const H = 410;
const PAD_L = 56;
const PAD_R = 36;
const PAD_T = 34;
const PAD_B = 46;

// Collision-free direct label anchor offsets calibrated to Beijing 8 Grade A submarkets
const LABEL_OFFSETS: Record<string, { dx: number; dy: number; anchor: 'start' | 'middle' | 'end' }> = {
  金融街: { dx: -10, dy: -12, anchor: 'end' },
  CBD: { dx: 11, dy: -11, anchor: 'start' },
  东城商务区: { dx: 10, dy: 16, anchor: 'start' },
  燕莎: { dx: 12, dy: 4, anchor: 'start' },
  中关村: { dx: 11, dy: 4, anchor: 'start' },
  亚奥: { dx: -12, dy: 12, anchor: 'end' },
  丽泽: { dx: 10, dy: 14, anchor: 'start' },
  '望京-酒仙桥': { dx: 0, dy: -13, anchor: 'middle' },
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
    const minRent = Math.floor((Math.min(...rents, 125) - 18) / 20) * 20;
    const maxRent = Math.ceil((Math.max(...rents, 360) + 22) / 20) * 20;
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
          <span style={{ color: '#0a4a84' }}>
            {primaryRow?.area} {valA !== null ? `${valA}${unit}` : '—'}
          </span>
          <span style={{ color: '#5a636b' }}>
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
          <span className={styles.sectionKicker}>04 · 租金与空置率二维矩阵及双区对比</span>
          <h2 className={styles.sectionTitle}>金融街维持高租低空置，丽泽与望京以低价换去化。</h2>
        </div>

        <div className={styles.toolbar}>
          <button
            type="button"
            className={`${styles.toggleButton} ${showTrajectory ? styles.toggleButtonActive : ''}`}
            aria-pressed={showTrajectory}
            onClick={() => {
              setShowTrajectory(prev => !prev);
              onTrackControl('toggle_q2_trajectory');
            }}
          >
            {showTrajectory ? `已叠加 ${payload.previousShortTitle} 位移轨迹` : `叠加 ${payload.previousShortTitle} 位移轨迹`}
          </button>
        </div>
      </div>

      <div className={styles.matrixGrid}>
        {/* Left 70%: 2D Scatter Matrix */}
        <div className={styles.panel}>
          <div className={styles.panelCaption}>
            <span>横轴：净有效租金（元/㎡/月） · 纵轴：空置率（%） · 虚线十字为全市均值</span>
            <span>点击任一圆点同步切换选中区域</span>
          </div>

          <svg
            viewBox={`0 0 ${W} ${H}`}
            className={styles.chartSvg}
            role="img"
            aria-label="8 大甲级子市场租金与空置率二维散点矩阵"
          >
            <defs>
              <marker
                id="qr-arrow"
                viewBox="0 0 8 8"
                refX="6"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#6b7a8a" />
              </marker>
            </defs>

            {/* Gridlines */}
            {vacTicks.map(v => (
              <g key={`vy-${v}`}>
                <line x1={PAD_L} y1={yPos(v)} x2={W - PAD_R} y2={yPos(v)} stroke="#e7e4dc" strokeWidth="1" />
                <text x={PAD_L - 8} y={yPos(v) + 4} textAnchor="end" fontSize="11" fill="#5a636b">
                  {v}%
                </text>
              </g>
            ))}
            {rentTicks.map(r => (
              <g key={`rx-${r}`}>
                <line x1={xPos(r)} y1={PAD_T} x2={xPos(r)} y2={H - PAD_B} stroke="#eceae3" strokeWidth="1" />
                <text x={xPos(r)} y={H - PAD_B + 18} textAnchor="middle" fontSize="11" fill="#5a636b">
                  {r}
                </text>
              </g>
            ))}

            {/* Citywide average crosshairs */}
            <line x1={avgX} y1={PAD_T} x2={avgX} y2={H - PAD_B} stroke="#5a636b" strokeDasharray="4 4" strokeWidth="1.2" />
            <line x1={PAD_L} y1={avgY} x2={W - PAD_R} y2={avgY} stroke="#5a636b" strokeDasharray="4 4" strokeWidth="1.2" />

            {/* Subtle 4-quadrant labels */}
            <text x={PAD_L + 8} y={PAD_T + 15} fontSize="11.5" fill="#7c848c">
              低租 · 高空置
            </text>
            <text x={W - PAD_R - 8} y={PAD_T + 15} textAnchor="end" fontSize="11.5" fill="#7c848c">
              高租 · 高空置
            </text>
            <text x={PAD_L + 8} y={H - PAD_B - 8} fontSize="11.5" fill="#7c848c">
              低租 · 低空置
            </text>
            <text x={W - PAD_R - 8} y={H - PAD_B - 8} textAnchor="end" fontSize="11.5" fill="#2d6a54">
              高租 · 低空置（稳健）
            </text>

            {/* Citywide mean annotations */}
            <text x={avgX + 5} y={PAD_T - 10} fontSize="11" fill="#5a636b">
              全市均租 {avgRent}
            </text>
            <text x={W - PAD_R} y={avgY - 5} textAnchor="end" fontSize="11" fill="#5a636b">
              全市空置 {avgVac}%
            </text>

            {/* Optional Q2 -> Q3 displacement trajectories */}
            {showTrajectory &&
              coreRows.map(row => {
                if (row.priorRent === null || row.priorVacancy === null || row.rent === null || row.vacancy === null) {
                  return null;
                }
                const x1 = xPos(row.priorRent);
                const y1 = yPos(row.priorVacancy);
                const x2 = xPos(row.rent);
                const y2 = yPos(row.vacancy);
                const isSelected = row.area === selectedArea;
                return (
                  <g key={`traj-${row.area}`}>
                    <circle cx={x1} cy={y1} r="3.2" fill="#faf9f6" stroke="#6b7a8a" strokeWidth="1.4" />
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={isSelected ? '#0a4a84' : '#7b8794'}
                      strokeWidth={isSelected ? 1.8 : 1.2}
                      strokeDasharray="3 2"
                      markerEnd="url(#qr-arrow)"
                    />
                  </g>
                );
              })}

            {/* 8 Submarket points with deterministic direct labels */}
            {coreRows.map(row => {
              const cx = xPos(row.rent!);
              const cy = yPos(row.vacancy!);
              const isSelected = row.area === selectedArea;
              const isCompared = row.area === compareArea;
              const offset = LABEL_OFFSETS[row.area] ?? { dx: 10, dy: 4, anchor: 'start' as const };
              const radius = Math.max(6, Math.min(13, Math.sqrt((row.stock10kSqm ?? 100) / 3.4)));

              return (
                <g
                  key={row.area}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    onSelectArea(row.area);
                    onTrackControl(`scatter_click_${row.area}`);
                  }}
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? radius + 2.5 : radius}
                    fill={isSelected ? '#0a4a84' : isCompared ? '#4676a3' : (row.vacancy ?? 0) >= 20 ? '#c47b62' : '#6f92b3'}
                    fillOpacity={isSelected ? 0.96 : 0.8}
                    stroke={isSelected ? '#08345e' : '#faf9f6'}
                    strokeWidth={isSelected ? 2.4 : 1.5}
                  >
                    <title>
                      {row.area}：租金 {row.rentDisplay} 元 · 空置率 {row.vacancyDisplay} · 存量 {row.stockDisplay} 万㎡
                    </title>
                  </circle>
                  <text
                    x={cx + offset.dx}
                    y={cy + offset.dy}
                    textAnchor={offset.anchor}
                    fontSize="12.5"
                    fontWeight={isSelected || isCompared ? '600' : '400'}
                    fill={isSelected ? '#0a4a84' : '#1e252b'}
                  >
                    {row.area}
                  </text>
                </g>
              );
            })}

            {/* Axis labels */}
            <text x={PAD_L + plotW / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="#5a636b">
              净有效租金（元/㎡/月） · 圆点面积示意子市场存量规模
            </text>
          </svg>
        </div>

        {/* Right 30%: Dual-Submarket Precision Delta Panel */}
        <div className={`${styles.panel} ${styles.compareCard}`}>
          <div className={styles.compareHeader}>
            <span className={styles.sectionKicker}>精确差值对比</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, color: '#0a4a84', fontWeight: 600 }}>主选区域</span>
                <select
                  aria-label="对比主选区域"
                  className={styles.selectInput}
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

              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, color: '#5a636b' }}>对照基准</span>
                <select
                  aria-label="对照基准区域"
                  className={styles.selectInput}
                  value={compareArea}
                  onChange={e => {
                    onCompareAreaChange(e.target.value);
                    onTrackControl(`compare_secondary_${e.target.value}`);
                  }}
                >
                  <option value="全市">全市均值</option>
                  {payload.coreAreas
                    .filter(area => area !== selectedArea)
                    .map(area => (
                      <option key={area} value={area}>
                        {area}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </div>

          {primaryRow && secondaryRow && (
            <>
              {buildDumbbell('净有效租金', primaryRow.rent, secondaryRow.rent, 120, 360, '元', '元')}
              {buildDumbbell('空置率', primaryRow.vacancy, secondaryRow.vacancy, 5, 32, '%', 'pct')}
              {buildDumbbell('甲级存量', primaryRow.stock10kSqm, secondaryRow.stock10kSqm, 0, 420, '万㎡', '万㎡')}

              <div className={styles.compareMetricRow}>
                <div className={styles.compareMetricTop}>
                  <span>原列季度变化对照</span>
                </div>
                <div style={{ fontSize: 13, color: '#5a636b', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div>
                    <strong style={{ color: '#0a4a84' }}>{primaryRow.area}</strong>：租金环比 {primaryRow.rentQoqReported} · 空置率环比{' '}
                    {primaryRow.vacancyQoqReported}
                  </div>
                  <div>
                    <strong>{secondaryRow.area}</strong>：租金环比 {secondaryRow.rentQoqReported} · 空置率环比{' '}
                    {secondaryRow.vacancyQoqReported}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
