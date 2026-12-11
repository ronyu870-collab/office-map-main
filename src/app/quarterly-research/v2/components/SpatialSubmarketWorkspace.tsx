'use client';

import { useMemo } from 'react';
import type { ResearchEditionId } from '@/src/config/quarterlyResearch';
import { MediaLibraryImage } from '@/src/components/ui/MediaLibraryImage';
import type { MediaAsset } from '@/src/lib/media-library/catalog';
import { formatVacancyChange } from '@/src/lib/quarterly-research/formatVacancyChange';
import type { QuarterlyFlagshipPayload, SubmarketMetricRow } from '@/src/lib/quarterly-research/flagshipTypes';
import { resolveResearchCoverPhoto } from '@/src/lib/research-studio/coverPhoto';
import { useReadingParam } from '../../useReadingParam';
import styles from '../flagship.module.css';

export type SpatialMetricKey = 'vacancy' | 'rent' | 'stock';

type SpatialSubmarketWorkspaceProps = {
  payload: QuarterlyFlagshipPayload<ResearchEditionId>;
  mediaAssets: readonly MediaAsset[];
  selectedArea: string;
  activeMetric: SpatialMetricKey;
  comparePrevious: boolean;
  onSelectArea: (area: string) => void;
  onMetricChange: (metric: SpatialMetricKey) => void;
  onReset: () => void;
  onTrackControl: (control: string) => void;
};

type AppendixTab = 'gradeA' | 'gradeB' | 'stock';
type SortKey = 'default' | 'stock' | 'rent' | 'vacancy';

// Clean Beijing directional 3x3 spatial cartogram coordinates (true compass arrangement)
const CARTOGRAM_SLOTS: ReadonlyArray<{ area: string; col: number; row: number; compass: string }> = [
  { area: '中关村', col: 1, row: 1, compass: '西北' },
  { area: '亚奥', col: 2, row: 1, compass: '正北' },
  { area: '望京-酒仙桥', col: 3, row: 1, compass: '东北' },
  { area: '金融街', col: 1, row: 2, compass: '西二环' },
  { area: '东城商务区', col: 2, row: 2, compass: '中心东' },
  { area: '燕莎', col: 3, row: 2, compass: '东三环北' },
  { area: '丽泽', col: 1, row: 3, compass: '西南' },
  { area: 'CBD', col: 3, row: 3, compass: '东三环核' },
];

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

function getTileSurface(value: number | null, metric: SpatialMetricKey): string {
  if (value === null) return '#ebe7de';
  if (metric === 'vacancy') {
    if (value >= 20) return '#e9c7bc';
    if (value >= 15) return '#eee0d0';
    return '#cfe2d8';
  }
  if (metric === 'rent') {
    if (value >= 230) return '#bdd2e4';
    if (value >= 180) return '#d5e2ee';
    return '#e5edf4';
  }
  if (value >= 200) return '#bdd2e4';
  if (value >= 110) return '#d5e2ee';
  return '#e5edf4';
}

