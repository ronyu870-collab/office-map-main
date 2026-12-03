'use client';

import { formatResearchGrade } from '@/src/lib/research-studio/researchGrade';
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
  const isUnsoldPlot = (item: FocusProjectItem) => /未出售|待出让/.test(item.name);
  const activeNamedItems = activeZoneData.items.filter(item => !isUnsoldPlot(item));
  const unsoldPlots = activeZoneData.items.filter(isUnsoldPlot);
  const linkedItems = activeNamedItems.filter(item => item.linkedBuilding !== null);
  const unlinkedItems = activeNamedItems.filter(item => item.linkedBuilding === null);

  const renderLinkedProject = (item: FocusProjectItem) => {
    const linked = item.linkedBuilding;
    if (!linked) return null;
    const isExpanded = linked.dossierAvailable === true && expandedProjectId === item.id;
    const attributes = [
      linked.buildingName !== item.name && linked.buildingName,
      formatResearchGrade(linked.grade),
      item.deliveryYear,
      linked.photos.length > 0 && `${linked.photos.length} 张照片`,
      linked.materials.length > 0 && `${linked.materials.length} 份资料`,
    ].filter(Boolean);

    return (
      <li key={item.id} className={styles.projectCard}>
        <div className={styles.projectTop}>
          <div>
            <strong>{item.name}</strong>
            {!!attributes.length && <p className={styles.projectAttributes}>{attributes.join(' · ')}</p>}
          </div>
          {item.code && <span className={styles.projectCode}>{item.code}</span>}
          {!linked.dossierAvailable && linked.mapHref && (
            <Link href={linked.mapHref} className={styles.projectAction}>在地图查看</Link>
          )}
          {linked.dossierAvailable === true && (
            <button
              type="button"
              className={styles.projectAction}
              aria-expanded={isExpanded}
              onClick={() => {
                setExpandedProjectId(prev => (prev === item.id ? null : item.id));
                onTrackControl(`project_dossier_${item.zone}`);
              }}
            >
              {isExpanded ? '收起档案' : '查看楼宇档案'}
            </button>
          )}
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
              <Link href={`/research/buildings/${linked.buildingId}`} className={styles.subtleLink} style={{ padding: 0, color: 'var(--rs-brand)', fontWeight: 600 }}>
                打开资产研究档案 →
              </Link>
              {linked.mapHref && (
                <Link href={linked.mapHref} className={styles.subtleLink} style={{ padding: 0 }}>
                  地图定位
                </Link>
              )}
              {linked.photos.map(photo => (
                <a
                  key={photo.id}
                  href={photo.accessUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.subtleLink}
                  style={{ padding: 0 }}
                >
                  查看照片：{photo.caption}
                </a>
              ))}
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <section id="scene-outlook" className={`${styles.section} ${styles.sectionDivider}`}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeadingGroup}>
          <h2 className={styles.sectionTitle}>科技与金融领衔需求，未来三年新增供应集中于通州与丽泽。</h2>
          <p className={styles.sectionLead}>拆解前三季度成交行业占比、2026–2028 年新增供应预测与三大重点片区项目进展</p>
        </div>
      </div>

      {/* Top Row: Industry Demand + Future Supply */}
      <div className={styles.twoColBalanced}>
        <div className={styles.panel} data-report-chart="industry">
          <div className={styles.sectionHeadingGroup}>
            <strong>需求结构 · 前三行业合计占 {topThreeTotal}%</strong>
            <span className={styles.sectionLead}>
              {payload.industry.period} · {payload.industry.basis}
            </span>
          </div>

          <div className={styles.industryList}>
            {payload.industry.items.map((item, idx) => (
              <div key={item.name} className={styles.industryRow}>
                <span style={{ fontWeight: idx < 3 ? 600 : 400 }}>{item.name}</span>
                <div className={styles.industryTrack}>
                  <div
                    className={`${styles.industryFill} ${idx < 3 ? styles.industryFillTop : ''}`}
                    style={{ width: `${(item.value / maxIndustryVal) * 100}%` }}
                  />
                </div>
                <span style={{ textAlign: 'right', fontWeight: idx < 3 ? 600 : 400 }}>{item.value}%</span>
              </div>
            ))}
          </div>

          {payload.industry.scopeNote && <span className={styles.sectionLead}>{payload.industry.scopeNote}</span>}
        </div>

        <div className={styles.panel} data-report-chart="forecast">
          <div className={styles.sectionHeader} style={{ alignItems: 'center' }}>
            <div className={styles.sectionHeadingGroup}>
              <strong>未来新增供应预测（万平方米）</strong>
              <span className={styles.sectionLead}>2026F – 2028F 分年度体量与片区分布</span>
            </div>
            <div className={styles.segmented} role="group" aria-label="未来供应口径切换">
              <button
                type="button"
                aria-pressed={forecastScope === 'a'}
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
                aria-pressed={forecastScope === 'ab'}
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

          <div className={styles.forecastGrid}>
            <svg viewBox="0 0 260 226" className={styles.chartSvg} role="img" aria-label="未来三年新增供应年度柱状图">
              {[0, Math.round(maxForecastVal / 2), maxForecastVal].map(tick => {
                const y = 186 - (tick / (maxForecastVal * 1.18)) * 150;
                return (
                  <g key={tick}>
                    <line x1="34" y1={y} x2="246" y2={y} stroke="#ece8df" />
                    <text x="28" y={y + 4} textAnchor="end" fontSize="11" fill="#55616d">
                      {tick}
                    </text>
                  </g>
                );
              })}
              {payload.forecast.years.map((year, idx) => {
                const val = forecastSeries[idx] ?? 0;
                const h = (val / (maxForecastVal * 1.18)) * 150;
                const x = 52 + idx * 66;
                const y = 186 - h;
                return (
                  <g key={year}>
                    <rect x={x} y={y} width="38" height={Math.max(4, h)} rx="6" fill="#0b4b85" />
                    <text x={x + 19} y={y - 8} textAnchor="middle" fontSize="12.5" fontWeight="600" fill="#18222c">
                      {val}万
                    </text>
                    <text x={x + 19} y="208" textAnchor="middle" fontSize="12" fill="#55616d">
                      {year}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className={styles.shareList}>
              <span className={styles.sectionLead}>片区供应占比（轻点高亮）</span>
              {forecastShares.map(share => {
                const active = selectedShareArea === share.area;
                return (
                  <button
                    key={share.area}
                    type="button"
                    className={`${styles.shareRow} ${active ? styles.shareRowActive : ''}`}
                    onClick={() => setSelectedShareArea(prev => (prev === share.area ? null : share.area))}
                  >
                    <span>{share.area}</span>
                    <div className={styles.industryTrack}>
                      <div
                        className={`${styles.industryFill} ${active || share.pct >= 20 ? styles.industryFillTop : ''}`}
                        style={{ width: `${(share.pct / maxShareVal) * 100}%` }}
                      />
                    </div>
                    <span style={{ textAlign: 'right', fontWeight: active ? 600 : 400 }}>{share.pct}%</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Focus Zone Projects + Real Building Links */}
      <div className={styles.panel} data-report-chart="projects">
        <div className={styles.sectionHeader} style={{ alignItems: 'center' }}>
          <div className={styles.sectionHeadingGroup}>
            <strong>重点片区项目名录 · {activeNamedItems.length} 个项目</strong>
            <span className={styles.sectionLead}>
              {payload.assetLinkStatus === 'unavailable'
                ? '楼宇档案暂未载入，以下为季报披露的项目。'
                : linkedItems.length > 0
                  ? `${linkedItems.length} 个项目已对应到楼宇目录。`
                  : '本片区暂无可打开的楼宇档案。'}
            </span>
          </div>

          <div className={styles.segmented} role="tablist" aria-label="重点片区切换">
            {([
              ['cbd', `CBD 核心区 (${payload.projects.cbd.items.filter(i => !isUnsoldPlot(i)).length})`],
              ['lize', `丽泽 (${payload.projects.lize.items.length})`],
              ['canal', `运河商务区 (${payload.projects.canal.items.length})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={activeZone === key}
                className={`${styles.segmentBtn} ${activeZone === key ? styles.segmentBtnActive : ''}`}
                onClick={() => {
                  setActiveZone(key);
                  setExpandedProjectId(null);
                  onTrackControl(`focus_zone_${key}`);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {activeZone === 'canal' && payload.projects.canal.stock !== null && (
          <div className={styles.chartReadout}>
            <span>
              <strong>运河商务区（截至 {payload.projects.canal.observationPeriod || '2026Q2末'}）</strong>：在管体量{' '}
              {payload.projects.canal.stock} 万㎡ · 平均租金 {payload.projects.canal.rentDaily} 元/㎡/天 · 空置率{' '}
              {payload.projects.canal.vacancy}%
            </span>
          </div>
        )}

        {linkedItems.length > 0 && (
          <ul className={styles.projectList}>{linkedItems.map(renderLinkedProject)}</ul>
        )}

        {unlinkedItems.length > 0 && (
          <details key={activeZone} className={styles.trackingList} open={linkedItems.length === 0}>
            <summary>
              {linkedItems.length > 0 ? '其他跟踪项目' : '季报项目名单'}（{unlinkedItems.length}）
            </summary>
            <ul>
              {unlinkedItems.map(item => (
                <li key={item.id}>
                  <span>{item.name}</span>
                  <span>{[item.code, item.deliveryYear].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {unsoldPlots.length > 0 && (
          <div className={styles.unsoldNote}>
            另有 {unsoldPlots.length} 宗待出让地块未列入在建项目：{unsoldPlots.map(p => p.code || p.name).join('、')}
          </div>
        )}
      </div>

      {/* Closing Takeaways */}
      <div className={styles.conclusionGrid}>
        {payload.conclusions.threePoints.map(point => (
          <div key={point.label} className={styles.conclusionCard}>
            <strong>{point.label}</strong>
            <span>{point.text}</span>
          </div>
        ))}
      </div>

      {/* Collapsible Macro & Provenance Appendix */}
      <div id="scene-appendix" className={styles.appendixBar}>
        <div>
          <strong>宏观背景与指标口径附录</strong>
          <span className={styles.sectionLead} style={{ marginLeft: 12 }}>
            宏观经济 {payload.macro.items.length} 项 · 统计范围与数据声明
          </span>
        </div>
        <button
          type="button"
          aria-expanded={appendixOpen}
          className={`${styles.toggleButton} ${appendixOpen ? styles.toggleButtonActive : ''}`}
          onClick={() => {
            setAppendixOpen(v => !v);
            onTrackControl(appendixOpen ? 'collapse_macro_appendix' : 'expand_macro_appendix');
          }}
        >
          {appendixOpen ? '收起宏观背景与口径附录' : '展开宏观背景与口径附录'}
        </button>
      </div>

      {appendixOpen && (
        <div className={styles.panel} data-report-appendix>
          <strong>宏观经济背景（{payload.macro.period}）</strong>
          <div className={styles.macroGrid}>
            {payload.macro.items.map(item => (
              <div key={item.indicator} className={styles.macroCard}>
                <span className={styles.kpiLabel}>{item.indicator}</span>
                <strong>{item.value}</strong>
                <span className={styles.sectionLead}>
                  {item.change} · {item.period}
                </span>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, color: 'var(--rs-ink-muted)' }}>
            <strong>指标口径与来源说明</strong>
            {Object.entries(payload.unitNotes).map(([k, v]) => (
              <div key={k}>• {v}</div>
            ))}
            {payload.limitations.map((lim, i) => (
              <div key={i}>• {lim}</div>
            ))}
            <div>
              • 证据摘要：{payload.evidence.packageId.slice(0, 18)}…（正式披露 {payload.evidence.reportedCount} 项）
            </div>
          </div>
        </div>
      )}

      <footer className={styles.footer}>
        <div>
          <strong>{payload.shortTitle} 北京写字楼市场季度研究</strong> · 高力国际北京研究部
        </div>
        {payload.disclaimer && <div>{payload.disclaimer}</div>}
      </footer>
    </section>
  );
}
