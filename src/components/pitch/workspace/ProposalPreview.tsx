"use client";

import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { proposalInterpretationReceiptSchema } from "@/src/lib/pitch/ai/proposal-brief";
import { proposalCandidateReviewSchema } from "@/src/lib/pitch/ai/proposal-matching";
import { createProposalPageSelection, proposalPageReviewSchema, type ProposalPageSelection } from "@/src/lib/pitch/ai/proposal-page-protocol";
import { LAYOUTS } from "@/src/lib/pitch/layout/definitions";
import { outlineQuarter } from "@/src/lib/pitch/workspace/protocol";
import { proposalAttemptLimit, proposalRequiresReview, proposalReviewMessage } from "@/src/lib/pitch/workspace/proposal-retry";
import { Button } from "@/src/components/ui";
import type { Call } from "./client";
import { WorkspaceError } from "./client";
import { PhotoPreviewImage } from "./PhotoPreviewImage";
import { plannedPhotoSchema } from "./PhotoRevisionReview";
import styles from "./workspace.module.css";

export const buildingProposalPresets = {
  "building-promotion": {
    label: "新建楼宇推介",
    zh: "为所选楼宇制作项目推介",
    en: "Create a property showcase for the selected building",
    scopeError: "推介方案与所选楼宇或季度不一致，请重新核对。",
  },
  "site-selection": {
    label: "新建办公选址方案",
    zh: "为所选楼宇制作办公选址方案",
    en: "Create an office site selection proposal for the selected buildings",
    scopeError: "选址方案与所选楼宇或季度不一致，请重新核对。",
  },
} as const;
export type BuildingProposalScenario = keyof typeof buildingProposalPresets;

export function proposalScenarioForBuildings(count: number): BuildingProposalScenario | undefined {
  if (count === 1) return "building-promotion";
  if (count >= 2 && count <= 10) return "site-selection";
}

const projectThemeSchema = z.object({ id: z.string().min(1).max(100), version: z.number().int().positive() });
const matchingReviewFields = {
  candidateReviews: z.array(proposalCandidateReviewSchema).optional(),
  requirementAmbiguities: z.array(z.string()).optional(),
  selectionShortfall: z.number().int().nonnegative().optional(),
};
const responseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    ...matchingReviewFields,
    pageReview: proposalPageReviewSchema.optional(),
    interpretationReceipt: proposalInterpretationReceiptSchema.optional(),
    plan: z.object({
      id: z.uuid(),
      title: z.string(),
      version: z.number().int().positive(),
      contextFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      theme: projectThemeSchema.optional(),
      slides: z.array(z.object({
        id: z.uuid(), title: z.string(), pageKind: z.string().optional(),
        visuals: z.array(z.unknown()).optional().transform(refs => (refs ?? []).flatMap(ref => {
          const photo = plannedPhotoSchema.safeParse(ref);
          return photo.success ? [photo.data] : [];
        })),
      })),
      gaps: z.array(z.object({ pageKind: z.string(), reason: z.string() })),
    }),
    brief: z.object({
      city: z.string(),
      submarkets: z.array(z.string()),
      period: z.string().nullable(),
      buildingIds: z.array(z.uuid()),
      language: z.enum(["zh", "en"]).optional(),
      scenario: z.string().optional(),
      targetClient: z.string().nullable().optional(),
    }),
    selection: z.enum(["explicit", "scoped-sample", "none"]),
  }),
  z.object({
    status: z.enum(["clarification", "unavailable"]),
    ...matchingReviewFields,
    message: z.string(),
    candidates: z.array(z.object({ id: z.uuid(), name: z.string(), submarket: z.string().nullish() })).optional(),
  }),
]);
export const reviewedProposalSchema = responseSchema.options[0];
type Result = z.infer<typeof responseSchema>;
type ReviewedPage = z.infer<typeof proposalPageReviewSchema>["pages"][number];
type PlannedPhoto = z.infer<typeof plannedPhotoSchema>;
type Request = {
  question: string;
  projectId?: string;
  language: "zh" | "en";
  buildingIds: string[];
  assetIds?: string[];
  city?: string;
  period?: string;
  audience: "internal";
};
const receiptSchema = z.discriminatedUnion("state", [
  z.object({ taskId: z.uuid(), state: z.literal("completed"), projectId: z.uuid() }),
  z.object({ taskId: z.uuid(), state: z.enum(["queued", "running", "failed", "cancelled"]), projectId: z.uuid().optional(),
    errorCode: z.string().optional(), attempts: z.number().int().nonnegative().optional() }),
]);
type Project = { id: string; version: number };
export type ProposalProjectInput = {
  id: string;
  title: string;
  language: "zh" | "en";
  buildingIds: string[];
  period: string;
  theme?: z.infer<typeof projectThemeSchema>;
};
type Destination =
  | { projectId: string; projectVersion: number; createProject?: never }
  | { projectId?: never; projectVersion?: never; createProject: (input: ProposalProjectInput) => Promise<Project> };

