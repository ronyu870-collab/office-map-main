'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Dialog } from '@/src/components/ui';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { rolloverOpened, rolloverPreview, type RolloverOpened, type RolloverOperation, type RolloverPreview } from '@/src/lib/quarterlyRollover';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { supabase } from '@/src/services/supabaseClient';
import { authorizeCriticalExport } from '@/src/utils/criticalExport';

const endpoint = '/api/admin/quarterly-rollover';
const steps = ['本季收数体检', '核定写入正式指标', '开启下一季度'] as const;
const periodText = (year: number, quarter: number) => `${year} 年第 ${quarter} 季度`;
const csvCell = (value: string) => `"${(/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value).replaceAll('"', '""')}"`;

class RolloverError extends Error {
  constructor(message: string, readonly stale: boolean) { super(message); }
}

async function requestRollover(operation?: RolloverOperation, signal?: AbortSignal): Promise<unknown> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('登录已失效，请重新登录');
  signal?.throwIfAborted();
  const response = await fetch(endpoint, {
    method: operation ? 'POST' : 'GET',
    cache: 'no-store',
    headers: withImpersonationHeaders({
      Authorization: `Bearer ${session.access_token}`,
      ...(operation ? { 'Content-Type': 'application/json' } : {}),
    }),
    body: operation ? JSON.stringify(operation) : undefined,
    signal,
  });
  const body = await response.json();
  if (!response.ok) throw new RolloverError(body.error || '季度操作失败，请重试', body.stale === true);
  return body;
}

const fields = [
  ['total_area', '面积（㎡）'], ['vacant_area', '空置面积（㎡）'], ['vacancy_rate', '空置率（%）'],
  ['asking_rent', '报价'], ['management_fee', '物业费'], ['face_rent', '面价'],
  ['rent_free_period', '免租期（月）'], ['net_effective_rent', '净有效租金'],
] as const;

function PreviewSamples({ samples }: { samples: RolloverPreview['samples'] }) {
  if (!samples.length) return <p className="text-sm">当前没有待新增或更新的指标。</p>;
  return <details className="border-y border-[var(--cd-color-border)] py-3" open>
    <summary className="cursor-pointer text-sm font-medium">查看字段抽样（{samples.length} 栋）</summary>
    <div className="mt-2 space-y-3">
      {samples.map(sample => <section key={sample.buildingId} className="border-t border-[var(--cd-color-border)] pt-3">
        <h3 className="text-sm font-semibold">{sample.buildingName} · {sample.operation === 'insert' ? '新增' : '更新'}</h3>
        <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
          {fields.map(([key, label]) => {
            const previous = sample.previous?.[key];
            const next = sample.metrics[key];
            const format = (value: number | null | undefined) => value == null ? '—'
              : (key === 'vacancy_rate' ? value * 100 : value).toLocaleString('zh-CN', { maximumFractionDigits: 4 });
            return <div key={key} className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-[var(--cd-color-text-secondary)]">{label}</dt>
              <dd className="tabular-nums">{sample.previous && previous !== next && <>{format(previous)} → </>}{format(next)}</dd>
            </div>;
          })}
        </dl>
      </section>)}
    </div>
  </details>;
}

export function QuarterlyRolloverWizard({ onOpened }: { onOpened: (result: RolloverOpened) => void }) {
  const { isImpersonating, isStopping } = useImpersonation();
  if (isImpersonating || isStopping) return <p role="status" className="text-sm">请退出用户模拟后使用季度结转向导。</p>;
  return <RolloverSteps onOpened={onOpened} />;
}

