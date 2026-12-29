'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { useEffect, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import Link from 'next/link';

import { useAppSession } from '@/src/components/SessionProvider';
import { Button, ErrorState, LoadingState } from '@/src/components/ui';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { devPlanHref } from '@/src/lib/admin/dev-plans/model';
import { applyRoadmapOverride, roadmapOverride } from '@/src/lib/admin/roadmapUpdates';
import type { ProjectId, ProjectRoadmapPayload, RoadmapOverride, RoadmapOverrideInput, RoadmapPlanCounts } from '@/src/types/projectRoadmap';
import { getSessionIdFromAccessToken } from '@/src/utils/authSession';

import { ProjectManagementModal } from './ProjectManagementModal';
import styles from './ProjectManagementWorkspace.module.css';

const relationshipLabels = {
  upstream: '← 上游',
  downstream: '下游 →',
  both: '双向闭环',
};

function ProgressRing({ progress }: { progress: number }) {
  return (
    <span className={styles.progress} aria-hidden="true">
      {progress === 100 ? <Check size={14} strokeWidth={2.4} /> : (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" />
          {progress > 0 && (
            <circle className={styles.progressArc} cx="12" cy="12" r="9.5" pathLength="100"
              strokeDasharray={`${progress} 100`} transform="rotate(-90 12 12)" />
          )}
        </svg>
      )}
    </span>
  );
}

function Keywords({ terms, emphasize }: { terms: readonly string[]; emphasize: boolean }) {
  return terms.map((term, index) => (
    <span key={term} className={styles.keyword}>
      {index > 0 && ' · '}
      {index === 0 && emphasize ? <strong>{term}</strong> : term}
    </span>
  ));
}

const emptyCounts: RoadmapPlanCounts = { readyCount: 0, inProgressCount: 0, doneCount: 0 };
function planCountLabel(counts: RoadmapPlanCounts) {
  const parts = [
    counts.readyCount ? `${counts.readyCount} 条待跑` : '',
    counts.inProgressCount ? `${counts.inProgressCount} 条进行中` : '',
    counts.doneCount ? `${counts.doneCount} 条已完成` : '',
  ].filter(Boolean);
  return parts.join(' · ') || '查看关联计划';
}

type SaveOverride = (input: RoadmapOverrideInput, signal: AbortSignal) => Promise<RoadmapOverride>;

type Selection = { id: ProjectId; opener: HTMLButtonElement };
type LoadResult = { scope: string; attempt: number; data: ProjectRoadmapPayload | null };

export function ProjectManagementWorkspace({ initialData }: { initialData?: ProjectRoadmapPayload } = {}) {
  return initialData ? <ProjectRoadmapBoard data={initialData} /> : <ProjectRoadmapLoader />;
}

