'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Check, X } from 'lucide-react';

import { useAdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import { Button, Input } from '@/src/components/ui';
import { devPlanHref } from '@/src/lib/admin/dev-plans/model';
import { useBodyScrollLock } from '@/src/hooks/useBodyScrollLock';
import type { ProjectId, ProjectRoadmapPayload, RoadmapStation, RoadmapOverride, RoadmapOverrideInput, StepStatus } from '@/src/types/projectRoadmap';

import styles from './ProjectManagementWorkspace.module.css';

const stepStatusLabels: Record<StepStatus, string> = {
  done: '已完成',
  current: '当前节点',
  repair: '整改中',
  planned: '待推进',
};

function RelationshipGroup({ direction, ids, projects, onSelect }: {
  direction: 'upstream' | 'downstream';
  ids: readonly ProjectId[];
  projects: ProjectRoadmapPayload['projects'];
  onSelect: (id: ProjectId) => void;
}) {
  const upstream = direction === 'upstream';
  const label = upstream ? '上游输入' : '下游赋能';
  const Icon = upstream ? ArrowDownLeft : ArrowUpRight;

  return (
    <section className={styles.flowRelation}>
      <h3><Icon aria-hidden="true" size={16} />{label}</h3>
      <ul className={styles.relationshipList} aria-label={label}>
        {ids.map(id => (
          <li key={id}>
            <button type="button" onClick={() => onSelect(id)}>{projects[id].title}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ProjectManagementModal({ id, projects, station, inputs, opener, onSelect, onClose, showPlans, onSave }: {
  id: ProjectId;
  projects: ProjectRoadmapPayload['projects'];
  station: RoadmapStation;
  inputs: readonly ProjectId[];
  opener: HTMLButtonElement;
  onSelect: (id: ProjectId) => void;
  onClose: () => void;
  showPlans?: boolean;
  onSave?: (input: RoadmapOverrideInput, signal: AbortSignal) => Promise<RoadmapOverride>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const backdropPressed = useRef(false);
  const headingId = useId();
  const project = projects[id];

  const { register } = useAdminEditProtection();
  const [draft, setDraft] = useState<{ status: string; progress: string; focus: string } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const dirty = draft !== null && (draft.status.trim() !== project.status
    || draft.progress !== String(project.progress) || draft.focus.trim() !== (project.phaseFocus ?? ''));

  const [base, setBase] = useState(project.overrideRevision ?? null);
  const changed = base !== (project.overrideRevision ?? null);
  function editState() {
    setMessage('');
    setBase(project.overrideRevision ?? null);
    setDraft({ status: project.status, progress: String(project.progress), focus: project.phaseFocus ?? '' });
  }
  useDraftEntry('roadmap', target => {
    if (target.parts[0] !== id || !onSave || draft) return false;
    editState();
    return true;
  });
  const protection = useFormDraft({
    form: formDraft('roadmap', id), enabled: !!draft && !!onSave,
    value: draft ? { ...draft, base } : undefined, dirty,
    onRecover: ({ base: revision, ...fields }) => { setBase(revision); setDraft(fields); },
  });

  useEffect(() => {
    if (!dirty && !saving) return;
    return register(Symbol('roadmap-progress'), async () => !saving && window.confirm('项目状态尚未保存，放弃修改并离开？'));
  }, [dirty, register, saving]);

  useEffect(() => () => request.current?.abort(), []);

  function discard(action: () => void) {
    if (request.current || (dirty && !window.confirm('项目状态尚未保存，放弃修改？'))) return;
    const leave = () => {
      setDraft(null); setError(''); setMessage(''); action();
    };
    if (!protection.cloud.identity) leave();
    else void protection.waitLocal().then(leave).catch(() => setError('本机草稿尚未保存，请先导出。'));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft || !dirty || !onSave || changed || protection.busy || protection.offered || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const revision = await protection.prepare({ ...draft, base });
      controller.signal.throwIfAborted();
      await onSave({
        project_id: id, status: draft.status.trim(), progress: Number(draft.progress),
        focus: draft.focus.trim() || null, expected_revision: base,
      }, controller.signal);
      await protection.complete(revision);
      if (controller.signal.aborted) return;
      setDraft(null);
      setMessage('项目状态已保存');
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法保存项目状态');
    } finally {
      if (!controller.signal.aborted) setSaving(false);
      request.current = null;
    }
  }

  useBodyScrollLock(true);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
    headingRef.current?.focus({ preventScroll: true });
  }, [id]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={headingId}
      onCancel={event => {
        event.preventDefault();
        discard(onClose);
      }}
      onPointerDown={event => { backdropPressed.current = event.target === event.currentTarget; }}
      onClick={event => {
        if (backdropPressed.current && event.target === event.currentTarget) discard(onClose);
        backdropPressed.current = false;
      }}
    >
      <div className={styles.dialogPanel} data-tone={project.tone}>
        <header className={styles.dialogHeader}>
          <div className={styles.dialogHeading}>
            <p className={styles.dialogStage}>{station.title} · {station.period}</p>
            <div className={styles.dialogTitleRow}>
              <h2 id={headingId} ref={headingRef} tabIndex={-1}>{project.title}</h2>
              <span className={styles.dialogStatus}>{project.status}</span>
            </div>
          </div>
          {(project.links.length > 0 || showPlans) && (
            <div className={styles.directLinks}>
              {showPlans && <Link href={devPlanHref(undefined, id)} prefetch={false}>查看关联开发计划<ArrowRight aria-hidden="true" size={15} /></Link>}
              {project.links.map(link => (
                <Link key={link.href} href={link.href} prefetch={false}>
                  {link.label}<ArrowUpRight aria-hidden="true" size={15} />
                </Link>
              ))}
            </div>
          )}
          <button className={styles.dialogClose} type="button" aria-label="关闭详情" onClick={() => discard(onClose)}>
            <X aria-hidden="true" size={21} />
          </button>
        </header>

        <div ref={contentRef} className={styles.dialogScroll}>
          <section className={styles.currentState} aria-label="项目状态">
            <div className={styles.stateHeader}>
              <div><h3>当前状态</h3><p>估计进度 {project.progress}%</p></div>
              {onSave && !draft && <Button variant="secondary" type="button" className="min-h-11"
                onClick={editState}>编辑状态</Button>}
            </div>
            <FormDraftPanel draft={protection} />
            {draft && changed && <p role="alert">项目已有更新，请核对后再保存。
              <Button variant="ghost" onClick={() => setBase(project.overrideRevision ?? null)}>已核对最新进度</Button></p>}
            {!draft && <p><strong>阶段重点</strong> · {project.phaseFocus ?? project.steps.find(step => step.status === 'current' || step.status === 'repair')?.detail ?? project.summary}</p>}
            {draft && <form className={styles.editState} onSubmit={event => void submit(event)}>
              <label>状态<Input required maxLength={60} disabled={saving} value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value })} /></label>
              <label>估计进度（%）<Input required type="number" min={0} max={100} step={1} disabled={saving} value={draft.progress} onChange={event => setDraft({ ...draft, progress: event.target.value })} /></label>
              <div className={styles.editFocus}>
                <label htmlFor={`${headingId}-focus`}>阶段重点</label>
                <textarea id={`${headingId}-focus`} maxLength={600} rows={3} disabled={saving} value={draft.focus} onChange={event => setDraft({ ...draft, focus: event.target.value })} />
              </div>
              <div className={styles.editActions}>
                <Button variant="secondary" type="button" className="min-h-11" disabled={saving} onClick={() => discard(() => {})}>取消</Button>
                <Button type="submit" className="min-h-11" disabled={saving || changed || protection.busy || protection.offered || !dirty || !draft.status.trim() || !draft.progress}>{saving ? '正在保存…' : '保存状态'}</Button>
              </div>
            </form>}
            {error && <p role="alert" className={styles.stateError}>{error}</p>}
            {message && <p role="status">{message}</p>}
          </section>
          <section className={styles.flow} aria-label="板块流向">
            {inputs.length > 0 && (
              <>
                <RelationshipGroup direction="upstream" ids={inputs} projects={projects} onSelect={next => discard(() => onSelect(next))} />
                <ArrowRight className={styles.flowArrow} aria-hidden="true" size={18} />
              </>
            )}
            <section className={styles.flowCore}>
              <h3>核心定位与破局</h3>
              <p className={styles.flowSummary}>{project.summary}</p>
              <p>{project.detail}</p>
              {project.blocker && (
                <p className={styles.blocker}><strong>卡点：</strong>{project.blocker}</p>
              )}
            </section>
            {project.outputs.length > 0 && (
              <>
                <ArrowRight className={styles.flowArrow} aria-hidden="true" size={18} />
                <RelationshipGroup direction="downstream" ids={project.outputs} projects={projects} onSelect={next => discard(() => onSelect(next))} />
              </>
            )}
          </section>

          <section className={styles.steps} aria-labelledby={`${headingId}-steps`}>
            <h3 id={`${headingId}-steps`} className={styles.stepsHeading}>
              推进流程图 <span>· 做法 / 产出 / 验收</span>
            </h3>
            <ol className={styles.stepList} data-count={project.steps.length} role="list">
              {project.steps.map((step, index) => (
                <li className={styles.step} key={step.label} data-step={step.status} aria-current={step.status === 'current' || step.status === 'repair' ? 'step' : undefined}>
                  <span className={styles.stepMarker} aria-hidden="true">
                    {step.status === 'done' ? <Check size={14} strokeWidth={2.4} /> : String(index + 1).padStart(2, '0')}
                  </span>
                  <div className={styles.stepTitle}>
                    <h4>{step.title}</h4>
                    <span>{stepStatusLabels[step.status]}</span>
                  </div>
                  <div className={styles.stepWork}>
                    <p>{step.detail}</p>
                    <p className={styles.stepDeliverable}><strong>产出：</strong>{step.deliverable}</p>
                  </div>
                  <p className={styles.stepAcceptance}>
                    <Check aria-hidden="true" size={14} strokeWidth={2.4} />
                    <span><strong>验收</strong> {step.acceptance}</span>
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </dialog>
  );
}
