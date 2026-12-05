'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';

import { useAppSession } from '@/src/components/SessionProvider';
import { Button, ErrorState, LoadingState } from '@/src/components/ui';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import type { ProjectId, ProjectRoadmapPayload } from '@/src/types/projectRoadmap';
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
  if (current?.data) return <ProjectRoadmapBoard key={scope} data={current.data} />;

  const loading = status === 'loading' || (scope !== null && current === null);
  return (
    <div className={styles.workspace}>
      <div className={styles.content}>
        <h2 className={styles.pageTitle}>项目管理</h2>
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

function ProjectRoadmapBoard({ data: { stations, projects } }: { data: ProjectRoadmapPayload }) {
  const [selection, setSelection] = useState<Selection | null>(null);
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
          <h2 className={styles.pageTitle}>项目管理</h2>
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
                      <button
                        key={id}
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
          onSelect={id => setSelection({ ...selection, id })}
          onClose={() => setSelection(null)}
        />
      )}
    </>
  );
}
