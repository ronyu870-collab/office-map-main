import { directEdit } from '@/src/app/update/quarterlyEditLinks';
import * as React from 'react';
import { Button } from '@/src/components/ui';
import { clearMapReadCache } from '@/src/services/mapReadCache';
import { useSubmissionRead } from '../useSubmissionRead';
import { quarterlyReportAdminHref } from '../adminNavigation';
import { formatNumber, formatRate, periodLabel, snapshotLabel, type Detail, type Report } from './model';
import { publicationRequest, type PublishAction } from './publication';

export function EditLink({id,period}: {id:string;period:Report['period']}) {
  return <a className="inline-flex min-h-10 shrink-0 items-center font-medium text-[#003e7e] hover:underline"
    href={directEdit(id,period)}>去填报页直改 →</a>;
}

export function Checklist({report}: {report:Report}) {
  const errors = report.latest.filter(d=>d.values.issues.length);
  const warnings = report.latest.filter(d=>d.warnings.length);
  const list = (rows: Detail[],hard: boolean) => !rows.length ? null : <details open={hard}>
    <summary className={'cursor-pointer py-3 font-medium '+(hard?'text-red-800':'text-amber-900')}>
      {hard?'硬性错误':'异常波动提醒'} · {rows.length} 栋</summary>
    <ul className="max-h-80 divide-y divide-slate-200 overflow-y-auto">
      {rows.map(d=><li key={d.source.building_id} className="flex flex-wrap items-center justify-between gap-x-5 py-1">
        <strong className="w-52 max-w-full break-words font-medium">{d.name}</strong>
        <span className="min-w-44 flex-1">{(hard?d.values.issues:d.warnings).join('、')}</span>
        <EditLink id={d.source.building_id} period={report.period}/>
      </li>)}
    </ul>
  </details>;
  return <div className="mb-5 text-sm">
    {list(errors,true)}{list(warnings,false)}
  </div>;
}

export function PublishQuarter({report,refresh}: {report:Report;refresh:()=>void}) {
  const state = useSubmissionRead(periodLabel(report.period),signal=>publicationRequest(report.period,undefined,signal));
  const [busy,setBusy] = React.useState(false);
  const [error,setError] = React.useState('');
  const running = React.useRef(false);
  const label = periodLabel(report.period);
  const status = state.data;
  const invalid = report.latest.filter(d=>d.values.issues.length).length;
  const latest = new Map(report.latest.map(d=>[d.source.building_id,d]));
  if (state.error) return <p role="alert" className="py-3 text-red-800">{state.error} <button onClick={refresh} className="underline">重新读取</button></p>;
  if (!status) return <p role="status" className="py-3">正在核对发布状态…</p>;
  const {pending,snapshotId,published,publishedAt} = status;
  const blocked = (p:typeof pending[number]) => {
    const row = latest.get(p.building_id);
    return !row || row.source.id !== p.submission_id || !!row.values.issues.length;
  };
  async function apply(body:PublishAction) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await publicationRequest(report.period,body);
      clearMapReadCache();
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作未确认，请刷新后核对');
    } finally { running.current = false; setBusy(false); }
  }
  function publish() {
    if (window.confirm('确认将 '+label+' 的 '+report.latest.length+' 栋楼宇正式发布至地图与看板？将保存整季发布前快照，可整季回滚。'))
      void apply({action:'publish',expectedIds:report.latest.map(d=>String(d.source.id))});
  }
  function rollback() {
    if (!snapshotId) return;
    const reason = window.prompt('将整季恢复至 '+label+' 发布前的快照，包括撤销本次发布后的勘误。请填写回滚原因。')?.trim();
    if (reason) void apply({action:'rollback',snapshotId,reason});
  }
  function patch(rows:typeof pending) {
    void apply({action:'patch_buildings',buildingIds:rows.map(p=>p.building_id),expectedIds:rows.map(p=>p.submission_id)});
  }
  return <div className="mb-3 space-y-2 text-sm">
    {pending.length>0 && <div className="rounded-lg bg-amber-50 px-4 py-2 text-amber-950">
      <div className="flex flex-wrap items-center justify-between gap-2 py-1">
        <strong className="font-semibold">已有 {pending.length} 栋发布后新修订</strong>
        <Button size="sm" disabled={busy || pending.some(blocked)} onClick={()=>patch(pending)}>一键增量同步至正式地图与看板</Button>
      </div>
      <ul className="max-h-64 divide-y divide-amber-200 overflow-y-auto">
        {pending.map(p=><li key={p.building_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
          <span className="font-medium">{p.name}</span><span>{p.operator_name} · {p.source==='admin_override'?'管理员修改':'本人填报'} · {snapshotLabel(p.submitted_at)}</span>
          <button disabled={busy || blocked(p)} className="ml-auto min-h-10 font-medium text-[#003e7e] disabled:text-red-800"
            onClick={()=>patch([p])}>{blocked(p)?'请先核查或刷新':'同步此栋'}</button>
        </li>)}
      </ul>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <strong className={'text-base font-semibold '+(published?'text-emerald-800':'text-slate-900')}>{label} {published?'已发布':'未发布'}</strong>
        {published && publishedAt ? <span>{snapshotLabel(publishedAt)}</span> :
          <span className={invalid?'text-red-800':''}>{invalid?'请先清零硬性错误，涉及 '+invalid+' 栋':report.latest.length?'已核查 '+report.latest.length+' 栋，无硬性错误':'本季尚无提交'}</span>}
      </div>
      {published ? <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <a className="inline-flex min-h-11 items-center font-semibold text-[var(--cd-color-brand)] hover:underline"
          href={quarterlyReportAdminHref(`${report.period.year}Q${report.period.quarter}`)}>去生成/发布本季季报 →</a>
        <Button variant="secondary" size="sm" disabled={busy} onClick={rollback}>回滚至发布前快照</Button>
      </div> :
        <Button size="sm" disabled={busy || !!invalid || !report.latest.length} onClick={publish}>一键正式发布至地图与看板</Button>}
    </div>
    {busy && <span role="status">正在更新正式指标…</span>}
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {!!status.snapshots.length && <details>
      <summary className="cursor-pointer py-2 font-medium text-[#003e7e]">近期快照与指标变更</summary>
      <div className="grid gap-3 lg:grid-cols-[1fr_2fr]">
        <ul className="max-h-52 overflow-y-auto">{status.snapshots.map(s=><li className="py-1" key={s.id}>{snapshotLabel(s.published_at)} · {
          {full_publish:'整季发布',single_patch:'单栋勘误',rollback:'整季回滚'}[s.snapshot_kind]} · {s.building_count} 栋</li>)}</ul>
        <ul className="max-h-52 overflow-y-auto">{status.history.map(h=><li className="py-1" key={h.snapshot_id+h.building_id}>
          {snapshotLabel(h.changed_at)} · {h.name} · 租金 {formatNumber(h.old_rent)} → {formatNumber(h.new_rent)} · 空置率 {formatRate(h.old_vacancy)} → {formatRate(h.new_vacancy)}
        </li>)}</ul>
      </div>
    </details>}
  </div>;
}
