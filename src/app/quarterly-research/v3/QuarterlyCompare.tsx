'use client';

import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { ReaderCompare } from '@/src/components/research-studio/reader/ReaderCompare';
import { useReadingState, type ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import { isResearchEdition, LATEST_RESEARCH_EDITION, type ResearchEdition } from '@/src/config/quarterlyResearch';
import { cleanResearchFilters, validSection } from '@/src/lib/quarterly-research/readingView';
import { observeBusinessReading } from '@/src/utils/businessReadingAudit';
import styles from '@/src/components/research-studio/reader/compare.module.css';
import { QuarterlyResearchFlagship } from '../v2/QuarterlyResearchFlagship';
import { instrumentResearchHtml, notifyResearchActivity } from '../readingInstrumentation';
import { QuarterlyAccess, QuarterlyData, OfflineNotice, type QuarterlyAccessContext } from './QuarterlyAccess';
import { QuarterlyArticle, EditionSelect } from './QuarterlyReading';

function classicHref(edition: ResearchEdition, section?: string, filters?: string) {
  // 直达现有演示稿阅读入口，避免命中旧地址的默认重定向。
  const params = new URLSearchParams({ reader: 'classic', edition });
  if (section && validSection(section)) params.set('section', section);
  if (filters) params.set('view', filters);
  return '/quarterly-research/compare?' + params;
}

function ClassicArticle({ html, edition, visible, reading, onHref, back }: {
  html: string;
  edition: ResearchEdition;
  visible: boolean;
  reading: ReadingControl;
  onHref: (href: string) => void;
  back: RefObject<HTMLAnchorElement | null>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [opened, setOpened] = useState(visible);
  const [loaded, setLoaded] = useState(false);
  if (visible && !opened) setOpened(true);
  const displayed = useRef(false);
  const source = useMemo(() => instrumentResearchHtml(html), [html]);
  const { change } = reading;
  useLayoutEffect(() => {
    if (!visible || !loaded || displayed.current) return;
    displayed.current = true;
    observeBusinessReading('VIEW_RESEARCH_REPORT', 'quarterly-research', {
      target_table: 'research_reports', target_id: edition, edition, observation: 'report_displayed',
    }, 'quarterly_research');
  }, [edition, loaded, visible]);

  useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      const child = frame.current?.contentWindow;
      if (!visible || !child || event.source !== child || event.origin !== window.location.origin) return;
      const data = event.data;
      if (data?.type === 'research-activity') notifyResearchActivity();
      if (data?.type === 'research-home') back.current?.click();
      if (data?.type === 'research-edition' && isResearchEdition(data.edition) && data.edition !== edition) {
        change({ edition: data.edition, project: undefined }, true);
      }
      if (typeof data?.section !== 'string' || !validSection(data.section)) return;
      if (data.type === 'research-reading' && typeof data.control === 'string' && /^[\w-]{1,64}$/.test(data.control)) {
        observeBusinessReading('VIEW_RESEARCH_SECTION', 'quarterly-research', {
          target_table: 'research_reports', target_id: edition, edition, section: data.section,
          control: data.control, observation: 'chapter_requested',
        }, 'quarterly_research');
      }
      if (data.type === 'research-section' || (data.type === 'research-reading' && data.control === 'chapter')) {
        const filters = typeof data.view === 'string' && data.view.length <= 2048
          ? new URLSearchParams(cleanResearchFilters(new URLSearchParams(data.view))).toString() : '';
        onHref(classicHref(edition, data.section, filters));
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [back, change, edition, onHref, visible]);

  if (!opened) return null;
  return (
    <iframe ref={frame} title="传统演示稿" className={styles.frame} srcDoc={source}
      sandbox="allow-scripts allow-same-origin allow-modals" onLoad={event => {
        setLoaded(true);
        event.currentTarget.contentWindow?.postMessage({ type: 'research-section', section: 'cover' }, window.location.origin);
      }} />
  );
}

function CompareArticles({ access, reading }: { access: QuarterlyAccessContext; reading: ReadingControl }) {
  const { edition, revoke } = access;
  const origin = useWorkspaceOrigin();
  const back = useRef<HTMLAnchorElement>(null);
  const [currentHref, setCurrentHref] = useState('/quarterly-research/v2?edition=' + edition);
  const [slidesHref, setSlidesHref] = useState(classicHref(edition));
  const classic = reading.state.against === 'classic';

  return (
    <ReaderCompare title="季度研报对照" kind="quarterly" reading={{ ...reading, state: { ...reading.state, edition } }}
      back={origin.href === '/' ? { href: '/research', label: '返回研究报告中心' } : origin} backRef={back}
      controls={<>
        <EditionSelect edition={edition} reading={reading} />
        <select aria-label="对照版本" value={classic ? 'classic' : 'current'} onChange={event => {
          reading.change({ against: event.target.value }, true);
          setSlidesHref(classicHref(edition));
        }}>
          <option value="current">现有季报</option>
          <option value="classic">传统演示稿</option>
        </select>
      </>}
      otherTitle={classic ? '传统演示稿' : '现有季报'}
      otherHref={classic ? slidesHref : currentHref}
      renderReading={pane => <QuarterlyData kind="quarterly" access={access}>
        {(report, offline) => <QuarterlyArticle report={report} offline={offline} reading={reading} {...pane} />}
      </QuarterlyData>}
      renderOther={pane => classic ? (
        <QuarterlyData kind="classic" access={access}>
          {(html, offline) => <div className={styles.document}>
            <OfflineNotice offline={offline} />
            <ClassicArticle html={html} edition={edition} visible={pane.visible} reading={reading} onHref={setSlidesHref} back={back} />
          </div>}
        </QuarterlyData>
      ) : (
        <QuarterlyResearchFlagship embedded edition={edition} {...pane}
          onReadingHrefChange={setCurrentHref} onAccessRevoked={revoke} />
      )}
    />
  );
}

export function QuarterlyCompare() {
  const reading = useReadingState('quarterlyCompare');
  const { edition } = reading.state;
  return (
    <QuarterlyAccess edition={isResearchEdition(edition) ? edition : LATEST_RESEARCH_EDITION}>
      {access => <CompareArticles reading={reading} access={access} />}
    </QuarterlyAccess>
  );
}
