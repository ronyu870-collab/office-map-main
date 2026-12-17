'use client';

import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { AiMarkdownContent } from '@/src/components/shared/AiMarkdownContent';
import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch-shared/PitchHandoffLink';
import { ReportTocDrawer, ReportTopBar } from '@/src/components/research-studio/ReportChrome';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { trackReportDisplayed, trackReportInteraction, type ReportDocumentDescriptor } from '@/src/lib/research-studio/contract';
import { useActiveReportScene } from '@/src/lib/research-studio/useActiveReportScene';
import type { AiWebReportPayload } from '@/src/lib/research-studio/aiReportTypes';
import { formatResearchGrade } from '@/src/lib/research-studio/researchGrade';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { truncateTitleSegment } from '@/src/lib/pageTitle';
import { AiReportRichVisuals } from './AiReportRichVisuals';
import { ResearchDataTable, ResearchFigure } from './ResearchFigure';
import styles from './aiReport.module.css';

const SCENES = [
  { id: 'ai-summary', shortLabel: '研究结论', fullLabel: '研究问题与结论' },
  { id: 'ai-visual', shortLabel: '数据明细', fullLabel: '图表与数据明细' },
  { id: 'ai-entities', shortLabel: '研究分析', fullLabel: '研究分析与相关楼宇' },
  { id: 'ai-actions', shortLabel: '来源与导出', fullLabel: '数据来源与导出' },
] as const;
const topicLabels = {
  submarket_comparison: '区域比较', supply_outlook: '未来供应', site_selection: '企业选址', asset_comparison: '资产比较',
};
const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai' });

function readyDescriptor(payload: AiWebReportPayload): ReportDocumentDescriptor {
  return {
    id: payload.id, edition: payload.dataVersion, kind: 'ai-research', moduleName: 'intelligence',
    readingEntry: 'ai_query', title: payload.headline, shortTitle: topicLabels[payload.composition],
    accessScope: 'authenticated', scenes: SCENES, evidenceDigest: payload.evidence.digest,
    provenance: { status: 'reported', scopeStatement: '当前账号可查看的研究资料', sourceLabel: '数据来源', limitations: payload.limitations },
  };
}

export function AiWebReportPage({ reportId }: { reportId: string }) {
  const { session, status } = useAppSession();
  const { targetUserId, targetRole } = useImpersonation();
  if (status !== 'authenticated' || !session?.session.access_token || session.user.app_metadata?.must_change_password) {
    return (
      <main className={styles.statusPage}>
        <h1>专题研究报告</h1>
        <p>{status === 'loading' ? '正在确认登录状态…' : '请登录后查看研究报告。'}</p>
        <Link href={status === 'unauthenticated' ? '/login' : '/'}>{status === 'unauthenticated' ? '前往登录' : '返回首页'}</Link>
      </main>
    );
  }
  return <ReportLoader key={[reportId, session.user.id, session.role, session.sessionId, targetUserId, targetRole].join('|')}
    id={reportId} token={session.session.access_token} />;
}

function ReportLoader({ id, token }: { id: string; token: string }) {
  const [report, setReport] = useState<AiWebReportPayload | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const logged = useRef(false);
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        const payload = await withRequestTimeout(25_000, abort.signal, async signal => {
          const res = await fetch(`/api/research/ai/${encodeURIComponent(id)}`, {
            headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
            signal, cache: 'no-store',
          });
          if (res.status === 404 || res.status === 403) throw new Error('报告不存在，或当前账号没有查看权限。');
          if (!res.ok) throw new Error('暂时无法读取报告。');
          const { payload } = await res.json() as { payload?: AiWebReportPayload };
          if (!payload) throw new Error('暂时无法读取报告。');
          return payload;
        }, '读取报告超时，请重试。');
        if (abort.signal.aborted) return;
        setReport(payload);
        setError('');
        if (!logged.current) {
          logged.current = true;
          trackReportDisplayed(readyDescriptor(payload), true, 'v2_ai_web');
        }
      } catch (err) {
        if (abort.signal.aborted) return;
        setReport(null);
        setError(err instanceof Error ? err.message : '暂时无法读取报告。');
      }
    }
    void load();
    return () => abort.abort();
  }, [id, token, attempt]);

  if (report) return <ReportReader report={report} />;
  return (
    <main className={styles.statusPage}>
      <h1>专题研究报告</h1><p role="status">{error || '正在读取报告…'}</p>
      {error && <button type="button" onClick={() => { setError(''); setAttempt(value => value + 1); }}>重新读取</button>}
      <Link href="/research">返回报告中心</Link>
    </main>
  );
}

