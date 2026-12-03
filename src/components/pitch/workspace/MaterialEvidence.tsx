"use client";

import { quarterlyReadingHref } from '@/src/lib/quarterly-research/readingView';
import { useEffect, useRef } from "react";
import { Button } from "@/src/components/ui";
import type { SlideContent } from "@/src/lib/pitch/contracts/content";
import { materialMediaKey, type MaterialEvidence as Evidence, type PageAudit } from "./DocumentBindings";
import styles from "./workspace.module.css";

const verificationLabel = { database_only: "原件未关联", verified_original: "已核验原件", unreviewed: "尚未核验", historical: "历史资料" };
const labelForVisual = { photo: "楼宇照片", map: "区位图", "stacking-plan": "历史堆叠图" };

export function PageSources({ content, manual, evidence, audit, focus, openRequest, onClear }: {
  content: SlideContent;
  manual: boolean;
  evidence: Evidence | null;
  audit?: PageAudit;
  focus?: string;
  openRequest?: number;
  onClear: () => void;
}) {
  const container = useRef<HTMLDetailsElement>(null);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const heading = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focus || !container.current || !disclosure.current) return;
    container.current.open = true;
    disclosure.current.open = true;
    heading.current?.focus();
  }, [focus]);
  useEffect(() => {
    if (!openRequest || !container.current || focus) return;
    container.current.open = true;
    summary.current?.focus();
  }, [openRequest, focus]);
  return <details ref={container}>
    <summary ref={summary}>数据与来源</summary>
    {!focus && <>
      <p>{content.dataAsOf ? `数据截至 ${content.dataAsOf}` : "数据截至日未知"}</p>
      <p>{manual ? "含用户输入，仅供内部使用" : "内容来自已授权素材或业务数据"}</p>
      <ul>{content.sources.map(source => <li key={source.id}>{source.label} · {source.locator} · {source.dataAsOf ?? "数据截至日未知"} {source.quarterly && <a href={quarterlyReadingHref(source.quarterly.edition,source.quarterly.view)} target="_blank" rel="noreferrer">返回原图</a>}</li>)}</ul>
    </>}
    {!focus && audit && (audit.manualUnverified || audit.results.length > 0) && <details>
      <summary>数据核对详情</summary>
      {audit.manualUnverified && <p>人工补充未经业务数据核验。</p>}
      {audit.results.map((result, index) => <div key={index}>
        {!!result.tables.length && <p>来源表 {result.tables.join(" / ")}</p>}
        {!!result.verification.length && <p>{result.verification.map(({ state, count }) => `${verificationLabel[state]} ${count} 条`).join(" · ")}</p>}
        <ul>{result.notes.map(note => <li key={note}>{note}</li>)}</ul>
      </div>)}
    </details>}
    {evidence && <details ref={disclosure}>
      <summary ref={heading}>素材来源</summary>
      {focus && <Button variant="ghost" onClick={() => { onClear(); heading.current?.focus(); }}>查看本页全部来源</Button>}
      <MaterialEvidence evidence={evidence} focus={focus} />
    </details>}
  </details>;
}

function MaterialEvidence({ evidence, focus }: { evidence: Evidence; focus?: string }) {
  const { documents, media, visuals } = evidence;
  const matchingMedia = focus ? media.filter(image => materialMediaKey(image) === focus) : media;
  const matchingVisuals = focus ? visuals.filter(visual => materialMediaKey(visual) === focus) : visuals;
  const matchingDocuments = focus ? documents.filter(document => matchingMedia.some(image => image.document === document)) : documents;
  const versions = [...matchingVisuals, ...matchingDocuments, ...matchingMedia];
  return <>
    <ul className={styles.handoffPages}>
      {matchingVisuals.map(visual => <li key={visual.sourceId}>
        <strong>{visual.label}</strong>
        <p>{labelForVisual[visual.kind]} · 版本 {visual.version} · {visual.kind === "stacking-plan" ? "限获权管理员" : "仅供内部使用"}</p>
        <p>{visual.kind === "photo" ? "图库登记日" : visual.kind === "stacking-plan" ? "来源标注日期" : "目录观察日"} {visual.sourceDate}
          {visual.dataAsOf && visual.dataAsOf !== visual.sourceDate && ` · 业务日期 ${visual.dataAsOf}`}
          {visual.kind === "map" && ` · ${visual.buildingIds.length} 栋楼宇`}</p>
        <p>{visual.sourceLabel} · {visual.locator}</p>
      </li>)}
      {matchingDocuments.map(document => <li key={document.sourceId}>
        <strong>{document.label}</strong>
        <p>{document.locator} · 原件版本 {document.version}</p>
        <p>{document.dataAsOf ? `业务日期 ${document.dataAsOf}` : "业务日期待确认"}</p>
      </li>)}
      {matchingMedia.map(image => <li key={materialMediaKey(image)}>
        <strong>{image.label}</strong>
        <p>素材图片版本 {image.version} · 原件版本 {image.documentVersion}</p>
        {image.document && <p>{image.document.label} · {image.document.locator}</p>}
        <p>{image.dataAsOf ? `业务日期 ${image.dataAsOf}` : "业务日期待确认"}</p>
      </li>)}
    </ul>
    <details key={focus ?? "all"}>
      <summary>版本校验</summary>
      <ul className={styles.handoffPages}>{versions.map(item => <li key={"sourceId" in item ? item.sourceId : materialMediaKey(item)}>
        <span>{item.label}</span><p className={styles.sourceDigest}>SHA-256 {item.sha256}</p>
      </li>)}</ul>
    </details>
  </>;
}
