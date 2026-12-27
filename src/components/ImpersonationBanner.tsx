'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { getUserRoleLabel } from '@/src/types/auth';
import type { SimulationEmployee } from '@/src/services/impersonationSession';

function Elapsed({ start }: { start: number }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [start]);
  const label = [Math.floor(elapsed / 3600), Math.floor(elapsed / 60) % 60, elapsed % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  return <time className="shrink-0 text-xs tabular-nums" aria-label={'本次模拟已持续 ' + label}>{label}</time>;
}

function EmployeeSwitcher() {
  const { listEmployees, switchImpersonation, isSwitching, isStopping } = useImpersonation();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [employees, setEmployees] = useState<SimulationEmployee[] | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  function close(restoreFocus = false) {
    request.current?.abort();
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }
  function load() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setOpen(true);
    setEmployees(null);
    setError('');
    void listEmployees(controller.signal).then(rows => {
      if (!controller.signal.aborted) setEmployees(rows);
    }).catch(() => {
      if (!controller.signal.aborted) setError('暂时无法读取员工名单，请重试。');
    });
  }
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', onKey, true);
    return () => {
      request.current?.abort();
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const query = search.trim().toLocaleLowerCase();
  const filtered = employees?.filter(row => [row.displayName, row.email].some(value => value.toLocaleLowerCase().includes(query)));
  return (
    <div className="shrink-0 sm:relative">
      <button ref={trigger} type="button" disabled={isSwitching || isStopping}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? 'simulation-directory' : undefined}
        className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-60"
        onClick={() => { if (open) close(); else { setSearch(''); load(); } }}>
        {isSwitching ? '正在切换…' : '切换员工'}<ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && <div id="simulation-directory" role="dialog" aria-label="切换模拟员工" ref={panel}
        className="absolute inset-x-2 top-full mt-1 overflow-hidden rounded-xl bg-[var(--cd-color-surface)] text-[var(--cd-color-text-primary)] shadow-xl sm:left-auto sm:right-0 sm:w-80">
        <label className="m-3 flex min-h-11 items-center gap-2 rounded-md border border-[var(--cd-color-border)] px-3 focus-within:outline-2 focus-within:outline-[var(--cd-color-brand)]">
          <Search size={16} aria-hidden="true" />
          <input ref={input} type="search" value={search} aria-label="搜索员工姓名或邮箱" placeholder="搜索员工姓名或邮箱"
            onChange={event => setSearch(event.currentTarget.value)} className="w-full min-w-0 bg-transparent text-sm focus-visible:outline-none!" />
        </label>
        {error && <div role="alert" className="flex items-center gap-3 px-4 pb-3 text-sm">
          <span>{error}</span><button type="button" onClick={load} className="min-h-11 shrink-0 text-[var(--cd-color-brand)]">重试</button>
        </div>}
        {!error && !filtered && <p role="status" className="px-4 pb-4 text-sm">正在读取员工名单…</p>}
        {filtered?.length === 0 && <p role="status" className="px-4 pb-4 text-sm">{query ? '没有匹配的员工' : '暂无其他可切换员工'}</p>}
        <div className="max-h-[min(48dvh,23rem)] overflow-y-auto overscroll-contain">
          {filtered?.map(person => <button key={person.user_id} type="button" disabled={isSwitching || isStopping}
            className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[var(--cd-color-surface-alt)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--cd-color-brand)]"
            onClick={() => {
              setError('');
              void switchImpersonation(person.user_id).catch(failure =>
                setError(failure instanceof Error ? failure.message : '切换失败，请重试。'));
            }}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{person.displayName}</span>
              <span className="block truncate text-xs text-[var(--cd-color-text-secondary)]">{person.email}</span>
            </span>
            <span className="shrink-0 text-xs text-[var(--cd-color-text-secondary)]">{getUserRoleLabel(person.role)}</span>
          </button>)}
        </div>
      </div>}
    </div>
  );
}

export function ImpersonationBanner() {
  const { isImpersonating, targetEmail, targetDisplayName, targetRole, startedAt, isStopping, isSwitching, stopImpersonation } = useImpersonation();
  const banner = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = banner.current;
    if (!element || !isImpersonating) return;
    const size = () => document.documentElement.style.setProperty('--simulation-height', element.offsetHeight + 'px');
    size();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(size) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      document.documentElement.style.removeProperty('--simulation-height');
    };
  }, [isImpersonating]);
  if (!isImpersonating) return null;
  return (
    <aside aria-label="只读用户模拟" ref={banner}
      className="sticky top-0 z-[9999] flex min-h-12 w-full shrink-0 items-center justify-between gap-1 bg-[#a51f24] px-2 py-1 text-white sm:justify-center sm:gap-4 sm:px-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pl-1 leading-tight sm:flex-initial sm:flex-row sm:items-center sm:gap-3">
        <span className="truncate text-sm font-medium" title={targetEmail ?? undefined}>
          正在模拟 {targetDisplayName}<span className="ml-1 hidden font-normal lg:inline">({targetEmail})</span>
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 sm:shrink-0">
          <span className="whitespace-nowrap text-xs">{getUserRoleLabel(targetRole)} · 只读模拟</span>
          {startedAt && <Elapsed start={startedAt} />}
        </div>
      </div>
      <EmployeeSwitcher />
      <button type="button" onClick={stopImpersonation} disabled={isStopping || isSwitching}
        className="min-h-11 shrink-0 whitespace-nowrap rounded-md bg-white/15 px-2.5 text-sm font-medium transition-colors hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-60">
        {isStopping ? '正在退出…' : '退出模拟'}
      </button>
    </aside>
  );
}
