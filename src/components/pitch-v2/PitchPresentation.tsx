'use client';

import { useDraftOwner } from '@/src/hooks/useCloudDraft';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import { pitchCopy, type PitchLanguage } from '@/src/lib/pitch-v2/locale';

import { ArrowLeft, ArrowRight, Maximize, Minimize, PanelsTopLeft, StickyNote, X } from 'lucide-react';
import { ShareReadOnlyContext } from '@/src/contexts/ShareReadOnlyContext';
import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { forgetTourDraft } from './localTourDraft';
import { ClientFloorDetails, ClientTrialControls, clientTrialPage, TourBooking, shareAccessDenied, useShareTelemetry } from './ClientPitchTools';
import { presentationPageStep, PresenterView, usePitchPresenter } from './PitchPresenter';
import { SlideFrame } from './SlideFrame';
import styles from './presentation.module.css';

type Props = { deck: PresentationDeck; initialIndex?: number } & (
  | { mode: 'present'; notes: (string | undefined)[]; onExit: (index: number) => void }
  | { mode: 'client'; expiresAt: string; shareId?: string; allowTourBooking?: boolean; allowPdf?: boolean }
);
const numberLabel = (index: number) => String(index).padStart(2, '0');

export function PitchShareMessage({ temporary = false, status, language }: { status?: 'expired' | 'revoked'; temporary?: boolean; language?: PitchLanguage }) {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  return <main className={styles.unavailable}>
    <span>{tr('高力国际', 'Colliers')}</span>
    <h1>{temporary ? tr('暂时无法打开演示', 'Presentation unavailable') : status === 'revoked' ? tr('此分享已撤销', 'This presentation is no longer shared')
      : status === 'expired' ? tr('此分享链接已过期', 'This share link has expired') : tr('此分享链接已失效', 'This link is unavailable')}</h1>
    <p>{temporary ? tr('请稍后刷新页面重试。', 'Refresh and try again shortly.')
      : tr('请联系项目顾问获取新的演示链接。', 'Contact your advisor for a fresh link.')}</p>
  </main>;
}

function ClientReading({ page, comparison }: { page: PresentationDeck['slides'][number]; comparison: boolean }) {
  if (!page.reading?.length) return null;
  return <div className={styles.reading} data-comparison={comparison}>
    <h2>{page.title}</h2>
    {page.reading.map((block, i) => {
      if ('text' in block) return <p key={i}>{block.text}</p>;
      const { columns, rows } = block;
      if (!columns.length || !rows.length) return null;
      return <div key={i}>
        {comparison && <div className={styles.tableScroll}>
          <table aria-label={page.title}>
            <thead><tr>{columns.map((label, k) => <th key={k} scope="col">{label}</th>)}</tr></thead>
            <tbody>{rows.map((row, j) => <tr key={j}>
              {columns.map((_, k) => k === 0
                ? <th key={k} scope="row">{row[k]}</th>
                : <td key={k}>{row[k]}</td>)}
            </tr>)}</tbody>
          </table>
        </div>}
        {rows.map((row, j) => <dl key={j}>
          {columns.map((label, k) => <div key={k}><dt>{label}</dt><dd>{row[k]}</dd></div>)}
        </dl>)}
      </div>;
    })}
  </div>;
}

