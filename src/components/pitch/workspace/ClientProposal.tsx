"use client";

import * as React from "react";
import { Button } from "@/src/components/ui";
import type { ClientMaterial, ClientPlan } from "@/src/lib/pitch/business/client-proposal";
import { WorkspaceError, type Call } from "./client";
import styles from "./workspace.module.css";

const exclusions: Record<keyof ClientPlan["excluded"], string> = {
  not_approved: "未发布、仅内部使用或含测试数据",
  unverified: "来源或图件未经核验",
  media: "附图未获对客许可",
  case_review: "案例展示版未获批或尚未完成脱敏",
  language: "缺少已批准的中文版",
};

export function ClientProposal({ call, projectId, question, disabled, onGenerating, onGenerated }: {
  call: Call;
  projectId: string;
  question?: string;
  disabled?: boolean;
  onGenerating?: (generating: boolean) => void;
  onGenerated: (id: string) => Promise<void>;
}) {
  const [plan, setPlan] = React.useState<ClientPlan>();
  const [cursors, setCursors] = React.useState<(string | undefined)[]>([undefined]);
  const [attempt, setAttempt] = React.useState(0);
  const [selected, setSelected] = React.useState<ClientMaterial[]>([]);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState("");
  const projectVersion = React.useRef<number | undefined>(undefined);
  const child = React.useRef<string | undefined>(undefined);
  const submitting = React.useRef(false);

  const cursor = cursors.at(-1);
  React.useEffect(() => {
    const controller = new AbortController();
    call<ClientPlan>({ action: "client_plan", projectId, ...(cursor ? { before: cursor } : {}) }, false, "business", controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        if (projectVersion.current !== undefined && result.projectVersion !== projectVersion.current) {
          setSelected([]);
          child.current = undefined;
        }
        projectVersion.current = result.projectVersion;
        setPlan(result);
      })
      .catch(cause => {
        if (!controller.signal.aborted) setError(cause instanceof WorkspaceError && cause.status === 403
          ? "没有当前项目的对客使用权限，或项目已不可用。"
          : "无法读取已批准素材，请重新加载。");
      });
    return () => controller.abort();
  }, [attempt, call, cursor, projectId]);

  function refresh() {
    setSelected([]);
    setPlan(undefined);
    setError("");
    setCursors([undefined]);
    child.current = undefined;
    setAttempt(value => value + 1);
  }

  async function generate() {
    if (!plan || !selected.length || disabled || submitting.current) return;
    submitting.current = true;
    setRunning(true);
    onGenerating?.(true);
    setError("");
    child.current ??= crypto.randomUUID();
    try {
      const result = await call<{ projectId: string }>({
        action: "client_generate", projectId, expectedVersion: plan.projectVersion, childId: child.current,
        materials: selected.map(({ id, version, sha256 }) => ({ id, version, sha256 })),
      }, true, "business");
      await onGenerated(result.projectId);
    } catch (cause) {
      if (cause instanceof WorkspaceError && [403, 409].includes(cause.status)) {
        setSelected([]);
        setPlan(undefined);
        child.current = undefined;
        setError("项目版本、素材或权限已变化，请重新加载并核对。");
      } else {
        setError(cause instanceof WorkspaceError ? cause.message : "暂时无法完成，请重试。");
      }
    } finally {
      submitting.current = false;
      setRunning(false);
      onGenerating?.(false);
    }
  }

  return <section className={styles.form} aria-label="核对对客素材">
    <div>
      <p>从以下已发布且获批对客的中文素材中选页，按选取顺序生成独立副本。请在副本中检查成品，再导出 PPTX 或 PDF。</p>
      <p>自动排除内部季度和成交快照、原稿中的手工内容，以及未获批或未完成必要脱敏的素材和图件。</p>
      {question && <details><summary>查看策划要求（供选页参考）</summary><p>{question}</p></details>}
    </div>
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
              child.current = undefined;
              const checked = event.currentTarget.checked;
              setSelected(value => checked ? [...value, material] : value.filter(pin => pin.id !== material.id));
            }} />
          <span>{material.title}<span>版本 {material.version}{index >= 0 && " · 选取顺序 " + (index + 1)}</span></span>
        </label>;
      })}
      {Object.keys(plan.excluded).length > 0 && <div className={styles.notice}>
        <strong>本批资料排除项</strong>
        <ul>{Object.entries(plan.excluded).map(([reason, count]) => <li key={reason}>{exclusions[reason as keyof typeof exclusions]} · {count} 份</li>)}</ul>
      </div>}
      <div className={styles.actions}>
        {cursors.length > 1 && <Button variant="secondary" disabled={running}
          onClick={() => { setPlan(undefined); setError(""); setCursors(value => value.slice(0, -1)); }}>上一批</Button>}
        {plan.next && <Button variant="secondary" disabled={running}
          onClick={() => { setPlan(undefined); setError(""); setCursors(value => [...value, plan.next ?? undefined]); }}>下一批</Button>}
        <Button onClick={() => void generate()} disabled={disabled || selected.length === 0}
          loading={running} loadingLabel="正在生成对客副本…">
          {"生成对客副本（已选 " + selected.length + " 份）"}
        </Button>
      </div>
    </>}
  </section>;
}
