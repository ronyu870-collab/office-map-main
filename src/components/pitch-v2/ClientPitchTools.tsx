'use client';

import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { forgetTourDraft, localTourExpiry, readTourDraft, rememberTourAttempt, storeTourDraft, tourAttemptKey, TOUR_DRAFT_LIFETIME, tourFields } from './localTourDraft';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { calculateClientTrial, contiguousClientFloors, trialLimits, type ClientFloors, type CostInteraction } from '@/src/lib/pitch-v2/client-interactions';
import { tourRequestSchema, tourSlotLabels, tourSlots } from '@/src/lib/pitch-v2/client-share';
import { chartNumber, layoutChartGraphic, signedChartNumber } from '@/src/lib/pitch-v2/commercial-graphics';
import { pitchCopy, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { boxStyle } from './SlideFrame';
import styles from './presentation.module.css';

type Page = PresentationDeck['slides'][number];
type Trial = { areaSqm: number; freeMonths: number };

export function ClientTrialControls({ model, trial, onChange, language, trialScope }: {
  trialScope?: string; model: CostInteraction; trial?: Trial; onChange: (value?: Trial) => void; language?: PitchLanguage;
}) {
  const limits = trialLimits(model);
  const selection = trial ?? { areaSqm: limits.areaSqm, freeMonths: limits.freeMonths };
  const [editing, setEditing] = useState(false);
  const draft = useFormDraft({
    form: formDraft('pitchCalculator', trialScope ?? 'preview'), enabled: !!trialScope && editing,
    value: selection, dirty: !!trial, matchLoaded: true,
    onRecover: ({ areaSqm, freeMonths }) => {
      if (!(areaSqm >= limits.minArea && areaSqm <= limits.maxArea &&
        freeMonths >= limits.freeMonths + limits.minFreeDelta && freeMonths <= limits.freeMonths + limits.maxFreeDelta)) {
        throw new Error('试算范围已更新，请重新填写。');
      }
      onChange({ areaSqm, freeMonths });
    },
  });
  const freeOffset = limits.relativeFreeMonths ? limits.freeMonths : 0;
  const freeValue = selection.freeMonths - freeOffset;
  const freeMin = limits.freeMonths + limits.minFreeDelta - freeOffset;
  const freeMax = limits.freeMonths + limits.maxFreeDelta - freeOffset;
  const freeLabel = limits.relativeFreeMonths ? pitchCopy(language, '免租增减', 'Rent-free adjustment') : pitchCopy(language, '免租月数', 'Rent-free months');
  const freeAmount = (limits.relativeFreeMonths ? signedChartNumber(freeValue) : chartNumber(freeValue)) + (language === 'en' ? ' mo' : ' 个月');
  const changed = selection.areaSqm !== limits.areaSqm || selection.freeMonths !== limits.freeMonths;
  return <><div className={styles.trialBar} onFocus={() => setEditing(true)} onChange={() => setEditing(true)} role="group" aria-label={pitchCopy(language, '现场试算', 'Cost calculator')}>
    <label><span>{pitchCopy(language, '面积', 'Area')} <output>{chartNumber(selection.areaSqm)} ㎡</output></span>
      <input type="range" aria-label={pitchCopy(language, '面积', 'Area')} min={limits.minArea} max={limits.maxArea} step="any"
        value={selection.areaSqm} onChange={event => onChange({ ...selection, areaSqm: Math.round(event.target.valueAsNumber * 100) / 100 })} />
    </label>
    <label><span>{freeLabel} <output>{freeAmount}</output></span>
      <input type="range" aria-label={freeLabel} aria-valuetext={freeAmount} min={freeMin} max={freeMax} step="any"
        value={freeValue} onChange={event => {
          const value = Math.max(freeMin, Math.min(freeMax, Math.round(event.target.valueAsNumber * 2) / 2));
          onChange({ ...selection, freeMonths: freeOffset + value });
        }} />
    </label>
    {changed && <button type="button" onClick={() => onChange()}>{pitchCopy(language, '恢复原方案', 'Restore original')}</button>}
  </div><FormDraftPanel draft={draft} /></>;
}

export function clientTrialPage(page: Page, model: CostInteraction, trial: Trial | undefined, language?: PitchLanguage): Page {
  const baseline = trialLimits(model);
  if (!trial || trial.areaSqm === baseline.areaSqm && trial.freeMonths === baseline.freeMonths) return page;
  const { chart, net } = calculateClientTrial(model, trial, language);
  const { palette } = page;
  const { box, kind } = model;
  const colors = { palette: { ...palette, secondary: palette.ink, surface: palette.canvas }, chartColors: [palette.ink, palette.accent, palette.line, palette.accent] as const,
    highlightSoft: palette.soft, language };
  const heading = pitchCopy(language, '试算三年总支出（万元）', 'Estimated three-year cost (RMB 10k)');
  const rail = kind === 'cost-waterfall' ? model.netBox ?? { x: box.x + box.w * .53, y: box.y, w: box.w * .46, h: 21 } : undefined;
  const labels: Page['marks'] = [
    ...(kind === 'cost-waterfall' ? [] : [{ kind: 'text' as const, text: heading, box: { ...box, h: 20 },
      size: 14, color: palette.ink, align: 'left' as const, bold: true }]),
    ...(rail && net !== undefined ? [{ kind: 'surface' as const, box: rail, color: palette.canvas },
      { kind: 'text' as const, text: pitchCopy(language, '试算净变动', 'Estimated net change') + ' ' + signedChartNumber(net) + ' ' + chart.unit,
        box: rail, size: 14, color: palette.ink, align: 'right' as const, bold: true }] : []),
  ];
  return { ...page, marks: [...page.marks, { kind: 'surface', box, color: palette.canvas },
    ...layoutChartGraphic(chart, box, colors), ...labels] };
}

export function ClientFloorDetails({ floors, language }: { floors: ClientFloors; language?: PitchLanguage }) {
  const [floor, setFloor] = useState<ClientFloors[number]>();
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const detailId = useId();

  useEffect(() => {
    if (!floor) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !group.current?.contains(event.target)) setFloor(undefined);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setFloor(undefined);
      trigger.current?.focus();
    }
    document.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape, true);
    };
  }, [floor]);

  const contiguous = floor && contiguousClientFloors(floors, floor);
  return <div ref={group} className={styles.floorTargets}>
    {floors.map((item, index) => <button key={index} type="button" className={styles.floorTarget} style={boxStyle(item.box)}
      aria-label={item.label} aria-expanded={item === floor} aria-controls={item === floor ? detailId : undefined}
      onClick={event => { trigger.current = event.currentTarget; setFloor(item === floor ? undefined : item); }} />)}
    {floor && <aside id={detailId} className={styles.floorDetail} role="status" style={{
      left: `clamp(8px, ${(floor.box.x + floor.box.w * .55) / 9.6}%, calc(100% - min(258px, 81%) - 8px))`,
      top: `${((floor.box.y < 270 ? floor.box.y + floor.box.h : floor.box.y) / 5.4)}%`,
      transform: floor.box.y < 270 ? 'translateY(5px)' : 'translateY(calc(-100% - 5px))',
    }}>
      <strong>{floor.label}</strong>
      <span>{floor.area === undefined ? '—' : chartNumber(floor.area) + ' ㎡'} · {
        floor.status === 'target' ? pitchCopy(language, '目标整层', 'Target floor') : pitchCopy(language, '可租', 'Available')}</span>
      <span>{pitchCopy(language, '连片', 'Contiguous')} · {contiguous ?? '—'}</span>
    </aside>}
  </div>;
}

