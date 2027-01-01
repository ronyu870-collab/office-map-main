'use client';

import { ArrowLeft, ArrowRight, Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import { pitchCopy } from '@/src/lib/pitch-v2/locale';
import { presenterDeckSchema, type PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { presenterChannel } from '@/src/lib/pitch-v2/presenter-sync';
import { pitchSharePath } from '@/src/lib/pitch-shared/workspace/shareLink';
import { SlideFrame } from './SlideFrame';
import styles from './presentation.module.css';

type PresenterData = { deck: PresentationDeck; notes: (string | undefined)[]; index: number };
type Connection = { popup: Window; channel: ReturnType<typeof presenterChannel>; close: () => void };

// Focused long notes still need the browser's native page scrolling.
export function presentationPageStep(event: KeyboardEvent) {
  if (event.shiftKey || (event.key !== 'PageDown' && event.key !== 'PageUp')) return 0;
  const target = event.target;
  if (target instanceof HTMLElement && target.hasAttribute('data-pitch-notes')) {
    // Narrow screens scroll the outer presenter instead of a capped notes panel.
    const viewport = target.closest<HTMLElement>('[data-presenter-scroll]');
    if (target.scrollHeight > target.clientHeight || (viewport && viewport.scrollHeight > viewport.clientHeight)) return 0;
  }
  return event.key === 'PageDown' ? 1 : -1;
}

export function usePitchPresenter(deck: PresentationDeck, notes: PresenterData['notes'] | undefined, index: number,
  onPage: (index: number) => void) {
  const connection = useRef<Connection>(undefined);
  const current = useRef({ deck, notes, index, onPage });
  const [inline, setInline] = useState(false);
  useEffect(() => {
    current.current = { deck, notes, index, onPage };
    connection.current?.channel.send({ kind: 'page', index });
  }, [deck, notes, index, onPage]);
  useEffect(() => {
    function close() { connection.current?.close(); }
    window.addEventListener('pagehide', close);
    return () => { window.removeEventListener('pagehide', close); close(); };
  }, []);

  function open() {
    if (!notes) return;
    if (inline) { setInline(false); return; }
    try {
      if (connection.current && !connection.current.popup.closed) {
        connection.current.popup.focus();
        return;
      }
      connection.current?.close();
      const session = crypto.randomUUID();
      const popup = window.open(`/intelligence/pitch/presenter#${session}`, `pitch-presenter-${session}`,
        'popup,width=1180,height=820,resizable=yes,scrollbars=yes');
      if (!popup || popup.closed) { setInline(true); return; }
      const channel = presenterChannel(session, message => {
        if (message.kind === 'navigate' && message.index < current.current.deck.slides.length) current.current.onPage(message.index);
      });
      function ready(event: MessageEvent) {
        if (event.origin !== window.location.origin || event.source !== popup ||
          event.data?.kind !== 'pitch-presenter-ready' || event.data?.session !== session) return;
        const { deck, notes, index } = current.current;
        popup?.postMessage({ kind: 'pitch-presenter-content', session, deck, notes, index }, window.location.origin);
      }
      window.addEventListener('message', ready);
      connection.current = { popup, channel, close: () => {
        window.removeEventListener('message', ready);
        channel.close();
        popup.close();
        connection.current = undefined;
      } };
    } catch {
      setInline(true);
    }
  }
  return {
    inline, setInline, open,
    hasWindow: () => Boolean(connection.current && !connection.current.popup.closed),
    close: () => connection.current?.close(),
  };
}

function PresenterTimer({ language }: { language: PresentationDeck['language'] }) {
  const [elapsed, setElapsed] = useState(0);
  const [started, setStarted] = useState<number>();
  const [tick, setTick] = useState(0);
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  useEffect(() => {
    if (started === undefined) return;
    const timer = window.setInterval(() => setTick(performance.now()), 200);
    return () => window.clearInterval(timer);
  }, [started]);
  const seconds = Math.floor((elapsed + (started === undefined ? 0 : Math.max(0, tick - started))) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return <div className={styles.presenterTimer}>
    <output aria-label={tr('演讲计时', 'Presentation timer')}>{pad(Math.floor(seconds / 60))}:{pad(seconds % 60)}</output>
    <button type="button" aria-label={started === undefined ? tr('开始', 'Start') : tr('暂停', 'Pause')}
      title={started === undefined ? tr('开始', 'Start') : tr('暂停', 'Pause')} onClick={() => {
        const now = performance.now();
        if (started === undefined) { setTick(now); setStarted(now); }
        else { setElapsed(value => value + now - started); setStarted(undefined); }
      }}>{started === undefined ? <Play size={17} /> : <Pause size={17} />}</button>
    <button type="button" aria-label={tr('归零', 'Reset')} title={tr('归零', 'Reset')} onClick={() => {
      setElapsed(0);
      if (started !== undefined) { const now = performance.now(); setTick(now); setStarted(now); }
    }}><RotateCcw size={17} /></button>
  </div>;
}

export function PresenterView({ deck, notes, index, onPage }: PresenterData & { onPage: (index: number) => void }) {
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  const current = deck.slides[index];
  const next = deck.slides[index + 1];
  const note = plainPitchText(notes[index] ?? '').trim();
  return <section className={styles.presenter} aria-label={tr('提词屏', 'Presenter view')} lang={deck.language === 'en' ? 'en' : 'zh-CN'}>
    <div className={styles.presenterPreviews}>
      <figure><figcaption>{tr('当前页', 'Current slide')} · {index + 1}/{deck.slides.length}</figcaption>
        <SlideFrame page={current} thumbnail />
      </figure>
      <figure><figcaption>{tr('下一页', 'Next slide')}</figcaption>
        {next ? <SlideFrame page={next} thumbnail /> : <div className={styles.presenterLast}>{tr('最后一页', 'Last slide')}</div>}
      </figure>
    </div>
    <div className={styles.presenterNotes} data-pitch-notes tabIndex={0} aria-label={tr('演讲备注', 'Speaker notes')} key={index}>
      {note || tr('本页无讲稿', 'No notes for this slide')}
    </div>
    <div className={styles.presenterBar}>
      <PresenterTimer language={deck.language} />
      <div className={styles.presenterPageButtons}>
        <button type="button" aria-label={tr('上一页', 'Previous slide')} disabled={index === 0} onClick={() => onPage(index - 1)}><ArrowLeft size={22} /></button>
        <button type="button" aria-label={tr('下一页', 'Next slide')} disabled={!next} onClick={() => onPage(index + 1)}><ArrowRight size={22} /></button>
      </div>
    </div>
  </section>;
}

export function PitchPresenterWindow() {
  const [data, setData] = useState<PresenterData>();
  const channel = useRef<ReturnType<typeof presenterChannel>>(undefined);

  useEffect(() => {
    const session = window.location.hash.slice(1);
    const opener = window.opener as Window | null;
    if (!opener || !pitchSharePath(session)) return;
    const link = presenterChannel(session, message => {
      if (message.kind === 'page') setData(current => current && message.index < current.deck.slides.length
        ? { ...current, index: message.index } : current);
    });
    channel.current = link;
    function provision(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== opener ||
        event.data?.kind !== 'pitch-presenter-content' || event.data?.session !== session) return;
      const deck = presenterDeckSchema.safeParse(event.data.deck);
      const { notes, index } = event.data;
      if (!deck.success || !Number.isInteger(index) || index < 0 || index >= deck.data.slides.length ||
        !Array.isArray(notes) || notes.length > deck.data.slides.length ||
        notes.some(note => note !== undefined && typeof note !== 'string')) return;
      setData({ deck: deck.data, notes, index });
      window.removeEventListener('message', provision);
    }
    window.addEventListener('message', provision);
    opener.postMessage({ kind: 'pitch-presenter-ready', session }, window.location.origin);
    return () => { link.close(); window.removeEventListener('message', provision); channel.current = undefined; };
  }, []);

  function navigate(index: number) {
    if (!data || index < 0 || index >= data.deck.slides.length) return;
    setData({ ...data, index });
    channel.current?.send({ kind: 'navigate', index });
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (!data || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
      const step = presentationPageStep(event);
      if (!step && !['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      navigate(data.index + (step || (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1)));
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });

  return <main className={styles.presenterWindow} data-presenter-scroll>
    {data ? <PresenterView {...data} onPage={navigate} /> : <p role="status">请从演示模式打开提词屏</p>}
  </main>;
}
