'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Button, EmptyState, Input, LoadingState } from '@/src/components/ui';
import { useAdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import {
  DEV_PLAN_EFFORT, DEV_PLAN_MODULES, DEV_PLAN_PRIORITY, DEV_PLAN_PROJECTS, DEV_PLAN_STATUS, devPlanHref, isRoadmapProject, planRoadmapProject,
  type DevPlan, type PlanFields,
} from '@/src/lib/admin/dev-plans/model';
import { planMarkdown } from '@/src/lib/admin/dev-plans/markdown';
import { downloadDevPlan, listDevPlans, updateDevPlan } from '@/src/services/devPlanApi';
import { DevPlanEditor } from './DevPlanEditor';
import { PlanSelect } from './PlanSelect';

export function DevPlansWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedId = searchParams.get('plan');
  const requestedProject = searchParams.get('project');
  const project = isRoadmapProject(requestedProject) ? requestedProject : null;
  const { requestNavigation } = useAdminEditProtection();
  const [plans, setPlans] = useState<DevPlan[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const [status, setStatus] = useState<PlanFields['status'] | ''>('');
  const [module, setModule] = useState('');
  const [priority, setPriority] = useState('');
  const [effort, setEffort] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionResult, setActionResult] = useState<{ plan: DevPlan; message: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void listDevPlans(controller.signal).then(data => { if (!controller.signal.aborted) setPlans(data); }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '开发计划读取失败');
    });
    return () => controller.abort();
  }, [attempt]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return (plans ?? []).filter(plan => (!status || plan.status === status) && (!module || plan.module === module)
      && (!project || planRoadmapProject(plan) === project)
      && (!priority || plan.priority === priority) && (!effort || plan.effort === effort)
      && (!needle || [plan.plan_code, plan.title, plan.prompt_body].some(text => text.toLocaleLowerCase().includes(needle))))
      .sort((left, right) => right.sort_order - left.sort_order || right.updated_at.localeCompare(left.updated_at));
  }, [plans, status, module, priority, effort, query, project]);
  const selected = plans?.find(plan => plan.id === selectedId);
  const editing = Boolean(selected) || selectedId === 'new';

  function open(id?: string) {
    if ((id ?? null) === selectedId) return;
    void requestNavigation(() => router.push(devPlanHref(id, project), { scroll: false }));
  }

  function saved(plan: DevPlan, shouldOpen = false) {
    setPlans(previous => [...(previous ?? []).filter(item => item.id !== plan.id), plan]);
    if (shouldOpen) router.replace(devPlanHref(plan.id, project), { scroll: false });
  }

  async function action(plan: DevPlan, operation: 'copy' | 'export') {
    if (operation === 'copy') {
      if (!navigator.clipboard) throw new Error('此浏览器无法复制，请使用导出');
      await navigator.clipboard.writeText(planMarkdown(plan, false));
    } else await downloadDevPlan(plan);
    setActionResult({ plan, message: operation === 'copy' ? '已复制开发指令' : '已导出 Markdown' });
  }

  async function listAction(plan: DevPlan, operation: () => Promise<void>) {
    if (busy) return;
    setBusy(plan.id);
    setError('');
    try { await operation(); } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试');
    } finally { setBusy(null); }
  }

  const statusOptions = { '': '全部', ...DEV_PLAN_STATUS } as const;
  return <div className="flex h-full min-h-0 min-w-0 flex-col">
    {(error || actionResult) && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-4 py-2 text-sm sm:px-6">
      {error ? <><p role="alert">{error}</p>{!plans && <Button variant="secondary" onClick={() => { setError(''); retry(attempt + 1); }}>重试</Button>}</> : actionResult && <>
        <p role="status">{actionResult.message}{actionResult.plan.status === 'ready' && '。要将计划标记为进行中吗？'}</p>
        {actionResult.plan.status === 'ready' && <Button variant="secondary" disabled={Boolean(busy)} onClick={() => void listAction(actionResult.plan, async () => {
          const latest = plans?.find(plan => plan.id === actionResult.plan.id) ?? actionResult.plan;
          saved(await updateDevPlan(latest, { status: 'in_progress' }));
          setActionResult(null);
        })}>标记为进行中</Button>}
        <Button variant="ghost" onClick={() => setActionResult(null)}>关闭提示</Button>
      </>}
    </div>}

    <div className={'grid min-h-0 min-w-0 flex-1 ' + (editing ? 'lg:grid-cols-[minmax(20rem,0.8fr)_minmax(0,1.4fr)]' : '')}>
      <section aria-label="开发计划列表" className={'min-h-0 min-w-0 overflow-y-auto ' + (editing ? 'hidden lg:block' : '')}>
        <div className={'mx-auto w-full space-y-4 px-4 py-4 sm:px-6 sm:py-5 ' + (editing ? '' : 'max-w-7xl')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold">开发计划</h3>
            <Button className="min-h-11" onClick={() => open('new')}><Plus size={16} aria-hidden="true" />新建计划</Button>
          </div>

          <div className="space-y-3">
            {project && <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">项目 · {DEV_PLAN_PROJECTS[project]}</span>
              <Button type="button" variant="ghost" className="min-h-11" onClick={() => void requestNavigation(() =>
                router.push(devPlanHref(selectedId ?? undefined), { scroll: false }))}>清除项目筛选</Button>
            </div>}
            <div role="group" aria-label="按状态筛选" className="flex flex-wrap gap-1.5">
              {Object.entries(statusOptions).map(([key, label]) => <button type="button" key={key} aria-pressed={key === status}
                onClick={() => setStatus(key as typeof status)}
                className={'min-h-11 rounded-full px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-[var(--cd-color-focus)] ' +
                (key === status ? 'bg-[var(--cd-color-brand)] text-white' : key === 'ready' ? 'bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]' : 'hover:bg-[var(--cd-color-surface-alt)]')}>{label}</button>)}
            </div>
            <div className={'grid grid-cols-2 gap-2 ' + (editing ? '2xl:grid-cols-4' : 'md:grid-cols-[minmax(12rem,2fr)_repeat(3,minmax(0,1fr))]')}>
              <Input type="search" aria-label="搜索计划" placeholder="搜索标题或正文" className="col-span-2 min-h-11 md:col-span-1" value={query} onChange={event => setQuery(event.target.value)} />
              <PlanSelect aria-label="筛选模块" all="所有模块" items={DEV_PLAN_MODULES} value={module} onChange={event => setModule(event.target.value)} />
              <PlanSelect aria-label="筛选优先级" all="所有优先级" items={DEV_PLAN_PRIORITY} value={priority} onChange={event => setPriority(event.target.value)} />
              <PlanSelect aria-label="筛选工作量" all="所有工作量" items={DEV_PLAN_EFFORT} value={effort} onChange={event => setEffort(event.target.value)} />
            </div>
          </div>

          {!plans && !error && <LoadingState label="正在读取开发计划" />}
          {plans && selectedId && !editing && <p role="alert" className="text-sm">找不到这条开发计划</p>}
          {plans && filtered.length === 0 && <EmptyState title={plans.length ? '没有符合条件的计划' : '还没有开发计划'} />}
          {filtered.length > 0 && <ul className="divide-y divide-[var(--cd-color-border)] border-y border-[var(--cd-color-border)]">
            {filtered.map(plan => <li key={plan.id} className={'grid gap-2 px-2 py-3 ' + (editing ? '' : 'xl:grid-cols-[minmax(0,1fr)_auto] xl:items-center ') +
              (plan.id === selectedId ? 'bg-[var(--cd-color-brand-soft)]' : '')}>
              <button type="button" aria-current={plan.id === selectedId ? 'true' : undefined} onClick={() => open(plan.id)}
                className="grid min-h-11 min-w-0 gap-1 rounded-md px-2 text-left focus-visible:outline-2 focus-visible:outline-[var(--cd-color-focus)]">
                <span className="break-words text-base font-semibold">{plan.title}</span>
                <span className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-[var(--cd-color-text-secondary)]">
                  <span>{plan.plan_code}</span><span>{DEV_PLAN_MODULES[plan.module]}</span><span>{DEV_PLAN_PRIORITY[plan.priority]}优先</span><span>{DEV_PLAN_EFFORT[plan.effort]}</span>
                  {plan.images.length > 0 && <span>{plan.images.length} 张截图</span>}
                  {plan.sort_order > 0 && <span>已置顶</span>}
                </span>
              </button>
              <div className="flex flex-wrap items-center gap-1.5 px-2">
                <div className="w-28"><PlanSelect aria-label={plan.plan_code + ' 状态'} items={DEV_PLAN_STATUS} value={plan.status} disabled={Boolean(busy) || plan.id === selectedId}
                  onChange={event => { const next = event.target.value as PlanFields['status']; void listAction(plan, async () => saved(await updateDevPlan(plan, { status: next }))); }} /></div>
                <Button variant="ghost" className="min-h-11" disabled={Boolean(busy)} onClick={() => void listAction(plan, () => action(plan, 'copy'))}>复制指令</Button>
                <Button variant="secondary" className="min-h-11" disabled={Boolean(busy)} onClick={() => void listAction(plan, () => action(plan, 'export'))}>导出 MD 包</Button>
              </div>
            </li>)}
          </ul>}
        </div>
      </section>
      {editing && <DevPlanEditor key={selectedId} initialPlan={selected} plans={plans ?? []} defaultProject={project} onSaved={saved} onBack={() => open()}
        onRemove={plan => { setPlans(list => list?.filter(item => item.id !== plan.id) ?? []); router.replace(devPlanHref(undefined, project)); }}
        onAction={action} />}
    </div>
  </div>;
}