const matchLabels = {
  zh: { exact: "精确匹配", relaxed: "放宽备选", reference: "季度参考", unverified: "待核验", outside: "超出要求" },
  en: { exact: "Exact match", relaxed: "Relaxed alternative", reference: "Quarterly reference", unverified: "Unverified", outside: "Outside requirements" },
};

function MatchingReview({ result, language, question, disabled, pending, keepEditor, onReplan }: {
  result: Result;
  language: Request["language"];
  question: string;
  disabled: boolean;
  pending: boolean;
  keepEditor: boolean;
  onReplan: (question: string) => void;
}) {
  const { candidateReviews = [], requirementAmbiguities = [], selectionShortfall } = result;
  if (!candidateReviews.length && !requirementAmbiguities.length && !selectionShortfall && !keepEditor) return null;
  const english = language === "en";
  const included = result.status === "ready" ? new Set(result.brief.buildingIds) : null;
  return <div>
    {!!selectionShortfall && <p>{english ? `${selectionShortfall} fewer candidates than requested.` : `符合筛选规则的候选少 ${selectionShortfall} 栋。`}</p>}
    {requirementAmbiguities.length > 0 && <p>{requirementAmbiguities.join(" · ")}</p>}
    {candidateReviews.length > 0 && <details open className={styles.refreshChanges}>
      <summary>{english ? `Building matches (${candidateReviews.length})` : `选楼核对（${candidateReviews.length} 栋）`}</summary>
      <ul className={styles.handoffPages}>
        {candidateReviews.map(({ id, name, status, reason, explicit, tier }) => {
          const labels = [matchLabels[language][status],
            status === "relaxed" && tier ? (english ? `${tier}% tolerance` : `${tier}% 放宽`) : null,
            explicit ? (english ? "Selected explicitly" : "点名保留") : null,
            included && !included.has(id) ? (english ? "For review only" : "仅供核对") : null].filter(Boolean).join(" · ");
          return <li key={id}>
            <strong>{name}</strong> · {labels}
            <div>{reason}</div>
          </li>;
        })}
      </ul>
    </details>}
    <details>
      <summary>{english ? "Edit site requirements" : "修改选址需求"}</summary>
      <form className={styles.form} onSubmit={event => {
        event.preventDefault();
        const input = new FormData(event.currentTarget).get("question");
        const revised = typeof input === "string" ? input.trim() : "";
        if (!disabled && !pending && revised && revised !== question) onReplan(revised);
      }}>
        <label>{english ? "Requirements" : "选址需求"}
          <textarea name="question" defaultValue={question} rows={3} maxLength={1000} required disabled={disabled} />
        </label>
        <Button type="submit" disabled={disabled || pending}>{english ? "Review updated requirements" : "按修改后的需求核对"}</Button>
      </form>
    </details>
  </div>;
}

function PhotoChoices({ photos, onStale }: { photos: PlannedPhoto[]; onStale: () => void }) {
  const [selected, setSelected] = useState(0);
  const photo = photos[selected] ?? photos[0];
  if (!photo) return null;
  return <div className={styles.proposalPhotos}>
    {photos.length > 1 && <label>
      照片
      <select value={selected} onChange={event => setSelected(Number(event.target.value))}>
        {photos.map((item, index) => <option key={item.pin.versionHash} value={index}>{item.caption}</option>)}
      </select>
    </label>}
    <PhotoPreviewImage key={photo.pin.versionHash} pin={photo.pin} caption={photo.caption} onStale={onStale} />
    <p>{photo.label}</p>
  </div>;
}

