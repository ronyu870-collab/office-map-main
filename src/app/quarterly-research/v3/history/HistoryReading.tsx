'use client';

import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { ReaderChrome, ReaderChapter } from '@/src/components/research-studio/reader/ReaderChrome';
import { ReaderTable } from '@/src/components/research-studio/reader/ReaderFigure';
import { useReadingAudit } from '@/src/components/research-studio/reader/useReadingAudit';
import { useReadingState, type ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import { returnToQuarterlyHref } from '@/src/lib/research-studio/readingState';
import { isResearchEdition, LATEST_RESEARCH_EDITION } from '@/src/config/quarterlyResearch';
import type { IllustrativeHistory } from '@/src/lib/quarterly-research/reading/types';
import base from '@/src/components/research-studio/reader/reader.module.css';
import { amount, percent } from '../format';
import { QuarterlyAccess, QuarterlyData, OfflineNotice } from '../QuarterlyAccess';
import { IllustrativeHistoryChart } from './IllustrativeHistoryChart';

const sections = [
  { id: 'history-overview', label: '披露期间与数据来源' },
  { id: 'history-trends', label: '分区历史走势' },
];
const title = '北京甲级写字楼历史走势示意';

function HistoryArticle({ report, offline, reading }: {
  report: IllustrativeHistory; offline: boolean; reading: ReadingControl;
}) {
  const { session } = useAppSession();
  const { edition, illustrative, reported } = report;
  const state = { ...reading.state, edition };
  const track = useReadingAudit({ kind: 'history', title, edition, sections, readerId: session?.user.id });
  const back = { href: returnToQuarterlyHref(state), label: '返回原季报' };
  return (
    <ReaderChrome title="历史走势示意" kind="history" reading={{ ...reading, state }} sections={sections} back={back} onJump={track}>
      <OfflineNotice offline={offline} />
      <ReaderChapter id="history-overview" title={title} opening>
        <p><strong>{report.note}</strong></p>
        <ReaderTable title="全市正式披露" columns={['季度', '净有效租金（元/㎡/月）', '空置率', '存量（万㎡）', '净吸纳量（万㎡）', '新增供应（万㎡）']}
          rows={reported.citySeries.map(item => [item.period, amount(item.rent), percent(item.vacancy),
            amount(item.stock), amount(item.absorption), amount(item.supply)])} />
        <p className={base.muted}>正式数据来自高力国际北京写字楼季度研究。“—”表示未披露该项数值。</p>
      </ReaderChapter>
      <ReaderChapter id="history-trends" title="分区历史走势">
        <p>前 {illustrative.periods.length} 季为历史示意，不用于计算正式环比。</p>
        <IllustrativeHistoryChart report={report} reading={reading} />
        <div className={base.row}><Link href={back.href} className={base.action} prefetch={false}>{back.label}</Link></div>
      </ReaderChapter>
    </ReaderChrome>
  );
}

export function HistoryReading() {
  const reading = useReadingState('history');
  const { edition } = reading.state;
  return (
    <QuarterlyAccess edition={isResearchEdition(edition) ? edition : LATEST_RESEARCH_EDITION}>
      {access => <QuarterlyData kind="history" access={access}>
        {(report, offline) => <HistoryArticle report={report} offline={offline} reading={reading} />}
      </QuarterlyData>}
    </QuarterlyAccess>
  );
}