export function shareAccessDenied(response: Response) {
  return [403, 404, 410].includes(response.status);
}

export function useShareTelemetry(shareId: string | undefined, page: number, expired: boolean, onRevoked: () => void) {
  const visit = useRef<string>(undefined);
  const remainder = useRef(new Map<number, number>());
  useEffect(() => {
    if (!shareId || expired || isImpersonationReadOnly()) return;
    let visitId: string;
    try { visitId = visit.current ??= crypto.randomUUID(); }
    catch { return; }
    let start = document.visibilityState === 'hidden' ? undefined : performance.now();
    let recorded = false;

    function report() {
      // Recheck on every heartbeat, pagehide and effect cleanup, including
      // the unmount caused by another tab starting a simulation.
      if (start === undefined || isImpersonationReadOnly()) return;
      const now = performance.now();
      const elapsed = Math.max(0, now - start) + (remainder.current.get(page) ?? 0);
      const seconds = Math.min(3600, Math.floor(elapsed / 1000));
      remainder.current.set(page, elapsed % 1000);
      start = now;
      if (recorded && !seconds) return;
      recorded = true;
      try {
        void fetch(`/api/intelligence/pitch/shared/${shareId}/telemetry`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visitId, requestId: crypto.randomUUID(), page, seconds }), keepalive: true,
        }).then(response => { if (shareAccessDenied(response)) onRevoked(); }).catch(() => {});
      } catch { /* A heartbeat must never interrupt the reader. */ }
    }
    function visibility() {
      if (document.visibilityState === 'hidden') {
        report();
        start = undefined;
      } else if (start === undefined) {
        start = performance.now();
        report();
      }
    }
    function hide() {
      report();
      start = undefined;
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted && document.visibilityState !== 'hidden') visibility();
    }
    report();
    const timer = window.setInterval(report, 15_000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    return () => {
      hide();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
    };
  }, [shareId, page, expired, onRevoked]);
}

