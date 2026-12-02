'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch/PitchHandoffLink';
import {
  ReportProvenanceAppendix,
  ReportTocDrawer,
  ReportTopBar,
} from '@/src/components/research-studio/ReportChrome';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import {
  trackReportDisplayed,
  trackReportInteraction,
  type ReportDocumentDescriptor,
} from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import type { AiWebReportPayload } from '@/src/lib/research-studio/aiReportTypes';
import styles from './aiReport.module.css';

const AI_REPORT_SCENES = [
  { id: 'ai-summary', shortLabel: '01 核心结论', fullLabel: '01 研究问题与核心结论' },
  { id: 'ai-visual', shortLabel: '02 数据视图', fullLabel: '02 动态交互图表与明细表' },
  { id: 'ai-entities', shortLabel: '03 研判与资产', fullLabel: '03 证据研判与关联楼宇档案' },
  { id: 'ai-actions', shortLabel: '04 移交与溯源', fullLabel: '04 Pitch 移交、导出与证据台账' },
] as const;

export function AiWebReportPage({ reportId }: { reportId: string }) {
  const { session, status } = useAppSession();
  const pitchEnabled = usePitchHandoffEnabled();

  const allowed =
    status === 'authenticated'
    && Boolean(session?.session.access_token)
    && !session?.user.app_metadata?.must_change_password;
  const token = allowed ? session?.session.access_token : undefined;

  const [payload, setPayload] = useState<AiWebReportPayload | null>(null);
  const [error, setError] = useState('');
  const [viewMode, setViewMode] = useState<'both' | 'table'>('both');
  const [activeScene, setActiveScene] = useState<string>('ai-summary');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [appendixOpen, setAppendixOpen] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const sceneIds = useMemo(() => AI_REPORT_SCENES.map(s => s.id), []);
  useActiveReportScene(sceneIds, setActiveScene, Boolean(payload));

  const descriptor: ReportDocumentDescriptor = useMemo(
    () => ({
      id: reportId,
      edition: payload?.dataVersion || 'live',
      kind: 'ai-research',
      moduleName: 'intelligence',
      readingEntry: 'ai_query',
      title: 'AI 动态网页研究报告',
      shortTitle: payload?.compositionLabel || 'AI 研究报告',
      accessScope: 'authenticated',
      scenes: AI_REPORT_SCENES,
      provenance: {
        status: 'reported',
        scopeStatement: '基于系统在管数据库与业务工具的实时证据生成',
        sourceLabel: 'V2 business-core 证据包',
        limitations: payload?.limitations ?? [],
      },
      evidenceDigest: payload?.evidence.digest,
    }),
    [reportId, payload],
  );

  const loggedRef = useRef(false);
  useEffect(() => {
    if (!allowed || !token) return;
    const controller = new AbortController();
    let stopped = false;

    async function load() {
      try {
        const res = await fetch(`/api/research/ai/${encodeURIComponent(reportId)}`, {
          headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(
            res.status === 404
              ? '未找到该 AI 研究报告或无权访问。'
              : res.status === 403
                ? '当前账号无权查看 AI 研究报告。'
                : 'AI 研究报告暂时无法生成，请重试。',
          );
        }
        const data = (await res.json()) as { payload?: AiWebReportPayload };
        if (stopped || !data.payload) return;
        setPayload(data.payload);
        setError('');
        if (!loggedRef.current) {
          loggedRef.current = true;
          trackReportDisplayed(
            {
              ...descriptor,
              edition: data.payload.dataVersion,
              shortTitle: data.payload.compositionLabel,
              evidenceDigest: data.payload.evidence.digest,
            },
            true,
            'v2_ai_web',
          );
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : '加载失败，请重试。');
      }
    }

    void load();
    return () => {
      stopped = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, token, reportId]);

  const jumpToScene = (id: string) => {
    setActiveScene(id);
    setDrawerOpen(false);
    trackReportInteraction(descriptor, allowed && Boolean(payload), id, 'anchor_jump', 'v2_ai_web');
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (!allowed) {
    return (
      <main className={styles.statusPage}>
        <h1>AI 动态网页研究报告</h1>
        <p>{status === 'loading' ? '正在确认登录状态…' : '请先登录平台账号查看 AI 研究报告。'}</p>
        <Link href={status === 'unauthenticated' ? '/login' : '/'} className={styles.statusLink}>
          {status === 'unauthenticated' ? '前往登录' : '返回首页'}
        </Link>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className={styles.statusPage}>
        <h1>AI 动态网页研究报告</h1>
        <p role="status">{error || '正在基于最新在管数据与 V2 证据包组装网页研究报告…'}</p>
        <Link href="/research" className={styles.statusLink}>
          返回报告中心
        </Link>
      </main>
    );
  }

  const maxPrimary = Math.max(1, ...payload.chart.items.map(i => i.primaryValue ?? 0));
  const maxSecondary = Math.max(1, ...payload.chart.items.map(i => i.secondaryValue ?? 0));

  const copyMarkdownBrief = async () => {
    const lines = [
      `# ${payload.headline}`,
      `> 研究问题：${payload.question}`,
      `> 动态构图：${payload.compositionLabel} · 证据包：${payload.evidence.packageId}`,
      '',
      payload.executiveSummary,
      '',
      '## 核心指标',
      ...payload.keyMetrics.map(m => `- **${m.label}**：${m.value}（${m.subtext}）`),
      '',
      '## 数据边界与局限',
      ...payload.limitations.map(l => `- ${l}`),
    ];
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lines.join('\n'));
      }
      setCopiedBrief(true);
      trackReportInteraction(descriptor, true, 'ai-actions', 'copy_markdown_brief', 'v2_ai_web');
      window.setTimeout(() => setCopiedBrief(false), 2400);
    } catch {
      setCopiedBrief(false);
    }
  };

  return (
    <div className={styles.page}>
      <ReportTopBar
        title={`AI 研报 · ${payload.compositionLabel}`}
        homeHref="/research"
        homeLabel="← 报告中心"
        scenes={AI_REPORT_SCENES}
        activeScene={activeScene}
        onJumpScene={jumpToScene}
        drawerOpen={drawerOpen}
        onOpenDrawer={() => setDrawerOpen(true)}
        actions={
          <>
            {pitchEnabled && payload.pitchTarget && (
              <span className={styles.desktopOnly}>
                <PitchHandoffLink
                  source={payload.pitchTarget}
                  className={styles.subtleLink}
                  label="加入 Pitch"
                />
              </span>
            )}
            <Link href="/intelligence" className={`${styles.subtleLink} ${styles.desktopOnly}`}>
              继续追问
            </Link>
          </>
        }
      />

      <ReportTocDrawer
        open={drawerOpen}
        title="AI 研究报告 · 目录"
        scenes={AI_REPORT_SCENES}
        extraItems={[{ id: 'scene-appendix', label: '附录：V2 证据包与原始来源台账' }]}
        onJumpScene={jumpToScene}
        onClose={() => setDrawerOpen(false)}
        footerLinks={
          <>
            <Link href="/research" className={styles.subtleLink} style={{ padding: 0 }}>
              返回报告中心
            </Link>
            <Link href="/intelligence" className={styles.subtleLink} style={{ padding: 0 }}>
              打开 AI 业务智能继续追问
            </Link>
            <Link href="/research/submarkets" className={styles.subtleLink} style={{ padding: 0 }}>
              查看北京 16 区市场图鉴
            </Link>
          </>
        }
      />

      <main className={styles.main}>
        {/* 01 Executive Conclusion & KPI Strip */}
        <section id="ai-summary" className={styles.section}>
          <div className={styles.badgeRow}>
            <span className={styles.compositionBadge}>动态构图：{payload.compositionLabel}</span>
            <span className={styles.verifiedBadge}>
              {payload.evidence.verified ? 'V2 证据包已核验' : '待核验'}
            </span>
            <span className={styles.kicker}>数据版本：{payload.dataVersion}</span>
          </div>

          <h1 className={styles.heroTitle}>{payload.headline}</h1>

          <div className={styles.questionQuote}>
            <strong>研究问题：</strong>
            {payload.question}
          </div>

          <p style={{ margin: 0, color: 'var(--rs-ink-muted)', maxWidth: '75ch' }}>
            {payload.executiveSummary}
          </p>

          <div className={styles.kpiStrip}>
            {payload.keyMetrics.map(metric => (
              <div key={metric.label} className={styles.kpiCell}>
                <span className={styles.kicker}>{metric.label}</span>
                <span
                  className={`${styles.kpiValue} ${
                    metric.tone === 'warm'
                      ? styles.kpiWarm
                      : metric.tone === 'sage'
                        ? styles.kpiSage
                        : metric.tone === 'brand'
                          ? styles.kpiBrand
                          : ''
                  }`}
                >
                  {metric.value}
                </span>
                <span className={styles.kicker}>{metric.subtext}</span>
              </div>
            ))}
          </div>

          {payload.limitations.length > 0 && (
            <div className={styles.limitationBox}>
              <strong>口径边界与样本提示：</strong>
              {payload.limitations.map((item, idx) => (
                <span key={idx}>• {item}</span>
              ))}
            </div>
          )}
        </section>

        {/* 02 Adaptive Data Visualization + Evidence Table */}
        <section id="ai-visual" className={`${styles.section} ${styles.sectionDivider}`}>
          <div className={styles.sectionHeader}>
            <div>
              <span className={styles.kicker}>02 · 按问题动态匹配的数据视图</span>
              <h2 className={styles.sectionTitle}>{payload.chart.title}</h2>
            </div>

            <div className={`${styles.segmented} ${styles.noPrint}`} role="group" aria-label="视图切换">
              <button
                type="button"
                className={`${styles.segmentBtn} ${viewMode === 'both' ? styles.segmentBtnActive : ''}`}
                onClick={() => setViewMode('both')}
              >
                图表 + 明细
              </button>
              <button
                type="button"
                className={`${styles.segmentBtn} ${viewMode === 'table' ? styles.segmentBtnActive : ''}`}
                onClick={() => setViewMode('table')}
              >
                仅看全量表
              </button>
            </div>
          </div>

          {viewMode === 'both' && payload.chart.items.length > 0 && (
            <div className={styles.panel}>
              {payload.chart.kind === 'supply_bars' ? (
                <svg
                  viewBox="0 0 720 230"
                  className={styles.chartSvg}
                  role="img"
                  aria-label={payload.chart.title}
                >
                  {[0, Math.round(maxPrimary / 2), Math.ceil(maxPrimary)].map(tick => {
                    const y = 185 - (tick / (maxPrimary * 1.15)) * 145;
                    return (
                      <g key={tick}>
                        <line x1="46" y1={y} x2="695" y2={y} stroke="#e7e4dc" />
                        <text x="40" y={y + 4} textAnchor="end" fontSize="11" fill="#5a636b">
                          {tick}
                        </text>
                      </g>
                    );
                  })}
                  {payload.chart.items.map((item, idx) => {
                    const step = 640 / Math.max(1, payload.chart.items.length);
                    const barW = Math.min(48, step * 0.56);
                    const x = 56 + idx * step + (step - barW) / 2;
                    const h = ((item.primaryValue ?? 0) / (maxPrimary * 1.15)) * 145;
                    const y = 185 - h;
                    return (
                      <g key={item.label}>
                        <rect x={x} y={y} width={barW} height={Math.max(2, h)} fill="#0a4a84" />
                        <text x={x + barW / 2} y={y - 7} textAnchor="middle" fontSize="12" fontWeight="600" fill="#1e252b">
                          {item.primaryValue ?? '—'}
                          {payload.chart.primaryUnit}
                        </text>
                        <text x={x + barW / 2} y="205" textAnchor="middle" fontSize="12" fill="#1e252b">
                          {item.label}
                        </text>
                        {item.badge && (
                          <text x={x + barW / 2} y="220" textAnchor="middle" fontSize="11" fill="#5a636b">
                            {item.badge}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              ) : (
                <div className={styles.barGroupList}>
                  {payload.chart.items.map(item => (
                    <div key={item.label} className={styles.barGroupItem}>
                      <div className={styles.barGroupTop}>
                        <span>
                          <strong>{item.label}</strong>
                          {item.badge && <span className={styles.kicker}> · {item.badge}</span>}
                        </span>
                        <span>
                          <strong style={{ color: 'var(--rs-brand)' }}>
                            {payload.chart.primaryLabel} {item.primaryValue ?? '—'} {payload.chart.primaryUnit}
                          </strong>
                          {payload.chart.secondaryLabel && item.secondaryValue !== undefined && (
                            <span style={{ marginLeft: 12, color: 'var(--rs-warm)' }}>
                              {payload.chart.secondaryLabel} {item.secondaryValue ?? '—'}
                              {payload.chart.secondaryUnit}
                            </span>
                          )}
                        </span>
                      </div>
                      <div className={styles.barDualTracks}>
                        <div className={styles.barTrack}>
                          <div
                            className={styles.barFillBrand}
                            style={{ width: `${Math.min(100, ((item.primaryValue ?? 0) / maxPrimary) * 100)}%` }}
                          />
                        </div>
                        {payload.chart.secondaryLabel && item.secondaryValue !== undefined && (
                          <div className={styles.barTrack}>
                            <div
                              className={styles.barFillWarm}
                              style={{ width: `${Math.min(100, ((item.secondaryValue ?? 0) / maxSecondary) * 100)}%` }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Full Evidence Data Table */}
          <div className={styles.tableWrap}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  {payload.table.columns.map(col => (
                    <th key={col.key}>{col.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {payload.table.rows.map(row => (
                  <tr key={row.id}>
                    {payload.table.columns.map((col, colIdx) => {
                      const val = row.cells[col.key];
                      const display = val !== null && val !== undefined && String(val).trim() !== '' ? String(val) : '—';
                      if (colIdx === 0 && row.buildingId) {
                        return (
                          <td key={col.key}>
                            <Link
                              href={`/research/buildings/${row.buildingId}`}
                              className={styles.subtleLink}
                              style={{ padding: 0, fontWeight: 600 }}
                            >
                              {display} →
                            </Link>
                          </td>
                        );
                      }
                      return <td key={col.key}>{colIdx === 0 ? <strong>{display}</strong> : display}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 03 Evidence-Backed Sections & Linked Building Dossiers */}
        <section id="ai-entities" className={`${styles.section} ${styles.sectionDivider}`}>
          <div>
            <span className={styles.kicker}>03 · 证据研判与关联实体</span>
            <h2 className={styles.sectionTitle}>研究分析与可下钻楼宇档案</h2>
          </div>

          <div className={styles.twoCol}>
            {payload.sections.map(sec => (
              <article key={sec.id} className={styles.insightCard}>
                <strong>{sec.title}</strong>
                <p style={{ margin: 0, color: 'var(--rs-ink-muted)', fontSize: 14 }}>{sec.body}</p>
                {sec.evidenceRefs.length > 0 && (
                  <div className={styles.evidenceChips}>
                    {sec.evidenceRefs.map(ref => (
                      <span key={ref} className={styles.evidenceChip}>
                        证据引用：{ref}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>

          {payload.citedBuildings.length > 0 && (
            <div className={styles.buildingGrid}>
              {payload.citedBuildings.map(b => (
                <div key={b.id} className={styles.buildingCard}>
                  <div className={styles.buildingCardTop}>
                    <strong>{b.name}</strong>
                    <span className={styles.kicker}>
                      {b.submarket} · {b.grade || '办公'}
                    </span>
                  </div>
                  <div className={styles.kicker}>
                    租金 {b.rent != null ? `${b.rent} 元` : '—'} · 空置率 {b.vacancyRate != null ? `${b.vacancyRate}%` : '—'} · 体量{' '}
                    {b.totalAreaSqm ? `${Math.round(b.totalAreaSqm).toLocaleString('zh-CN')} ㎡` : '—'}
                  </div>
                  <div className={styles.actionGroup}>
                    <Link
                      href={`/research/buildings/${b.id}`}
                      className={styles.subtleLink}
                      style={{ padding: 0 }}
                    >
                      打开资产研究档案 →
                    </Link>
                    <Link
                      href={`/map?building=${b.id}`}
                      className={styles.subtleLink}
                      style={{ padding: 0 }}
                    >
                      地图定位
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 04 Cross-Media Handoff & V2 Evidence Provenance */}
        <section id="ai-actions" className={`${styles.section} ${styles.sectionDivider}`}>
          <div className={`${styles.actionBar} ${styles.noPrint}`}>
            <div>
              <strong>将本研究成果移交下一步工作流</strong>
              <div className={styles.kicker}>严格传递真实楼宇/子市场或分析证据 ID，不混入未核验文本</div>
            </div>
            <div className={styles.actionGroup}>
              {pitchEnabled && payload.pitchTarget && (
                <PitchHandoffLink
                  source={payload.pitchTarget}
                  className={styles.primaryBtn}
                  label="移交至 Pitch Studio"
                />
              )}
              <button type="button" className={styles.secondaryBtn} onClick={copyMarkdownBrief}>
                {copiedBrief ? '已复制证据简报 ✓' : '复制 Markdown 简报'}
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  trackReportInteraction(descriptor, true, 'ai-actions', 'print_pdf', 'v2_ai_web');
                  window.print();
                }}
              >
                打印 / 导出 PDF
              </button>
            </div>
          </div>

          <ReportProvenanceAppendix
            title="V2 证据包与原始数据来源台账"
            subtitle={`${payload.evidence.packageId.slice(0, 18)}… · 共 ${payload.evidence.sources.length} 项数据来源`}
            open={appendixOpen}
            openLabel="展开证据来源与摘要校验"
            closeLabel="收起证据来源与摘要校验"
            onToggle={() => setAppendixOpen(v => !v)}
          >
            <div style={{ fontSize: 13, color: 'var(--rs-ink-muted)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div>
                <strong>证据包摘要：</strong>
                {payload.evidence.version} · {payload.evidence.verified ? 'SHA-256 验真通过' : '未验证'} ·{' '}
                {payload.evidence.digest.slice(0, 28)}…
              </div>
              {payload.evidence.sources.map(src => (
                <div key={src.id}>
                  • [{src.id}] <strong>{src.table}</strong> — {src.label}
                  {src.period ? `（期间：${src.period}）` : ''}
                </div>
              ))}
            </div>
          </ReportProvenanceAppendix>

          <footer className={styles.footer}>
            <strong>Colliers Research Studio · AI 动态网页研究报告</strong> · 生成时间 {payload.generatedAt.slice(0, 10)}
          </footer>
        </section>
      </main>
    </div>
  );
}
