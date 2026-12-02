'use client';


import Link from 'next/link';
import type { FocusProjectItem, QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import { useReadingParam } from '../../useReadingParam';
import styles from '../flagship.module.css';

type DemandSupplyProjectsSectionProps = {
  payload: QuarterlyFlagshipPayload;
  onTrackControl: (control: string) => void;
};

type ForecastScope = 'a' | 'ab';
type FocusZone = 'cbd' | 'lize' | 'canal';

export function DemandSupplyProjectsSection({
  payload,
  onTrackControl,
}: DemandSupplyProjectsSectionProps) {
  const [forecastScope, setForecastScope] = useReadingParam<ForecastScope>('scope','a',['a','ab']);
  const [activeZone, setActiveZone] = useReadingParam<FocusZone>('zone','cbd',['cbd','lize','canal']);
  const [selectedShareArea, setSelectedShareArea] = useReadingParam<string | null>('share', null);
  const [expandedProjectId, setExpandedProjectId] = useReadingParam<string | null>('project', null);
  const [appendixOpen, setAppendixOpen] = useReadingParam<boolean>('appendix', false);

  const topThreeTotal = payload.industry.items.slice(0, 3).reduce((sum, item) => sum + item.value, 0);
  const maxIndustryVal = Math.max(...payload.industry.items.map(i => i.value), 1);

  const forecastSeries = forecastScope === 'a' ? payload.forecast.seriesA : payload.forecast.seriesAB;
  const forecastShares = forecastScope === 'a' ? payload.forecast.sharesA : payload.forecast.sharesAB;
  const maxForecastVal = Math.max(...forecastSeries, 1);
  const maxShareVal = Math.max(...forecastShares.map(s => s.pct), 1);

  const activeZoneData = payload.projects[activeZone];
  const matchedCount = activeZoneData.items.filter(item => item.linkedBuilding !== null).length;
  const orderedZoneItems = [
    ...activeZoneData.items.filter(item => item.linkedBuilding !== null),
    ...activeZoneData.items.filter(item => item.linkedBuilding === null),
  ];

  const renderProjectCard = (item: FocusProjectItem) => {
    const linked = item.linkedBuilding;
    const isExpanded = expandedProjectId === item.id;

    return (
      <div
        key={item.id}
        className={`${styles.projectCard} ${linked ? styles.projectCardLinked : ''}`}
      >
        <div className={styles.projectTop}>
          <span className={styles.projectName}>
            {item.code ? `${item.code} · ` : ''}
            {item.name}
          </span>
          <span className={styles.projectTag}>
            {item.deliveryYear ? `预计/入市 ${item.deliveryYear}` : '原件项目'}
          </span>
        </div>

        {linked ? (
          <>
            <div className={styles.projectTop}>
              <span className={styles.projectLinkedBadge}>
                已关联系统楼宇 · {linked.grade || '甲级'}
                {linked.photos.length > 0 ? ` · ${linked.photos.length} 张授权图` : ''}
                {linked.materials.length > 0 ? ` · ${linked.materials.length} 份资料` : ''}
              </span>
              <button
                type="button"
                className={styles.toggleButton}
                style={{ minHeight: 32, padding: '0 8px' }}
                aria-expanded={isExpanded}
                onClick={() => {
                  setExpandedProjectId(prev => (prev === item.id ? null : item.id));
                  onTrackControl(`project_dossier_${item.zone}`);
                }}
              >
                {isExpanded ? '收起档案' : '查看楼宇档案'}
              </button>
            </div>

            {isExpanded && (
              <div className={styles.assetDossier}>
                <div>
                  {linked.submarket ? `${linked.submarket} · ` : ''}
                  {linked.district || ''}
                  {linked.totalAreaSqm ? ` · 建筑面积 ${Math.round(linked.totalAreaSqm).toLocaleString('zh-CN')} ㎡` : ''}
                </div>
                {linked.address && <div>地址：{linked.address}</div>}
                {linked.materials.length > 0 && (
                  <div>
                    资料目录：{linked.materials.map(m => `${m.title}（${m.kind}）`).join('、')}
                  </div>
                )}
                <div className={styles.assetLinks}>
                  <Link href={`/research/buildings/${linked.buildingId}`} className={styles.subtleLink} style={{ padding: 0 }}>
                    打开资产研究档案 →
                  </Link>
                  <Link href={linked.mapHref} className={styles.subtleLink} style={{ padding: 0 }}>
                    在地图中定位
                  </Link>
                  {linked.photos.map(photo => (
                    <a
                      key={photo.id}
                      href={photo.accessUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={styles.subtleLink}
                      style={{ padding: 0 }}
                    >
                      查看授权照片：{photo.caption}
                    </a>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    );
  };

  return (
    <section id="scene-outlook" className={`${styles.section} ${styles.sectionDivider}`}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeadingGroup}>
          <span className={styles.sectionKicker}>05 · 需求结构、未来供应与重点项目联动</span>
          <h2 className={styles.sectionTitle}>科技与金融领衔需求，未来三年新增供应集中于通州与丽泽。</h2>
        </div>
      </div>

      {/* Top Row: Industry Demand + Future Supply */}
      <div className={styles.twoColBalanced}>
        {/* Demand Structure */}
        <div className={styles.panel} data-report-chart="industry">
          <div className={styles.sectionHeadingGroup}>
            <span className={styles.sectionKicker}>需求结构 · 前三行业合计占 {topThreeTotal}%</span>
            <span style={{ fontSize: 13, color: '#5a636b' }}>
              {payload.industry.period} · {payload.industry.basis}（{payload.industry.source}）
            </span>
          </div>

          <div className={styles.industryList}>
            {payload.industry.items.map((item, idx) => (
              <div key={item.name} className={styles.industryRow}>
                <span style={{ fontWeight: idx < 3 ? 600 : 400, color: idx < 3 ? '#1e252b' : '#5a636b' }}>
                  {item.name}
                </span>
                <div className={styles.industryBarTrack}>
                  <div
                    className={idx < 3 ? styles.industryBarTop : styles.industryBarRest}
                    style={{ width: `${(item.value / maxIndustryVal) * 100}%` }}
                  />
                </div>
                <span style={{ textAlign: 'right', fontWeight: idx < 3 ? 600 : 400 }}>{item.value}%</span>
              </div>
            ))}
          </div>

          <div className={styles.panelCaption}>
            <span>{payload.industry.scopeNote}</span>
          </div>
        </div>

        {/* Future Supply: Clean Total Bar Chart + Side-by-side Regional Share List */}
        <div className={styles.panel} data-report-chart="forecast">
          <div className={styles.sectionHeader}>
            <div className={styles.sectionHeadingGroup}>
              <span className={styles.sectionKicker}>未来新增供应预测（{payload.forecast.unit}）</span>
              <span style={{ fontSize: 13, color: '#5a636b' }}>来源：{payload.forecast.source}</span>
            </div>

            <div className={styles.segmented} role="group" aria-label="未来供应口径">
              <button
                type="button"
                className={`${styles.segmentBtn} ${forecastScope === 'a' ? styles.segmentBtnActive : ''}`}
                onClick={() => {
                  setForecastScope('a');
                  onTrackControl('forecast_scope_a');
                }}
              >
                甲级
              </button>
              <button
                type="button"
                className={`${styles.segmentBtn} ${forecastScope === 'ab' ? styles.segmentBtnActive : ''}`}
                onClick={() => {
                  setForecastScope('ab');
                  onTrackControl('forecast_scope_ab');
                }}
              >
                甲乙合计
              </button>
            </div>
          </div>

          <div className={styles.forecastSplit}>
            {/* Left: Annual Totals Bar Chart */}
            <svg
              viewBox="0 0 240 190"
              className={styles.chartSvg}
              role="img"
              aria-label="未来三年新增供应年度总量柱图"
            >
              {[0, Math.round(maxForecastVal / 2), maxForecastVal].map(t => {
                const y = 152 - (t / maxForecastVal) * 116;
                return (
                  <g key={t}>
                    <line x1="26" y1={y} x2="226" y2={y} stroke="#e7e4dc" strokeWidth="1" />
                    <text x="22" y={y + 4} textAnchor="end" fontSize="11" fill="#5a636b">
                      {t}
                    </text>
                  </g>
                );
              })}

              {payload.forecast.years.map((year, idx) => {
                const val = forecastSeries[idx] ?? 0;
                const barH = (val / maxForecastVal) * 116;
                const x = 44 + idx * 62;
                const y = 152 - barH;
                return (
                  <g key={year}>
                    <rect x={x} y={y} width="34" height={Math.max(2, barH)} fill="#0a4a84" />
                    <text x={x + 17} y={y - 7} textAnchor="middle" fontSize="12.5" fontWeight="600" fill="#1e252b">
                      {val}万
                    </text>
                    <text x={x + 17} y="172" textAnchor="middle" fontSize="12" fill="#5a636b">
                      {year}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Right: Regional Share Horizontal Bars (Mobile Tappable) */}
            <div className={styles.shareList}>
              <div style={{ fontSize: 13, color: '#5a636b', marginBottom: 2 }}>
                区域结构占比（示意，轻点可高亮查看）
              </div>
              {forecastShares.map((item, idx) => {
                const isActive = selectedShareArea === item.area;
                return (
                  <button
                    key={item.area}
                    type="button"
                    className={`${styles.shareRow} ${isActive ? styles.shareRowActive : ''}`}
                    onClick={() => setSelectedShareArea(prev => (prev === item.area ? null : item.area))}
                  >
                    <span>{item.area}</span>
                    <div className={styles.industryBarTrack}>
                      <div
                        className={idx < 3 || isActive ? styles.industryBarTop : styles.industryBarRest}
                        style={{ width: `${(item.pct / maxShareVal) * 100}%` }}
                      />
                    </div>
                    <span style={{ textAlign: 'right' }}>{item.pct}%</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.panelCaption}>
            <span>{payload.forecast.note}</span>
          </div>
        </div>
      </div>

      {/* Focus Zone Projects with Real Building Asset Links */}
      <div className={styles.panel} data-report-chart="projects">
        <div className={styles.sectionHeader}>
          <div className={styles.sectionHeadingGroup}>
            <span className={styles.sectionKicker}>
              重点片区项目清单 · 系统楼宇精确匹配 {matchedCount}/{activeZoneData.items.length}
            </span>
            <span style={{ fontSize: 13, color: '#5a636b' }}>
              {activeZoneData.source}
              {activeZoneData.note ? ` · ${activeZoneData.note}` : ''}
              {' · 已精确匹配系统楼宇的项目置顶并可展开真实档案，其余项目按报告原件字段呈现'}
            </span>
          </div>

          <div className={styles.segmented} role="tablist" aria-label="重点片区切换">
            <button
              type="button"
              role="tab"
              aria-selected={activeZone === 'cbd'}
              className={`${styles.segmentBtn} ${activeZone === 'cbd' ? styles.segmentBtnActive : ''}`}
              onClick={() => {
                setActiveZone('cbd');
                onTrackControl('projects_zone_cbd');
              }}
            >
              CBD 核心区（{payload.projects.cbd.items.length}）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeZone === 'lize'}
              className={`${styles.segmentBtn} ${activeZone === 'lize' ? styles.segmentBtnActive : ''}`}
              onClick={() => {
                setActiveZone('lize');
                onTrackControl('projects_zone_lize');
              }}
            >
              丽泽（{payload.projects.lize.items.length}）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeZone === 'canal'}
              className={`${styles.segmentBtn} ${activeZone === 'canal' ? styles.segmentBtnActive : ''}`}
              onClick={() => {
                setActiveZone('canal');
                onTrackControl('projects_zone_canal');
              }}
            >
              运河商务区（{payload.projects.canal.items.length}）
            </button>
          </div>
        </div>

        {activeZone === 'canal' && (
          <div className={styles.readoutStrip}>
            <strong>运河商务区概览（{payload.projects.canal.observationPeriod || '原件口径'}）</strong>
            <span>已交付可租存量：{payload.projects.canal.stock ?? '—'} 万㎡</span>
            <span>平均成交日租：{payload.projects.canal.rentDaily ?? '—'} 元/㎡/天</span>
            <span>空置率：{payload.projects.canal.vacancy != null ? `${payload.projects.canal.vacancy}%` : '—'}</span>
          </div>
        )}

        <div className={styles.projectGrid}>
          {orderedZoneItems.map(renderProjectCard)}
        </div>
      </div>

      {/* Three-Point Research Conclusion */}
      <div className={styles.conclusionGrid}>
        {payload.conclusions.threePoints.map(point => (
          <div key={point.label} className={styles.conclusionCell}>
            <span className={styles.conclusionLabel}>{point.label}</span>
            <span>{point.text}</span>
          </div>
        ))}
      </div>

      {/* Collapsible Footer Appendix: Macro + Definitions + Provenance */}
      <div id="scene-appendix" className={styles.appendixBar}>
        <div>
          <strong>宏观背景与指标口径附录</strong>
          <span className={styles.sectionKicker} style={{ marginLeft: 10 }}>
            宏观经济 {payload.macro.items.length} 项 · 指标定义 · 数据边界与免责声明
          </span>
        </div>
        <button
          type="button"
          className={`${styles.toggleButton} ${appendixOpen ? styles.toggleButtonActive : ''}`}
          aria-expanded={appendixOpen}
          onClick={() => {
            setAppendixOpen(open => !open);
            onTrackControl('toggle_macro_appendix');
          }}
        >
          {appendixOpen ? '收起宏观与口径附录' : '展开宏观背景与口径附录'}
        </button>
      </div>

      {appendixOpen && (
        <div className={styles.panel}>
          <div>
            <div className={styles.panelCaption} style={{ marginBottom: 10 }}>
              <strong>北京宏观经济背景（{payload.macro.period}）</strong>
              <span>来源：{payload.macro.source}</span>
            </div>
            <div className={styles.macroGrid}>
              {payload.macro.items.map(item => (
                <div key={item.indicator} className={styles.macroItem}>
                  <span style={{ fontSize: 13, color: '#5a636b' }}>{item.indicator}</span>
                  <strong>{item.value}</strong>
                  <span style={{ fontSize: 13, color: '#0a4a84' }}>
                    {item.change} · {item.period}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div style={{ borderTop: '1px solid #dcd8ce', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: '#5a636b' }}>
            <strong style={{ color: '#1e252b' }}>指标定义与口径边界</strong>
            {Object.entries(payload.unitNotes).map(([key, note]) => (
              <div key={key}>
                <strong>{key === 'rent' ? '净有效租金' : key === 'vacancy' ? '空置率' : '空置率变化'}：</strong>
                {note}
              </div>
            ))}
            {payload.limitations.map((item, idx) => (
              <div key={idx}>• {item}</div>
            ))}
            <div>• 本期 LEED 认证专题：{payload.availability.leed ? '已提供' : '本期原件未提供，如实留空'}。</div>
            <div>
              • 证据包校验：V2 共享证据底座已签发（{payload.evidence.packageId.slice(0, 18)}… · 含正式披露 {payload.evidence.reportedCount} 组、预测总量 {payload.evidence.forecastTotalCount} 组、交互示意 {payload.evidence.illustrativeCount} 组）。
            </div>
          </div>
        </div>
      )}

      {/* Calm left-aligned footer */}
      <footer className={styles.footer}>
        <div>
          <strong>{payload.sourceLabel}</strong> · {payload.scope} · 仅限高力国际内部管理员审阅
        </div>
        {payload.disclaimer && <div>{payload.disclaimer}</div>}
      </footer>
    </section>
  );
}
