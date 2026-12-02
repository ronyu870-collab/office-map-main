'use client';

import { useMemo } from 'react';
import type { QuarterlyFlagshipPayload, SubmarketMetricRow } from '@/src/lib/quarterly-research/flagshipTypes';
import { useReadingParam } from '../../useReadingParam';
import styles from '../flagship.module.css';

export type SpatialMetricKey = 'vacancy' | 'rent' | 'stock';

type SpatialSubmarketWorkspaceProps = {
  payload: QuarterlyFlagshipPayload;
  selectedArea: string;
  activeMetric: SpatialMetricKey;
  compareQ2: boolean;
  onSelectArea: (area: string) => void;
  onMetricChange: (metric: SpatialMetricKey) => void;
  onReset: () => void;
  onTrackControl: (control: string) => void;
};

type AppendixTab = 'gradeA' | 'gradeB' | 'stock';
type SortKey = 'default' | 'stock' | 'rent' | 'vacancy';

// Calibrated centroid positions for Beijing 8 core Grade A submarkets in map viewBox (210 -15 710 705)
const AREA_LABEL_POSITIONS: Record<string, { x: number; y: number; dx?: number; dy?: number }> = {
  中关村: { x: 332, y: 175 },
  亚奥: { x: 558, y: 177 },
  '望京-酒仙桥': { x: 758, y: 148 },
  燕莎: { x: 724, y: 325, dx: 54, dy: -6 },
  金融街: { x: 441, y: 458 },
  东城商务区: { x: 616, y: 422, dx: -60, dy: -46 },
  CBD: { x: 726, y: 462, dx: 48, dy: 24 },
  丽泽: { x: 337, y: 628 },
};

function getMetricValue(row: SubmarketMetricRow, metric: SpatialMetricKey): number | null {
  if (metric === 'vacancy') return row.vacancy;
  if (metric === 'rent') return row.rent;
  return row.stock10kSqm;
}

function formatMetricValue(row: SubmarketMetricRow, metric: SpatialMetricKey): string {
  if (metric === 'vacancy') return row.vacancyDisplay;
  if (metric === 'rent') return row.rent !== null ? `${row.rentDisplay}元` : '—';
  return row.stock10kSqm !== null ? `${row.stockDisplay}万㎡` : '—';
}

function getChoroplethColor(value: number | null, metric: SpatialMetricKey): string {
  if (value === null) return '#e3e0d7';
  if (metric === 'vacancy') {
    if (value >= 20) return '#d8a898';
    if (value >= 15) return '#e7d5c3';
    return '#bfd5ca';
  }
  if (metric === 'rent') {
    if (value >= 230) return '#7ba1c4';
    if (value >= 180) return '#adc4da';
    return '#d7e2ec';
  }
  if (value >= 200) return '#7ba1c4';
  if (value >= 110) return '#adc4da';
  return '#d7e2ec';
}