function RolloverSteps({ onOpened }: { onOpened: (result: RolloverOpened) => void }) {
  const [plan, setPlan] = useState<RolloverPreview | null>(null);
  const [done, setDone] = useState<RolloverOpened | null>(null);
  const [step, setStep] = useState(0);
  const [request, setRequest] = useState(0);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmGaps, setConfirmGaps] = useState(false);
  const [confirm, setConfirm] = useState<'publish' | 'open' | null>(null);
  const [exporting, setExporting] = useState(false);
  const actionInFlight = useRef(false);
  const stepTitle = useRef<HTMLHeadingElement>(null);
  const focusOnStep = useRef(false);

  function goToStep(index: number) {
    focusOnStep.current = true;
    setStep(index);
  }

  useEffect(() => {
    if (!focusOnStep.current) return;
    focusOnStep.current = false;
    stepTitle.current?.focus();
  }, [step, done]);

  useEffect(() => {
    const controller = new AbortController();
    void requestRollover(undefined, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPlan(rolloverPreview.parse(result));
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '收数体检失败，请重试');
    }).finally(() => {
      if (!controller.signal.aborted) setReading(false);
    });
    return () => controller.abort();
  }, [request]);

  function refresh() {
    setReading(true);
    setPlan(null);
    setConfirmGaps(false);
    setError('');
    goToStep(0);
    setRequest(value => value + 1);
  }

  async function submit(action: 'publish' | 'open') {
    if (!plan || actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const base = { year: plan.year, quarter: plan.quarter, version: plan.version };
      if (action === 'publish') {
        const next = rolloverPreview.parse(await requestRollover({ ...base, action }));
        setPlan(next);
        goToStep(2);
      } else {
        const result = rolloverOpened.parse(await requestRollover({ ...base, action, confirmGaps }));
        focusOnStep.current = true;
        setDone(result);
        onOpened(result);
      }
      setConfirm(null);
    } catch (reason) {
      setConfirm(null);
      if (reason instanceof RolloverError && reason.stale) refresh();
      setError(reason instanceof Error ? reason.message : '季度操作失败，请重试');
    } finally {
      actionInFlight.current = false;
      setBusy(false);
    }
  }

  async function exportGaps() {
    if (!plan || exporting) return;
    setError('');
    setExporting(true);
    try {
      await authorizeCriticalExport('EXPORT_DATA', 'quarterly-rollover-gaps', plan.gaps.length, 'csv');
      const rows = [
        ['楼宇', '负责人', '已有正式指标'],
        ...plan.gaps.map(gap => [gap.buildingName, gap.owners.join('、'), gap.hasComparison ? '是' : '否']),
      ];
      const file = new Blob(['\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const { saveAs } = await import('file-saver');
      saveAs(file, `${plan.year}Q${plan.quarter}-收数缺口.csv`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '缺口清单导出失败，请重试');
    } finally {
      setExporting(false);
    }
  }

  if (done) return <section aria-labelledby="quarterly-rollover-done" className="space-y-3">
    <h2 id="quarterly-rollover-done" tabIndex={-1} ref={stepTitle} className="text-lg font-semibold">
      已开启{periodText(done.year, done.quarter)}
    </h2>
    <p role="status" className="text-sm">已结转 {done.futureAssignmentsCreated} 条未来供应分配。原季度草稿和提交可按原期次查看。</p>
  </section>;

  return <section aria-labelledby="quarterly-rollover-heading" className="mx-auto max-w-5xl space-y-5 text-[var(--cd-color-text-primary)]">
    <header className="space-y-2">
      <h2 id="quarterly-rollover-heading" className="text-lg font-semibold">季度收数结转与切季</h2>
      {plan && <p className="text-sm text-[var(--cd-color-text-secondary)]">当前填报周期 · {periodText(plan.year, plan.quarter)}</p>}
    </header>
    <ol aria-label="结转步骤" className="flex flex-wrap gap-x-5 gap-y-2 border-b border-[var(--cd-color-border)] pb-3 text-sm">
      {steps.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}
        className={index === step ? 'font-semibold text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-secondary)]'}>
        {index + 1}. {label}
      </li>)}
    </ol>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {reading && <p role="status" className="text-sm">正在读取本季提交与正式指标…</p>}
    {!reading && !plan && <Button variant="secondary" onClick={refresh}>重新体检</Button>}
    {plan && !reading && <div className="space-y-4">
      <h3 ref={stepTitle} tabIndex={-1} className="text-base font-semibold">{steps[step]}</h3>
      {step === 0 && <>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm tabular-nums">
          {([['应填楼宇', plan.assigned], ['已有有效提交', plan.submitted], ['已锁定正式指标', plan.locked]] as const)
            .map(([label, value]) => <div className="flex gap-2" key={label}><dt>{label}</dt><dd className="font-semibold">{value} 栋</dd></div>)}
        </dl>
        {plan.gaps.length > 0 ? <details className="border-y border-[var(--cd-color-border)] py-3">
          <summary className="cursor-pointer text-sm font-medium">尚未提交的楼宇（{plan.gaps.length} 栋）</summary>
          <Button className="my-3" size="sm" variant="secondary" disabled={exporting} onClick={() => void exportGaps()}>
            {exporting ? '正在导出…' : '导出缺口清单'}
          </Button>
          <ul className="max-h-72 divide-y divide-[var(--cd-color-border)] overflow-y-auto text-sm">
            {plan.gaps.map(gap => <li className="flex flex-wrap gap-x-4 py-2" key={gap.buildingId}>
              <span className="font-medium">{gap.buildingName}</span>
              <span className="text-[var(--cd-color-text-secondary)]">{gap.owners.join('、')}</span>
            </li>)}
          </ul>
        </details> : <p className="text-sm">{plan.assigned ? '应填楼宇均已提交。' : '当前没有分配给在职人员的应填楼宇。'}</p>}
        <Button onClick={() => goToStep(1)}>查看待写入指标</Button>
      </>}
      {step === 1 && <>
        <p className="text-sm">待新增 <strong>{plan.inserts}</strong> 栋，待更新 <strong>{plan.updates}</strong> 栋。</p>
        <p className="text-sm text-[var(--cd-color-text-secondary)]">同一楼宇采用最新有效提交。空置率按百分比换算为小数写入，仅填面积时其他指标留空。</p>
        <PreviewSamples samples={plan.samples} />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => goToStep(0)}>返回体检</Button>
          {plan.readyToOpen
            ? <Button onClick={() => goToStep(2)}>查看下一季对照覆盖率</Button>
            : <Button onClick={() => setConfirm('publish')}>核定写入并锁定</Button>}
        </div>
      </>}
      {step === 2 && <>
        <p className="text-sm"><strong>{periodText(plan.nextYear, plan.nextQuarter)}</strong>的上季对照覆盖 <strong>{plan.locked} / {plan.assigned}</strong> 栋。</p>
        {plan.locked < plan.assigned && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4" checked={confirmGaps} onChange={event => setConfirmGaps(event.target.checked)} />
          <span>我已核对 {plan.assigned - plan.locked} 栋楼宇的对照缺口，确认继续切季。</span>
        </label>}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => goToStep(1)}>返回核定</Button>
          <Button disabled={plan.locked < plan.assigned && !confirmGaps} onClick={() => setConfirm('open')}>开启 {plan.nextYear} Q{plan.nextQuarter}</Button>
        </div>
      </>}
    </div>}
    <Dialog open={confirm !== null} size="sm" dismissible={!busy}
      title={confirm === 'open' ? '确认开启下一季度' : '确认结转本季指标'}
      onOpenChange={open => { if (!open && !busy) setConfirm(null); }}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={() => setConfirm(null)}>取消</Button>
        <Button disabled={busy} onClick={() => { if (confirm) void submit(confirm); }}>
          {busy ? '处理中…' : confirm === 'open' ? '确认开启' : '确认写入'}
        </Button>
      </>}>
      {plan && <p className="text-sm">{confirm === 'open'
        ? `将开启${periodText(plan.nextYear, plan.nextQuarter)}，并结转未来供应分配。`
        : `将写入并锁定${periodText(plan.year, plan.quarter)}指标。预计新增 ${plan.inserts} 栋，更新 ${plan.updates} 栋。`}</p>}
    </Dialog>
  </section>;
}
