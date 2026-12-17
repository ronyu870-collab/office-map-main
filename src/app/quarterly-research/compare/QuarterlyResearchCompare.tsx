'use client';

import Link from 'next/link';
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAppSession } from '@/src/components/SessionProvider';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { canReadQuarterlyResearch, isResearchEdition, LATEST_RESEARCH_EDITION, researchEditions, type ResearchEdition } from '@/src/config/quarterlyResearch';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import { cleanResearchFilters, quarterlyReadingHref, validSection, type ResearchView } from '@/src/lib/quarterly-research/readingView';
import { observeBusinessReading } from '@/src/utils/businessReadingAudit';
import { useLegacyResearchFrame } from '../QuarterlyResearch';
import { notifyResearchActivity } from '../readingInstrumentation';
import { QuarterlyResearchFlagship } from '../v2/QuarterlyResearchFlagship';
import { useReadingParam } from '../useReadingParam';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import styles from './compare.module.css';

const desktopQuery = '(min-width: 1024px)';
const subscribeToWidth = (listener: () => void) => {
  const query = window.matchMedia?.(desktopQuery);
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
};
const isDesktop = () => window.matchMedia?.(desktopQuery).matches ?? true;
const isServerDesktop = () => false;

export function QuarterlyResearchCompare() {
  const origin = useWorkspaceOrigin();
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  const allowed = status === 'authenticated'
    && canReadQuarterlyResearch(session?.role, isImpersonating)
    && !session?.user.app_metadata?.must_change_password;

  if (!allowed || !session?.session.access_token) {
    return (
      <main className={styles.accessStatus}>
        <h1>北京写字楼季度研究 · 新老对照</h1>
        <p role="status">{status === 'loading' ? '正在确认登录状态…' : '此报告仅限管理员访问。'}</p>
        <Link href={status === 'unauthenticated' ? '/login' : origin.href} className={styles.quietAction}>
          {status === 'unauthenticated' ? '前往登录' : origin.label}
        </Link>
      </main>
    );
  }

  return <CompareReader key={session.user.id} token={session.session.access_token} />;
}

