'use client';

import Link from 'next/link';
import { useAppSession } from '@/src/components/SessionProvider';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { ReaderChapter, ReaderChrome, ReaderJump, type ReaderPane } from '@/src/components/research-studio/reader/ReaderChrome';
import { ReaderAppendix } from '@/src/components/research-studio/reader/ReaderAppendix';
import { ReaderOpening, ReaderTable } from '@/src/components/research-studio/reader/ReaderFigure';
import { useReadingAudit } from '@/src/components/research-studio/reader/useReadingAudit';
import { useReadingState, type ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import { readingHref } from '@/src/lib/research-studio/readingState';
import base from '@/src/components/research-studio/reader/reader.module.css';
import { costItems, surveySource } from '../reportContent';
import { editorialContent } from './editorialContent';
import { surveyModel, type SurveyTopic } from './surveyModel';
import { PrintBoundary } from '@/src/components/research-studio/reader/PrintBoundary';
import { OccupierPrintReport } from './print/OccupierPrintReport';
import { VisitChecklist } from './VisitChecklist';
import styles from './occupier.module.css';

const sections = [
  { id: 'oi-opening', label: '企业发展阶段' },
  { id: 'oi-demand', label: '经营目标与行业分布' },
  { id: 'oi-location', label: '选址因素与办公网络' },
  { id: 'oi-risk', label: '租约风险与工作场所' },
  { id: 'oi-playbook', label: '北京选址建议与看楼清单' },
  { id: 'scene-appendix', label: '调查样本与完整数据' },
];

function SurveyFigure({ topic }: { topic: SurveyTopic }) {
  const question = surveyModel.questions.find(item => item.id === topic);
  if (!question || !question.complete || !question.outputs.includes('reading')) return null;
  const description = editorialContent.findings[topic];
  return (
    <figure className={base.stack} data-topic={topic}>
      <figcaption className={base.stack}>
        <h3>{question.title}{question.multiple && '（多选）'}</h3>
        {typeof description === 'string' && <p>{description}</p>}
      </figcaption>
      <dl className={styles.plot}>
        {question.data.map(row => (
          <div className={styles.entry} key={row.label}>
            <dt>{row.label}</dt>
            <dd>
              <span className={styles.track} aria-hidden="true">
                <i data-percentage={row.percentage} style={{ width: row.percentage + '%' }} />
              </span>
              <span>{row.display}</span>
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

function Appendix({ reading, embedded }: { reading: ReadingControl; embedded: boolean }) {
  const questions = surveyModel.questions.filter(item => item.complete && item.outputs.includes('reading'));
  const values = questions.flatMap(question => question.data.map(row =>
    [question.title + (question.multiple ? '（多选）' : ''), row.label, row.display]));
  return (
    <ReaderAppendix reading={reading} embedded={embedded} title={'调查样本与 ' + values.length + ' 项数据附录'}>
      <div className={base.stack}>
        <p>{editorialContent.sampleNote}</p>
        <p>{surveySource.replace('来源：', '资料来自')}。{editorialContent.issue}，{editorialContent.surveyPeriod}。</p>
      </div>
      <div className={styles.data}>
        <ReaderTable title={questions.length + ' 道调查题的全部选项'} columns={['题目', '选项', '受访者占比']} rows={values} />
      </div>
    </ReaderAppendix>
  );
}

export function OccupierArticle({ reading, scrollRoot, visible }: ReaderPane & { reading: ReadingControl }) {
  const { session, status } = useAppSession();
  const origin = useWorkspaceOrigin();
  const readerId = status === 'authenticated' ? session?.user.id : undefined;
  const back = readerId ? origin.href === '/' ? { href: '/research', label: '返回研究报告中心' } : origin : undefined;
  const { title, findings, issue, application } = editorialContent;
  const headline = findings.stages?.headline.split(/(?<=%) /);
  const track = useReadingAudit({ kind: 'occupier', title, edition: surveyModel.edition, sections, readerId, visible });
  return (
    <ReaderChrome kind="occupier" title={title} back={back} sections={sections} reading={reading}
      scrollRoot={scrollRoot} visible={visible} onJump={track}
      printAction={<PrintBoundary embedded={!!scrollRoot}><OccupierPrintReport /></PrintBoundary>}>
      <ReaderChapter id="oi-opening" title={title} opening>
        <ReaderOpening photo="/brand/colliers/workplace-boardroom.jpg" alt="企业团队在会议室讨论方案">
          <p className={base.muted}>{issue} · 企业租户调查</p>
          {findings.stages && <>
            <p className={base.headline}>{headline?.map((piece, index) =>
              <span className={styles.phrase} key={piece}>{index ? ' ' : ''}{piece}</span>)}</p>
            <p>{findings.stages.detail}</p>
          </>}
          <div className={base.row}>
            <ReaderJump id="checklist">看楼核验清单</ReaderJump>
            {!scrollRoot && <Link className={base.action} href={readingHref('occupierCompare', reading.state)}
              prefetch={false}>新旧专题对照</Link>}
          </div>
        </ReaderOpening>
        <SurveyFigure topic="stages" />
      </ReaderChapter>
      <ReaderChapter id="oi-demand" title="经营目标与受访企业行业分布">
        <div className={base.pair}>
          <SurveyFigure topic="priorities" />
          <SurveyFigure topic="sectors" />
        </div>
      </ReaderChapter>
      <ReaderChapter id="oi-location" title="从选址因素到办公网络布局">
        <SurveyFigure topic="location" />
        <div className={base.pair + ' ' + base.rule}>
          <SurveyFigure topic="clusters" />
          <SurveyFigure topic="portfolio" />
        </div>
      </ReaderChapter>
      <ReaderChapter id="oi-risk" title="租约风险、办公成本与工作场所">
        <div className={base.pair}>
          <SurveyFigure topic="lease" />
          <div className={base.stack + ' ' + base.group}>
            <h3>比较办公方案时需要核算的四类成本</h3>
            <dl className={styles.costs}>{costItems.map(([name, detail]) =>
              <div key={name}><dt>{name}</dt><dd>{detail}</dd></div>)}</dl>
          </div>
        </div>
        <div className={base.pair + ' ' + base.rule}>
          <SurveyFigure topic="workplace" />
          <SurveyFigure topic="readiness" />
        </div>
        <div className={base.pair + ' ' + base.rule}>
          <SurveyFigure topic="sustainability" />
          <SurveyFigure topic="advisors" />
        </div>
      </ReaderChapter>
      <ReaderChapter id="oi-playbook" title={application.title}>
        <VisitChecklist reading={reading} embedded={!!scrollRoot} />
      </ReaderChapter>
      <Appendix reading={reading} embedded={!!scrollRoot} />
    </ReaderChrome>
  );
}

export function OccupierReading() {
  const reading = useReadingState('occupier');
  return <OccupierArticle reading={reading} />;
}
