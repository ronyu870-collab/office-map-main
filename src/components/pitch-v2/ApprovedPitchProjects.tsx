'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, Dialog } from '@/src/components/ui';
import { ClientProposal } from './ClientProposal';
import { ClientShareMenu } from './ClientShareMenu';
import { approvedProjectRequest } from './approved-project-client';
import { PitchRequestError } from './client';
import styles from './approved-projects.module.css';

const projectsSchema = z.object({ items: z.array(z.object({ id: z.uuid(), title: z.string(), is_test_data: z.boolean() })), next: z.uuid().nullable() });
const eligibilitySchema = z.object({ projectVersion: z.number().int().positive(), audienceAllowed: z.boolean(),
  pages: z.array(z.object({ reasons: z.array(z.string()) })) });
type ListedProject = z.infer<typeof projectsSchema>['items'][number];

export function ApprovedPitchProjects({ currentProjectId, onClose }: { currentProjectId?: string; onClose: () => void }) {
  const [selected, setSelected] = useState(currentProjectId ?? '');
  const [projects, setProjects] = useState<ListedProject[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [next, setNext] = useState<string | null>(null);
  const [listError, setListError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const [eligibility, setEligibility] = useState<{ id: string; report?: z.infer<typeof eligibilitySchema>; error?: string }>();
  const [checkingMaterials, setCheckingMaterials] = useState(false);
  const [generating, setGenerating] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void approvedProjectRequest({ action: 'list_projects', ...(cursor ? { before: cursor } : {}) }, false, '', controller.signal)
      .then(value => {
        if (controller.signal.aborted) return;
        const page = projectsSchema.parse(value);
        setProjects(previous => [...new Map([...(cursor ? previous : []), ...page.items.filter(item => !item.is_test_data)]
          .map(item => [item.id, item])).values()]);
        setNext(page.next);
        setListError('');
        setLoaded(true);
      }).catch(error => {
        if (!controller.signal.aborted) setListError(error instanceof PitchRequestError && error.status === 403
          ? '当前账号没有查看这些项目的权限。' : '暂时无法读取项目，请重试。');
      });
    return () => controller.abort();
  }, [cursor, retry]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    void approvedProjectRequest({ action: 'export_eligibility', audience: 'client', projectId: selected }, false, '', controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setEligibility({ id: selected, report: eligibilitySchema.parse(value) });
      }).catch(error => {
        if (!controller.signal.aborted) setEligibility({ id: selected, error: error instanceof PitchRequestError && error.status === 403
          ? '当前账号无法核对这个项目的对客权限。' : '暂时无法核对这个项目，请重试。' });
      });
    return () => controller.abort();
  }, [selected, retry]);
  const current = eligibility?.id === selected ? eligibility : undefined;
  const report = current?.report;
  const eligible = report?.audienceAllowed && report.pages.length > 0 && report.pages.every(page => !page.reasons.length);

  return <Dialog open title="对客项目" size="lg" dismissible={!generating} onOpenChange={open => { if (!open) onClose(); }}>
    <div className={styles.form}>
      <label>选择项目<select value={selected} disabled={generating} onChange={event => {
        setSelected(event.target.value); setCheckingMaterials(false);
      }}>
        <option value="">请选择项目</option>
        {selected && !projects.some(project => project.id === selected) && <option value={selected}>当前项目</option>}
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select></label>
      {listError && <p role="alert">{listError}</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {(listError || current?.error) && <Button variant="secondary" onClick={() => setRetry(value => value + 1)}>重试</Button>}
      {next && <Button variant="secondary" disabled={generating} onClick={() => setCursor(next)}>读取更多项目</Button>}
      {!projects.length && !selected && !listError && <p role="status">{loaded
        ? '暂无可选项目。项目通过对客核验后可在这里创建链接。' : '正在读取项目…'}</p>}
      {selected && !current && <p role="status">正在核对项目的分享权限…</p>}
      {report && <>
        {!eligible && <p>{report.audienceAllowed ? '当前稿件尚未通过对客核验，可使用已批准素材生成独立副本。'
          : '当前账号或项目尚未获得对客发布授权。'}</p>}
        <ClientShareMenu key={`${selected}:${report.projectVersion}`} sourceProject={{ projectId: selected, revision: report.projectVersion }}
          historyOnly={!eligible} />
        {!checkingMaterials && <Button variant="secondary" onClick={() => setCheckingMaterials(true)}>核对对客素材</Button>}
      </>}
      {checkingMaterials && <ClientProposal key={selected} projectId={selected} onGenerating={setGenerating} onGenerated={async id => {
        setCheckingMaterials(false);
        setSelected(id);
        setCursor(undefined);
        setRetry(value => value + 1);
      }} />}
    </div>
  </Dialog>;
}