export function PitchPresentation(props: Props) {
  const { deck, mode } = props;
  const readOnly = useContext(ShareReadOnlyContext) || isImpersonationReadOnly();
  const [index, setIndex] = useState(() => Math.max(0, Math.min(props.initialIndex ?? 0, deck.slides.length - 1)));
  const [notesOpen, setNotesOpen] = useState(false);
  const trialOwner = useDraftOwner(mode === 'client');
  const [trials, setTrials] = useState<Record<string, { areaSqm: number; freeMonths: number } | undefined>>({});
  const bookingPanel = useRef<HTMLDivElement>(null);
  const jumpToBooking = useRef(false);
  const tourAttempts = useRef(new Map<string, string>());
  const [booked, setBooked] = useState(false);
  const [clientPlaying, setClientPlaying] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [theater, setTheater] = useState(false);
  const [timedOut, setExpired] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const pendingDownload = useRef<AbortController | null>(null);
  const expired = timedOut || revoked;
  const onRevoked = useCallback(() => {
    pendingDownload.current?.abort();
    setRevoked(true);
  }, []);
  useEffect(() => {
    if (expired || readOnly) pendingDownload.current?.abort();
    return () => pendingDownload.current?.abort();
  }, [expired, readOnly]);
  const frame = useRef<HTMLElement>(null);
  const wasFullscreen = useRef(false);
  const usingFullscreenButton = useRef(false);
  const playback = mode === 'present' || clientPlaying;
  const note = mode === 'present' && notesOpen ? plainPitchText(props.notes[index] ?? '').trim() : undefined;
  const page = deck.slides[index];
  const expiresAt = mode === 'client' ? props.expiresAt : undefined;
  const shareId = mode === 'client' ? props.shareId : undefined;
  useEffect(() => { if (expired && shareId) forgetTourDraft(shareId); }, [expired, shareId]);
  const trialKey = JSON.stringify([trialOwner, shareId, page.id]);
  const interaction = mode === 'client' && !playback ? page.interaction : undefined;
  const floor = interaction?.kind === 'stacking-plan' ? interaction : undefined;
  const model = interaction && 'candidates' in interaction ? interaction : undefined;
  const reading = !playback && !trials[trialKey] && page.reading;
  const comparison = Boolean(reading && reading.some(block => 'columns' in block && block.columns.length && block.rows.length));
  const reflow = !page.hasVisual && !floor && !model && Boolean(comparison || (reading && reading.some(block => 'text' in block && block.text)));
  const bookingEnabled = !readOnly && mode === 'client' && props.allowTourBooking && shareId && deck.tourBuildings?.length
    && deck.slides.some(s => s.interaction?.kind === 'closing-contact');
  const booking = bookingEnabled && interaction?.kind === 'closing-contact';
  const flow = Boolean(model || comparison || booking);
  const presentation = usePitchPresenter(deck, mode === 'present' ? props.notes : undefined, index, setIndex);
  useShareTelemetry(readOnly ? undefined : shareId, index + 1, expired, onRevoked);

  async function downloadPdf(url: string) {
    if (pendingDownload.current || expired || readOnly || isImpersonationReadOnly()) return;
    const controller = new AbortController();
    pendingDownload.current = controller;
    setDownloadError(false);
    try {
      const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
      if (shareAccessDenied(response)) return onRevoked();
      if (!response.ok || !response.headers.get('content-type')?.startsWith('application/pdf')) throw Error();
      const file = await response.blob();
      if (controller.signal.aborted || isImpersonationReadOnly()) return;
      const link = document.createElement('a');
      const objectUrl = URL.createObjectURL(file);
      link.href = objectUrl;
      link.download = 'presentation.pdf';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      if (!controller.signal.aborted) setDownloadError(true);
    } finally {
      pendingDownload.current = null;
    }
  }

  useEffect(() => { frame.current?.focus(); }, [playback]);
  useEffect(() => {
    if (jumpToBooking.current && booking && bookingPanel.current) {
      jumpToBooking.current = false;
      const details = bookingPanel.current.querySelector('details');
      if (details) details.open = true;
      bookingPanel.current.scrollIntoView?.({ block: 'start' });
      return;
    }
    if (mode === 'client' && !playback) frame.current?.scrollIntoView?.({ block: 'start' });
  }, [booking, index, mode, playback]);
  useEffect(() => {
    if (!playback || expired) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [playback, expired]);
  useEffect(() => {
    if (!expiresAt) return;
    const cutoff = Date.parse(expiresAt);
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      clearTimeout(timer);
      const remaining = cutoff - Date.now();
      if (remaining <= 0) setExpired(true);
      else timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
    }
    check();
    window.addEventListener('focus', check);
    return () => { clearTimeout(timer); window.removeEventListener('focus', check); };
  }, [expiresAt]);

  const move = (by: number) => setIndex(previous => Math.max(0, Math.min(deck.slides.length - 1, previous + by)));
  function endPlayback() {
    if (document.fullscreenElement === frame.current) void document.exitFullscreen?.().catch(() => {});
    setTheater(false);
    if (props.mode === 'present') {
      presentation.close();
      props.onExit(index);
    } else setClientPlaying(false);
  }
  async function toggleFullscreen() {
    const element = frame.current;
    if (!element) return;
    if (document.fullscreenElement === element) {
      usingFullscreenButton.current = true;
      try { await document.exitFullscreen(); }
      catch { usingFullscreenButton.current = false; return; }
      setTheater(false);
      if (mode === 'client') setClientPlaying(false);
      return;
    }
    if (playback && theater) {
      setTheater(false);
      if (mode === 'client') setClientPlaying(false);
      return;
    }
    if (mode === 'client') setClientPlaying(true);
    setTheater(true);
    try { await element.requestFullscreen?.(); }
    catch { /* Viewport playback is available when native fullscreen is restricted. */ }
  }

  useEffect(() => {
    function fullscreenChanged() {
      const active = !!frame.current && document.fullscreenElement === frame.current;
      const leftNative = wasFullscreen.current && !active;
      wasFullscreen.current = active;
      setNativeFullscreen(active);
      if (leftNative) {
        setTheater(false);
        if (usingFullscreenButton.current) usingFullscreenButton.current = false;
        else if (!presentation.hasWindow() && !presentation.inline) endPlayback();
      }
    }
    function keyDown(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : undefined;
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && presentation.inline && !event.defaultPrevented) {
        event.preventDefault();
        presentation.setInline(false);
        return;
      }
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        target?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return;
      const step = playback ? presentationPageStep(event) : 0;
      if (event.key === 'Tab' && playback) {
        const controls = Array.from(frame.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]') ?? [])
          .filter(control => !control.closest('[hidden]'));
        const first = controls[0];
        const last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      } else if (event.key === 'Escape' && playback) { event.preventDefault(); endPlayback(); }
      else if (step) { event.preventDefault(); move(step); }
      else if (event.key === 'ArrowRight' || (presentation.inline && event.key === 'ArrowDown') || (event.key === ' ' && !target?.closest('button,a[href],summary,label,[role="button"]'))) { event.preventDefault(); move(1); }
      else if (event.key === 'ArrowLeft' || (presentation.inline && event.key === 'ArrowUp')) { event.preventDefault(); move(-1); }
      else if (event.key === 'Home') { event.preventDefault(); setIndex(0); }
      else if (event.key === 'End') { event.preventDefault(); setIndex(deck.slides.length - 1); }
    }
    if (expired) return;
    document.addEventListener('fullscreenchange', fullscreenChanged);
    window.addEventListener('keydown', keyDown);
    return () => {
      document.removeEventListener('fullscreenchange', fullscreenChanged);
      window.removeEventListener('keydown', keyDown);
    };
  });

  if (expired) return <PitchShareMessage status={revoked ? 'revoked' : undefined} language={deck.language} />;
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  const fullscreenActive = nativeFullscreen || theater || (mode === 'client' && clientPlaying);
  return <section ref={frame} tabIndex={-1} role={mode === 'present' ? 'dialog' : undefined} aria-modal={mode === 'present' || undefined}
    lang={deck.language === 'en' ? 'en' : 'zh-CN'} aria-label={mode === 'present' ? tr('演示模式', 'Presentation') : tr('客户演示', 'Client presentation')} data-playing={playback} data-reader-tools={flow || undefined} className={styles.presentation}>
    {!playback && <header className={styles.readerHeader}><span>{tr('高力国际', 'Colliers')}</span><h1>{deck.title}</h1>
      <button type="button" onClick={() => void toggleFullscreen()}><Maximize size={16} aria-hidden="true" />{tr('全屏播放', 'Play fullscreen')}</button>
    </header>}
    {presentation.inline && mode === 'present' ? <div className={styles.inlinePresenter} data-presenter-scroll>
      <PresenterView deck={deck} notes={props.notes} index={index} onPage={setIndex} />
    </div> : <div data-reflow={reflow}
      className={flow ? styles.readerTools : styles.screen} aria-label={tr('演示画布', 'Slide')}>
      {(!comparison || floor) && <SlideFrame key={page.id} page={model ? clientTrialPage(page, model, trials[trialKey], deck.language) : page}>
        {floor && <ClientFloorDetails floors={floor.floors} language={deck.language} />}
      </SlideFrame>}
      {comparison && page.hasVisual && !floor && <details key={page.id} className={styles.originalSlide}>
        <summary>{tr('查看原页图文', 'View original slide')}</summary>
        <SlideFrame page={page} />
      </details>}
      {reading && <ClientReading page={page} comparison={comparison} />}
      {model && <ClientTrialControls key={trialKey} trialScope={shareId ? 'share/' + shareId + '/slide/' + page.id : undefined} model={model} trial={trials[trialKey]} language={deck.language}
        onChange={trial => setTrials(current => ({ ...current, [trialKey]: trial }))} />}
      {bookingEnabled && shareId && deck.tourBuildings && <div ref={bookingPanel} hidden={!booking}>
        <TourBooking key={shareId} shareId={shareId} buildings={deck.tourBuildings} language={deck.language}
          booked={booked} onRevoked={onRevoked} attempts={tourAttempts} onBooked={() => setBooked(true)} />
      </div>}
    </div>}
    {mode === 'present' && !presentation.inline && notesOpen && <aside className={styles.notes} data-pitch-notes tabIndex={0} aria-label="当前页讲稿备注">{note || tr('本页没有讲稿备注', 'No notes for this slide')}</aside>}
    <nav className={styles.controls} aria-label={tr('放映控制', 'Playback controls')}>
      <div className={styles.pagination} hidden={presentation.inline}>
        <button type="button" aria-label={tr('上一页', 'Previous slide')} title={tr('上一页', 'Previous slide')} disabled={index === 0}
          onClick={() => { move(-1); frame.current?.focus(); }}><ArrowLeft size={17} aria-hidden="true" /></button>
        <span aria-live="polite" className={styles.pageNumber}>{numberLabel(index + 1)} / {numberLabel(deck.slides.length)}</span>
        <button type="button" aria-label={tr('下一页', 'Next slide')} title={tr('下一页', 'Next slide')} disabled={index === deck.slides.length - 1}
          onClick={() => { move(1); frame.current?.focus(); }}><ArrowRight size={17} aria-hidden="true" /></button>
      </div>
      {bookingEnabled && !booking && !playback && <button type="button" className={styles.tourJump}
        onClick={() => {
          jumpToBooking.current = true;
          setIndex(deck.slides.findIndex(s => s.interaction?.kind === 'closing-contact'));
        }}>
        {tr('预约看房', 'Book a tour')}</button>}
      {!readOnly && mode === 'client' && !playback && props.allowPdf && shareId &&
        <a className={styles.downloadPdf} href={`/api/intelligence/pitch/shared/${shareId}/pdf`} download
          onClick={event => { event.preventDefault(); void downloadPdf(event.currentTarget.href); }}>{tr('下载 PDF', 'Download PDF')}</a>}
      {downloadError && !playback && <span role="alert">{tr('下载失败，请重试', 'Download failed. Try again.')}</span>}
      {playback && <div className={styles.playbackActions}>
        {mode === 'present' && !presentation.inline && <button type="button" aria-pressed={notesOpen} onClick={() => setNotesOpen(open => !open)}>
          <StickyNote size={16} aria-hidden="true" />{tr('讲稿备注', 'Speaker notes')}
        </button>}
        {mode === 'present' && <button type="button" aria-label={tr('提词屏', 'Presenter view')} title={tr('提词屏', 'Presenter view')}
          aria-pressed={presentation.inline} onClick={presentation.open}><PanelsTopLeft size={17} aria-hidden="true" /></button>}
        <button type="button" aria-label={fullscreenActive ? tr('退出全屏', 'Exit fullscreen') : tr('全屏', 'Fullscreen')} onClick={() => void toggleFullscreen()}>
          {fullscreenActive ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
        </button>
        <button type="button" aria-label={tr('退出演示', 'Exit presentation')} title={tr('退出演示', 'Exit presentation')} onClick={endPlayback}><X size={18} aria-hidden="true" /></button>
      </div>}
    </nav>
  </section>;
}