function ReportReader({ report }: { report: AiWebReportPayload }) {
  const pitchEnabled = usePitchHandoffEnabled();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [allBuildings, setAllBuildings] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'done' | 'error'>('idle');
  const [activeScene, setActiveScene] = useState<string>('ai-summary');
  const saved = report.sourceKind === 'v2_conversation';
  const sources = report.evidence.sources.map(({ id, label, period }, index) => ({
    id, label: saved ? `查询资料 ${index + 1}` : label, period,
  }));
  const table = saved ? {
    title: report.table.title,
    columns: [{ key: 'name', label: '来源' }, { key: 'period', label: '日期' }],
    rows: sources.map(source => ({
      id: source.id, cells: { name: source.label, period: source.period },
    })),
  } : report.table;
  const lastSection = saved ? report.sections.at(-1) : undefined;
  const latestAnswer = lastSection?.body === report.executiveSummary ? lastSection : undefined;
  const sections = latestAnswer ? report.sections.slice(0, -1) : report.sections;
  const richVisuals = saved && report.richVisuals?.length ? report.richVisuals : undefined;
  const hasVisualSection = !saved || !!richVisuals || report.evidence.sources.length > 0;
  const hasChart = report.chart.items.some(item => item.primaryValue != null || item.secondaryValue != null);
  const hasTable = table.rows.length > 0 && table.columns.length > 0;
  const tableActive = (showTable || !hasChart) && hasTable;
  const hasAnalysis = sections.length > 0 || report.citedBuildings.length > 0;
  const scenes = SCENES.filter(scene => (hasAnalysis || scene.id !== 'ai-entities') && (hasVisualSection || scene.id !== 'ai-visual'));
  useActiveReportScene(scenes.map(scene => scene.id), setActiveScene);

  const track = (scene: string, control: string) => trackReportInteraction(readyDescriptor(report), true, scene, control, 'v2_ai_web');
  const jump = (id: string) => {
    setActiveScene(id);
    setDrawerOpen(false);
    track(id, 'anchor_jump');
    document.getElementById(id)?.scrollIntoView?.({ block: 'start' });
  };
  const openSource = (id: string) => {
    setSourcesOpen(true);
    requestAnimationFrame(() => {
      document.getElementById(`source-${id}`)?.focus();
    });
  };

  const sourceLinks = (refs: string[]) => {
    const citedSources = sources.flatMap((source, index) =>
      refs.includes(source.id) ? [{ source, index }] : [],
    );
    return citedSources.length > 0 && (
      <div className={styles.references}>
        <span>来源</span>{citedSources.map(({ source, index }) => (
          <button type="button" key={source.id} aria-label={`查看来源 ${index + 1}：${source.label}`} onClick={() => openSource(source.id)}>{index + 1}</button>
        ))}
      </div>
    );
  };

  const copyBrief = async () => {
    const sourceLine = (refs: string[]) => {
      const names = sources
        .filter(source => refs.includes(source.id))
        .map(source => source.label);
      return names.length ? [`来源：${names.join('、')}`] : [];
    };
    const lines = [
      `# ${saved ? report.question : report.headline}`,
      ...(!saved ? [`研究问题：${report.question}`] : []),
      '', report.executiveSummary,
      ...sourceLine(latestAnswer?.evidenceRefs ?? []), '',
      ...report.keyMetrics.map(metric => `- ${metric.label}：${metric.value}${metric.subtext ? `（${metric.subtext}）` : ''}`),
      ...sections.flatMap(section => [
        '', `## ${section.title}`, ...(section.question ? [section.question] : []),
        section.body, ...sourceLine(section.evidenceRefs),
      ]),
      '', '## 样本与来源', ...report.limitations.map(line => `- ${line}`),
      ...sources.map(source => `- ${source.label}${source.period ? ` · ${source.period}` : ''}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopyState('done');
      track('ai-actions', 'copy_markdown_brief');
    } catch {
      setCopyState('error');
    }
  };

  const title = saved ? report.question : report.headline;
  useDocumentTitle(title ? [truncateTitleSegment(title, 22), '专题研究报告'] : ['专题研究报告']);
  const headlineParts = title.split(/(望京-酒仙桥|[+-]?[\d,.]+ ?(?:元\/㎡\/月|个百分点|万㎡|%))/u);
  const chartOrTableTitle = tableActive ? table.title : report.chart.title;
  const validDate = new Date(report.generatedAt);
  const displayDate = Number.isNaN(validDate.getTime()) ? '' : dateFormat.format(validDate);
  return (
    <div className={styles.page}>
      <ReportTopBar title={saved ? '我的研究' : '专题研究'} homeHref="/research" homeLabel="报告中心"
        scenes={scenes} activeScene={activeScene} onJumpScene={jump}
        drawerOpen={drawerOpen} onOpenDrawer={() => setDrawerOpen(true)} />
      <ReportTocDrawer open={drawerOpen} title="报告目录" scenes={scenes} onJumpScene={jump}
        onClose={() => setDrawerOpen(false)}
        footerLinks={<Link href="/research/submarkets">子市场图鉴</Link>} />

      <main className={styles.main}>
        <div className={`${styles.opening} ${saved ? styles.savedOpening : ''}`}>
          <section id="ai-summary" className={styles.summary}>
            {displayDate && <p className={styles.meta}>{displayDate}</p>}
            <h1>{saved ? title : headlineParts.map((part, index) => index % 2
              ? <span className={styles.titleUnit} key={index}>{part}</span> : part)}</h1>
            {!saved && <p className={styles.lead}>{report.executiveSummary}</p>}
            {!saved && report.question !== report.headline && (
              <details className={styles.question}><summary>查看研究问题</summary><p>{report.question}</p></details>
            )}
            {report.keyMetrics.length > 0 && (
              <dl className={styles.metrics}>
                {report.keyMetrics.map(metric => (
                  <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd><dd className={styles.metricNote}>{metric.subtext}</dd></div>
                ))}
              </dl>
            )}
          </section>

          {saved && <article className={styles.latestAnswer}>
            <h2>最新答复</h2>
            <AiMarkdownContent text={report.executiveSummary} navigation={false} />
            {latestAnswer && sourceLinks(latestAnswer.evidenceRefs)}
          </article>}

          {hasVisualSection && <section id="ai-visual" className={styles.visual}>
            {richVisuals ? <AiReportRichVisuals conversationId={report.id} visuals={richVisuals} /> : <>
              <div className={styles.visualHeader}>
                <h2>{chartOrTableTitle}</h2>
                {hasChart && hasTable && (
                  <div className={styles.tabs} role="group" aria-label="数据视图">
                    <button type="button" aria-pressed={!tableActive} onClick={() => setShowTable(false)}>图表</button>
                    <button type="button" aria-pressed={tableActive} onClick={() => setShowTable(true)}>明细表</button>
                  </div>
                )}
              </div>
              <div hidden={tableActive} className={tableActive ? styles.printOnly : undefined}><ResearchFigure chart={report.chart} saved={saved} /></div>
              {hasTable && <div hidden={!tableActive} className={tableActive ? undefined : styles.printOnly}><ResearchDataTable table={table} /></div>}
            </>}
          </section>}
        </div>

        {hasAnalysis && (
          <section id="ai-entities" className={styles.analysis}>
            <h2>{saved ? '历次问答' : '研究分析'}</h2>
            <div className={styles.analysisColumns}>
              {sections.length > 0 && <div className={styles.notes}>
                {sections.map(section => (
                  <article key={section.id}>
                    <h3>{section.title}</h3>
                    {section.question && <p className={styles.turnQuestion}>{section.question}</p>}
                    {saved ? <AiMarkdownContent text={section.body} navigation={false} /> : <p>{section.body}</p>}
                    {sourceLinks(section.evidenceRefs)}
                  </article>
                ))}
              </div>}
              {report.citedBuildings.length > 0 && (
                <aside className={styles.buildings} aria-label="相关楼宇">
                  <h3>相关楼宇</h3>
                  <ul>{report.citedBuildings.map((b, index) => (
                    <li key={b.id} hidden={!allBuildings && index >= 4}>
                      <div>
                        <Link href={`/research/buildings/${encodeURIComponent(b.id)}`}>{b.name}</Link>
                        <p>{[b.submarket, formatResearchGrade(b.grade), b.latestPeriod].filter(Boolean).join(' · ')}</p>
                        <p>{[b.rent != null && `租金 ${b.rent} 元/㎡/月`, b.vacancyRate != null && `空置率 ${b.vacancyRate}%`,
                          b.totalAreaSqm != null && `建筑面积 ${Math.round(b.totalAreaSqm).toLocaleString('zh-CN')} ㎡`].filter(Boolean).join(' · ')}</p>
                      </div>
                      <Link href={`/map?building=${encodeURIComponent(b.id)}`} aria-label={`在地图查看${b.name}`}>地图</Link>
                    </li>
                  ))}</ul>
                  {report.citedBuildings.length > 4 && <button type="button" aria-expanded={allBuildings}
                    className={styles.moreBuildings} onClick={() => setAllBuildings(open => !open)}>
                    {allBuildings ? '收起楼宇名单' : `查看全部 ${report.citedBuildings.length} 栋楼宇`}
                  </button>}
                </aside>
              )}
            </div>
          </section>
        )}

        <section id="ai-actions" className={styles.sources}>
          <div className={styles.sourceHeader}>
            <h2>数据来源与口径</h2>
            <button type="button" aria-expanded={sourcesOpen} aria-controls="report-sources" onClick={() => setSourcesOpen(open => !open)}>
              {sourcesOpen ? '收起来源' : `查看来源（${sources.length}）`}
            </button>
          </div>
          <div id="report-sources" hidden={!sourcesOpen} className={sourcesOpen ? styles.sourceBody : styles.printOnly}>
            {sources.length ? <ol className={styles.sourceList}>{sources.map(src => (
              <li key={src.id} id={`source-${src.id}`} tabIndex={-1}>
                <strong>{src.label}</strong>{src.period && ` · ${src.period}`}
              </li>
            ))}</ol> : <p>—</p>}
            {report.limitations.length > 0 && (
              <div className={styles.limitations}>
                {report.limitations.map(line => <p key={line}>{line}</p>)}
              </div>
            )}
          </div>
          <div className={styles.actions}>
            {pitchEnabled && report.pitchTarget && <PitchHandoffLink source={report.pitchTarget} className={styles.primaryButton} label="加入 Pitch 提案" />}
            <button type="button" onClick={copyBrief}>{copyState === 'done' ? '已复制简报' : '复制研究简报'}</button>
            <button type="button" onClick={() => { track('ai-actions', 'print_pdf'); window.print(); }}>打印 / 导出 PDF</button>
          </div>
          {copyState === 'error' && <p role="status">无法访问剪贴板，请在浏览器中允许复制后重试。</p>}
        </section>
      </main>
    </div>
  );
}
