/* eslint-disable @next/next/no-img-element -- staged photos already have slide-specific crop geometry. */

'use client';

import { pitchPhotoPosition } from '@/src/lib/pitch-v2/photo-framing';
import { plainPitchText, pitchTextRuns } from '@/src/lib/pitch-v2/emphasis';
import { pitchCopy, type PitchLanguage } from '@/src/lib/pitch-v2/locale';

import { ArrowLeft, ArrowRight, Maximize, Minimize, StickyNote, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { pitchAtelierShade, pitchCanvas, pitchHeroBrand, pitchHeroShade, pitchTypography, type PitchBox } from '@/src/lib/pitch-v2/themes';
import styles from './presentation.module.css';

type Page = PresentationDeck['slides'][number];
type Props = { deck: PresentationDeck; initialIndex?: number } & (
  | { mode: 'studio'; notes: (string | undefined)[]; onExit: (index: number) => void }
  | { mode: 'client'; expiresAt: string }
);
const viewBox = `0 0 ${pitchCanvas.width} ${pitchCanvas.height}`;
const displayImage = /^(?:\/(?!\/)[a-z0-9/_-]+\.(?:webp|png|jpe?g|avif)|data:image\/(?:webp|png|jpeg);base64,[a-z0-9+/]+=*)$/i;
const boxStyle = ({ x, y, w, h }: PitchBox): CSSProperties => ({
  left: `${x / pitchCanvas.width * 100}%`, top: `${y / pitchCanvas.height * 100}%`,
  width: `${w / pitchCanvas.width * 100}%`, height: `${h / pitchCanvas.height * 100}%`,
});
const displaySize = (size: number) => `${size / pitchCanvas.width * 100}cqw`;
const numberLabel = (index: number) => String(index).padStart(2, '0');

function DisplayText({ value, accent }: { value: string; accent: string }) {
  return pitchTextRuns(value).map((run, index) => run.emphasis
    ? <strong key={index} style={{ color: accent, fontWeight: 700 }}>{run.text}</strong> : run.text);
}

export function SlideFrame({ page, thumbnail = false }: { page: Page; thumbnail?: boolean }) {
  const vars = { '--page-rule': page.palette.line, '--page-highlight': page.palette.soft, '--page-accent': page.palette.accent } as CSSProperties;
  return <article aria-label={page.title} className={styles.slide} aria-hidden={thumbnail || undefined} data-thumbnail={thumbnail || undefined}
    style={{ ...vars, background: page.palette.canvas, color: page.palette.ink, fontFamily: pitchTypography.fonts.web }}>
    {page.marks.map((mark, i) => {
      const box = 'box' in mark ? boxStyle(mark.box) : undefined;
      switch (mark.kind) {
        case 'text':
          return <div key={i} className={styles.slideText} style={{ ...box, color: mark.color, textAlign: mark.align,
            fontSize: displaySize(mark.size), fontWeight: mark.bold ? 600 : 400, fontFamily: mark.serif ? pitchTypography.fonts.serifWeb : undefined,
          }}><DisplayText value={mark.text} accent={mark.emphasisColor ?? page.palette.accent} /></div>;
        case 'surface':
          return <div key={i} aria-hidden="true" className={styles.slideMark} style={{ ...box, background: mark.color,
            opacity: mark.opacity, borderRadius: mark.shape === 'circle' ? '50%' : undefined }} />;
        case 'line':
          return <svg key={i} aria-hidden="true" className={styles.slideVector} viewBox={viewBox}>
            <line x1={mark.x1} y1={mark.y1} x2={mark.x2} y2={mark.y2} stroke={mark.color}
              strokeWidth={mark.thickness ?? .75} strokeDasharray={mark.dashed ? '4 3' : undefined} />
          </svg>;
        case 'polygon':
          return <svg key={i} aria-hidden="true" className={styles.slideVector} viewBox={viewBox}>
            <polygon points={mark.points.map(point => `${point.x},${point.y}`).join(' ')} fill={mark.color} />
          </svg>;
        case 'image': {
          const gradient = mark.shade && `linear-gradient(${mark.shadeDirection === 'horizontal' ? 'to right, ' : ''}
            ${(mark.shadeDirection === 'horizontal' ? pitchAtelierShade : pitchHeroShade).map(([stop, alpha]) =>
              `${mark.shade}${Math.round(alpha * 255).toString(16).padStart(2, '0')} ${stop}%`).join(', ')})`;
          return <div key={i} className={styles.slideMark} style={{ ...box, background: mark.background }}>
            {displayImage.test(mark.media.src) && <img src={mark.media.src} alt={mark.media.alt} draggable={false} referrerPolicy="no-referrer"
              style={{ objectFit: mark.media.fit ?? 'cover', objectPosition: pitchPhotoPosition(mark.media),
                filter: mark.logo === 'outlined' ? `drop-shadow(0 0 ${displaySize(1)} ${pitchHeroBrand.ink})` : undefined }} />}
            {gradient && <div className={styles.slideShade} style={{ background: gradient }} />}
          </div>;
        }
        case 'table':
          return <div key={i} className={styles.slideMark} style={{ ...box, fontSize: displaySize(pitchTypography.table) }}>
            <table className={styles.slideTable}>
              <colgroup>{mark.columns.map((column, j) =>
                <col key={j} style={{ width: `${column.width / mark.box.w * 100}%` }} />)}</colgroup>
              {mark.showHeader !== false && <thead><tr style={{ height: displaySize(mark.rowHeight) }}>
                {mark.columns.map((column, j) => <th key={j} scope="col" data-numeric={column.numeric}><DisplayText value={column.label} accent={page.palette.accent} /></th>)}
              </tr></thead>}
              <tbody>{mark.rows.map((row, j) =>
                <tr key={j} style={{ height: displaySize(mark.rowHeight) }} data-highlight={mark.highlightRows?.includes(j)}>
                  {row.map((cell, k) => <td key={k} data-numeric={mark.columns[k]?.numeric}><DisplayText value={cell} accent={page.palette.accent} /></td>)}
                </tr>)}</tbody>
            </table>
          </div>;
      }
    })}
  </article>;
}

export function PitchShareMessage({ temporary = false, language }: { temporary?: boolean; language?: PitchLanguage }) {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  return <main className={styles.unavailable}>
    <span>{tr('高力国际', 'Colliers')}</span>
    <h1>{temporary ? tr('暂时无法打开演示', 'Presentation unavailable') : tr('此分享链接已失效', 'This share link has expired')}</h1>
    <p>{temporary ? tr('请稍后刷新页面重试。', 'Refresh and try again shortly.')
      : tr('请联系项目顾问获取新的演示链接。', 'Contact your advisor for a fresh link.')}</p>
  </main>;
}

export function PitchPresentation(props: Props) {
  const { deck, mode } = props;
  const [index, setIndex] = useState(() => Math.max(0, Math.min(props.initialIndex ?? 0, deck.slides.length - 1)));
  const [notesOpen, setNotesOpen] = useState(false);
  const [clientPlaying, setClientPlaying] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [theater, setTheater] = useState(false);
  const [expired, setExpired] = useState(false);
  const frame = useRef<HTMLElement>(null);
  const wasFullscreen = useRef(false);
  const usingFullscreenButton = useRef(false);
  const playback = mode === 'studio' || clientPlaying;
  const note = mode === 'studio' && notesOpen ? plainPitchText(props.notes[index] ?? '').trim() : undefined;
  const page = deck.slides[index];
  const expiresAt = mode === 'client' ? props.expiresAt : undefined;

  useEffect(() => { frame.current?.focus(); }, [playback]);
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
    if (props.mode === 'studio') props.onExit(index);
    else setClientPlaying(false);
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
        else endPlayback();
      }
    }
    function keyDown(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : undefined;
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
        target?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return;
      if (event.key === 'Tab' && playback) {
        const buttons = frame.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        const first = buttons?.[0];
        const last = buttons?.[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      } else if (event.key === 'Escape' && playback) { event.preventDefault(); endPlayback(); }
      else if (event.key === 'ArrowRight' || (event.key === ' ' && !target?.closest('button,a'))) { event.preventDefault(); move(1); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1); }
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

  if (expired) return <PitchShareMessage language={deck.language} />;
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  const fullscreenActive = nativeFullscreen || theater || (mode === 'client' && clientPlaying);
  return <section ref={frame} tabIndex={-1} role={mode === 'studio' ? 'dialog' : undefined} aria-modal={mode === 'studio' || undefined}
    lang={deck.language === 'en' ? 'en' : 'zh-CN'} aria-label={mode === 'studio' ? tr('演示模式', 'Presentation') : tr('客户演示', 'Client presentation')} data-playing={playback} className={styles.presentation}>
    {!playback && <header className={styles.readerHeader}><span>{tr('高力国际', 'Colliers')}</span><h1>{deck.title}</h1>
      <button type="button" onClick={() => void toggleFullscreen()}><Maximize size={16} aria-hidden="true" />{tr('全屏播放', 'Play fullscreen')}</button>
    </header>}
    <div className={styles.screen} aria-label={tr('演示画布', 'Slide')}>
      <SlideFrame key={page.id} page={page} />
    </div>
    {mode === 'studio' && notesOpen && <aside className={styles.notes} aria-label="当前页讲稿备注">{note || tr('本页没有讲稿备注', 'No notes for this slide')}</aside>}
    <nav className={styles.controls} aria-label={tr('放映控制', 'Playback controls')}>
      <div className={styles.pagination}>
        <button type="button" aria-label={tr('上一页', 'Previous slide')} title={tr('上一页', 'Previous slide')} disabled={index === 0}
          onClick={() => { move(-1); frame.current?.focus(); }}><ArrowLeft size={17} aria-hidden="true" /></button>
        <span aria-live="polite" className={styles.pageNumber}>{numberLabel(index + 1)} / {numberLabel(deck.slides.length)}</span>
        <button type="button" aria-label={tr('下一页', 'Next slide')} title={tr('下一页', 'Next slide')} disabled={index === deck.slides.length - 1}
          onClick={() => { move(1); frame.current?.focus(); }}><ArrowRight size={17} aria-hidden="true" /></button>
      </div>
      {playback && <div className={styles.playbackActions}>
        {mode === 'studio' && <button type="button" aria-pressed={notesOpen} onClick={() => setNotesOpen(open => !open)}>
          <StickyNote size={16} aria-hidden="true" />{tr('讲稿备注', 'Speaker notes')}
        </button>}
        <button type="button" aria-label={fullscreenActive ? tr('退出全屏', 'Exit fullscreen') : tr('全屏', 'Fullscreen')} onClick={() => void toggleFullscreen()}>
          {fullscreenActive ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
        </button>
        <button type="button" aria-label={tr('退出演示', 'Exit presentation')} title={tr('退出演示', 'Exit presentation')} onClick={endPlayback}><X size={18} aria-hidden="true" /></button>
      </div>}
    </nav>
  </section>;
}