export function TourBooking({ shareId, buildings, language, booked, onBooked, onRevoked, attempts }: {
  shareId: string; buildings: string[]; language?: PitchLanguage; booked: boolean; onBooked: () => void; onRevoked: () => void; attempts: RefObject<Map<string, string>>;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);

  const element = useRef<HTMLFormElement>(null);
  const [until, setUntil] = useState(0);
  const [retryUntil, setRetryUntil] = useState(0);
  const [feedback, setFeedback] = useState('');
  const generation = useRef(0);
  const restoring = useRef<Promise<void> | undefined>(undefined);
  const submission = useRef<AbortController | undefined>(undefined);

  const clearAttempts = useCallback((cache: Map<string, string>, unmounting = false) => {
    generation.current++;
    cache.clear();
    restoring.current = undefined;
    if (!unmounting) setRetryUntil(0);
  }, []);

  useEffect(() => {
    const cache = attempts.current;
    return () => {
      clearAttempts(cache, true);
      submission.current?.abort();
    };
  }, [attempts, clearAttempts, shareId]);

  useEffect(() => {
    let timer: number | undefined;
    const checkExpiry = () => {
      window.clearTimeout(timer);
      const expiry = localTourExpiry(shareId);
      const expired = until && !expiry;
      if (expired || (retryUntil && retryUntil <= Date.now())) clearAttempts(attempts.current);
      if (expired) {
        setUntil(0);
        setFeedback(pitchCopy(language, '本页暂存已到期。', 'The local copy expired.'));
      }
      const next = Math.min(expiry || Infinity, retryUntil || Infinity);
      if (next > Date.now() && Number.isFinite(next)) timer = window.setTimeout(checkExpiry, Math.max(1, next - Date.now()));
    };
    checkExpiry();
    window.addEventListener('pageshow', checkExpiry);
    document.addEventListener('visibilitychange', checkExpiry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pageshow', checkExpiry);
      document.removeEventListener('visibilitychange', checkExpiry);
    };
  }, [until, retryUntil, shareId, language, attempts, clearAttempts]);

  function keepLocal(expiry: number, requestId?: string, form: HTMLFormElement | FormData | null = element.current) {
    if (!form || !storeTourDraft(shareId, form, expiry, requestId)) {
      // A failed optional write must not discard an in-flight submission ID.
      // Remove any stale copy and keep the bounded retry cache in memory only.
      forgetTourDraft(shareId);
      setUntil(0);
      setFeedback(tr('未能暂存本次输入，请保留页面并核对内容。', 'Could not save these details. Keep this page open.'));
      return;
    }
    setUntil(expiry);
    setFeedback(tr('已暂存在本标签页。', 'Saved in this tab.'));
  }
  function clearLocal() {
    clearAttempts(attempts.current);
    setUntil(0);
    setFeedback(forgetTourDraft(shareId) ? tr('已清除本页暂存。', 'Local copy removed.')
      : tr('无法清除暂存，请关闭标签页。', 'Close this tab to remove the local copy.'));
  }
  function restoreLocal() {
    const saved = readTourDraft(shareId, buildings);
    if (!element.current || !saved) {
      setFeedback(tr('本标签页没有可恢复的预约。', 'No saved details in this tab.'));
      return;
    }
    for (const key of tourFields) {
      const input = element.current.elements.namedItem(key);
      if (input instanceof HTMLInputElement || input instanceof HTMLSelectElement) input.value = saved.fields[key];
    }
    const requestId = saved.requestId;
    if (requestId) {
      const version = generation.current;
      const expiry = saved.until;
      setRetryUntil(previous => Math.min(previous || Infinity, expiry));
      restoring.current = tourAttemptKey(shareId, { ...saved.fields, buildings: saved.buildings }).then(digest => {
        if (version === generation.current && Date.now() < expiry) rememberTourAttempt(attempts.current, digest, requestId);
      }).catch(() => undefined);
    }
    setSelected(saved.buildings);
    setFeedback(tr('已找回，请核对后自行提交。', 'Review your details before submitting.'));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || isImpersonationReadOnly()) return;
    setError('');
    const form = new FormData(event.currentTarget);
    const payload = { buildings: [...selected].sort(), slot: form.get('slot'),
      company: String(form.get('company') ?? '').trim() || undefined,
      name: String(form.get('name') ?? '').trim(), contact: String(form.get('contact') ?? '').trim() };
    const controller = new AbortController();
    submission.current = controller;
    pending.current = true;
    setBusy(true);
    const version = generation.current;
    const defaultError = tr('暂时无法提交，请重试', 'Could not submit. Try again.');
    try {
      const [digest] = await Promise.all([tourAttemptKey(shareId, payload), restoring.current]);
      if (controller.signal.aborted || version !== generation.current || isImpersonationReadOnly()) return;
      const now = Date.now();
      if (retryUntil && retryUntil <= now) clearAttempts(attempts.current);
      const requestId = attempts.current.get(digest) ?? crypto.randomUUID();
      const parsed = tourRequestSchema.safeParse({ ...payload, requestId });
      if (!parsed.success) {
        setError(tr('请选择 1–2 栋楼宇，并填写时段和联系方式', 'Select 1–2 buildings and enter your preferred time and contact.'));
        return;
      }
      rememberTourAttempt(attempts.current, digest, requestId);
      setRetryUntil(Math.min(retryUntil > now ? retryUntil : now + TOUR_DRAFT_LIFETIME, until > now ? until : Infinity));
      if (until > now) keepLocal(until, requestId, form);
      const response = await withRequestTimeout(10_000, controller.signal, signal =>
        fetch(`/api/intelligence/pitch/shared/${shareId}/tour-request`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed.data), signal,
        }));
      if (controller.signal.aborted) return;
      if (response.ok) { clearAttempts(attempts.current); forgetTourDraft(shareId); setUntil(0); onBooked(); }
      else if (shareAccessDenied(response)) {
        clearAttempts(attempts.current);
        forgetTourDraft(shareId);
        setUntil(0);
        onRevoked();
      }
      else setError(response.status === 429 ? tr('预约提交过于频繁，请稍后重试', 'Too many tour requests. Try again later.') : defaultError);
    } catch {
      if (!controller.signal.aborted) setError(defaultError);
    } finally {
      if (submission.current === controller) {
        submission.current = undefined;
        pending.current = false;
        setBusy(false);
      }
    }
  }

  if (booked) return <p role="status" className={styles.tourConfirmation}>{tr('已收到您的看房预约，顾问将与您确认时间。', 'Received. Your advisor will be in touch.')}</p>;
  return <details className={styles.tourBooking}>
    <summary>{tr('预约看房', 'Book a tour')}</summary>
    <form ref={element} onSubmit={submit} className={styles.tourForm}
      onChange={event => { if (until && event.target.getAttribute('name')) keepLocal(until); }}>
      <fieldset disabled={busy}>
        <legend>{tr('候选楼宇（选 1–2 栋）', 'Buildings (choose 1–2)')}</legend>
        <div className={styles.tourBuildings}>{buildings.map(building => <label key={building}>
          <input name="building" value={building} type="checkbox" checked={selected.includes(building)} disabled={selected.length === 2 && !selected.includes(building)}
            onChange={event => setSelected(current => event.target.checked ? [...current, building] : current.filter(item => item !== building))} />
          {building}
        </label>)}</div>
      </fieldset>
      <div className={styles.tourFields}>
        <label>{tr('意向时段', 'Preferred time')}<select name="slot" defaultValue="" required disabled={busy}>
          <option value="" disabled>{tr('选择时段', 'Choose a time')}</option>
          {tourSlots.map(slot => <option key={slot} value={slot}>{tr(tourSlotLabels[slot][0], tourSlotLabels[slot][1])}</option>)}
        </select></label>
        <label>{tr('姓名', 'Name')}<input name="name" autoComplete="name" maxLength={60} required disabled={busy} /></label>
        <label>{tr('公司（选填）', 'Company (optional)')}<input name="company" autoComplete="organization" maxLength={100} disabled={busy} /></label>
        <label>{tr('手机号或微信', 'Phone or WeChat')}<input name="contact" minLength={3} maxLength={120} required disabled={busy} /></label>
      </div>
      <div className={styles.tourPrivacy}>
        <span>{tr('提交后，顾问将收到您的预约资料，用于联系和安排看房。默认不在此设备保存。', 'Only when you submit will your advisor receive these details to arrange a tour. Local saving is off by default.')}</span>
        <label><input type="checkbox" disabled={busy} checked={!!until}
          onChange={event => event.target.checked ? keepLocal(Date.now() + TOUR_DRAFT_LIFETIME) : clearLocal()} />
          {tr('同意在本标签页暂存预约资料 30 分钟（含联系方式）', 'Keep a local copy in this tab for 30 minutes, including contact details')}</label>
        <div><button type="button" disabled={busy} onClick={restoreLocal}>{tr('找回本页暂存', 'Restore local copy')}</button>
          <button type="button" disabled={busy} onClick={clearLocal}>{tr('清除暂存', 'Remove local copy')}</button></div>
        {feedback && <span role="status">{feedback}</span>}
      </div>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={!selected.length || busy}>{busy ? tr('提交中…', 'Sending…') : tr('提交预约', 'Request tour')}</button>
    </form>
  </details>;
}
