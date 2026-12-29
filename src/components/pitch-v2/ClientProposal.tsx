"use client";

import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import * as React from "react";
import { Button } from "@/src/components/ui";
import type { ClientMaterial, ClientPlan } from "@/src/lib/pitch/business/client-proposal";
import { PitchRequestError } from "./client";
import { approvedProjectRequest } from "./approved-project-client";
import styles from "./approved-projects.module.css";

const exclusions: Record<keyof ClientPlan["excluded"], string> = {
  not_approved: "素材未获对客许可",
  unverified: "来源或图件未经核验",
  media: "附图未获对客许可",
  case_review: "案例展示版未获批或尚未完成脱敏",
  language: "缺少已批准的中文版",
};

export function ClientProposal({ projectId, organizationId, disabled, onGenerating, onGenerated }: {
  projectId: string;
  organizationId?: string;
  disabled?: boolean;
  onGenerating?: (generating: boolean) => void;
  onGenerated: (id: string) => Promise<void>;
}) {
  const [plan, setPlan] = React.useState<ClientPlan>();
  const [cursors, setCursors] = React.useState<(string | undefined)[]>([undefined]);
  const [attempt, setAttempt] = React.useState(0);
  const [selected, setSelected] = React.useState<Omit<ClientMaterial,"title">[]>([]);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState("");
  const projectVersion = React.useRef<number | undefined>(undefined);
  const [child, setChild] = React.useState<string | null>(null);
  const submitting = React.useRef(false);

  // Labels, bodies and the final publishing decision never enter this draft.
  const pins = selected.map(({ id, version, sha256 }) => ({ id, version, sha256 }));
  const value = { selected: pins, version: plan?.projectVersion ?? 0, childId: child };
  const draft = useFormDraft({
    form: formDraft('pitchProjects', 'materials', projectId), organizationId,
    value, dirty: selected.length > 0, paused: running || !plan, enabled: !!plan || !!selected.length,
    onRecover: stored => {
      if (!plan || stored.version !== plan.projectVersion) throw new Error("项目已更新，请重新核对素材。");
      setSelected(stored.selected);
      setChild(stored.childId ?? null);
    },
  });

  const cursor = cursors.at(-1);
  React.useEffect(() => {
    const controller = new AbortController();
    approvedProjectRequest<ClientPlan>({ action: "client_plan", projectId, ...(cursor ? { before: cursor } : {}) }, false, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        if (projectVersion.current !== undefined && result.projectVersion !== projectVersion.current) {
          setSelected([]);
          setChild(null);
        }
        projectVersion.current = result.projectVersion;
        setPlan(result);
      })
      .catch(cause => {
        if (!controller.signal.aborted) setError(cause instanceof PitchRequestError && cause.status === 403
          ? "没有当前项目的对客使用权限，或项目已不可用。"
          : "无法读取已批准素材，请重新加载。");
      });
    return () => controller.abort();
  }, [attempt, cursor, projectId]);

  function refresh() {
    setSelected([]);
    setPlan(undefined);
    setError("");
    setCursors([undefined]);
    setChild(null);
    setAttempt(value => value + 1);
  }

  async function generate() {
    if (!plan || !selected.length || disabled || submitting.current || draft.offered || draft.busy) return;
    submitting.current = true;
    setRunning(true);
    onGenerating?.(true);
    setError("");
    const childId = child ?? crypto.randomUUID();
    setChild(childId);
    try {
      const revision = await draft.prepare({ ...value, childId });
      const result = await approvedProjectRequest<{ projectId: string }>({
        action: "client_generate", projectId, expectedVersion: plan.projectVersion, childId,
        materials: pins,
      }, true);
      await draft.complete(revision);
      await onGenerated(result.projectId);
    } catch (cause) {
      if (cause instanceof PitchRequestError && [403, 409].includes(cause.status)) {
        setSelected([]);
        setPlan(undefined);
        setChild(null);
        setError("项目版本、素材或权限已变化，请重新加载并核对。");
      } else {
        setError(cause instanceof PitchRequestError ? cause.message : "暂时无法完成，请重试。");
      }
    } finally {
      submitting.current = false;
      setRunning(false);
      onGenerating?.(false);
    }
  }

  return <section className={styles.form} aria-label="核对对客素材">
    {plan && <FormDraftPanel draft={draft} />}
    {plan?.materials.length ? <p>按勾选顺序将获批素材加入独立副本。</p> : null}
    {error && <p role="alert">{error}</p>}
    {!plan && !error && <p role="status">正在核对素材授权…</p>}
    {!plan && error && <Button onClick={refresh} disabled={running}>重新加载</Button>}
    {plan && <>
      {plan.materials.length === 0 && <p>这批资料没有可选素材。可查看下一批，或请素材管理员确认对客版本。</p>}
      {plan.materials.map(material => {
        const index = selected.findIndex(pin => pin.id === material.id);
        return <label className={styles.check} key={material.id}>
          <input type="checkbox" checked={index >= 0} disabled={disabled || running || (index < 0 && selected.length >= 20)}
            onChange={event => {
              setChild(null);
              const checked = event.currentTarget.checked;
              setSelected(value => checked ? [...value, material] : value.filter(pin => pin.id !== material.id));
            }} />
          <span className={styles.clientMaterial}>{material.title}{index >= 0 && <span>第 {index + 1} 项</span>}</span>
        </label>;
      })}
      {Object.keys(plan.excluded).length > 0 && <details>
        <summary>未纳入的素材</summary>
        <ul>{Object.entries(plan.excluded).map(([reason, count]) => <li key={reason}>{exclusions[reason as keyof typeof exclusions]} · {count} 份</li>)}</ul>
      </details>}
      <div className={styles.actions}>
        {cursors.length > 1 && <Button variant="secondary" disabled={running}
          onClick={() => { setPlan(undefined); setError(""); setCursors(value => value.slice(0, -1)); }}>上一批</Button>}
        {plan.next && <Button variant="secondary" disabled={running}
          onClick={() => { setPlan(undefined); setError(""); setCursors(value => [...value, plan.next ?? undefined]); }}>下一批</Button>}
        <Button onClick={() => void generate()} disabled={disabled || draft.offered || draft.busy || selected.length === 0}
          loading={running} loadingLabel="正在生成对客副本…">
          {"生成对客副本（已选 " + selected.length + " 份）"}
        </Button>
      </div>
    </>}
  </section>;
}
