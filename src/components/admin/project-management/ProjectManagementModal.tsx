'use client';

import { useId, useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Check, X } from 'lucide-react';

import { useBodyScrollLock } from '@/src/hooks/useBodyScrollLock';
import type { ProjectId, ProjectRoadmapPayload, RoadmapStation, StepStatus } from '@/src/types/projectRoadmap';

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

export function ProjectManagementModal({ id, projects, station, inputs, opener, onSelect, onClose }: {
  id: ProjectId;
  projects: ProjectRoadmapPayload['projects'];
  station: RoadmapStation;
  inputs: readonly ProjectId[];
  opener: HTMLButtonElement;
  onSelect: (id: ProjectId) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const backdropPressed = useRef(false);
  const headingId = useId();
  const project = projects[id];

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
        onClose();
      }}
      onPointerDown={event => { backdropPressed.current = event.target === event.currentTarget; }}
      onClick={event => {
        if (backdropPressed.current && event.target === event.currentTarget) onClose();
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
          {project.links.length > 0 && (
            <div className={styles.directLinks}>
              {project.links.map(link => (
                <Link key={link.href} href={link.href} prefetch={false}>
                  {link.label}<ArrowUpRight aria-hidden="true" size={15} />
                </Link>
              ))}
            </div>
          )}
          <button className={styles.dialogClose} type="button" aria-label="关闭详情" onClick={onClose}>
            <X aria-hidden="true" size={21} />
          </button>
        </header>

        <div ref={contentRef} className={styles.dialogScroll}>
          <section className={styles.flow} aria-label="板块流向">
            {inputs.length > 0 && (
              <>
                <RelationshipGroup direction="upstream" ids={inputs} projects={projects} onSelect={onSelect} />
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
                <RelationshipGroup direction="downstream" ids={project.outputs} projects={projects} onSelect={onSelect} />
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
