'use client';

import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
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

export function ClientTrialControls({ model, trial, onChange, language }: {
  model: CostInteraction; trial?: Trial; onChange: (value?: Trial) => void; language?: PitchLanguage;
}) {
  const limits = trialLimits(model);
  const selection = trial ?? { areaSqm: limits.areaSqm, freeMonths: limits.freeMonths };
  const freeOffset = limits.relativeFreeMonths ? limits.freeMonths : 0;
  const freeValue = selection.freeMonths - freeOffset;
  const freeMin = limits.freeMonths + limits.minFreeDelta - freeOffset;
  const freeMax = limits.freeMonths + limits.maxFreeDelta - freeOffset;
  const freeLabel = limits.relativeFreeMonths ? pitchCopy(language, '免租增减', 'Rent-free adjustment') : pitchCopy(language, '免租月数', 'Rent-free months');
  const freeAmount = (limits.relativeFreeMonths ? signedChartNumber(freeValue) : chartNumber(freeValue)) + (language === 'en' ? ' mo' : ' 个月');
  const changed = selection.areaSqm !== limits.areaSqm || selection.freeMonths !== limits.freeMonths;
  return <div className={styles.trialBar} role="group" aria-label={pitchCopy(language, '现场试算', 'Cost calculator')}>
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
  </div>;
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || isImpersonationReadOnly()) return;
    setError('');
    const form = new FormData(event.currentTarget);
    const payload = { buildings: [...selected].sort(), slot: form.get('slot'),
      company: String(form.get('company') ?? '').trim() || undefined,
      name: String(form.get('name') ?? '').trim(), contact: String(form.get('contact') ?? '').trim() };
    const key = JSON.stringify(payload);
    const defaultError = tr('暂时无法提交，请重试', 'Could not submit. Try again.');
    try {
      const requestId = attempts.current.get(key) ?? crypto.randomUUID();
      const parsed = tourRequestSchema.safeParse({ ...payload, requestId });
      if (!parsed.success) {
        setError(tr('请选择 1–2 栋楼宇，并填写时段和联系方式', 'Select 1–2 buildings and enter your preferred time and contact.'));
        return;
      }
      attempts.current.set(key, requestId);
      pending.current = true;
      setBusy(true);
      const response = await withRequestTimeout(10_000, undefined, signal =>
        fetch(`/api/intelligence/pitch/shared/${shareId}/tour-request`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed.data), signal,
        }));
      if (response.ok) { attempts.current.clear(); onBooked(); }
      else if (shareAccessDenied(response)) onRevoked();
      else setError(response.status === 429 ? tr('预约提交过于频繁，请稍后重试', 'Too many tour requests. Try again later.') : defaultError);
    } catch {
      setError(defaultError);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (booked) return <p role="status" className={styles.tourConfirmation}>{tr('已收到您的看房预约，顾问将与您确认时间。', 'Received. Your advisor will be in touch.')}</p>;
  return <details className={styles.tourBooking}>
    <summary>{tr('预约看房', 'Book a tour')}</summary>
    <form onSubmit={submit} className={styles.tourForm}>
      <fieldset disabled={busy}>
        <legend>{tr('候选楼宇（选 1–2 栋）', 'Buildings (choose 1–2)')}</legend>
        <div className={styles.tourBuildings}>{buildings.map(building => <label key={building}>
          <input type="checkbox" checked={selected.includes(building)} disabled={selected.length === 2 && !selected.includes(building)}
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
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={!selected.length || busy}>{busy ? tr('提交中…', 'Sending…') : tr('提交预约', 'Request tour')}</button>
    </form>
  </details>;
}