export function SpatialSubmarketWorkspace({
  payload,
  mediaAssets,
  selectedArea,
  activeMetric,
  comparePrevious,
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
  const reference = selectedRow && resolveResearchCoverPhoto({
    submarket: selectedRow.area, period: payload.edition, category: 'quarterly', stockCover: true,
    coverImage: '/pitch-studio/cover-architectural-facade.webp', coverImageAlt: '办公建筑立面',
  }, undefined, mediaAssets);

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
          { color: '#cfe2d8', label: '< 15%（低空置）' },
          { color: '#eee0d0', label: '15% – 20%' },
          { color: '#e9c7bc', label: '≥ 20%（承压）' },
        ]
      : activeMetric === 'rent'
        ? [
            { color: '#e5edf4', label: '< 180 元' },
            { color: '#d5e2ee', label: '180 – 230 元' },
            { color: '#bdd2e4', label: '≥ 230 元' },
          ]
        : [
            { color: '#e5edf4', label: '< 110 万㎡' },
            { color: '#d5e2ee', label: '110 – 200 万㎡' },
            { color: '#bdd2e4', label: '≥ 200 万㎡' },
          ];

  return (
    <section id="scene-spatial" className={`${styles.section} ${styles.sectionDivider}`}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeadingGroup}>
          <h2 className={styles.sectionTitle}>{payload.sectionTitles.spatial}</h2>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.segmented} role="group" aria-label="空间视图指标切换">
            {([
              ['vacancy', '空置率'],
              ['rent', '净有效租金'],
              ['stock', '存量规模'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={activeMetric === key}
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

          <select
            aria-label="选择子市场"
            className={styles.select}
            value={selectedArea}
            onChange={e => {
              onSelectArea(e.target.value);
              onTrackControl(`spatial_dropdown_${e.target.value}`);
            }}
          >
            {payload.coreAreas.map(area => (
              <option key={area} value={area}>
                {area}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={styles.toggleButton}
            onClick={() => {
              onReset();
              onTrackControl('spatial_reset');
            }}
          >
            重置默认
          </button>
        </div>
      </div>

      <div className={styles.twoColSpatial}>
        {/* Left: Refined Beijing Directional Spatial Cartogram */}
        <div className={styles.panel}>
          <div className={styles.chartLegend}>
            <strong>北京 8 大核心甲级子市场方位热力图</strong>
          </div>

          <div className={styles.cartogramStage}>
            <div className={styles.compassHint}>
              <span>西北 · 科技产业带</span>
              <span>正北 · 奥运商圈</span>
              <span>东北 · 望京产业带</span>
            </div>

            <div className={styles.cartogramGrid} role="group" aria-label="北京8大子市场空间矩阵">
              {CARTOGRAM_SLOTS.map(slot => {
                const row = rowByArea.get(slot.area);
                const val = row ? getMetricValue(row, activeMetric) : null;
                const isSelected = selectedArea === slot.area;
                const delta =
                  row && activeMetric === 'vacancy'
                    ? `环比 ${formatVacancyChange(row.vacancyQoqReported)}`
                    : row && activeMetric === 'rent'
                      ? `环比 ${row.rentQoqReported}`
                      : slot.compass;

                return (
                  <button
                    key={slot.area}
                    type="button"
                    aria-pressed={isSelected}
                    className={`${styles.cartogramTile} ${isSelected ? styles.cartogramTileSelected : ''}`}
                    style={{
                      gridColumn: slot.col,
                      gridRow: slot.row,
                      background: isSelected ? '#0b4b85' : getTileSurface(val, activeMetric),
                    }}
                    onClick={() => {
                      onSelectArea(slot.area);
                      onTrackControl(`map_select_${slot.area}`);
                    }}
                  >
                    <span className={styles.cartogramAreaName}>{slot.area}</span>
                    <div>
                      <div className={styles.cartogramValue}>
                        {row ? formatMetricValue(row, activeMetric) : '—'}
                      </div>
                      <div className={styles.cartogramDelta}>{delta}</div>
                    </div>
                  </button>
                );
              })}

              <div className={styles.cartogramBenchmark}>
                <span>全市甲级</span>
                <strong>{cityRow ? formatMetricValue(cityRow, activeMetric) : '—'}</strong>
              </div>
            </div>

            <div className={styles.compassHint}>
              <span>西南 · 丽泽金融商务区</span>
              <span>东三环 · CBD 核心区</span>
            </div>
          </div>

          <div className={styles.legendItems} style={{ fontSize: 13.5, color: 'var(--rs-ink-muted)' }}>
            {legendItems.map(item => (
              <span key={item.label} className={styles.legendItem}>
                <span className={styles.legendSwatch} style={{ background: item.color }} />
                {item.label}
              </span>
            ))}
            <span className={styles.legendItem}>
              <span className={styles.legendSwatch} style={{ background: '#0b4b85' }} />
              当前选中
            </span>
          </div>
        </div>

        {/* Right: Synchronized Ranking Bars + Selected Submarket Summary */}
        <div className={styles.panel}>
          <div className={styles.chartLegend}>
            <strong>
              8 大子市场按
              {activeMetric === 'vacancy' ? '空置率' : activeMetric === 'rent' ? '净有效租金' : '存量规模'}排序
            </strong>
            {cityRow && activeMetric !== 'stock' && (
              <span>
                全市均值 {formatMetricValue(cityRow, activeMetric)}
              </span>
            )}
          </div>

          <div className={styles.rankList}>
            {rankedRows.map(row => {
              const val = getMetricValue(row, activeMetric) ?? 0;
              const pct = Math.min(100, (val / maxRankValue) * 100);
              const isSelected = row.area === selectedArea;
              const isHighVacancy = activeMetric === 'vacancy' && (row.vacancy ?? 0) >= 20;
              const qoqText =
                activeMetric === 'vacancy'
                  ? formatVacancyChange(row.vacancyQoqReported)
                  : activeMetric === 'rent'
                    ? row.rentQoqReported
                    : '';

              return (
                <button
                  key={row.area}
                  type="button"
                  className={`${styles.rankRow} ${isSelected ? styles.rankRowActive : ''}`}
                  onClick={() => {
                    onSelectArea(row.area);
                    onTrackControl(`rank_select_${row.area}`);
                  }}
                >
                  <span className={styles.rankArea}>{row.area}</span>
                  <div className={styles.rankTrack}>
                    <div
                      className={`${styles.rankFill} ${
                        isSelected ? styles.rankFillSelected : isHighVacancy ? styles.rankFillHigh : ''
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                    {cityAvgPercent !== null && (
                      <div className={styles.rankCityAvgLine} style={{ left: `${cityAvgPercent}%` }} />
                    )}
                  </div>
                  <span className={styles.rankVal}>{formatMetricValue(row, activeMetric)}</span>
                  <span className={styles.rankChange}>{qoqText}</span>
                </button>
              );
            })}
          </div>

          {selectedRow && (
            <div className={styles.focusSummaryCard}>
              <div className={styles.focusSummaryHeader}>
                <span className={styles.focusSummaryTitle}>{selectedRow.area}</span>
                <span className={styles.sectionLead}>存量 {selectedRow.stockDisplay} 万㎡</span>
              </div>
              <div className={styles.sectionLead}>
                租金 {selectedRow.rentDisplay} 元/㎡/月（环比 {selectedRow.rentQoqReported} / 同比 {selectedRow.rentYoyReported}）
              </div>
              <div className={styles.sectionLead}>
                空置率 {selectedRow.vacancyDisplay}（环比 {formatVacancyChange(selectedRow.vacancyQoqReported)} / 同比 {formatVacancyChange(selectedRow.vacancyYoyReported)}）
              </div>
              {reference && <figure className="mt-2">
                <MediaLibraryImage src={reference.src} fallbackSrc={reference.fallbackSrc ?? reference.src}
                  alt="" width={640} height={360} loading="lazy" className="aspect-video w-full rounded-md object-cover" />
                <figcaption className="mt-1 text-xs text-[var(--cd-color-text-secondary)]">商圈环境参考</figcaption>
              </figure>}
              {comparePrevious && (selectedRow.priorRent !== null || selectedRow.priorVacancy !== null) && (
                <div className={styles.kpiPrior}>
                  {payload.previousShortTitle}：租金 {selectedRow.priorRent ?? '—'} 元 · 空置率{' '}
                  {selectedRow.priorVacancy !== null ? `${selectedRow.priorVacancy}%` : '—'}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Expandable Full Metrics & Stock Appendix */}
      <div className={styles.appendixBar}>
        <div>
          <strong>市场指标与存量构成</strong>
        </div>
        <button
          type="button"
          aria-expanded={appendixOpen}
          className={`${styles.toggleButton} ${appendixOpen ? styles.toggleButtonActive : ''}`}
          onClick={() => {
            setAppendixOpen(v => !v);
            onTrackControl(appendixOpen ? 'collapse_full_tables' : 'expand_full_tables');
          }}
        >
          {appendixOpen ? '收起全量数据' : '展开全量数据（甲级 / 乙级 / 存量构成）'}
        </button>
      </div>

      {appendixOpen && (
        <div className={styles.panel}>
          <div className={styles.toolbar} role="tablist" aria-label="底表切换">
            <div className={styles.segmented}>
              <button
                type="button"
                role="tab"
                aria-selected={appendixTab === 'gradeA'}
                className={`${styles.segmentBtn} ${appendixTab === 'gradeA' ? styles.segmentBtnActive : ''}`}
                onClick={() => setAppendixTab('gradeA')}
              >
                甲级市场（{payload.metrics.length} 行）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={appendixTab === 'gradeB'}
                className={`${styles.segmentBtn} ${appendixTab === 'gradeB' ? styles.segmentBtnActive : ''}`}
                onClick={() => setAppendixTab('gradeB')}
              >
                乙级市场（{payload.gradeB.rows.length} 行）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={appendixTab === 'stock'}
                className={`${styles.segmentBtn} ${appendixTab === 'stock' ? styles.segmentBtnActive : ''}`}
                onClick={() => setAppendixTab('stock')}
              >
                全市存量结构
              </button>
            </div>
          </div>

          {appendixTab === 'gradeA' && (
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th>子市场</th>
                    <th>
                      <button type="button" className={styles.sortBtn} onClick={() => toggleSort('stock')}>
                        存量（万㎡）{sortKey === 'stock' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
                      </button>
                    </th>
                    <th>
                      <button type="button" className={styles.sortBtn} onClick={() => toggleSort('rent')}>
                        净有效租金{sortKey === 'rent' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
                      </button>
                    </th>
                    <th>租金环比</th>
                    <th>租金同比</th>
                    <th>
                      <button type="button" className={styles.sortBtn} onClick={() => toggleSort('vacancy')}>
                        空置率{sortKey === 'vacancy' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
                      </button>
                    </th>
                    <th>空置率环比（百分点）</th>
                    <th>空置率同比（百分点）</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedGradeARows.map(row => (
                    <tr
                      key={row.area}
                      className={
                        row.isCitywide
                          ? styles.rowCitywide
                          : row.area === selectedArea
                            ? styles.rowHighlight
                            : undefined
                      }
                      onClick={() => {
                        if (row.isCoreSubmarket) onSelectArea(row.area);
                      }}
                      style={{ cursor: row.isCoreSubmarket ? 'pointer' : 'default' }}
                    >
                      <td>{row.area}</td>
                      <td>{row.stockDisplay}</td>
                      <td>{row.rentDisplay}</td>
                      <td>{row.rentQoqReported}</td>
                      <td>{row.rentYoyReported}</td>
                      <td>{row.vacancyDisplay}</td>
                      <td>{formatVacancyChange(row.vacancyQoqReported)}</td>
                      <td>{formatVacancyChange(row.vacancyYoyReported, 'number')}</td>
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
                    {payload.gradeB.headers.map((h, i) => (
                      <th key={i}>{i === 6 || i === 7 ? `空置率${h}（百分点）` : h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {payload.gradeB.rows.map((cells, idx) => (
                    <tr key={`gb-${idx}`} className={cells[0] === '全市' ? styles.rowCitywide : undefined}>
                      {cells.map((cell, cIdx) => (
                        <td key={cIdx}>{cIdx === 6 || cIdx === 7 ? formatVacancyChange(cell, 'number') : cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {appendixTab === 'stock' && (
            <div className={styles.macroGrid}>
              <div className={styles.macroCard}>
                <span className={styles.kpiLabel}>写字楼总存量</span>
                <strong>{payload.stock.total ?? '—'} 万㎡</strong>
              </div>
              <div className={styles.macroCard}>
                <span className={styles.kpiLabel}>甲级写字楼（含超甲级 {payload.stock.premium ?? '—'} 万㎡）</span>
                <strong>{payload.stock.gradeA ?? '—'} 万㎡</strong>
              </div>
              <div className={styles.macroCard}>
                <span className={styles.kpiLabel}>普通甲级 / 乙级写字楼</span>
                <strong>
                  {payload.stock.regular ?? '—'} 万㎡ / {payload.stock.gradeB ?? '—'} 万㎡
                </strong>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