function CompareReader({ token }: { token: string }) {
  const origin = useWorkspaceOrigin();
  const [edition, setEdition] = useReadingParam<ResearchEdition>('edition', LATEST_RESEARCH_EDITION, researchEditions);
  const { frame, error, offline, blocked, revoke, retry } = useLegacyResearchFrame(token, edition);
  const desktop = useSyncExternalStore(subscribeToWidth, isDesktop, isServerDesktop);
  const [view, setView] = useState<'both' | 'new' | 'legacy'>('both');
  const [swapped, setSwapped] = useState(false);
  const both = desktop && view === 'both';
  const showNew = view !== 'legacy';
  const showLegacy = both || view === 'legacy';
  const mediaAssets = useMediaCatalog(showNew && !blocked);
  const legacyFrameRef = useRef<HTMLIFrameElement>(null);
  const newScrollRoot = useRef<HTMLDivElement>(null);
  const returnLink = useRef<HTMLAnchorElement>(null);
  const loadedLegacy = useRef(new WeakSet<HTMLIFrameElement>());
  const loggedLegacy = useRef(new WeakSet<HTMLIFrameElement>());
  const editionLabel = edition.replace('Q', ' Q');
  useDocumentTitle(`${editionLabel} 新老季报对照`);
  const [newReading, setNewReading] = useState<{ edition: ResearchEdition; href: string }>();
  const [legacyReading, setLegacyReading] = useState<{ edition: ResearchEdition; view: ResearchView }>();
  const newHref = newReading?.edition === edition ? newReading.href : `/quarterly-research/v2?edition=${edition}`;
  const legacyHref = legacyReading?.edition === edition
    ? quarterlyReadingHref(edition, legacyReading.view)
    : `/quarterly-research?edition=${edition}`;
  const onReadingHrefChange = useCallback((href: string) => {
    setNewReading({ edition, href });
  }, [edition]);

  const logLegacyDisplayed = useCallback((element: HTMLIFrameElement) => {
    if (loggedLegacy.current.has(element)) return;
    loggedLegacy.current.add(element);
    observeBusinessReading('VIEW_RESEARCH_REPORT', 'quarterly-research', {
      target_table: 'research_reports', target_id: edition, edition, observation: 'report_displayed',
    }, 'quarterly_research');
  }, [edition]);

  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const source = legacyFrameRef.current?.contentWindow;
      if (!source || event.source !== source) return;
      const data = event.data;
      if (data?.type === 'research-activity') notifyResearchActivity();
      if (data?.type === 'research-edition' && isResearchEdition(data.edition)) setEdition(data.edition);
      if (data?.type === 'research-home') returnLink.current?.click();
      if (data?.type === 'research-reading' && typeof data.section === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(data.section)
        && typeof data.control === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(data.control)) {
        observeBusinessReading('VIEW_RESEARCH_SECTION', 'quarterly-research', {
          target_table: 'research_reports', target_id: edition, edition, section: data.section,
          control: data.control, observation: 'chapter_requested',
        }, 'quarterly_research');
      }
      if (
        typeof data?.section === 'string' && validSection(data.section)
        && (data.type === 'research-section' || (data.type === 'research-reading' && data.control === 'chapter'))
      ) {
        const section = data.section;
        const filters = typeof data.view === 'string' && data.view.length <= 2048
          ? cleanResearchFilters(new URLSearchParams(data.view))
          : undefined;
        setLegacyReading(previous => ({
          edition,
          view: {
            reader: 'classic',
            section,
            filters: filters ?? (previous?.edition === edition && previous.view.section === section ? previous.view.filters : {}),
          },
        }));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [edition, setEdition]);

  useLayoutEffect(() => {
    if (showLegacy && legacyFrameRef.current && loadedLegacy.current.has(legacyFrameRef.current)) {
      logLegacyDisplayed(legacyFrameRef.current);
    }
  }, [logLegacyDisplayed, showLegacy]);

  return (
    <main className={styles.host}>
      <header className={styles.toolbar}>
        <div className={styles.identity}>
          <Link ref={returnLink} href={origin.href} className={styles.quietAction}>{origin.label}</Link>
          <span className={styles.divider} aria-hidden="true" />
          <h1>北京写字楼季度研究 · 新老对照</h1>
        </div>
        <div className={styles.controls}>
          <div className={styles.segmented} role="group" aria-label="季度版本切换">
            {researchEditions.map(value => (
              <button type="button" key={value} aria-pressed={value === edition} onClick={() => setEdition(value)}>
                {value.replace('Q', ' Q')}
              </button>
            ))}
          </div>
          <div className={styles.segmented} role="group" aria-label="对照视图切换">
            {desktop && <button type="button" aria-pressed={both} onClick={() => setView('both')}>并排对照</button>}
            <button type="button" aria-pressed={!both && showNew} onClick={() => setView('new')}>{desktop ? '仅看新版' : '新版'}</button>
            <button type="button" aria-pressed={!both && showLegacy} onClick={() => setView('legacy')}>{desktop ? '仅看老版本' : '老版本'}</button>
          </div>
        </div>
        {both && <button type="button" className={styles.swap} aria-pressed={swapped} onClick={() => setSwapped(value => !value)}>交换左右</button>}
      </header>

      {blocked ? (
        <div className={styles.panelStatus}>
          <p role="status">{error || '正在重新确认访问权限…'}</p>
          {error && <button type="button" className={styles.retry} onClick={retry}>重新加载</button>}
        </div>
      ) : (
        <div className={styles.panes} data-split={both} data-swapped={swapped}>
          <section className={styles.pane} hidden={!showNew} aria-labelledby="compare-new-title">
            <header className={styles.paneBar}>
              <h2 id="compare-new-title">新版 · {editionLabel}</h2>
              <Link href={newHref} className={styles.quietAction}>独立打开</Link>
            </header>
            <div ref={newScrollRoot} className={styles.newReader} onScroll={notifyResearchActivity}>
              <QuarterlyResearchFlagship
                embedded
                edition={edition}
                visible={showNew}
                mediaAssets={mediaAssets}
                scrollRoot={newScrollRoot}
                onReadingHrefChange={onReadingHrefChange}
                onAccessRevoked={revoke}
              />
            </div>
          </section>
          <section className={styles.pane} hidden={!showLegacy} aria-labelledby="compare-legacy-title">
            <header className={styles.paneBar}>
              <h2 id="compare-legacy-title">老版本演示稿 · {editionLabel}</h2>
              <Link href={legacyHref} className={styles.quietAction}>独立打开</Link>
            </header>
            {frame ? (
              <>
                {offline && <p className={styles.connection} role="status">连接暂时中断，恢复连接后会重新核对访问权限。</p>}
                <iframe key={edition} ref={legacyFrameRef} className={styles.frame} srcDoc={frame.html}
                  sandbox="allow-scripts allow-same-origin allow-modals" title={`${edition} 老版本季度研究`}
                  onLoad={event => {
                    const element = event.currentTarget;
                    setLegacyReading({ edition, view: { reader: 'classic', section: 'cover', filters: {} } });
                    element.contentWindow?.postMessage({ type: 'research-section', section: 'cover' }, window.location.origin);
                    loadedLegacy.current.add(element);
                    if (showLegacy) logLegacyDisplayed(element);
                  }} />
              </>
            ) : (
              <div className={styles.panelStatus}>
                <p role="status">{error || '正在载入老版本演示稿…'}</p>
                {error && <button type="button" className={styles.retry} onClick={retry}>重新加载</button>}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