function PlannedPhotos({ slides, initiallyOpen, onStale }: {
  slides: z.infer<typeof reviewedProposalSchema>["plan"]["slides"];
  initiallyOpen: boolean;
  onStale: () => void;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const photos = [...new Map(slides.flatMap(slide => slide.visuals.map(photo =>
    [photo.pin.versionHash, photo] as const))).values()];
  if (!photos.length) return null;
  return <details className={styles.refreshChanges} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>已选楼宇照片（{photos.length}）</summary>
    {open && <PhotoChoices photos={photos} onStale={onStale} />}
  </details>;
}

function ReviewPage({ page, checked, disabled, photos, language, onChange, onPhotoStale }: {
  page: ReviewedPage;
  checked: boolean;
  disabled: boolean;
  photos: ReadonlyMap<string, PlannedPhoto>;
  language: Request["language"];
  onChange: (checked: boolean) => void;
  onPhotoStale: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const titleId = useId();
  const lockId = useId();
  const english = language === "en";
  const layout = LAYOUTS.find(item => item.id === page.layoutId)?.[language] ?? page.layoutId;
  const pagePhotos = useMemo(() => page.photos.map(({ id, version, label, preview }) => {
    const parsed = preview ? plannedPhotoSchema.safeParse(preview) : undefined;
    const pinned = parsed?.success && parsed.data.pin.id === id && parsed.data.pin.version === version ? parsed.data : undefined;
    return { key: `${id}:${version}`, label, hasPhysicalPin: !!preview, pinned };
  }), [page.photos]);
  const matchedPhotos = pagePhotos.map(entry => ({ ...entry,
    photo: entry.hasPhysicalPin ? entry.pinned : photos.get(entry.key),
  }));
  const linkedPhotos = matchedPhotos.flatMap(({ photo }) => photo ? [photo] : []);
  return <li className={styles.proposalPage}>
    <label className={styles.proposalPageMain}>
      <input type="checkbox" checked={checked} disabled={disabled || !!page.lockedReason} aria-labelledby={titleId}
        aria-describedby={page.lockedReason ? lockId : undefined} onChange={event => onChange(event.target.checked)} />
      <svg className={styles.proposalPageOutline} viewBox="0 0 160 90" aria-hidden="true">
        {page.elements.map(({ kind, x, y, width, height }, index) =>
          <rect key={index} data-kind={kind} x={x * 160} y={y * 90} width={width * 160} height={height * 90} rx="1" />)}
      </svg>
      <span className={styles.proposalPageText}>
        <strong id={titleId}>{page.title}</strong>
        <span className={styles.proposalPageMeta}>{layout}{page.lockedReason && <span id={lockId}> · {page.lockedReason}</span>}</span>
        {page.summary && <span>{page.summary}</span>}
      </span>
    </label>
    {!!(page.sources.length || page.photos.length) && <details className={styles.proposalPageDetails}
      onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{page.photos.length ? (english ? "Sources and photos" : "来源与拟用照片") : (english ? "Data sources" : "数据来源")}</summary>
      {expanded && <>
        {!!page.sources.length && <ul>
          {page.sources.map(({ label, asOf }, index) => <li key={`${label}:${asOf}:${index}`}>{[label, asOf].filter(Boolean).join(" · ")}</li>)}
        </ul>}
        {matchedPhotos.filter(({ photo }) => !photo).map(({ key, label }) => <p key={key}>{label}</p>)}
        <PhotoChoices photos={linkedPhotos} onStale={onPhotoStale} />
      </>}
    </details>}
  </li>;
}

export function ProposalPreview({ call, projectId, city, question, language, period, buildingIds, initialQuestion, disabled, projectVersion, createProject, onGenerated, onGenerating, reviewed, buildingScenario, onBuildingPeriodChange, onPlanClient, compactActions = false }: Destination & {
  call: Call;
  city?: string;
  question: string;
  language: "zh" | "en";
  period: string;
  buildingIds: string[];
  initialQuestion?: string;
  disabled: boolean;
  buildingScenario?: BuildingProposalScenario;
  onBuildingPeriodChange?: (period: string) => void;
  onGenerated: (projectId: string) => Promise<void>;
  onGenerating?: (generating: boolean) => void;
  onPlanClient?: (question: string) => void;
  compactActions?: boolean;
  reviewed?: { data: z.infer<typeof reviewedProposalSchema>; input: Request };
}) {
  const inputKey = JSON.stringify([projectId, projectVersion, city, question, language, period, buildingIds, buildingScenario]);
  const [result, setResult] = useState<{ key: string; data: Result; input: Request } | undefined>(
    () => reviewed && { key: inputKey, ...reviewed },
  );
  const [useClient, setUseClient] = useState(false);
  const clientMode = compactActions && language === "zh" && !!onPlanClient && useClient;
  const [error, setError] = useState("");
  const [working, setWorking] = useState<"plan" | "generate">();
  const [recovery, setRecovery] = useState(false);
  const [taskProgress, setTaskProgress] = useState<{ key: string; state: "queued" | "running" }>();
  const [retryKey, setRetryKey] = useState<string>();
  const [editedPeriod, setEditedPeriod] = useState(period);
  const [revisedDemand, setRevisedDemand] = useState<{ key: string; question: string }>();
  const [pageChoices, setPageChoices] = useState<{ key: string; excluded: string[] }>();
  const submission = useRef<{ key: string; taskId: string; sourceId: string; source?: Project; completedProject?: string;
    pageSelection?: ProposalPageSelection }>(null);
  const request = useRef<AbortController | null>(null);
  const autoStarted = useRef(false);
  const currentInput = useRef(inputKey);
  const visible = !clientMode && result?.key === inputKey ? result.data : undefined;
  const taskState = taskProgress?.key === inputKey ? taskProgress.state : undefined;
  const canRetry = retryKey === inputKey;
  const validPeriod = !period || outlineQuarter.safeParse(period).success;
  const pageReview = visible?.status === "ready" ? visible.pageReview : undefined;
  const choiceKey = JSON.stringify([inputKey, pageReview?.paginationFingerprint]);
  const excluded = pageChoices?.key === choiceKey ? pageChoices.excluded : [];
  const selectedPageKeys = pageReview?.pages.flatMap(page => page.lockedReason || !excluded.includes(page.key) ? [page.key] : []);
  const noPagesSelected = selectedPageKeys?.length === 0;
  const formalPages = pageReview?.pages.filter(page => page.formalEvidence) ?? [];
  const noFormalEvidence = formalPages.length > 0 && !formalPages.some(page => selectedPageKeys?.includes(page.key));
  const lockPageChoices = disabled || !!working || !!taskState || canRetry || recovery;

  useLayoutEffect(() => { currentInput.current = inputKey; }, [inputKey]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (autoStarted.current || !initialQuestion || !question.trim() || disabled || clientMode) return;
    const timer = setTimeout(() => {
      autoStarted.current = true;
      void preview();
    }, 0);
    return () => clearTimeout(timer);
  // Trigger once when the operator explicitly starts a preset on the home screen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuestion, disabled, clientMode]);

  async function preview(candidate?: string, revisedQuestion?: string) {
    const requestedQuestion = revisedQuestion ?? (revisedDemand?.key === inputKey ? revisedDemand.question : question);
    if (!requestedQuestion.trim() || disabled || !validPeriod || working === "generate") return;
    if (revisedQuestion) setRevisedDemand({ key: inputKey, question: revisedQuestion });
    request.current?.abort();
    const current = new AbortController();
    request.current = current;
    setError("");
    setWorking("plan");
    setRecovery(false);
    setRetryKey(undefined);
    try {
      const input: Request = {
        question: requestedQuestion.trim(), ...(projectId ? { projectId } : {}), language,
        buildingIds: candidate ? [candidate] : (result?.key === inputKey ? result.input.buildingIds : buildingIds),
        ...(reviewed?.input.assetIds?.length ? { assetIds: reviewed.input.assetIds } : {}),
        ...(city ? { city } : {}),
        ...(period ? { period } : {}),
        audience: "internal",
      };
      const data = responseSchema.parse(await call({ action: "proposal_plan", input }, true, "ai", current.signal));
      if (buildingScenario && data.status === "ready") {
        const { brief } = data;
        const selected = new Set(buildingIds);
        const match = brief.scenario === buildingScenario && data.selection === "explicit" &&
          brief.city.normalize("NFKC") === city?.normalize("NFKC") && brief.language === language &&
          (!period || brief.period === period) && (buildingScenario !== "site-selection" || outlineQuarter.safeParse(brief.period).success) &&
          brief.buildingIds.length === buildingIds.length && brief.buildingIds.every((id, index) => id === buildingIds[index]) &&
          data.plan.slides.every(slide => slide.visuals.every(photo => selected.has(photo.pin.origin.buildingId)));
        if (!match) throw new Error(buildingProposalPresets[buildingScenario].scopeError);
      }
      if (!current.signal.aborted) {
        setResult({ key: inputKey, data, input });
        setPageChoices(undefined);
      }
    } catch (cause) {
      if (current.signal.aborted) return;
      setResult(undefined);
      setError(cause instanceof WorkspaceError && [400, 404].includes(cause.status)
        ? "正式提案规划暂不可用。"
        : cause instanceof Error && !(cause instanceof z.ZodError) ? cause.message : "提案规划暂时未能读取，请重试。");
    } finally {
      if (request.current === current) request.current = null;
      if (!current.signal.aborted) setWorking(undefined);
    }
  }

  async function generate() {
    if (!result || visible?.status !== "ready" || disabled || working || request.current || noPagesSelected || noFormalEvidence) return;
    const { id: planId, contextFingerprint } = visible.plan;
    const { interpretationReceipt } = visible;
    const key = JSON.stringify([inputKey, result.input, planId, contextFingerprint, interpretationReceipt,
      pageReview?.paginationFingerprint, selectedPageKeys]);
    if (submission.current?.key !== key) submission.current = {
      key, taskId: crypto.randomUUID(), sourceId: projectId ?? crypto.randomUUID(),
    };
    const entry = submission.current;
    const current = new AbortController();
    request.current = current;
    setError("");
    setWorking("generate");
    onGenerating?.(true);
    try {
      if (!entry.completedProject) {
        if (pageReview && selectedPageKeys) {
          entry.pageSelection ??= await createProposalPageSelection(pageReview.paginationFingerprint, selectedPageKeys);
          if (current.signal.aborted || currentInput.current !== inputKey) return;
        }
        entry.source ??= projectId !== undefined
          ? { id: projectId, version: projectVersion }
          : await createProject({
            id: entry.sourceId, title: visible.plan.title,
            language: visible.brief.language ?? language,
            buildingIds: visible.selection === "scoped-sample" && visible.candidateReviews?.length
              ? result.input.buildingIds : visible.brief.buildingIds,
            period: visible.brief.period ?? "",
            theme: visible.plan.theme,
          });
        if (current.signal.aborted) return;
        const source = entry.source;
        if (canRetry) {
          await call({ action: "retry", taskId: entry.taskId, projectId: source.id }, true, "workspace", current.signal);
          if (current.signal.aborted) return;
          setRetryKey(undefined);
        }
        const receipt = receiptSchema.parse(await call({
          action: "proposal_generate",
          confirmation: { taskId: entry.taskId, projectId: source.id, expectedVersion: source.version,
            planId, contextFingerprint, ...(interpretationReceipt ? { interpretationReceipt } : {}),
            ...(entry.pageSelection ? { pageSelection: entry.pageSelection } : {}),
            request: { ...result.input, projectId: source.id } },
        }, true, "ai", current.signal));
        if (current.signal.aborted) return;
        if (receipt.taskId !== entry.taskId) throw new Error("生成任务编号不匹配，请重新查询。");
        setRecovery(false);
        if (receipt.state === "queued" || receipt.state === "running") {
          setTaskProgress({ key: inputKey, state: receipt.state });
          return;
        }
        setTaskProgress(undefined);
        if (receipt.state !== "completed") {
          if (receipt.state === "cancelled") {
            submission.current = { ...entry, taskId: crypto.randomUUID() };
            setError("生成已取消。可以重新生成。");
          } else if (proposalRequiresReview(receipt.errorCode) || (receipt.attempts ?? 0) >= proposalAttemptLimit) {
            submission.current = null;
            setResult(undefined);
            setError(receipt.errorCode === "PITCH_EDITION_LAYOUT" ? "新季度内容无法与部分已编辑页面对应。请核对原稿布局和文字后再预览。"
              : (receipt.attempts ?? 0) >= proposalAttemptLimit ? "已达到生成尝试上限，请重新预览并确认方案。" : proposalReviewMessage);
          } else {
            setRetryKey(inputKey);
            setError("提案生成失败，可以重试本次任务。");
          }
          return;
        }
        entry.completedProject = receipt.projectId;
      }
      if (!current.signal.aborted && currentInput.current === inputKey) await onGenerated(entry.completedProject);
    } catch (cause) {
      if (current.signal.aborted || currentInput.current !== inputKey) return;
      if (cause instanceof WorkspaceError && cause.status === 409) {
        if (canRetry) submission.current = null;
        else if (!projectId) entry.source = undefined;
        setRetryKey(undefined);
        setTaskProgress(undefined);
        setResult(undefined);
        setError(canRetry ? cause.message
          : reviewed ? "项目或资料已更新，请关闭核对窗口后重新预览修改。" : "项目或资料已更新，请重新规划正式提案。");
      } else {
        setRecovery(true);
        setError(cause instanceof Error && !(cause instanceof z.ZodError) ? cause.message : "生成结果暂时无法读取。");
      }
    } finally {
      if (request.current === current) request.current = null;
      if (!current.signal.aborted) setWorking(undefined);
      onGenerating?.(false);
    }
  }

  const queryProgress = useEffectEvent(() => void generate());
  const following = !!taskState && !recovery && !working && !disabled;
  useEffect(() => {
    if (!following) return;
    const timer = setTimeout(() => queryProgress(), 1500);
    return () => clearTimeout(timer);
  }, [following, taskProgress]);

  const plannedPhotos = new Map(visible?.status === "ready" ? visible.plan.slides.flatMap(slide => slide.visuals.map(photo =>
    [`${photo.pin.id}:${photo.pin.version}`, photo] as const)) : []);
  const onPhotoStale = () => {
    if (request.current || working || taskState || recovery) return;
    setResult(undefined);
    setError(reviewed ? "照片版本已更新，请关闭核对窗口后重新预览修改。" : "照片版本已更新，请重新规划正式提案。");
  };

  return <section className={styles.proposalReview} aria-label="业务提案规划">
    {compactActions && language === "zh" && onPlanClient && <label className={styles.check}>
      <input type="checkbox" checked={useClient} disabled={disabled || !!working || !!taskState}
        onChange={event => { setUseClient(event.target.checked); setError(""); }} />
      对客使用
    </label>}
    {!reviewed && (!compactActions || visible?.status !== "ready") && <Button
      variant={compactActions ? "primary" : "secondary"}
      disabled={disabled || !question.trim() || (!clientMode && !validPeriod) || !!taskState || working === "generate"}
      loading={working === "plan"} loadingLabel="正在核对范围与正式资料…"
      onClick={() => clientMode ? onPlanClient?.(question.trim()) : void preview()}>
      {clientMode ? "规划对客提案" : "规划正式提案"}
    </Button>}
    {!compactActions && !reviewed && language === "zh" && onPlanClient && <Button variant="secondary"
      disabled={disabled || !!working || !!taskState} onClick={() => onPlanClient(question.trim())}>
      规划对客提案
    </Button>}
    {error && <p role="alert">{error}</p>}
    {visible?.status === "ready" && <>
      <h3>{visible.plan.title}</h3>
      <p>{[visible.brief.city, ...visible.brief.submarkets, visible.brief.period,
        visible.brief.buildingIds.length ? `${visible.brief.buildingIds.length} 栋楼宇` : null,
        pageReview ? null : `${visible.plan.slides.length} 页`].filter(Boolean).join(" · ")}</p>
      {visible.selection === "scoped-sample" && !visible.candidateReviews?.length && <p>按需求范围选取的候选样本。{projectId
        ? "可在「数据」中指定楼宇后重新核对。"
        : "如需指定楼宇，可先打开项目设置。"}</p>}
    </>}
    {visible && visible.status !== "ready" && <p role="status">{visible.message}</p>}
    {visible && result && <MatchingReview key={inputKey} result={visible} language={language} question={result.input.question}
      disabled={disabled || working === "generate" || !!taskState || recovery} pending={working === "plan"}
      keepEditor={revisedDemand?.key === inputKey} onReplan={revised => void preview(undefined, revised)} />}
    {visible?.status === "ready" && <>
      {pageReview && selectedPageKeys ? <div className={styles.proposalPageReview}>
        <div className={styles.proposalPageHeading}>
          <h4>{language === "en" ? "Pages to generate" : "生成页面"}</h4>
          <p role="status">{language === "en" ? `${selectedPageKeys.length} of ${pageReview.pages.length} selected`
            : `已选 ${selectedPageKeys.length} / ${pageReview.pages.length} 页`}</p>
        </div>
        <ol className={styles.proposalPageList}>
          {pageReview.pages.map(page => <ReviewPage key={`${choiceKey}:${page.key}`} page={page} photos={plannedPhotos} language={language}
            checked={selectedPageKeys.includes(page.key)} disabled={lockPageChoices} onPhotoStale={onPhotoStale}
            onChange={checked => setPageChoices(previous => {
              const keys = new Set(previous?.key === choiceKey ? previous.excluded : []);
              if (checked) keys.delete(page.key);
              else keys.add(page.key);
              return { key: choiceKey, excluded: [...keys] };
            })} />)}
        </ol>
      </div> : <>
        <ol>{visible.plan.slides.map(slide => <li key={slide.id}>{slide.title}</li>)}</ol>
        <PlannedPhotos key={visible.plan.id} slides={visible.plan.slides} initiallyOpen={!!buildingScenario} onStale={onPhotoStale} />
      </>}
      {visible.plan.gaps.length > 0 && <details>
        <summary>资料缺口（{visible.plan.gaps.length}）</summary>
        <ul>{visible.plan.gaps.map(({ reason }, index) => <li key={index}>{reason}</li>)}</ul>
      </details>}
      {taskState && <p role="status">{taskState === "queued" ? "等待生成提案…" : "正在生成提案…"}</p>}
      {noFormalEvidence && <p role="status">{language === "en" ? "Keep at least one page with formal sources." : "至少保留一页带正式来源的内容。"}</p>}
      <Button disabled={disabled || working === "plan" || noPagesSelected || noFormalEvidence} loading={working === "generate"}
        loadingLabel={taskState ? "正在查询生成进度…" : "正在按已核对的方案生成…"} onClick={() => void generate()}>
        {taskState ? recovery ? "重新查询生成进度" : "查询生成进度"
          : canRetry ? "重试生成" : recovery ? "重新查询或继续生成" : reviewed ? "确认并生成新版 Pitch" : "确认并生成 Pitch"}
      </Button>
    </>}
    {visible && visible.status !== "ready" && !buildingScenario &&
      visible.candidates?.map(candidate => <Button variant="ghost" key={candidate.id}
        disabled={disabled || !!working} onClick={() => void preview(candidate.id)}>
        {candidate.name}{candidate.submarket ? ` · ${candidate.submarket}` : ""}
      </Button>)}
    {onBuildingPeriodChange && !taskState && !recovery && working !== "generate" && <details>
      <summary>调整正式季度</summary>
      <form className={styles.form} onSubmit={event => {
        event.preventDefault();
        if (editedPeriod !== period && outlineQuarter.safeParse(editedPeriod).success) onBuildingPeriodChange(editedPeriod);
      }}>
        <label>正式季度<input value={editedPeriod} maxLength={7} placeholder="例如 2026-Q3"
          onChange={event => setEditedPeriod(event.target.value.toUpperCase())} /></label>
        <Button type="submit" disabled={disabled || editedPeriod === period || !outlineQuarter.safeParse(editedPeriod).success}>按此季度核对</Button>
      </form>
    </details>}
  </section>;
}
