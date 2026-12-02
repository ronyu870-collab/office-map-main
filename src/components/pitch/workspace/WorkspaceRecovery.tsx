"use client";
import * as React from "react";
import { Button } from "@/src/components/ui";
import type { Recovery, RecoveryAsset } from "@/src/lib/pitch/workspace/recovery";
import type { Call } from "./client";
import { PagePreview } from "./Preview";
import styles from "./workspace.module.css";

export function WorkspaceRecovery({ recovery, call, onResolved, onBack }: {
  recovery: Recovery;
  call: Call;
  onResolved: (projectId: string) => Promise<void>;
  onBack: () => void;
}) {
  const [current, setCurrent] = React.useState(recovery);
  const [selected, setSelected] = React.useState<string>();
  const [mode, setMode] = React.useState<"remove" | "replace">();
  const [assets, setAssets] = React.useState<RecoveryAsset[]>([]);
  const [replacement, setReplacement] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [preview, setPreview] = React.useState<{ key: string; src?: string; error?: string }>();
  const [previewAttempt, setPreviewAttempt] = React.useState(0);
  const page = current.pages.find(item => item.id === selected) ?? current.pages.find(item => !item.available);
  const { projectId, version: expectedVersion } = current;
  const slideId = page?.id;
  const previewKey = `${projectId}:${expectedVersion}:${slideId}:${previewAttempt}`;
  React.useEffect(() => {
    if (!page?.available || !slideId) return;
    const controller = new AbortController();
    void call<{ svg: string }>({ action: "recovery_preview", projectId, slideId, expectedVersion }, true, "workspace", controller.signal)
      .then(({ svg }) => {
        if (!controller.signal.aborted) setPreview({ key: previewKey, src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) });
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setPreview({ key: previewKey, error: cause.message });
      });
    return () => controller.abort();
  }, [call, projectId, slideId, expectedVersion, page?.available, previewKey]);

  function selectPage(id: string) {
    setSelected(id);
    setMode(undefined);
    setError("");
    setPreviewAttempt(prev => prev + 1);
  }

  async function fetchAssets(q: string) {
    if (!slideId) return;
    setBusy(true);
    setError("");
    setMode("replace");
    setAssets([]);
    setReplacement("");
    try {
      setAssets(await call<RecoveryAsset[]>({ action: "recovery_assets", projectId, slideId, expectedVersion, q }, true, "workspace"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暂时无法读取可用素材。");
    } finally {
      setBusy(false);
    }
  }

  async function applyRepair(kind: "remove" | "replace") {
    if (!slideId) return;
    const asset = assets.find(item => item.id === replacement);
    if (kind === "replace" && !asset) return;
    setBusy(true);
    setError("");
    try {
      const next = await call<Recovery>({ action: "recovery_repair", mode: kind, projectId, expectedVersion, slideId,
        ...(kind === "replace" && asset ? { assetId: asset.id, assetVersion: asset.version } : {}) }, true, "workspace");
      setCurrent(next);
      setSelected(undefined);
      setMode(undefined);
      if (next.status === "resolved") await onResolved(projectId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暂时无法保存修复，请重新打开项目后再试。");
    } finally {
      setBusy(false);
    }
  }

  return <main className={styles.content}>
    <div className={styles.actions}><Button variant="secondary" onClick={onBack}>返回项目列表</Button></div>
    <h1>{current.title}</h1>
    {current.status === "blocked" && <p role="alert" className={styles.notice}>整份提案使用的资料已失效，或无法确认只影响哪些页面。请重新规划并生成提案。当前稿件无法预览或导出。</p>}
    {current.status === "resolved" && <Button disabled={busy} onClick={() => void onResolved(projectId)}>打开已修复的稿件</Button>}
    {current.status === "repair" && <>
      <p>部分页面的资料已撤回、过期或失去使用权限。你可以预览其余页面。{current.replacementAllowed
        ? "删除或替换失效页后，系统会重新检查导出资格。"
        : "删除失效页后，系统会重新检查导出资格。若要补页，请重新核对素材并生成对客稿。"}
      </p>
      <label>选择页面 <select value={slideId ?? ""} disabled={busy} onChange={event => selectPage(event.target.value)}>
        {current.pages.map(item => <option key={item.id} value={item.id}>第 {item.position} 页{item.available ? "" : " · 资料失效"}</option>)}
      </select></label>
      {page?.available && <PagePreview title={`第 ${page.position} 页`} pending={false}
        src={preview?.key === previewKey ? preview.src : undefined}
        error={preview?.key === previewKey ? preview.error : undefined}
        onRetry={() => setPreviewAttempt(prev => prev + 1)} />}
      {page && !page.available && <section>
        <h2>第 {page.position} 页 · 资料失效</h2>
        <p>页面编号 <code>{page.id}</code></p>
        <div className={styles.actions}>
          <Button variant="secondary" disabled={busy || mode === "remove"} onClick={() => setMode("remove")}>删除该页</Button>
          {current.replacementAllowed && <Button variant="secondary" disabled={busy || mode === "replace"}
            onClick={() => { setQuery(""); void fetchAssets(""); }}>替换素材</Button>}
        </div>
        {mode === "remove" && <>
          <p>删除后，系统会更新其余页面的页码。</p>
          <div className={styles.actions}>
            <Button disabled={busy} onClick={() => void applyRepair("remove")}>确认删除</Button>
            <Button variant="secondary" disabled={busy} onClick={() => setMode(undefined)}>取消</Button>
          </div>
        </>}
        {mode === "replace" && <div className={styles.form}>
          <form className={styles.actions} onSubmit={event => { event.preventDefault(); void fetchAssets(query); }}>
            <label>搜索可用于本项目的素材 <input value={query} onChange={event => setQuery(event.target.value)} maxLength={100} /></label>
            <Button type="submit" variant="secondary" disabled={busy}>搜索</Button>
          </form>
          <label>已发布素材 <select value={replacement} disabled={busy} onChange={event => setReplacement(event.target.value)}>
            <option value="">{assets.length ? "选择素材" : "当前没有可用素材"}</option>
            {assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name} · 版本 {asset.version}</option>)}
          </select></label>
          <div className={styles.actions}>
            <Button disabled={busy || !replacement} onClick={() => void applyRepair("replace")}>确认替换</Button>
            <Button variant="secondary" disabled={busy} onClick={() => setMode(undefined)}>取消</Button>
          </div>
        </div>}
      </section>}
    </>}
    {busy && <p role="status">正在处理…</p>}
    {error && <p className={styles.notice} role="alert">{error}</p>}
  </main>;
}