export function SpatialSubmarketWorkspace({
  payload,
  selectedArea,
  activeMetric,
  compareQ2,
  onSelectArea,
  onMetricChange,
  onReset,
  onTrackControl,
}: SpatialSubmarketWorkspaceProps) {
  const [appendixOpen, setAppendixOpen] = useReadingParam<boolean>('table', false);
  const [appendixTab, setAppendixTab] = useReadingParam<AppendixTab>('tab','gradeA',['gradeA','gradeB','stock']);
  const [sortKey, setSortKey] = useReadingParam<SortKey>('sort','default',['default','stock','rent','vacancy']);
  const [sortDir, setSortDir] = useReadingParam<'desc' | 'asc'>('dir','desc',['desc','asc']);

  const coreRows = useMemo(
    () => payload.metrics.filter(row => row.isCoreSubmarket),
    [payload.metrics],
  );
  const rowByArea = useMemo(
    () => new Map(payload.metrics.map(row => [row.area, row])),
    [payload.metrics],
  );
  const cityRow = payload.metrics.find(row => row.isCitywide);
  const selectedRow = rowByArea.get(selectedArea) ?? coreRows[0] ?? null;

  const rankedRows = useMemo(() => {
    return [...coreRows].sort((a, b) => {
      const va = getMetricValue(a, activeMetric) ?? -Infinity;
      const vb = getMetricValue(b, activeMetric) ?? -Infinity;
      return vb - va;
    });
  }, [coreRows, activeMetric]);

  const maxRankValue = useMemo(() => {
    const vals = coreRows.map(r => getMetricValue(r, activeMetric) ?? 0);
    const cityVal = cityRow ? (getMetricValue(cityRow, activeMetric) ?? 0) : 0;
    const rawMax = Math.max(...vals, activeMetric === 'stock' ? 0 : cityVal, 1);
    return rawMax * 1.1;
  }, [coreRows, cityRow, activeMetric]);

  const cityAvgPercent = useMemo(() => {
    if (!cityRow || activeMetric === 'stock') return null;
    const val = getMetricValue(cityRow, activeMetric);
    if (val === null) return null;
    return Math.min(98, Math.max(2, (val / maxRankValue) * 100));
  }, [cityRow, activeMetric, maxRankValue]);

  const sortedGradeARows = useMemo(() => {
    if (sortKey === 'default') return payload.metrics;
    const city = payload.metrics.filter(r => r.isCitywide);
    const rest = payload.metrics.filter(r => !r.isCitywide).sort((a, b) => {
      const va = getMetricValue(a, sortKey) ?? -Infinity;
      const vb = getMetricValue(b, sortKey) ?? -Infinity;
      return sortDir === 'desc' ? vb - va : va - vb;
    });
    return [...city, ...rest];
  }, [payload.metrics, sortKey, sortDir]);

  const toggleSort = (key: Exclude<SortKey, 'default'>) => {
    if (sortKey === key) {
      setSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const legendItems =
    activeMetric === 'vacancy'
      ? [
          { color: '#bfd5ca', label: '< 15%（低空置）' },
          { color: '#e7d5c3', label: '15% – 20%' },
          { color: '#d8a898', label: '≥ 20%（承压）' },
        ]
      : activeMetric === 'rent'
        ? [
            { color: '#d7e2ec', label: '< 180 元' },
            { color: '#adc4da', label: '180 – 230 元' },
            { color: '#7ba1c4', label: '≥ 230 元' },
          ]
        : [
            { color: '#d7e2ec', label: '< 110 万㎡' },
            { color: '#adc4da', label: '110 – 200 万㎡' },
            { color: '#7ba1c4', label: '≥ 200 万㎡' },
          ];

  return (
    <section id="scene-spatial" className={`${styles.section} ${styles.sectionDivider}`}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeadingGroup}>
          <span className={styles.sectionKicker}>03 · 8 大甲级子市场空间分化与全量数据</span>
          <h2 className={styles.sectionTitle}>{payload.edition === '2026Q3' ? '东部四区空置率突破 20%，西部金融街与中关村保持韧性。' : '八个子市场的租金、空置率与存量'}</h2>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.segmented} role="group" aria-label="观察指标">
            {(
              [
                ['vacancy', '空置率'],
                ['rent', '净有效租金'],
                ['stock', '存量规模'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`${styles.segmentBtn} ${activeMetric === key ? styles.segmentBtnActive : ''}`}
                onClick={() => {
                  onMetricChange(key);
                  onTrackControl(`spatial_metric_${key}`);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <label>
            <span className="sr-only">选择子市场</span>
            <select
              aria-label="选择子市场"
              className={styles.selectInput}
              value={selectedArea}
              onChange={e => {
                onSelectArea(e.target.value);
                onTrackControl(`spatial_select_${e.target.value}`);
              }}
            >
              {payload.coreAreas.map(area => (
                <option key={area} value={area}>
                  {area}
                </option>
              ))}
            </select>
          </label>

          <button type="button" className={styles.toggleButton} onClick={onReset}>
            重置默认
          </button>
        </div>
      </div>

      <div className={styles.spatialGrid}>
        {/* Left 55%: Interactive 8-Submarket SVG Map */}
        <div className={styles.panel}>
          <div className={styles.panelCaption}>
            <span>北京 8 大甲级核心子市场空间分布（点击任意片区联动选中）</span>
            <span>口径：{payload.mapGeometry.source}</span>
          </div>

          <svg
            viewBox={payload.mapGeometry.viewBox}
            className={styles.chartSvg}
            role="img"
            aria-label="北京 8 大甲级子市场空间分布图"
          >
            {/* Subtle concentric ring guides for spatial orientation */}
            <circle cx="555" cy="395" r="145" fill="none" stroke="#e4e0d6" strokeDasharray="3 4" />
            <circle cx="555" cy="395" r="265" fill="none" stroke="#e4e0d6" strokeDasharray="3 4" />

            {/* Submarket shapes */}
            {payload.mapGeometry.paths.map((shape, idx) => {
              const row = rowByArea.get(shape.area);
              const val = row ? getMetricValue(row, activeMetric) : null;
              const isSelected = selectedArea === shape.area;
              return (
                <path
                  key={`${shape.area}-${idx}`}
                  d={shape.d}
                  transform={shape.transform}
                  fill={isSelected ? '#0a4a84' : getChoroplethColor(val, activeMetric)}
                  stroke={isSelected ? '#08345e' : '#faf9f6'}
                  strokeWidth={isSelected ? 2.6 : 1.6}
                  style={{ cursor: 'pointer', transition: 'fill 140ms ease' }}
                  onClick={() => {
                    onSelectArea(shape.area);
                    onTrackControl(`map_click_${shape.area}`);
                  }}
                >
                  <title>
                    {shape.area}：{row ? formatMetricValue(row, activeMetric) : '—'}
                  </title>
                </path>
              );
            })}

            {/* Direct collision-free labels with values */}
            {payload.coreAreas.map(area => {
              const pos = AREA_LABEL_POSITIONS[area];
              const row = rowByArea.get(area);
              if (!pos || !row) return null;
              const lx = pos.x + (pos.dx ?? 0);
              const ly = pos.y + (pos.dy ?? 0);
              const isSelected = selectedArea === area;
              const hasOffset = Boolean(pos.dx || pos.dy);

              return (
                <g
                  key={`label-${area}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    onSelectArea(area);
                    onTrackControl(`map_label_${area}`);
                  }}
                >
                  {hasOffset && (
                    <line
                      x1={pos.x}
                      y1={pos.y}
                      x2={lx}
                      y2={ly}
                      stroke={isSelected ? '#0a4a84' : '#7b8288'}
                      strokeWidth="1"
                    />
                  )}
                  <rect
                    x={lx - 48}
                    y={ly - 20}
                    width="96"
                    height="36"
                    rx="3"
                    fill={isSelected ? '#0a4a84' : 'rgba(250, 249, 246, 0.92)'}
                    stroke={isSelected ? '#0a4a84' : '#d2cec4'}
                    strokeWidth="1"
                  />
                  <text
                    x={lx}
                    y={ly - 4}
                    textAnchor="middle"
                    fontSize="12.5"
                    fontWeight="600"
                    fill={isSelected ? '#faf9f6' : '#1e252b'}
                  >
                    {area}
                  </text>
                  <text
                    x={lx}
                    y={ly + 12}
                    textAnchor="middle"
                    fontSize="12"
                    fill={isSelected ? '#e5edf5' : '#5a636b'}
                  >
                    {formatMetricValue(row, activeMetric)}
                  </text>
                </g>
              );
            })}
          </svg>

          <div className={styles.mapLegend}>
            {legendItems.map(item => (
              <span key={item.label} className={styles.legendItem}>
                <span className={styles.legendSwatch} style={{ background: item.color }} />
                {item.label}
              </span>
            ))}
            <span className={styles.legendItem}>
              <span className={styles.legendSwatch} style={{ background: '#0a4a84' }} />
              当前选中
            </span>
          </div>
        </div>

        {/* Right 45%: Interactive Ranked Bar Table */}
        <div className={styles.panel}>
          <div className={styles.panelCaption}>
            <span>
              8 大子市场按
              {activeMetric === 'vacancy' ? '空置率' : activeMetric === 'rent' ? '净有效租金' : '存量规模'}
              排序
            </span>
            {cityRow && activeMetric !== 'stock' && (
              <span>竖线：全市均值 {formatMetricValue(cityRow, activeMetric)}</span>
            )}
          </div>

          <div className={styles.rankList} role="list" aria-label="子市场排名">
            {rankedRows.map(row => {
              const val = getMetricValue(row, activeMetric) ?? 0;
              const widthPct = Math.min(100, Math.max(4, (val / maxRankValue) * 100));
              const isSelected = row.area === selectedArea;
              const isHighVacancy = activeMetric === 'vacancy' && (row.vacancy ?? 0) >= 20;
              const qoqText =
                activeMetric === 'vacancy'
                  ? row.vacancyQoqReported
                  : activeMetric === 'rent'
                    ? row.rentQoqReported
                    : '';

              return (
                <button
                  key={row.area}
                  type="button"
                  className={`${styles.rankRow} ${isSelected ? styles.rankRowSelected : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    onSelectArea(row.area);
                    onTrackControl(`rank_click_${row.area}`);
                  }}
                >
                  <span className={styles.rankArea}>{row.area}</span>
                  <span className={styles.rankBarTrack}>
                    <span
                      className={`${styles.rankBarFill} ${
                        isSelected
                          ? styles.rankBarFillSelected
                          : isHighVacancy
                            ? styles.rankBarFillWarm
                            : ''
                      }`}
                      style={{ display: 'block', width: `${widthPct}%` }}
                    />
                    {cityAvgPercent !== null && (
                      <span
                        className={styles.rankAvgMarker}
                        style={{ left: `${cityAvgPercent}%` }}
                        title={`全市均值 ${cityRow ? formatMetricValue(cityRow, activeMetric) : ''}`}
                      />
                    )}
                  </span>
                  <span className={styles.rankNumbers}>
                    <span className={styles.rankPrimaryNum}>{formatMetricValue(row, activeMetric)}</span>
                    {qoqText && (
                      <span
                        className={
                          activeMetric === 'vacancy' && qoqText.startsWith('+')
                            ? styles.kpiDeltaWarm
                            : activeMetric === 'vacancy' && qoqText.startsWith('-')
                              ? styles.kpiDeltaSage
                              : styles.kpiDelta
                        }
                      >
                        {qoqText}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedRow && (
            <div className={styles.selectedSummaryBar} aria-live="polite">
              <strong>当前选中：{selectedRow.area}</strong>
              <span>存量 {selectedRow.stockDisplay} 万㎡</span>
              <span>
                租金 {selectedRow.rentDisplay} 元（环比 {selectedRow.rentQoqReported} / 同比 {selectedRow.rentYoyReported}）
              </span>
              <span>
                空置率 {selectedRow.vacancyDisplay}（环比 {selectedRow.vacancyQoqReported} / 同比{' '}
                {selectedRow.vacancyYoyReported}）
              </span>
              {compareQ2 && selectedRow.priorRent !== null && selectedRow.priorVacancy !== null && (
                <span className={styles.kpiPrior}>
                  {payload.previousShortTitle} 披露：租金 {selectedRow.priorRent} 元 · 空置率{' '}
                  {selectedRow.priorVacancy}%
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Expandable Full Data Table (Grade A 10 rows / Grade B 8+ rows / Stock composition) */}
      <div className={styles.appendixBar}>
        <div>
          <strong>全量指标底表与存量细分</strong>
          <span className={styles.sectionKicker} style={{ marginLeft: 10 }}>
            甲级 {payload.metrics.length} 行 · 乙级 {payload.gradeB.rows.length} 行 · 存量构成
          </span>
        </div>
        <button
          type="button"
          className={`${styles.toggleButton} ${appendixOpen ? styles.toggleButtonActive : ''}`}
          aria-expanded={appendixOpen}
          onClick={() => {
            setAppendixOpen(open => !open);
            onTrackControl('toggle_full_metrics_table');
          }}
        >
          {appendixOpen ? '收起全量数据表' : '展开全量数据（甲级 / 乙级 / 存量构成）'}
        </button>
      </div>

      {appendixOpen && (
        <div className={styles.panel}>
          <div className={styles.toolbar}>
            <div className={styles.segmented} role="tablist" aria-label="全量数据表切换">
              <button
                type="button"
                role="tab"
                aria-selected={appendixTab === 'gradeA'}
                className={`${styles.segmentBtn} ${appendixTab === 'gradeA' ? styles.segmentBtnActive : ''}`}
                onClick={() => setAppendixTab('gradeA')}
              >
                甲级全量（{payload.metrics.length}行）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={appendixTab === 'gradeB'}
                className={`${styles.segmentBtn} ${appendixTab === 'gradeB' ? styles.segmentBtnActive : ''}`}
                onClick={() => setAppendixTab('gradeB')}
              >
                乙级市场（{payload.gradeB.rows.length}行）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={appendixTab === 'stock'}
                className={`${styles.segmentBtn} ${appendixTab === 'stock' ? styles.segmentBtnActive : ''}`}
                onClick={() => setAppendixTab('stock')}
              >
                存量构成
              </button>
            </div>
            <span className={styles.sectionKicker}>
              {appendixTab === 'gradeA'
                ? '点击列头可排序；原列环比与各期披露差值分开保存'
                : appendixTab === 'gradeB'
                  ? `${payload.gradeB.source} · ${payload.gradeB.note}`
                  : `${payload.stock.source} · ${payload.stock.note}`}
            </span>
          </div>

          {appendixTab === 'gradeA' && (
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th>区域</th>
                    <th>
                      <button type="button" className={styles.sortHeaderBtn} onClick={() => toggleSort('stock')}>
                        存量（万㎡）{sortKey === 'stock' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                      </button>
                    </th>
                    <th>
                      <button type="button" className={styles.sortHeaderBtn} onClick={() => toggleSort('rent')}>
                        净有效租金（元/㎡/月）{sortKey === 'rent' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                      </button>
                    </th>
                    <th>租金环比</th>
                    <th>租金同比</th>
                    <th>
                      <button type="button" className={styles.sortHeaderBtn} onClick={() => toggleSort('vacancy')}>
                        空置率{sortKey === 'vacancy' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                      </button>
                    </th>
                    <th>空置率环比</th>
                    <th>空置率同比</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedGradeARows.map(row => (
                    <tr
                      key={row.area}
                      className={row.area === selectedArea ? styles.rowSelected : undefined}
                      style={{ cursor: row.isCoreSubmarket ? 'pointer' : 'default' }}
                      onClick={() => {
                        if (row.isCoreSubmarket) onSelectArea(row.area);
                      }}
                    >
                      <td>
                        <strong>{row.area}</strong>
                      </td>
                      <td>{row.stockDisplay}</td>
                      <td>{row.rentDisplay}</td>
                      <td>{row.rentQoqReported}</td>
                      <td>{row.rentYoyReported}</td>
                      <td>{row.vacancyDisplay}</td>
                      <td>{row.vacancyQoqReported}</td>
                      <td>{row.vacancyYoyReported}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {appendixTab === 'gradeB' && (
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    {payload.gradeB.headers.map((header, idx) => (
                      <th key={idx}>{header}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {payload.gradeB.rows.map((cells, rowIdx) => (
                    <tr key={rowIdx}>
                      {cells.map((cell, cellIdx) => (
                        <td key={cellIdx}>{cellIdx === 0 ? <strong>{cell}</strong> : cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {appendixTab === 'stock' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className={styles.readoutStrip}>
                <span>北京写字楼总存量：<strong>{payload.stock.total ?? '—'}</strong> {payload.stock.unit}</span>
                <span>甲级：<strong>{payload.stock.gradeA ?? '—'}</strong>（超甲级 {payload.stock.premium ?? '—'} / 普通甲级 {payload.stock.regular ?? '—'}）</span>
                <span>乙级：<strong>{payload.stock.gradeB ?? '—'}</strong> {payload.stock.unit}</span>
              </div>
              <div className={styles.stockSharesGrid}>
                {payload.stock.shares.map(item => (
                  <div key={item.area} className={styles.stockShareItem}>
                    <span>{item.area}</span>
                    <strong>{item.sharePct}%</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
