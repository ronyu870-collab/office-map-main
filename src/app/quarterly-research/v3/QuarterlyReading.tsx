'use client';

import Link from 'next/link';
import { useLayoutEffect } from 'react';
import { useAppSession } from '@/src/components/SessionProvider';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { ReaderChapter, ReaderChrome, type ReaderPane } from '@/src/components/research-studio/reader/ReaderChrome';
import { ReaderOpening } from '@/src/components/research-studio/reader/ReaderFigure';
import { useReadingAudit } from '@/src/components/research-studio/reader/useReadingAudit';
import { useReadingState, type ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import { historyReadingHref, readingHref } from '@/src/lib/research-studio/readingState';
import { isResearchEdition, LATEST_RESEARCH_EDITION, researchEditions, type ResearchEdition } from '@/src/config/quarterlyResearch';
import type { OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import base from '@/src/components/research-studio/reader/reader.module.css';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { QuarterlyChartAction } from './QuarterlyChartAction';
import { QuarterlyAccess, QuarterlyData, OfflineNotice } from './QuarterlyAccess';
import { MarketLevels, MarketMatrix } from './MarketComparison';
import { QuarterlyAppendix } from './QuarterlyAppendix';
import { QuarterlyOutlook } from './QuarterlyOutlook';
import { SupplyComparisonChart } from './SupplyComparisonChart';
import { PrintBoundary } from '@/src/components/research-studio/reader/PrintBoundary';
import { QuarterlyPrintReport } from './print/QuarterlyPrintReport';
import { amount, difference, marketJudgment, percent, quarterLabel } from './format';
import styles from './quarterly.module.css';

const sections = [
  { id: 'scene-overview', label: '全市市场判断' },
  { id: 'scene-history', label: '供应与需求' },
  { id: 'scene-spatial', label: '八个核心子市场' },
  { id: 'scene-matrix', label: '租金与空置率对比' },
  { id: 'scene-outlook', label: '成交行业与供应展望' },
  { id: 'scene-appendix', label: '附录与数据口径' },
];

function Overview({ report }: { report: OfficialReport }) {
  const { current: now, previous } = report.cityComparison;
  const [supply, changeText] = marketJudgment(now, previous);
  return (
    <ReaderOpening photo="/brand/colliers/arch-curved-sky.jpg" alt="仰视办公楼弧形玻璃立面">
      <p className={base.headline}>
        <span className={styles.subject}>{supply}</span>
        <span className={styles.subject}>{changeText}</span>
      </p>
      <dl className={styles.facts}>
        <div><dt>新增供应</dt><dd>{now.supplyDisplay}</dd></div>
        <div><dt>本季净吸纳量</dt><dd>{amount(now.absorption, ' 万㎡')}</dd></div>
        <div><dt>净有效租金</dt><dd>{amount(now.rent, ' 元/㎡/月')}</dd></div>
        <div><dt>全市空置率</dt><dd>{percent(now.vacancy)}</dd></div>
      </dl>
      {now.supply != null && now.absorption != null &&
        <QuarterlyChartAction edition={report.edition} unit="current-supply" subject="本季供需" />}
    </ReaderOpening>
  );
}

export function EditionSelect({ edition, reading }: { edition: ResearchEdition; reading: ReadingControl }) {
  return (
    <select aria-label="季报期次" value={edition} onChange={event => reading.change({
      edition: event.target.value, project: undefined, point: undefined,
    }, true)}>
      {researchEditions.map(value => <option key={value} value={value}>{value.replace('Q', ' Q')}</option>)}
    </select>
  );
}

export function QuarterlyArticle({ report, reading, offline, scrollRoot, visible }: ReaderPane & {
  report: OfficialReport; reading: ReadingControl; offline: boolean;
}) {
  const origin = useWorkspaceOrigin();
  const { session } = useAppSession();
  const { edition, cityComparison } = report;
  const { project } = reading.state;
  const projects = report.projects;
  const unknown = !!project && ![projects.cbd, projects.lize, projects.canal].some(
    group => group.items.some(item => item.id === project));
  const { change } = reading;
  useLayoutEffect(() => {
    if (unknown) change({ project: undefined });
  }, [change, unknown]);
  const state = { ...reading.state, edition, project: unknown ? undefined : project };
  const title = quarterLabel(edition) + '北京甲级写字楼市场';
  const track = useReadingAudit({ kind: 'quarterly', title, edition, sections, readerId: session?.user.id, visible });
  const { current, previous, absorptionYtd } = cityComparison;
  const delta = difference(current.absorption, previous.absorption);
  return (
    <PitchHandoffProvider enabled={!offline && session?.role === 'admin'}>
    <ReaderChrome kind="quarterly" title="北京写字楼季度研究" sections={sections} reading={{ ...reading, state }}
      scrollRoot={scrollRoot} visible={visible} onJump={track}
      back={origin.href === '/' ? { href: '/research', label: '返回研究报告中心' } : origin}
      printAction={<PrintBoundary embedded={!!scrollRoot}><QuarterlyPrintReport report={report} /></PrintBoundary>}
      controls={!scrollRoot && <EditionSelect edition={edition} reading={reading} />}>
      <OfflineNotice offline={offline} />
      <ReaderChapter id="scene-overview" title={<><span className={styles.subject}>{quarterLabel(edition)}</span><span className={styles.subject}>北京甲级写字楼市场</span></>} opening>
        <Overview report={report} />
      </ReaderChapter>
      <ReaderChapter id="scene-history" title="全市甲级写字楼供需与租赁水平">
        <p>{delta != null && (delta === 0 ? '本季净吸纳量与上季持平。' :
          '本季净吸纳量较上季' + (delta > 0 ? '增加 ' : '减少 ') + Math.abs(delta) + ' 万㎡。')}
          {absorptionYtd != null && '年初至今累计净吸纳量为 ' + absorptionYtd + ' 万㎡。'}</p>
        <SupplyComparisonChart comparison={cityComparison} edition={edition} />
        <div className={base.row}>
          <Link href={historyReadingHref({ ...state, section: 'scene-history' })} className={base.action}
            target={scrollRoot ? '_blank' : undefined} rel="noopener" prefetch={false}>查看历史走势示意</Link>
          {!scrollRoot && <Link className={base.action} href={readingHref('quarterlyCompare', state)}>新旧季报对照</Link>}
        </div>
      </ReaderChapter>
      <ReaderChapter id="scene-spatial" title="八个核心子市场的空置率与净吸纳量">
        <MarketLevels report={report} reading={reading} />
      </ReaderChapter>
      <ReaderChapter id="scene-matrix" title="双区租金与空置率对比">
        <MarketMatrix report={report} reading={reading} />
      </ReaderChapter>
      <ReaderChapter id="scene-outlook" title="成交行业与供应展望">
        <QuarterlyOutlook report={report} reading={reading} />
      </ReaderChapter>
      <QuarterlyAppendix report={report} reading={reading} embedded={!!scrollRoot} />
    </ReaderChrome>
    </PitchHandoffProvider>
  );
}

export function QuarterlyReading() {
  const reading = useReadingState('quarterly');
  const { edition } = reading.state;
  return (
    <QuarterlyAccess edition={isResearchEdition(edition) ? edition : LATEST_RESEARCH_EDITION}>
      {access => <QuarterlyData kind="quarterly" access={access}>
        {(report, offline) => <QuarterlyArticle report={report} offline={offline} reading={reading} />}
      </QuarterlyData>}
    </QuarterlyAccess>
  );
}