function ProjectRoadmapLoader() {
  const { session, status, refreshSession } = useAppSession();
  const accessToken = status === 'authenticated' ? session?.session.access_token : undefined;
  const scope = accessToken && session
    ? JSON.stringify([session.session.user.id, session.user.id, session.role, getSessionIdFromAccessToken(accessToken)])
    : null;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult>();

  useEffect(() => {
    if (!scope || !accessToken) return;
    const controller = new AbortController();
    const request = { scope, attempt };
    async function load() {
      try {
        const response = await fetch('/api/admin/project-roadmap', {
          headers: withImpersonationHeaders({ Authorization: `Bearer ${accessToken}` }),
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Roadmap request failed');
        const data: ProjectRoadmapPayload = await response.json();
        if (!controller.signal.aborted) setResult({ ...request, data });
      } catch {
        if (!controller.signal.aborted) setResult({ ...request, data: null });
      }
    }
    void load();
    return () => controller.abort();
  }, [accessToken, attempt, scope]);

  const current = result?.scope === scope && result.attempt === attempt ? result : null;
  const save: SaveOverride = async (input, signal) => {
    const response = await fetch('/api/admin/project-roadmap', {
      method: 'PATCH', signal, cache: 'no-store',
      headers: withImpersonationHeaders({
        Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json',
      }),
      body: JSON.stringify(input),
    });
    const body = await response.json().catch(() => null);
    signal.throwIfAborted();
    if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : '暂时无法保存项目状态');
    const saved = roadmapOverride.parse(body);
    setResult(previous => !previous?.data || previous.scope !== scope || previous.attempt !== attempt ? previous : ({
      ...previous,
      data: {
        ...previous.data,
        projects: { ...previous.data.projects, [saved.project_id]: applyRoadmapOverride(previous.data.projects[saved.project_id], saved) },
      },
    }));
    return saved;
  };

  if (current?.data) return <ProjectRoadmapBoard key={scope} data={current.data} onSave={save} />;

  const loading = status === 'loading' || (scope !== null && current === null);
  return (
    <div className={styles.workspace}>
      <div className={styles.content}>
        <h2 className={styles.pageTitle}>项目总览</h2>
        {loading ? (
          <LoadingState label="正在加载项目路线图" rows={0} role="status" className="min-h-40" />
        ) : (
          <ErrorState title="项目路线图加载失败" action={
            <Button variant="secondary" onClick={() => {
              if (!scope) void refreshSession();
              setAttempt(previous => previous + 1);
            }}>重试</Button>
          } />
        )}
      </div>
    </div>
  );
}

function ProjectRoadmapBoard({ data: { stations, projects, planCounts }, onSave }: {
  data: ProjectRoadmapPayload; onSave?: SaveOverride;
}) {
  const [selection, setSelection] = useState<Selection | null>(null);
  useDraftEntry('roadmap', target => {
    const id = stations.flatMap(station => station.projects).find(project => project === target.parts[0]);
    if (!onSave || !id || !projects[id] || selection) return false;
    const opener = document.getElementById('pm-title-' + id)?.closest('button');
    if (!opener) return false;
    setSelection({ id, opener });
    return true;
  });
  const [hovered, setHovered] = useState<ProjectId | null>(null);
  const [keyboardFocus, setKeyboardFocus] = useState<ProjectId | null>(null);
  const active = selection ? null : hovered ?? keyboardFocus;
  const inputsFor = (id: ProjectId) => stations.flatMap(station =>
    station.projects.filter(source => projects[source].outputs.includes(id))
  );
  const inputs = active ? inputsFor(active) : [];
  const outputs = active ? projects[active].outputs : [];

  return (
    <>
      <div className={styles.workspace} data-modal-open={!!selection}>
        <div className={styles.content}>
          <h2 className={styles.pageTitle}>项目总览</h2>
          <ol className={styles.stations} aria-label="项目时间线">
            {stations.map((station, index) => (
              <li className={styles.station} key={station.title}>
                <header className={styles.stationHeader}>
                  <span className={styles.stationNumber} aria-hidden="true">{index + 1}</span>
                  <div>
                    <h3>{station.title}</h3>
                    <p>{station.period}</p>
                  </div>
                </header>
                <div className={styles.cards}>
                  {station.projects.map(id => {
                    const project = projects[id];
                    const upstream = inputs.includes(id);
                    const downstream = outputs.includes(id);
                    const relation = upstream && downstream ? 'both' : upstream ? 'upstream' : downstream ? 'downstream' : undefined;
                    const emphasize = project.tone === 'priority' || project.tone === 'rework';

                    return (
                      <div className={styles.card} key={id}>
                      <button
                        type="button"
                        className={styles.node}
                        aria-haspopup="dialog"
                        aria-labelledby={`pm-title-${id}`}
                        aria-describedby={`pm-status-${id} pm-progress-${id}`}
                        data-tone={project.tone}
                        data-active={active === id}
                        data-related={!!relation}
                        data-background-muted={active !== null && active !== id && !relation}
                        onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(id); }}
                        onPointerLeave={() => setHovered(null)}
                        onFocus={event => {
                          if (event.currentTarget.matches(':focus-visible')) {
                            setHovered(null);
                            setKeyboardFocus(id);
                          }
                        }}
                        onBlur={() => setKeyboardFocus(null)}
                        onClick={event => {
                          setHovered(null);
                          setSelection({ id, opener: event.currentTarget });
                        }}
                      >
                        <span className={styles.nodeHead}>
                          <span className={styles.nodeTitle} id={`pm-title-${id}`}>{project.title}</span>
                          <ProgressRing progress={project.progress} />
                          <span className="sr-only" id={`pm-progress-${id}`}>估计进度 {project.progress}%</span>
                        </span>
                        <span className={styles.keywords} data-compact={!!project.compactKeywords}>
                          <Keywords terms={project.keywords} emphasize={emphasize} />
                        </span>
                        {project.compactKeywords && (
                          <span className={styles.compactKeywords}>
                            <Keywords terms={project.compactKeywords} emphasize={emphasize} />
                          </span>
                        )}
                        <span className={styles.nodeFooter}>
                          <span className={styles.status} id={`pm-status-${id}`}>{project.status}</span>
                          {relation && <span className={styles.relation}>{relationshipLabels[relation]}</span>}
                        </span>
                      </button>
                      {planCounts && <Link href={devPlanHref(undefined, id)} prefetch={false}
                        aria-label={`${project.title}的开发计划，${planCountLabel(planCounts[id] ?? emptyCounts)}`} className={styles.planCount}>
                        {planCountLabel(planCounts[id] ?? emptyCounts)}<ArrowRight size={14} aria-hidden="true" />
                      </Link>}
                      </div>
                    );
                  })}
                </div>
              </li>
            ))}
          </ol>
          <footer className={styles.feedback}>
            <span><strong>AI 中枢</strong> 横向赋能全线</span>
            <span><strong>智能获客 → 核心方案 PPT</strong> 前后衔接</span>
            <span><strong>↺ 带看与成交</strong> 反向沉淀回底盘</span>
          </footer>
        </div>
      </div>
      {selection && (
        <ProjectManagementModal
          id={selection.id}
          projects={projects}
          station={stations.find(station => station.projects.includes(selection.id))!}
          inputs={inputsFor(selection.id)}
          opener={selection.opener}
          showPlans={Boolean(planCounts)}
          onSave={onSave}
          onSelect={id => setSelection({ ...selection, id })}
          onClose={() => setSelection(null)}
        />
      )}
    </>
  );
}
