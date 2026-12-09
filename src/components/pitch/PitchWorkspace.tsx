"use client";
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { trackGuardedNavigation } from '@/src/components/NavigationProgress';
import * as React from "react";
import dynamic from "next/dynamic";
import { caseCompareHref } from '@/src/lib/pitch/comparison';
import { useRouter } from "next/navigation";
import { z } from "zod";
import {
  PanelLeftClose,
  PanelRightClose,
  PanelLeftOpen,
  PanelRightOpen,
  Maximize,
  Minimize,
  Undo2,
  Redo2,
  Ellipsis,
  ArrowLeft,
  ArrowRight,
  FilePlus2,
  Link2,
} from "lucide-react";
import { useAppSession } from "@/src/components/SessionProvider";
import { WorkspaceShell } from "@/src/components/layout";
import { AppHeader, Button, Dialog, IconButton } from "@/src/components/ui";
import { useImpersonation } from "@/src/contexts/ImpersonationContext";
import { pitchAccessIssue, pitchResponseError, type PitchAccessIssue } from "../pitch-v2/client";
import { PitchAccessNotice } from "../pitch-v2/PitchAccessNotice";
import { getImpersonationTargetUserId } from "@/src/services/impersonationHeaders";
import { getSessionIdFromAccessToken } from "@/src/utils/authSession";
import { supabase } from "@/src/services/supabaseClient";
import type { AuthSessionResult } from "@/src/services/Auth";
import {
  workspaceDetailSchema,
  preferencesSchema,
  projectContextSchema,
  outlineQuarter,
  type WorkspaceDetail,
  type WorkspaceSave,
  type WorkspacePart,
  type OutlinePart,
  type WorkspaceCommand,
  type ProjectContext,
} from "@/src/lib/pitch/workspace/protocol";
import type { PitchScope } from "@/src/lib/pitch/contracts/content";
import { pitchCreationScopes, scopeCovers } from "@/src/lib/pitch/contracts/scope";
import {
  recipeSchema,
  type Generation,
} from "@/src/lib/pitch/business/protocol";
import { ECOSYSTEM_BY_ID } from '@/src/lib/pitch/templates/ecosystem';
import { LAYOUTS } from "@/src/lib/pitch/layout/definitions";
import type { LayoutId } from "@/src/lib/pitch/contracts/scene";
import {
  draftOf,
  WorkspaceError,
  themeLabel,
  type Draft,
  type Catalog,
  type Call,
} from "./workspace/client";
import { TemplatePicker, type Template } from "./workspace/TemplatePicker";
import { TemplateParameters, BuildingPicker, defaultDynamicParameters } from "./workspace/Parameters";
import { readPitchHandoff, type PitchHandoffNavigation } from "./PitchHandoffLink";
import { HandoffReview, type BuildingProposalSelection, type HandoffDestination } from "./workspace/HandoffReview";
import { BuildingLeaseReview } from "./workspace/BuildingLeaseReview";
import { LayoutVariants } from "./workspace/LayoutVariants";
import { BatchLayout } from "./workspace/BatchLayout";
import { DataRefresh } from "./workspace/DataRefresh";
import { materialMediaKey, paragraphBindingAccess, readMaterialEvidence, useDocumentBindings } from "./workspace/DocumentBindings";
import { PageSources } from "./workspace/MaterialEvidence";
import { CurrentPageRevision } from "./workspace/CurrentPageRevision";
import { ImageReplacement, libraryImagesForReplacement } from "./workspace/ImageReplacement";
import { PhotoReplacementPicker } from "./workspace/PhotoReplacementPicker";
import { pinnedBuildingPhoto } from "./workspace/PhotoRevisionReview";
import { AssetPicker, pitchAssetDragType, readAssetTransfer } from "./workspace/Assets";
import { PagePreview, usePagePreviews } from "./workspace/Preview";
import { Projects } from "./workspace/Projects";
import { PanelSeparator } from "./workspace/PanelSeparator";
import { SlideFilmstrip, SlideNavigator } from "./workspace/SlideNavigator";
import { Presentation } from "./workspace/Presentation";
import { buildingProposalPresets, ProposalPreview, proposalScenarioForBuildings,
  type BuildingProposalScenario, type ProposalProjectInput } from "./workspace/ProposalPreview";
import { ClientShareMenu } from "../pitch-v2/ClientShareMenu";
import { SharePanel } from "./workspace/SharePanel";
import { ClientProposal } from "./workspace/ClientProposal";
import { WorkspaceRecovery } from "./workspace/WorkspaceRecovery";
import type { Recovery } from "@/src/lib/pitch/workspace/recovery";
import { proposalAttemptLimit, proposalRequiresReview } from "@/src/lib/pitch/workspace/proposal-retry";
import { canMoveObject, objectId, textAnchors } from "@/src/lib/pitch/workspace/object-layout";
import { replayDraft, updateCanvasDraft, updateDraftPage, type DraftEdit } from "./workspace/draftEdits";
const ObjectCanvas = dynamic(() => import("./workspace/ObjectCanvas").then(module => module.ObjectCanvas), {
  loading: () => <p role="status">正在打开对象编辑…</p>,
});
import { ExportPanel } from "./workspace/ExportPanel";
import styles from "./workspace/workspace.module.css";
const AiAssist = dynamic(
  () => import("./workspace/AiAssist").then((m) => m.AiAssist),
  { loading: () => <p>正在打开辅助工具…</p> },
);
const Examples = dynamic(()=>import('./workspace/Examples').then(m=>m.Examples),{loading:()=><p>正在打开示例与套装…</p>});
const Manager = dynamic(
  () => import("./workspace/Manager").then((m) => m.Manager),
  { loading: () => <p>正在打开管理中心…</p> },
);
type Panel = "home" | "examples" | "quick" | "templates" | "assets" | "projects" | "admin" | "recovery";
const mobilePanes = [
  ["pages", "页面"],
  ["add", "添加内容"],
  ["preview", "页面预览"],
  ["edit", "页面编辑"],
] as const;
type MobilePane = (typeof mobilePanes)[number][0];
type Inspector = "properties" | "data" | "assets" | "design" | "assist";
const inspectorTabs: { id: Inspector; label: string }[] = [
  { id: "properties", label: "属性" },
  { id: "data", label: "数据" },
  { id: "assets", label: "素材" },
  { id: "design", label: "设计" },
  { id: "assist", label: "AI" },
];
type OutlineStart = Extract<WorkspaceCommand, { action: "start" }> & { part: OutlinePart };
type TaskReceipt = {
  id: string; state: string; attempts?: number; error_code?: string; stage?: string;
  workflow?: "workspace" | "proposal"; source_project_id?: string | null;
};
type WorkspaceTask = TaskReceipt & { outline?: boolean; unconfirmed?: OutlineStart; revisionBase?: number };
const taskFailureMessages = new Map([
  ["PITCH_CONFLICT", "项目已更新，请按最新参数重新生成。"],
  ["PITCH_OUTLINE_SOURCE_CHANGED", "素材版本已变化，请重新推荐并确认提纲。"],
  ["PITCH_OUTLINE_DATA_CHANGED", "楼宇数据、季度或权限已变化，请重新核对正式数据。"],
  ["PITCH_DATA_UNAVAILABLE", "当前范围没有可用的业务资料，请核对楼宇或数据范围。"],
  ["QUERY_DENIED", "当前账号无法使用所选楼宇数据，请核对楼宇范围和访问权限。"],
]);
type SavedCanvasHistory = {
  projectId: string;
  slideId: string;
  version: number;
  undo: number[];
  redo: number[];
};
const tabs: { id: Panel; label: string }[] = [
  { id: "home", label: "工作台" },
  { id: "projects", label: "我的 Pitch" },
  { id: "templates", label: "模板库" },
  { id: "assets", label: "素材库" },
  { id: "examples", label: "示例与套装" },
  { id: "admin", label: "管理中心" },
];
const proposalStarts = [
  { title: "招商代理", question: "为霄云路33号制作招商代理提案。" },
  { title: "办公选址对比", question: "制作CBD五个甲级写字楼的选址对比。" },
  { title: "季度市场报告", question: "用最新正式季度制作北京写字楼市场报告。" },
  { title: "单楼项目推介", question: "为五矿广场制作项目推介。" },
];
const businessCatalog = z.object({
  recipes: z.array(recipeSchema),
  dynamic: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      status: z.string(),
      reason: z.string(),
    }),
  ),
});
const capabilitySchema = z.object({ allowedDynamic: z.array(z.string()), buildingSearch: z.boolean() });
const auxiliaryActions = ["business", "preferences", "capabilities"] as const;
type AuxiliaryAction = typeof auxiliaryActions[number];

export function PitchWorkspace() {
  const leave = React.useRef<(() => Promise<boolean>) | null>(null);
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  return (
    <WorkspaceShell header={<AppHeader title="PPT Studio" homeHref="/" onHomeNavigate={event => {
      if (leave.current) {
        event.preventDefault();
        trackGuardedNavigation(leave.current());
      }
    }} />}>
      {status === "loading" ? (
        <p className={styles.content}>正在读取登录状态…</p>
      ) : isImpersonating || (session && session.user.id !== session.session.user.id) ? (
        <PitchAccessNotice issue="impersonation" />
      ) : !session ? (
        <PitchAccessNotice issue="session" />
      ) : (
        <Studio
          key={JSON.stringify([
            session.session.user.id,
            session.user.id,
            session.role,
            getSessionIdFromAccessToken(session.session.access_token),
          ])}
          session={session} leave={leave}
        />
      )}
    </WorkspaceShell>
  );
}
const buildingProposalCapabilities = [
  ["building-profile", "building-promotion"],
  ["project-comparison", "site-selection"],
] as const;

function Studio({ session, leave }: { session: AuthSessionResult; leave: React.RefObject<(() => Promise<boolean>) | null> }) {
  const router = useRouter();
  const paragraphLabelPrefix = React.useId();
  const [panel, setPanel] = React.useState<Panel>("home"),
    [catalog, setCatalog] = React.useState<Catalog | null>(null),
    [business, setBusiness] = React.useState<z.infer<typeof businessCatalog>>(),
    [capabilities, setCapabilities] = React.useState<z.infer<typeof capabilitySchema>>(),
    [auxiliaryErrors, setAuxiliaryErrors] = React.useState<Partial<Record<AuxiliaryAction, PitchAccessIssue>>>({}),
    [auxiliaryPending, setAuxiliaryPending] = React.useState(false),
    [templateCategory, setTemplateCategory] = React.useState<"all" | "favorites">("all"),
    [handoff, setHandoff] = React.useState<(PitchHandoffNavigation & { destination?: HandoffDestination }) | null>(null),
    [preferences, setPreferences] = React.useState<z.infer<typeof preferencesSchema>>();
  const [detail, setDetail] = React.useState<WorkspaceDetail | null>(null),
    [recovery, setRecovery] = React.useState<Recovery>(),
    [draft, setDraft] = React.useState<Draft | null>(null),
    [dirty, setDirty] = React.useState(false),
    [saveFailed, setSaveFailed] = React.useState(false),
    [saving, setSaving] = React.useState(false),
    [conflict, setConflict] = React.useState(false),
    [message, setMessage] = React.useState(""),
    [busy, setBusy] = React.useState(false),
    [addingAssets, setAddingAssets] = React.useState(false);
  const [relayoutPage, setRelayoutPage] = React.useState<string>();
  const [viewSlide, setViewSlide] = React.useState<{ projectId: string; id: string }>();
  const view = React.useRef<typeof viewSlide>(undefined);
  const edits = React.useRef<DraftEdit[]>([]);
  const uncertain = React.useRef(false);
  const canvasBuffer = React.useRef<{ commit: () => boolean; hasPending: () => boolean } | null>(null);
  const composingProperty = React.useRef(false);
  const [propertyComposing, setPropertyComposing] = React.useState(false);
  const assetSubmit = React.useRef(false);
  const [exportTrigger, setExportTrigger] = React.useState(0);
  const [createOpen, setCreateOpen] = React.useState(false),
    [createAudience, setCreateAudience] = React.useState<"internal" | "client">("internal"),
    [clientProposal, setClientProposal] = React.useState<{ projectId: string; question?: string }>(),
    [name, setName] = React.useState(""),
    [context, setContext] = React.useState(projectContextSchema.parse({})),
    [scopeIndex, setScopeIndex] = React.useState(0),
    [brief, setBrief] = React.useState(""),
    [homeClient, setHomeClient] = React.useState(false),
    [homeProposal, setHomeProposal] = React.useState(""),
    [proposalGenerating, setProposalGenerating] = React.useState(false),
    [assistSeed, setAssistSeed] = React.useState(""),
    [creationBrief, setCreationBrief] = React.useState(""),
    [creationEntryScope, setCreationEntryScope] = React.useState<PitchScope>(),
    [catalogAttempt, setCatalogAttempt] = React.useState(0);
  const createFromBrief = !!creationBrief;
  const [dataBuildingsOpen, setDataBuildingsOpen] = React.useState(false);
  const [projectSettingsOpen, setProjectSettingsOpen] = React.useState(false);
  const [buildingDataSelection, setBuildingDataSelection] = React.useState<{ projectId: string; ids: string[] }>();
  const [buildingProposal, setBuildingProposal] = React.useState<BuildingProposalSelection>();
  const [refreshSuggestion, setRefreshSuggestion] = React.useState<{ projectId: string; period: string }>();
  const suggestedPeriod = refreshSuggestion && refreshSuggestion.projectId === detail?.project.id
    ? refreshSuggestion.period : undefined;
  const [left, setLeft] = React.useState(true),
    [right, setRight] = React.useState(true),
    [mobile, setMobile] = React.useState<MobilePane>("preview"),
    [leftWidth, setLeftWidth] = React.useState(208),
    [rightWidth, setRightWidth] = React.useState(304),
    [focusedCanvas, setFocusedCanvas] = React.useState(false),
    [leftTab, setLeftTab] = React.useState("pages"),
    [inspector, setInspector] = React.useState<Inspector>("properties"),
    [assistOpened, setAssistOpened] = React.useState(false),
    [pageRevisionBatches, setPageRevisionBatches] = React.useState<Record<string, string>>({}),
    [chosen, setChosen] = React.useState<Template | null>(null),
    [regeneratePageId, setRegeneratePageId] = React.useState<string>();
  const [selected, setSelected] = React.useState<string[]>([]),
    [task, setTask] = React.useState<WorkspaceTask | null>(null),
    [customOpen, setCustomOpen] = React.useState(false),
    [custom, setCustom] = React.useState({
      title: "",
      body: "",
      imageId: "",
      imageVersion: 1,
    }),
    [media, setMedia] = React.useState<
      { id: string; version: number; alt: string }[]
    >([]);
  const [confirmation, setConfirmation] = React.useState<{
      title: string;
      body: string;
      run: () => Promise<void>;
    } | null>(null),
    [taskReadState, setTaskReadState] = React.useState<"reading" | "result_error" | "status_error" | "checking_result" | "checking_status" | null>(null),
    [historyOpen, setHistoryOpen] = React.useState(false),
    [objectPage, setObjectPage] = React.useState<string | null>(null),
    [objectSelection, setObjectSelection] = React.useState<{ ids: string[]; dirty: boolean }>({ ids: [], dirty: false }),
    [materialTarget, setMaterialTarget] = React.useState<{ projectId: string; pageId: string; key: string }>(),
    [imageTarget, setImageTarget] = React.useState<{ slideId: string; index?: number; openId: number }>(),
    [objectInspector, setObjectInspector] = React.useState<HTMLDivElement | null>(null),
    [sourceRequest, setSourceRequest] = React.useState(0),
    [photoTarget, setPhotoTarget] = React.useState<{ projectId: string; version: number; pageId: string; objectId: string }>(),
    [reviewUndo, setReviewUndo] = React.useState<{ version: number; revision: number; projectId: string }>(),
    [savedCanvasHistory, setSavedCanvasHistory] = React.useState<SavedCanvasHistory | null>(null);
  const life = React.useRef(new AbortController()),
    current = React.useRef({ detail, draft, dirty }),
    pending = React.useRef<Promise<WorkspaceDetail> | null>(null),
    draftSequence = React.useRef(0);
  const projectOpen = React.useRef<{ token: number; controller: AbortController | null }>({ token: 0, controller: null });
  const cancelProjectOpen = React.useCallback(() => {
    projectOpen.current.token++;
    projectOpen.current.controller?.abort();
    projectOpen.current.controller = null;
  }, []);
  const beginProjectOpen = React.useCallback(() => {
    cancelProjectOpen();
    const controller = new AbortController();
    const token = projectOpen.current.token;
    projectOpen.current.controller = controller;
    return { controller, isCurrent: () => projectOpen.current.token === token && !controller.signal.aborted };
  }, [cancelProjectOpen]);
  const shortcutMenu = React.useRef<HTMLDivElement>(null);
  const shortcutTrigger = React.useRef<HTMLButtonElement>(null);
  const [fallbackMenuOpen, setFallbackMenuOpen] = React.useState(false);
  const nativeMenu = typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;
  React.useEffect(() => {
    if (!fallbackMenuOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !shortcutMenu.current?.contains(event.target)
        && !shortcutTrigger.current?.contains(event.target)) setFallbackMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setFallbackMenuOpen(false);
      shortcutTrigger.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [fallbackMenuOpen]);
  const handoffStorageKey = session.user.id === session.session.user.id
    ? `pitch:handoff:1:${session.user.id}` : null;
  const call = React.useCallback<Call>(
    async <T,>(
      input: Record<string, unknown>,
      write = false,
      path: "workspace" | "business" | "library" | "ai" | "" = "workspace",
      signal?: AbortSignal,
    ) => {
      if (session.user.id !== session.session.user.id || getImpersonationTargetUserId())
        throw new WorkspaceError("请退出模拟身份后再打开 PPT Studio。", 403, "PITCH_IMPERSONATION");
      const lifetime = life.current.signal;
      const parent = signal ? AbortSignal.any([lifetime, signal]) : lifetime;
      const readsResult = path === "workspace" && (input.action === "get" || input.action === "status");
      return withRequestTimeout(readsResult || !write ? 25_000 : 60_000, parent, async signal => {
        const { data, error } = await supabase.auth.getSession();
        signal.throwIfAborted();
        if (error && (!error.status || error.status === 429 || error.status >= 500)) throw error;
        if (!data.session)
          throw new WorkspaceError("登录已失效，请重新登录。", 401);
        if (data.session.user.id !== session.session.user.id)
          throw new WorkspaceError("账号已切换，请重新进入工作台。", 401);
        const query = new URLSearchParams(
          Object.entries(input)
            .filter(([, v]) => v !== undefined && v !== "")
            .map(([k, v]) => [k, String(v)]),
        );
        const response = await fetch(
          "/api/intelligence/pitch" +
            (path ? "/" + path : "") +
            (write ? "" : "?" + query),
          {
            method: write ? "POST" : "GET",
            cache: "no-store",
            signal,
            headers: {
              Authorization: "Bearer " + data.session.access_token,
              ...(write ? { "Content-Type": "application/json" } : {}),
            },
            ...(write ? { body: JSON.stringify(input) } : {}),
          },
        );
        if (!response.ok) {
          const failure = await pitchResponseError(response, "操作未完成，请重试。");
          throw new WorkspaceError(failure.message, failure.status, failure.code);
        }
        return (
          input.action === "download"
            ? await response.blob()
            : await response.json()
        ) as T;
      });
    },
    [session.session.user.id, session.user.id],
  );
  React.useEffect(() => {
    if (life.current.signal.aborted) life.current = new AbortController();
    const controller = life.current;
    return () => {
      cancelProjectOpen();
      controller.abort();
    };
  }, [cancelProjectOpen]);
  const [catalogError, setCatalogError] = React.useState<PitchAccessIssue>();
  React.useEffect(() => {
    const controller = new AbortController();
    void call<Catalog>({ action: "catalog" }, false, "", controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setCatalog(value);
      setCatalogError(undefined);
      const params = new URLSearchParams(window.location.search);
      if (!params.has("project") && params.get("panel") === "admin" && value.scopes.some(scope => scope.canAdmin)) setPanel("admin");
    }).catch(error => {
      if (!controller.signal.aborted) setCatalogError(pitchAccessIssue(error));
    });
    return () => controller.abort();
  }, [call, catalogAttempt]);
  const loadAuxiliary = React.useCallback(async (names: readonly AuxiliaryAction[], signal: AbortSignal) => {
    const requests = {
      business: async () => {
        const value = businessCatalog.parse(await call({ action: "catalog" }, false, "business", signal));
        if (!signal.aborted) setBusiness(value);
      },
      preferences: async () => {
        const value = preferencesSchema.parse(await call({ action: "preferences" }, false, "workspace", signal));
        if (!signal.aborted) setPreferences(value);
      },
      capabilities: async () => {
        const value = capabilitySchema.parse(await call({ action: "capabilities" }, false, "workspace", signal));
        if (!signal.aborted) setCapabilities(value);
      },
    };
    const results = await Promise.allSettled(names.map(name => requests[name]()));
    if (signal.aborted) return;
    setAuxiliaryErrors(previous => {
      const next = { ...previous };
      results.forEach((result, index) => {
        const name = names[index];
        if (result.status === "rejected") next[name] = pitchAccessIssue(result.reason);
        else delete next[name];
      });
      return next;
    });
    setAuxiliaryPending(false);
  }, [call]);
  React.useEffect(() => {
    const controller = new AbortController();
    void loadAuxiliary(auxiliaryActions, controller.signal);
    return () => controller.abort();
  }, [loadAuxiliary]);
  const buildingSearch = capabilities?.buildingSearch ?? false;
  const templates = React.useMemo<Template[]>(() => business ? [
    ...business.recipes.filter(recipe => recipe.enabled).map(recipe => ({
      id: recipe.id, name: recipe.names.zh ?? recipe.names.en, description: recipe.description,
      kind: recipe.accepts[0], recipe, group: ECOSYSTEM_BY_ID.get(recipe.id)?.group,
    })),
    ...business.dynamic.filter(template => template.status === "available" && capabilities?.allowedDynamic.includes(template.id))
      .map(template => ({ id: template.id, name: template.name, description: template.reason, kind: "dynamic" as const })),
  ] : [], [business, capabilities]);
  const accept = React.useCallback((value: WorkspaceDetail) => {
    setRecovery(undefined);
    if (current.current.detail?.project.id !== value.project.id) {
      setBuildingDataSelection(undefined);
      setExportTrigger(0);
    }
    setTaskReadState(null);
    edits.current = [];
    uncertain.current = false;
    setSaveFailed(false);
    setDetail(value);
    setDraft(draftOf(value));
    setDirty(false);
    setConflict(false);
    current.current = { detail: value, draft: draftOf(value), dirty: false };
    setSelected((v) => v.filter((id) => value.slides.some((p) => p.id === id)));
    const work = value.tasks.find(t => t.state === "queued" || t.state === "processing") ?? value.tasks[0];
    setTask(previous => {
      const receipt = work && {
        id: String(work.id), state: String(work.state), attempts: Number(work.attempts),
        error_code: typeof work.error_code === "string" ? work.error_code : undefined,
        stage: typeof work.stage === "string" ? work.stage : undefined,
        workflow: work.workflow === "proposal" ? "proposal" as const : undefined,
        source_project_id: typeof work.source_project_id === "string" ? work.source_project_id : undefined,
        outline: previous?.id === work.id && previous?.outline,
      };
      if (previous?.unconfirmed?.projectId === value.project.id && receipt?.id !== previous.id) return previous;
      return receipt && (receipt.state !== "completed" || receipt.outline || receipt.workflow === "proposal") ? receipt : null;
    });
  }, []);
  const loadProject = React.useCallback(async (id: string, signal?: AbortSignal) => {
    try {
      const raw = await call({ action: "get", projectId: id }, true, "workspace", signal);
      return { detail: workspaceDetailSchema.parse(raw) };
    } catch (error) {
      if (!(error instanceof WorkspaceError) || error.status !== 403 || signal?.aborted) throw error;
      const recovery = await call<Recovery>({ action: "recovery", projectId: id }, true, "workspace", signal);
      return { recovery };
    }
  }, [call]);
  const showRecovery = React.useCallback((value: Recovery) => {
    edits.current = [];
    uncertain.current = false;
    setSaveFailed(false);
    current.current = { detail: null, draft: null, dirty: false };
    setDetail(null);
    setDraft(null);
    setDirty(false);
    setConflict(false);
    setTask(null);
    setSelected([]);
    setExportTrigger(0);
    setRecovery(value);
    setPanel("recovery");
  }, []);
  const discardStoredHandoff = React.useCallback(() => {
    if (!handoffStorageKey) return;
    try { sessionStorage.removeItem(handoffStorageKey); } catch { /* Storage is optional. */ }
    if (readPitchHandoff(window.location.hash)) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, [handoffStorageKey]);
  const closeHandoff = React.useCallback(() => {
    discardStoredHandoff();
    setHandoff(null);
  }, [discardStoredHandoff]);
  React.useEffect(() => {
    if (!handoffStorageKey) return;
    const timer = setTimeout(() => {
      const hash = window.location.hash;
      const incoming = readPitchHandoff(hash);
      if (incoming) {
        try {
          sessionStorage.setItem(handoffStorageKey, hash);
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        } catch { /* Leave the original link intact when storage fails. */ }
        setHandoff(incoming);
      } else {
        try { setHandoff(readPitchHandoff(sessionStorage.getItem(handoffStorageKey) ?? "")); } catch { /* Storage is optional. */ }
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [handoffStorageKey]);
  React.useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("project");
    if (!id || !z.uuid().safeParse(id).success) return;
    const { controller, isCurrent } = beginProjectOpen();
    void loadProject(id, controller.signal)
      .then((value) => {
        if (!isCurrent()) return;
        if (value.recovery) showRecovery(value.recovery);
        else {
          accept(value.detail);
          setPanel("quick");
        }
      })
      .catch((e) => {
        if (isCurrent()) setMessage(e.message);
      });
    return () => controller.abort();
  }, [loadProject, accept, showRecovery, beginProjectOpen]);
  const shownProjectId = panel === "quick" ? detail?.project.id : panel === "recovery" ? recovery?.projectId : undefined;
  React.useLayoutEffect(() => {
    if (!shownProjectId && panel !== "projects") return;
    const url = new URL(window.location.href);
    if (shownProjectId) {
      if (url.searchParams.get("project") === shownProjectId) return;
      url.searchParams.set("project", shownProjectId);
    } else {
      if (!url.searchParams.has("project")) return;
      url.searchParams.delete("project");
    }
    window.history.replaceState(null, "", url);
  }, [panel, shownProjectId]);

  const edit = React.useCallback((update: DraftEdit) => {
    const value = current.current;
    if (!value.draft || !value.detail) return;
    const next = update(value.draft, value.detail);
    if (JSON.stringify(next) === JSON.stringify(value.draft)) return;
    edits.current.push(update);
    draftSequence.current++;
    const changed = !!pending.current || JSON.stringify(next) !== JSON.stringify(draftOf(value.detail));
    if (!changed) {
      edits.current = [];
      setSaveFailed(false);
    }
    current.current = { ...value, draft: next, dirty: changed };
    setDraft(next);
    setDirty(changed);
  }, []);
  const flush = React.useCallback(
    async function saveLatest(commitBuffer = true): Promise<WorkspaceDetail> {
      if (commitBuffer && (composingProperty.current || canvasBuffer.current?.commit() === false)) {
        setMessage("请先完成当前编辑。");
        throw new Error("请先完成当前编辑。");
      }
      if (pending.current) {
        await pending.current;
        return saveLatest(commitBuffer);
      }
      const value = current.current;
      if (!value.detail || !value.draft) throw new Error("请先选择 Pitch。");
      if (!value.dirty) return value.detail;
      const projectId = value.detail.project.id;
      const version = value.detail.project.version;
      const count = edits.current.length;
      const activeSlide = view.current?.projectId === projectId ? view.current.id : value.draft.activeSlide;
      const command = { ...value.draft, action: "save", projectId, expectedVersion: version,
        activeSlide: value.draft.pages.some(page => page.id === activeSlide) ? activeSlide : value.draft.activeSlide };
      setSaving(true);
      const verifyVersion = async () => {
        const observed = workspaceDetailSchema.parse(await call({ action: "get", projectId }, true));
        if (observed.project.id !== projectId || observed.project.version !== version)
          throw new WorkspaceError("保存结果与当前项目版本不一致，草稿已保留。", 409);
      };
      const work = (async () => {
        if (uncertain.current) {
          await verifyVersion();
          uncertain.current = false;
        }
        try {
          const saved = workspaceDetailSchema.parse(await call(command, true));
          if (saved.project.id !== projectId || saved.project.version !== version + 1)
            throw new WorkspaceError("项目已更新，当前草稿仍保留。", 409);
          return saved;
        } catch (error) {
          if (!(error instanceof WorkspaceError) || error.status >= 500 || error.status === 408) {
            uncertain.current = true;
            try { await verifyVersion(); }
            catch (check) {
              if (check instanceof WorkspaceError && check.status === 409) throw check;
              throw new Error("暂时无法确认保存结果，草稿已保留。");
            }
          }
          throw error;
        }
      })();
      pending.current = work;
      let saved: WorkspaceDetail;
      try {
        saved = await work;
        if (current.current.detail?.project.id !== projectId) return saved;
        const edited = value.draft.pages.filter(page => !!(page.objectMoves || page.objectTexts || page.objectOrder || page.objectGroups));
        if (edited.length === 1 && !edited[0].duplicateOf) {
          const slideId = edited[0].id, from = value.detail.project.version;
          setSavedCanvasHistory(previous => ({
            slideId, projectId: saved.project.id, version: saved.project.version,
            undo: [
              ...(previous?.projectId === saved.project.id && previous.slideId === slideId && previous.version === from
                ? previous.undo : []),
              from,
            ].slice(-12),
            redo: [],
          }));
        } else {
          // Navigation and metadata saves can retain history; content/geometry changes
          // on that page or an external version change invalidate it.
          setSavedCanvasHistory(previous => {
            if (!previous || previous.projectId !== saved.project.id || previous.version !== value.detail?.project.version)
              return null;
            const before = value.detail.slides.find(slide => slide.id === previous.slideId);
            const after = saved.slides.find(slide => slide.id === previous.slideId);
            return before && after && JSON.stringify(before) === JSON.stringify(after)
              ? { ...previous, version: saved.project.version } : null;
          });
        }

        edits.current.splice(0, count);
        if (!edits.current.length) accept(saved);
        else {
          const next = replayDraft(saved, edits.current);
          const remaining = JSON.stringify(next) !== JSON.stringify(draftOf(saved));
          if (!remaining) edits.current = [];
          current.current = { detail: saved, draft: next, dirty: remaining };
          setDetail(saved);
          setDraft(next);
          setDirty(remaining);
          setSaveFailed(false);
        }
        setMessage("");
      } catch (e) {
        if (e instanceof WorkspaceError && e.status === 409) setConflict(true);
        else setSaveFailed(true);
        setMessage(e instanceof Error ? e.message : "保存未完成。");
        throw e;
      } finally {
        pending.current = null;
        setSaving(false);
      }
      return commitBuffer && current.current.dirty ? saveLatest(commitBuffer) : saved;
    },
    [call, accept],
  );
  React.useEffect(() => {
    if (!dirty || conflict || saveFailed || busy || confirmation || saving || propertyComposing || objectSelection.dirty) return;
    const timer = setTimeout(() => {
      if (!composingProperty.current && !canvasBuffer.current?.hasPending()) void flush(false).catch(() => {});
    }, 900);
    return () => clearTimeout(timer);
  }, [draft, dirty, conflict, saveFailed, busy, confirmation, saving, propertyComposing, objectSelection.dirty, flush]);
  React.useEffect(() => {
    const before = (event: BeforeUnloadEvent) => {
      if (current.current.dirty || composingProperty.current || canvasBuffer.current?.hasPending()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, []);
  async function run(work: () => Promise<void>) {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    try {
      await work();
      return true;
    } catch (e) {
      if (!life.current.signal.aborted)
        setMessage(e instanceof Error ? e.message : "操作未完成。");
      return false;
    } finally {
      if (!life.current.signal.aborted) setBusy(false);
    }
  }
  function reviewBuildingData(source: Extract<PitchHandoffNavigation["source"], { kind: "buildings" | "lease-search" }>) {
    const projectId = detail?.project.id;
    void run(async () => {
      const saved = await flush();
      if (saved.project.id !== projectId || current.current.detail?.project.id !== projectId || current.current.dirty)
        throw new Error("项目或草稿已变化，请保存后再核对。");
      const { period, language } = saved.workspace.context;
      setHandoff({ source, ...(source.kind === "buildings" && period ? { period } : {}), language,
        destination: { id: saved.project.id, title: saved.project.title } });
    });
  }
  function displayProject(value: Awaited<ReturnType<typeof loadProject>>) {
    if (value.recovery) showRecovery(value.recovery);
    else {
      accept(value.detail);
      setPanel("quick");
    }
    setChosen(null);
    setRegeneratePageId(undefined);
    setMobile("preview");
    setLeftTab("pages");
    setAssistSeed("");
    setAssistOpened(false);
    setInspector("properties");
    setFocusedCanvas(false);
    setObjectPage(null);
    setObjectSelection({ ids: [], dirty: false });
    setRelayoutPage(undefined);
    setImageTarget(undefined);
    setPhotoTarget(undefined);
    setMaterialTarget(undefined);
  }
  const open = async (id: string) => {
    const { controller: { signal }, isCurrent } = beginProjectOpen();
    const performOpen = async (saveFirst: boolean): Promise<void> => {
      if (!isCurrent()) return;
      try {
        if (saveFirst && current.current.detail) {
          try {
            await flush();
          } catch (error) {
            if (!isCurrent() || !(error instanceof WorkspaceError) || error.status !== 403) throw error;
            const value = await loadProject(id, signal);
            if (!isCurrent()) return;
            if (!value.recovery) throw error;
            setConfirmation({
              title: "放弃未保存编辑并打开修复？",
              body: "原稿的部分资料已失效，当前编辑无法保存。继续会放弃未保存的编辑，已保存的稿件可进入修复视图。",
              run: () => performOpen(false),
            });
            return;
          }
        }
        if (!isCurrent()) return;
        const value = await loadProject(id, signal);
        if (isCurrent()) displayProject(value);
      } catch (error) {
        if (isCurrent()) throw error;
      }
    };
    await performOpen(true);
  };
  async function copyProjectLink(id: string) {
    const url = new URL("/intelligence/pitch", window.location.origin);
    url.searchParams.set("project", id);
    await navigator.clipboard.writeText(url.toString());
    setMessage("已复制项目链接。项目权限未更改。");
  }
  async function ensureProject() {
    if (detail) return flush();
    setCreateOpen(true);
    throw new Error("请先填写项目名称。");
  }
  const updatePreference = async (id: string) => {
    if (!preferences) throw new Error("暂时无法读取模板偏好，请重试辅助设置。");
    const value = {
      ...preferences,
      favorites: preferences.favorites.includes(id)
        ? preferences.favorites.filter((v) => v !== id)
        : [...preferences.favorites, id],
    };
    await call({ action: "preferences", value }, true);
    setPreferences(value);
  };
  async function choose(template: Template) {
    setChosen(template);
    setRegeneratePageId(undefined);
    if (!detail) {
      setCreateOpen(true);
    } else {
      setPanel("quick");
      setFocusedCanvas(false);
      setRight(true);
      setMobile("edit");
    }
  }
  async function generate(part: Generation["parts"][number], replacePageId?: string) {
    const saved = await flush(),
      taskId = crypto.randomUUID();
    if (saved.project.id !== detail?.project.id || current.current.detail?.project.id !== saved.project.id || current.current.dirty)
      throw new Error("项目或草稿已变化，请保存后再生成。");
    const templateId = part.mode === "dynamic" ? part.parameters.templateId : part.templateId;
    const replacement = saved.slides.find(slide => slide.id === replacePageId);
    if (replacePageId && !replacement) throw new Error("原页面已变化，请重新选择。");
    const ids = !replacement ? [] : part.mode === "dynamic" ? [replacement.id]
      : saved.slides.filter(slide => slide.asset_id === replacement.asset_id).map(slide => slide.id);
    const start = async () => {
      await call(
        {
          action: "start",
          projectId: saved.project.id,
          expectedVersion: saved.project.version,
          taskId,
          part,
          replaceIds: ids,
        },
        true,
      );
      setTask({ id: taskId, state: "queued" });
      if (!preferences) return;
      const value = {
        ...preferences,
        recent: [
          templateId,
          ...preferences.recent.filter((id) => id !== templateId),
        ]
          .filter(Boolean)
          .slice(0, 20),
      };
      setPreferences(value);
      void call({ action: "preferences", value }, true).catch(() => {});
    };
    if (ids.some((id) => saved.workspace.page_settings[id]?.manual || saved.slides.find(slide => slide.id === id)?.scene.elements.some(element => element.editorId))) {
      setConfirmation({
        title: "重新生成这组页面？",
        body: "已有正文改写将被新结果替换。旧版本保留在历史记录中，可恢复。",
        run: start,
      });
    } else await start();
  }
  React.useEffect(() => {
    if (!task || !["queued", "processing"].includes(task.state) || !detail)
      return;
    const id = task.id,
      projectId = detail.project.id,
      c = new AbortController(),
      timer = setTimeout(() => {
        void call<TaskReceipt>(
          { action: "status", projectId, taskId: id },
          true,
          "workspace",
          c.signal,
        )
          .then(async (receipt) => {
            if (c.signal.aborted) return;
            const result: WorkspaceTask = { ...receipt, workflow: receipt.workflow ?? task.workflow,
              outline: task.outline, revisionBase: task.revisionBase };
            if (result.state === "completed" && result.workflow === "proposal") {
              setTaskReadState(null);
              setTask(result);
              return;
            }
            if (result.state === "completed") {
              setTaskReadState("reading");
              const saved = workspaceDetailSchema.parse(
                await call(
                  { action: "get", projectId },
                  true,
                  "workspace",
                  c.signal,
                ),
              );
              if (c.signal.aborted) return;
              if (current.current.dirty || canvasBuffer.current?.hasPending()) {
                setTaskReadState(null);
                setTask(result);
                setConflict(true);
                setMessage(
                  "页面已生成；当前未保存的编辑已保留，请重新读取或另存副本。",
                );
              } else {
                const before = current.current.detail;
                accept(saved);
                if (result.revisionBase !== undefined && before?.project.version === result.revisionBase &&
                  saved.project.version === result.revisionBase + 1) {
                  setReviewUndo({ projectId, version: saved.project.version, revision: result.revisionBase });
                }
                setTask(result);
                setChosen(null);
                setRegeneratePageId(undefined);
                setMobile("preview");
                if (result.outline) {
                  setLeftTab("pages");
                  setInspector("properties");
                }
                setMessage(result.outline ? "" : result.revisionBase === undefined ? "页面已生成并保存。" : "竞品对比页已追加。");
              }
            } else {
              setTaskReadState(null);
              setTask(result);
            }
          })
          .catch((e) => {
            if (!c.signal.aborted) {
              setTaskReadState(state => state === "reading" || state === "checking_result" ? "result_error" : "status_error");
              setMessage(e.message);
            }
          });
      }, 800);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [task, detail, call, accept]);
  const active = viewSlide && viewSlide.projectId === detail?.project.id && draft?.pages.some(page => page.id === viewSlide.id)
    ? viewSlide.id : draft?.activeSlide ?? null;
  const pageEdit = draft?.pages.find((p) => p.id === active),
    page = detail?.slides.find(
      (p) => p.id === (pageEdit?.duplicateOf ?? active),
    ),
    libraryImages = page ? libraryImagesForReplacement(page) : null,
    pictureTarget = imageTarget?.slideId === active ? imageTarget : undefined,
    previews = usePagePreviews(call, detail, active),
    canGenerate = catalog?.scopes.some((s) => s.canGenerate) ?? false,
    canManage =
      catalog?.scopes.some((s) => s.canMaintain || s.canAdmin) ?? false;
  const paragraphs = page?.content.blocks.flatMap((block, index) => block.kind === "paragraph" ? [{ block, index }] : []) ?? [];
  const buildingDataIds = buildingDataSelection && buildingDataSelection.projectId === detail?.project.id
    ? buildingDataSelection.ids : draft?.context.buildingIds ?? [];
  const visualActions = draft?.context.language === "zh" && buildingDataIds.length > 0 ? [
    { templateId: "competition-map", label: "添加区位图" },
    ...(buildingDataIds.length === 1 ? [{ templateId: "stacking-plan", label: "添加历史堆叠图" } as const] : []),
  ] as const : [];
  const availableVisualActions = visualActions.filter(action =>
    templates.some(template => template.kind === "dynamic" && template.id === action.templateId));
  const leaseTransactions = templates.some(template => template.kind === "dynamic" && template.id === "lease-representatives");
  const leaseIndustry = templates.some(template => template.kind === "dynamic" && template.id === "lease-industry-distribution");
  const bindings = useDocumentBindings(call, detail?.project, !!page && (
    right && (inspector === "data" || !!paragraphs.length && (inspector === "properties" || inspector === "assist")) ||
    !!active && objectPage === active
  ));
  const materialEvidence = readMaterialEvidence(bindings, page);
  const materialKeys = new Set([...(materialEvidence?.media ?? []), ...(materialEvidence?.visuals ?? [])].map(materialMediaKey));
  const materialFocus = materialTarget && materialTarget.projectId === detail?.project.id && materialTarget.pageId === page?.id &&
    materialKeys.has(materialTarget.key) ? materialTarget.key : undefined;
  const paragraphAccess = paragraphBindingAccess(bindings, page, !!page && detail?.workspace.page_settings[page.id]?.origin === "data");
  const canvasRevisionTarget = detail && page && active === page.id && page.content.disclosure === "internal" &&
    !dirty && !saving && !detail.workspace.page_settings[page.id]?.manual &&
    detail.workspace.page_settings[page.id]?.origin !== "data" && !detail.workspace.page_settings[page.id]?.example &&
    !paragraphAccess.locked.size &&
    !page.scene.elements.some(element => element.editorId) && (page.scene.pagination?.count ?? 1) === 1 ? {
      projectId: detail.project.id, slideId: page.id, expectedVersion: detail.project.version,
      assetId: page.asset_id, assetVersion: page.asset_version,
    } : undefined;
  const savedCanvas = savedCanvasHistory?.projectId === detail?.project.id &&
    savedCanvasHistory?.version === detail?.project.version && savedCanvasHistory?.slideId === active
    ? savedCanvasHistory : null;
  async function restoreCanvas(direction: "undo" | "redo") {
    if (!savedCanvas || !detail || current.current.dirty || saving || pending.current) return;
    const revision = savedCanvas[direction].at(-1);
    if (revision === undefined) return;
    await run(async () => {
      const base = detail.project.version, sequence = draftSequence.current;
      const result = workspaceDetailSchema.parse(await call({
        action: "restore_page", projectId: detail.project.id, slideId: savedCanvas.slideId,
        expectedVersion: base, revision,
      }, true));
      if (current.current.detail?.project.id !== result.project.id) return;
      if (draftSequence.current !== sequence || current.current.dirty) {
        // Keep concurrent edits instead of replacing them with the response.
        setSavedCanvasHistory(null);
        setConflict(true);
        setMessage("页面历史已更新。另有尚未保存的编辑，请重新读取或另存副本。");
        return;
      }
      accept(result);
      setSavedCanvasHistory({
        ...savedCanvas, version: result.project.version,
        undo: direction === "undo" ? savedCanvas.undo.slice(0, -1) : [...savedCanvas.undo, base].slice(-12),
        redo: direction === "redo" ? savedCanvas.redo.slice(0, -1) : [...savedCanvas.redo, base].slice(-12),
      });
    });
  }
  const grants = pitchCreationScopes(catalog?.scopes.filter(scope => scope.canGenerate) ?? []);
  const canPlanClient = (scope: PitchScope) => !!catalog?.scopes.some(grant =>
    grant.canGenerate && grant.canClientExport && scopeCovers(grant, scope));
  const homeGrant = grants.length === 1 ? grants[0] : undefined;
  const creationScopes = creationEntryScope && !grants.some(grant => scopeCovers(grant, creationEntryScope))
    ? [...grants, creationEntryScope] : grants;
  const creationScope = creationScopes[scopeIndex] ?? creationScopes[0];
  const canCreateClient = !!creationScope && context.language === "zh" && canPlanClient(creationScope);
  const projectScope = detail ? { organizationId: detail.project.organization_id, region: detail.project.region,
    city: detail.project.city, businessLine: detail.project.business_line } : undefined;
  const projectCanExportClient = !!projectScope && canPlanClient(projectScope);
  const buildingProposalScope = projectScope && catalog?.scopes.some(grant => grant.canGenerate && scopeCovers(grant, projectScope))
    ? projectScope : undefined;
  const availableBuildingProposals: BuildingProposalScenario[] = buildingProposalCapabilities
    .filter(([templateId]) => templates.some(template => template.kind === "dynamic" && template.id === templateId))
    .map(([, scenario]) => scenario);
  const selectedBuildingScenario = proposalScenarioForBuildings(buildingDataIds.length);
  const canPlanBuildings = !!buildingProposalScope && selectedBuildingScenario && availableBuildingProposals.includes(selectedBuildingScenario);
  const buildingPreset = buildingProposal && buildingProposalPresets[buildingProposal.scenario];
  const slidesForDisplay = draft?.pages.map((p) => {
    const sourceId = p.duplicateOf ?? p.id;
    const source = detail?.slides.find((slide) => slide.id === sourceId);
    return {
      id: p.id,
      title: p.title ?? p.objectTexts?.find(item => source && textAnchors(source.scene, source.content).get(item.id)?.kind === "title")?.text ?? source?.content.title ?? "新页面",
      image: previews.images[sourceId],
      error: previews.errors[sourceId],
      section: (p.layoutId ?? source?.scene.layoutId) === "section-divider",
    };
  }) ?? [];
  const currentIndex = slidesForDisplay.findIndex(slide => slide.id === active);
  const leftOpen = left && !focusedCanvas;
  const rightOpen = right && !focusedCanvas;
  function createBrief(question: string) {
    const request = question.trim();
    if (!request || !canGenerate) return;
    setChosen(null);
    setBrief(request);
    if (homeGrant) setHomeProposal(request);
    else openBriefProjectSettings(request);
  }
  function openBriefProjectSettings(request: string, audience: "internal" | "client" = "internal", scope?: PitchScope,
    entryContext?: Pick<ProjectContext, "buildingIds" | "period" | "language">) {
    setHomeProposal("");
    setCreationBrief(request);
    setCreationEntryScope(scope);
    if (scope) {
      const index = grants.findIndex(grant => scopeCovers(grant, scope));
      setScopeIndex(index < 0 ? grants.length : index);
    }
    setCreateAudience(audience);
    setName(request.replace(/[。！？!?]+$/u, "").slice(0, 160));
    setContext(projectContextSchema.parse(entryContext ?? {}));
    setCreateOpen(true);
  }
  async function createHomeProposalProject(input: ProposalProjectInput) {
    if (!homeGrant?.region || !homeGrant.city || !homeGrant.businessLine)
      throw new Error("业务范围已变化，请打开项目设置。");
    return createScopedProposalProject(input, { organizationId: homeGrant.organizationId, region: homeGrant.region,
      city: homeGrant.city, businessLine: homeGrant.businessLine });
  }
  async function createScopedProposalProject(input: ProposalProjectInput, scope: PitchScope) {
    if (current.current.detail) await flush();
    const theme = input.theme ?? { id: "colliers-default-v1", version: 2 };
    const context = projectContextSchema.parse({ language: input.language, buildingIds: input.buildingIds, period: input.period });
    let source: WorkspaceDetail;
    try {
      source = workspaceDetailSchema.parse(await call({
        action: "create", projectId: input.id, title: input.title, scope,
        themeId: theme.id, themeVersion: theme.version,
        context,
      }, true));
    } catch (cause) {
      // A lost create response can be recovered from the same private workspace ID.
      try {
        source = workspaceDetailSchema.parse(await call({ action: "get", projectId: input.id }, true));
      } catch {
        throw cause;
      }
    }
    const project = source.project;
    const binding = source.workspace.context;
    if (project.id !== input.id || source.slides.length || project.theme_id !== theme.id || project.theme_version !== theme.version ||
      project.organization_id !== scope.organizationId || project.region !== scope.region ||
      project.city !== scope.city || project.business_line !== scope.businessLine ||
      binding.language !== context.language || binding.period !== context.period ||
      binding.buildingIds.length !== context.buildingIds.length ||
      binding.buildingIds.some((id, index) => id !== context.buildingIds[index])) {
      throw new Error("提案项目已变化，请重新核对。");
    }
    return { id: source.project.id, version: source.project.version };
  }
  function planSelectedBuildings() {
    if (!detail || !buildingProposalScope || !canPlanBuildings) return;
    const projectId = detail.project.id;
    const buildingIds = [...buildingDataIds];
    void run(async () => {
      const saved = await flush();
      if (saved.project.id !== projectId || current.current.detail?.project.id !== projectId || current.current.dirty)
        throw new Error("项目或草稿已变化，请保存后再核对。");
      const { period, language } = saved.workspace.context;
      const formalPeriod = outlineQuarter.safeParse(period).success ? period : "";
      setBuildingProposal({ buildingIds, scenario: selectedBuildingScenario, scope: buildingProposalScope, language, period: formalPeriod });
    });
  }
  function openInspector(tab: Inspector) {
    setChosen(null);
    setRegeneratePageId(undefined);
    setMaterialTarget(undefined);
    setFocusedCanvas(false);
    setRight(true);
    setMobile("edit");
    setInspector(tab);
    if (tab === "assist") setAssistOpened(true);
  }
  function acceptReviewedChange(result: WorkspaceDetail, expectedVersion: number, feedback: string) {
    if (current.current.detail?.project.id !== result.project.id) return false;
    if (current.current.dirty || composingProperty.current || canvasBuffer.current?.hasPending() || current.current.detail.project.version !== expectedVersion) {
      setConflict(true);
      setMessage("修改已保存。当前编辑仍保留，可重新读取项目或另存副本。");
      return false;
    }
    accept(result);
    if (result.project.version !== expectedVersion) {
      setReviewUndo({ version: result.project.version, revision: expectedVersion, projectId: result.project.id });
    }
    setMessage(feedback);
    return true;
  }
  function changeMobilePane(id: MobilePane) {
    setFocusedCanvas(false);
    if (id === "pages") setLeftTab("pages");
    if (id === "add") setLeftTab("templates");
    setMobile(id);
  }
  function openCanvas() {
    setMobile("preview");
    setFocusedCanvas((value) => !value);
  }
  function openCustomPage() {
    setCustomOpen(true);
    void call<{ items: typeof media }>({
      action: "search", kind: "media", state: "published", validity: "valid",
    }, false, "library")
      .then((result) => setMedia(result.items))
      .catch((error) => setMessage(error.message));
  }
  function fromProjectMenu(action: () => void) {
    shortcutMenu.current?.hidePopover?.();
    setFallbackMenuOpen(false);
    shortcutTrigger.current?.focus();
    action();
  }
  function openClientCopy(question?: string) {
    void run(async () => {
      const saved = await flush();
      setClientProposal({ projectId: saved.project.id, question });
    });
  }
  const rendering = !!task && ["queued", "processing"].includes(task.state);
  const recheckingTask = taskReadState === "checking_result" || taskReadState === "checking_status";
  const proposalNeedsNewPlan = task?.workflow === "proposal" &&
    ((task.attempts ?? 0) >= proposalAttemptLimit || proposalRequiresReview(task.error_code));
  async function retryTask(projectId: string, previous: WorkspaceTask) {
    try {
      const receipt = await call<TaskReceipt>({ action: "retry", projectId, taskId: previous.id }, true);
      setTask({ ...receipt, workflow: receipt.workflow ?? previous.workflow, outline: previous.outline, revisionBase: previous.revisionBase });
    } catch (error) {
      if (previous.workflow === "proposal" && error instanceof WorkspaceError && proposalRequiresReview(error.code)) {
        setTask({ ...previous, error_code: error.code });
      }
      throw error;
    }
  }
  const generationPending = rendering || !!task?.unconfirmed;
  const dataReviewDisabled = !canGenerate || busy || saving || generationPending || conflict || (objectPage === active && objectSelection.dirty);
  const editPage = (change: Partial<WorkspaceSave["pages"][number]>) => {
    if (active) edit(updateDraftPage(active, change));
  };
  function leaveEditor(next: () => void, keepDraftOnRevocation = false) {
    return run(async () => {
      try {
        if (current.current.detail) await flush();
      } catch (error) {
        // The project list is the entry to recovery. Keep the draft until
        // the user explicitly confirms opening the revoked project's repair view.
        if (!(keepDraftOnRevocation && error instanceof WorkspaceError && error.status === 403)) throw error;
      }
      next();
    });
  }
  React.useLayoutEffect(() => {
    leave.current = () => leaveEditor(() => router.push("/"));
    return () => { leave.current = null; };
  });
  function selectSlide(id: string) {
    if (!detail || id === active) return;
    if (canvasBuffer.current?.commit() === false || composingProperty.current) {
      setMessage("请先完成当前编辑。");
      return;
    }
    const selection = { projectId: detail.project.id, id };
    view.current = selection;
    setViewSlide(selection);
    setObjectPage(null);
    setRelayoutPage(undefined);
    setObjectSelection({ ids: [], dirty: false });
    if (current.current.dirty && !saveFailed && !conflict) void flush().catch(() => {});
  }
  const propertyAnchors = page ? [...textAnchors(page.scene, page.content, paragraphAccess.allowCanvasParagraphs)] : [];
  const propertyUsesCanvas = !!page && ((!!active && objectPage === active) || page.scene.elements.some(element => element.editorId)
    || !!(pageEdit?.objectMoves || pageEdit?.objectTexts || pageEdit?.objectOrder || pageEdit?.objectGroups));
  const anchorFor = (block?: number) => propertyAnchors.find(([, anchor]) => block === undefined
    ? anchor.kind === "title" : anchor.kind === "paragraph" && anchor.block === block)?.[0];
  const propertyText = (id?: string) => pageEdit?.objectTexts?.find(text => text.id === id)?.text;
  const needsRelayout = (block?: number) => propertyUsesCanvas && !anchorFor(block) && relayoutPage !== active;
  const compositionProps = {
    onCompositionStart: () => { composingProperty.current = true; setPropertyComposing(true); },
    onCompositionEnd: () => { composingProperty.current = false; setPropertyComposing(false); },
  };
  function allowRelayout() {
    setConfirmation({
      title: "恢复自动布局后编辑文字？",
      body: "这段文字无法直接对应画布对象。继续将重新排版，原位置可从项目历史恢复。",
      run: async () => {
        await flush();
        setObjectPage(null);
        setObjectSelection({ ids: [], dirty: false });
        setRelayoutPage(active ?? undefined);
      },
    });
  }
  function replacePageImages(images: WorkspaceSave["pages"][number]["images"]) {
    if (!active) return;
    const pendingPage = current.current.draft?.pages.find(item => item.id === active);
    if (pendingPage?.objectMoves || pendingPage?.objectTexts || pendingPage?.objectOrder || pendingPage?.objectGroups
      || canvasBuffer.current?.hasPending()) {
      setMessage("请先保存当前画布调整，再更换图片。");
      return;
    }
    editPage({ images });
    if (!images || !canvasEditing) return;
    setImageTarget(previous => ({ slideId: active, index: selectedImageIndex, openId: (previous?.openId ?? 0) + 1 }));
    setObjectPage(null);
    setObjectSelection({ ids: [], dirty: false });
  }
  function editPropertyText(text: string, block?: number) {
    if (!active) return;
    const anchor = propertyUsesCanvas && relayoutPage !== active ? anchorFor(block) : undefined;
    if (anchor && page) {
      const before = pageEdit?.objectTexts ?? [];
      edit(updateCanvasDraft(active, page, { moves: [], texts: before },
        { moves: [], texts: [...before.filter(item => item.id !== anchor), { id: anchor, text }] }));
    } else if (!needsRelayout(block)) {
      const reset = relayoutPage === active ? { resetObjectLayout: true as const } : {};
      if (block === undefined) editPage({ ...reset, title: text });
      else editPage({ ...reset, paragraphs: paragraphs.map((paragraph, i) => paragraph.index === block ? text
        : paragraphAccess.locked.has(paragraph.index) ? paragraph.block.text : pageEdit?.paragraphs?.[i] ?? paragraph.block.text) });
    }
  }
  async function addAssets(ids: string[], layout: LayoutId) {
    if (assetSubmit.current || busy || generationPending || conflict) throw new Error("请先完成当前项目操作。");
    assetSubmit.current = true;
    setAddingAssets(true);
    try {
      await composeAssets(ids, layout);
    } finally {
      assetSubmit.current = false;
      setAddingAssets(false);
    }
  }
  async function composeAssets(ids: string[], layout: LayoutId) {
    const saved = await ensureProject(),
      sourceProjectId = crypto.randomUUID();
    await call(
      {
        action: "project_compose",
        projectId: sourceProjectId,
        title: saved.project.title,
        parts: ids.map((assetId) => ({
          assetId,
          layoutId: layout,
          variant: "standard",
        })),
        themeId: saved.project.theme_id,
        themeVersion: saved.project.theme_version,
      },
      true,
      "",
    );
    const result = workspaceDetailSchema.parse(await call({
      action: "append",
      projectId: saved.project.id,
      expectedVersion: saved.project.version,
      sourceProjectId,
    }, true));
    if (current.current.detail?.project.id !== saved.project.id) return;
    if (current.current.dirty || canvasBuffer.current?.hasPending()) {
      setConflict(true);
      setMessage("素材已加入。当前编辑仍保留，可重新读取项目或另存副本。");
      return;
    }
    accept(result);
    setPanel("quick");
    setMobile("preview");
  }
  async function addExamples(templateIds:string[],kit?:{id:string;version:number},newDemo=false) {
    const previous = newDemo && detail ? await flush() : detail;
    const grant=grants[scopeIndex];
    let saved:WorkspaceDetail;
    if(!detail||newDemo){
      if(!previous&&!grant)throw new Error('请选择获权区域后重试。');
      saved=workspaceDetailSchema.parse(await call({action:'create',projectId:crypto.randomUUID(),title:(kit?'提案套装演示':'模板示例')+' · 合成资料',scope:previous?{organizationId:previous.project.organization_id,region:previous.project.region,city:previous.project.city,businessLine:previous.project.business_line}:{organizationId:grant.organizationId,region:grant.region,city:grant.city,businessLine:grant.businessLine},themeId:previous?.project.theme_id??catalog!.themes[0].id,themeVersion:previous?.project.theme_version??catalog!.themes[0].current_version,context:previous?.workspace.context??context},true));
      accept(saved);
    }else saved=await flush();
    const taskId=crypto.randomUUID();
    await call({action:'start',projectId:saved.project.id,expectedVersion:saved.project.version,taskId,part:{mode:'example',templateIds,...(kit?{kit}:{})},replaceIds:[]},true);
    setTask({id:taskId,state:'queued'});setPanel('quick');setChosen(null);setMobile('preview');
  }
  async function addBundle(part:WorkspacePart){
    if(busy||rendering)return;
    setBusy(true);
    try{const saved=await ensureProject(),taskId=crypto.randomUUID();await call({action:'start',projectId:saved.project.id,expectedVersion:saved.project.version,taskId,part,replaceIds:[]},true);setTask({id:taskId,state:'queued'});setPanel('quick');setChosen(null);}finally{setBusy(false);}
  }
  function trackOutlineReceipt(receipt: TaskReceipt) {
    // Completed receipts still need to load the saved pages through the same path as polling.
    setTask({ ...receipt, state: receipt.state === "completed" ? "processing" : receipt.state, outline: true });
    setTaskReadState(null);
  }
  function readOutlineReceipt({ projectId, taskId }: OutlineStart) {
    return call<TaskReceipt>({ action: "status", projectId, taskId }, true);
  }
  async function startOutline(part: OutlinePart) {
    if (busy || generationPending || conflict) throw new Error("当前项目正忙，请处理后再提交。");
    setBusy(true);
    setMessage("");
    try {
      const saved = await flush();
      const command: OutlineStart = { action: "start", projectId: saved.project.id,
        expectedVersion: saved.project.version, taskId: crypto.randomUUID(), part, replaceIds: [] };
      try {
        trackOutlineReceipt(await call<TaskReceipt>(command, true));
      } catch (error) {
        if (error instanceof WorkspaceError && error.status < 500 && error.status !== 408) throw error;
        try {
          trackOutlineReceipt(await readOutlineReceipt(command));
        } catch {
          setTask({ id: command.taskId, state: "unconfirmed", outline: true, unconfirmed: command });
        }
      }
    } finally {
      setBusy(false);
    }
  }
  async function recoverOutline(command: OutlineStart) {
    try {
      trackOutlineReceipt(await readOutlineReceipt(command));
    } catch (error) {
      if (!(error instanceof WorkspaceError) || error.status !== 403)
        throw new Error("暂时无法查询原任务，请稍后再查。");
      // A missing receipt uses the same 403 as revoked access. The existing
      // start authorization/version checks still apply to an idempotent replay.
      try {
        trackOutlineReceipt(await call<TaskReceipt>(command, true));
      } catch (replayError) {
        if (replayError instanceof WorkspaceError && replayError.status < 500 && replayError.status !== 408) {
          try {
            trackOutlineReceipt(await readOutlineReceipt(command));
          } catch (lookupError) {
            if (replayError.status === 403) throw replayError;
            if (!(lookupError instanceof WorkspaceError) || lookupError.status !== 403)
              throw new Error("原任务仍在确认中，请稍后再查。");
            setTask({ id: command.taskId, state: "not_accepted", outline: true });
            throw replayError;
          }
        } else {
          throw new Error("原任务仍在确认中，请稍后再查。");
        }
      }
    }
  }
  function reorder(id: string, to: number) {
    edit((d) => {
      const pages = [...d.pages],
        from = pages.findIndex((p) => p.id === id);
      if (from < 0) return d;
      const [item] = pages.splice(from, 1);
      pages.splice(Math.max(0, Math.min(to, pages.length)), 0, item);
      return { ...d, pages };
    });
  }
  async function remove(ids: string[]) {
    const perform = async () => {
      edit((d) => {
        const pages = d.pages.filter((p) => !ids.includes(p.id));
        return {
          ...d,
          pages,
          activeSlide: ids.includes(d.activeSlide ?? "")
            ? (pages[0]?.id ?? null)
            : d.activeSlide,
        };
      });
      setSelected([]);
    };
    if (
      ids.some(
        (id) =>
          detail?.workspace.page_settings[id]?.manual ||
          detail?.slides.find(slide => slide.id === id)?.scene.elements.some(element => element.editorId) ||
          draft?.pages.find((p) => p.id === id)?.paragraphs,
      )
    ) {
      setConfirmation({
        title: "删除选中页面？",
        body: "这些页面包含正文编辑。删除后可以从历史记录恢复。",
        run: perform,
      });
    } else await perform();
  }
  async function copyProject(id: string, title: string) {
    if (current.current.detail) await flush();
    const value = workspaceDetailSchema.parse(
      await call(
        {
          action: "copy",
          projectId: id,
          newProjectId: crypto.randomUUID(),
          title,
        },
        true,
      ),
    );
    accept(value);
    setPanel("quick");
  }
  async function conflictCopy() {
    if (composingProperty.current || canvasBuffer.current?.commit() === false) throw new Error("请先完成当前编辑。");
    const sequence = draftSequence.current;
    const value = current.current;
    if (!value.detail || !value.draft) return;
    const copied = workspaceDetailSchema.parse(
      await call(
        {
          action: "copy",
          projectId: value.detail.project.id,
          newProjectId: crypto.randomUUID(),
          title: value.draft.title + " · 编辑副本",
          revision: value.detail.project.version,
        },
        true,
      ),
    );
    const map = new Map(
      copied.slides.map((p) => [
        String(copied.workspace.page_settings[p.id]?.copiedFrom),
        p.id,
      ]),
    );
    const pages = value.draft.pages.map((p) => ({
      ...p,
      id: p.duplicateOf ? crypto.randomUUID() : (map.get(p.id) ?? p.id),
      ...(p.duplicateOf ? { duplicateOf: map.get(p.duplicateOf) } : {}),
    }));
    const saved = workspaceDetailSchema.parse(
      await call(
        {
          action: "save",
          projectId: copied.project.id,
          expectedVersion: copied.project.version,
          ...value.draft,
          title: copied.project.title,
          pages,
          activeSlide: map.get(value.draft.activeSlide ?? "") ?? null,
        },
        true,
      ),
    );
    if (sequence !== draftSequence.current || current.current.detail?.project.id !== value.detail.project.id) {
      setMessage("已保存较早的编辑副本；后续编辑仍留在当前草稿。");
      return;
    }
    accept(saved);
  }
  function openSection(id: Panel) {
    cancelProjectOpen();
    if (id === "templates") setTemplateCategory("all");
    if (panel === "quick") leaveEditor(() => setPanel(id), id === "projects");
    else setPanel(id);
  }
  function returnToPreview() {
    leaveEditor(() => {
      setObjectPage(null);
      setObjectSelection({ ids: [], dirty: false });
    });
  }
  const canvasEditing = !!active && objectPage === active;
  const objectEdits = !!(pageEdit?.objectMoves || pageEdit?.objectTexts || pageEdit?.objectOrder || pageEdit?.objectGroups);
  const hasManualLayout = page?.scene.elements.some(element => element.editorId);
  const canEditCanvas = canGenerate && page?.scene.rendererVersion === "pitch-scene/2" && page.scene.elements.some(canMoveObject);
  const selectedImageIndex = canvasEditing && objectSelection.ids.length === 1
    ? imageIndexForObject(objectSelection.ids[0]) : undefined;
  function imageIndexForObject(id: string) {
    const layer = page?.scene.elements.find((element, index) => objectId(element, index) === id);
    if (layer?.kind !== "image" || !libraryImages) return undefined;
    const matches = libraryImages.flatMap((image, index) =>
      image.id === layer.mediaAssetId && image.version === layer.mediaVersion ? [index] : []);
    return matches.length === 1 ? matches[0] : undefined;
  }
  function recommendPage(id: string) {
    void run(async () => {
      const saved = await flush();
      await call({ action: "submit_candidate", projectId: saved.project.id, slideId: id,
        expectedVersion: saved.project.version, candidateId: crypto.randomUUID() }, true, "ai");
      setMessage("已主动提交给素材管理员；原 Pitch 仍为私人项目。");
    });
  }
  const currentPageRevision = page && canvasRevisionTarget && catalog?.scopes.some(scope =>
    scope.canAdmin && scope.organizationId === detail?.project.organization_id &&
    (scope.region === null || scope.region === detail.project.region) &&
    (scope.city === null || scope.city === detail.project.city) &&
    (scope.businessLine === null || scope.businessLine === detail.project.business_line))
    ? <CurrentPageRevision key={page.id} call={call} target={{ projectId: canvasRevisionTarget.projectId,
      slideId: canvasRevisionTarget.slideId, expectedVersion: canvasRevisionTarget.expectedVersion }}
      batchId={pageRevisionBatches[page.id]}
      rememberBatch={id => setPageRevisionBatches(previous => {
        const next = { ...previous };
        if (id) next[page.id] = id;
        else delete next[page.id];
        return next;
      })}
      onCanvasSaved={result => {
        acceptReviewedChange(workspaceDetailSchema.parse(result), canvasRevisionTarget.expectedVersion,
          "所选文字已应用到当前页，原稿可从历史版本恢复。");
      }}
      disabled={busy || rendering || conflict} /> : undefined;
  const availableTabs = tabs.filter(tab => tab.id !== "admin" || canManage);
  const saveLabel = conflict ? "版本冲突" : saving ? "正在保存…" : saveFailed ? "保存失败"
    : dirty || objectSelection.dirty ? "待保存" : "已保存";
  if (catalogError) return <PitchAccessNotice issue={catalogError} className={styles.notice}
    retry={() => { setCatalogError(undefined); setCatalogAttempt(value => value + 1); }} />;
  const auxiliaryIssue = (["impersonation", "session", "denied"] as const).find(issue => Object.values(auxiliaryErrors).includes(issue));
  const retryableAuxiliary = auxiliaryActions.filter(name => auxiliaryErrors[name] === "unavailable");
  return (
    <div className={styles.studio} data-workbench={panel === "quick" && !!detail || undefined}
      style={{
        "--pitch-left": `${leftOpen ? leftWidth : 0}px`,
        "--pitch-right": `${rightOpen ? rightWidth : 0}px`,
        "--pitch-left-size": `${leftWidth}px`,
        "--pitch-right-size": `${rightWidth}px`,
      } as React.CSSProperties}>
      {panel !== "quick" && <nav className={styles.nav} aria-label="PPT Studio 板块">
        {availableTabs.map((t) => (
            <button
              key={t.id}
              aria-current={panel === t.id ? "page" : undefined}
              onClick={() => openSection(t.id)}
            >
              {t.label}
            </button>
          ))}
      </nav>}
      {message && (
        <p role={conflict ? "alert" : "status"} className={styles.notice}>
          {message}
        </p>
      )}
      {panel === "quick" && reviewUndo?.projectId === detail?.project.id &&
        reviewUndo?.version === detail?.project.version && !dirty && !saving && !conflict && (
          <div className={styles.notice}>
            <Button variant="ghost" disabled={busy || generationPending} onClick={() => void run(async () => {
              const before = reviewUndo!;
              const restored = workspaceDetailSchema.parse(await call({
                action: "restore", projectId: before.projectId, expectedVersion: before.version, revision: before.revision,
              }, true));
              if (current.current.detail?.project.id !== before.projectId) return;
              setReviewUndo(undefined);
              if (current.current.dirty) {
                setConflict(true);
                setMessage("上次修改已撤销。当前编辑仍保留，可重新读取项目或另存副本。");
                return;
              }
              accept(restored);
              setMessage("已撤销上次修改。");
            })}>撤销上次修改</Button>
          </div>
        )}
      {conflict && (
        <div className={styles.actions}>
          <Button
            variant="secondary"
            onClick={() =>
              setConfirmation({
                title: "重新读取服务器版本？",
                body: "当前未保存的编辑将被替换。也可以先将编辑另存为副本。",
                run: async () => {
                  if (detail)
                    accept(
                      workspaceDetailSchema.parse(
                        await call(
                          { action: "get", projectId: detail.project.id },
                          true,
                        ),
                      ),
                    );
                },
              })
            }
          >
            重新读取
          </Button>
          <Button onClick={() => void run(conflictCopy)}>将编辑另存副本</Button>
        </div>
      )}
      {catalog && auxiliaryIssue && <PitchAccessNotice issue={auxiliaryIssue} className={styles.notice} />}
      {catalog && !auxiliaryIssue && retryableAuxiliary.length > 0 && <div className={styles.notice}>
        <p role="alert">部分工作台设置未能加载，请重试。</p>
        <Button variant="ghost" loading={auxiliaryPending} onClick={() => {
          setAuxiliaryPending(true);
          void loadAuxiliary(retryableAuxiliary, life.current.signal);
        }}>重试</Button>
      </div>}
      {!catalog && panel !== "projects" && panel !== "quick" && panel !== "recovery" ? (
        <p className={styles.content}>正在读取工作台…</p>
      ) : (
        <>
          {panel === "templates" && (
            <TemplatePicker
              key={templateCategory}
              initialCategory={templateCategory}
              call={call}
              templates={templates}
              onChoose={(t) => void choose(t)}
              favorites={preferences?.favorites ?? []}
              recent={preferences?.recent ?? []}
              onFavorite={(id) => void run(() => updatePreference(id))}
            />
          )}
          {panel === 'examples' && <Examples call={call} templates={templates} busy={busy||rendering||!canGenerate} onExample={async(ids,kit,newDemo)=>{if(busy||rendering)return;setBusy(true);try{await addExamples(ids,kit,newDemo);}finally{setBusy(false);}}} onBundle={addBundle} buildingIds={draft?.context.buildingIds??context.buildingIds} period={draft?.context.period??context.period}/>}
          {panel === "assets" && (
            <div className={styles.content}>
              <AssetPicker
                call={call}
                onAdd={addAssets}
                categories={catalog?.categories ?? []}
                busy={busy || addingAssets || !canGenerate}
              />
            </div>
          )}
          {panel === "projects" && (
            <Projects call={call} onOpen={open} onCopy={copyProject} />
          )}
          {panel === "recovery" && recovery && (
            <WorkspaceRecovery key={recovery.projectId} recovery={recovery} call={call} onResolved={open}
              onBack={() => { setRecovery(undefined); openSection("projects"); }} />
          )}
          {panel === "admin" && catalog && canManage && (
            <Manager
              call={call}
              catalog={catalog}
              session={session}
              onProject={open}
            />
          )}
          {panel === "home" && (
            <div className={styles.home}>
              <section className={styles.homeCreate} aria-labelledby="pitch-create-heading">
                <h2 id="pitch-create-heading">创建演示文稿</h2>
                <form className={styles.composer} onSubmit={(e) => {
                  e.preventDefault();
                  if (homeClient && grants.some(canPlanClient)) openBriefProjectSettings(brief.trim(), "client");
                  else createBrief(brief);
                }}>
                  <label htmlFor="pitch-brief">你想制作什么？</label>
                  <textarea
                    id="pitch-brief"
                    rows={4}
                    maxLength={1000}
                    value={brief}
                    onChange={(e) => setBrief(e.target.value)}
                    placeholder="为霄云路33号制作招商代理提案"
                  />
                  <div className={styles.composerActions}>
                    <Button variant="secondary" disabled={!canGenerate} onClick={() => {
                      setChosen(null);
                      setCreationBrief("");
                      setCreationEntryScope(undefined);
                      setCreateAudience("internal");
                      setName("");
                      setContext(projectContextSchema.parse({}));
                      setCreateOpen(true);
                    }}>
                      <FilePlus2 size={16} aria-hidden="true" /> 新建空白演示文稿
                    </Button>
                    <div className={styles.composerSubmit}>
                      {grants.some(canPlanClient) && <label className={styles.check}>
                        <input type="checkbox" checked={homeClient} onChange={event => setHomeClient(event.target.checked)} />
                        对客使用
                      </label>}
                      <Button type="submit" disabled={!canGenerate || !brief.trim()}>
                        进入提案助手 <ArrowRight size={16} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </form>
                <section className={styles.homeScenarios} aria-labelledby="pitch-scenarios-heading">
                  <h3 id="pitch-scenarios-heading">按业务场景创建</h3>
                  <ul className={styles.proposalStarts}>
                    {proposalStarts.map(({ title, question }, index) => {
                      const questionId = `pitch-scenario-question-${index}`;
                      return <li key={title}>
                        <Button variant="ghost" aria-label={title} aria-describedby={questionId}
                          disabled={!canGenerate} onClick={() => createBrief(question)}>
                          <span className={styles.scenarioCopy}>
                            <strong>{title}</strong>
                            <span id={questionId}>{question}</span>
                          </span>
                          <ArrowRight size={16} aria-hidden="true" />
                        </Button>
                      </li>;
                    })}
                  </ul>
                </section>
              </section>
              <section className={styles.homeRecent} aria-labelledby="pitch-recent-heading">
                <div className={styles.sectionTitle}>
                  <h2 id="pitch-recent-heading">最近编辑</h2>
                  <Button variant="ghost" onClick={() => openSection("projects")}>查看全部</Button>
                </div>
                <Projects call={call} onOpen={open} onCopy={copyProject} recentOnly />
              </section>
            </div>
          )}
          {panel === "quick" && detail && draft && (
            <>
              <header className={styles.projectBar}>
                <IconButton
                  label="返回我的 Pitch"
                  variant="ghost"
                  onClick={() => openSection("projects")}
                >
                  <ArrowLeft size={18} />
                </IconButton>
                <label className={styles.projectName}>
                  <span className={styles.srOnly}>项目名称</span>
                  <input
                    value={draft.title}
                    maxLength={160}
                    {...compositionProps}
                    onChange={(e) =>
                      edit((d) => ({ ...d, title: e.target.value }))
                    }
                  />
                </label>
                <span role="status" className={styles.saveStatus} data-attention={conflict || saveFailed || undefined}>
                  {saveLabel}
                </span>
                <div className={styles.projectDelivery}>
                <Presentation slides={slidesForDisplay} active={active} onRetry={previews.retry} beforeOpen={() => flush()} disabled={busy || conflict} />
                <ExportPanel
                  key={`export:${detail.project.id}`}
                  openSignal={exportTrigger}
                  call={call}
                  detail={detail}
                  active={active}
                  selected={selected}
                  flush={flush}
                  canClient={projectCanExportClient}
                  disabled={busy || conflict || generationPending}
                  outlineReady={task?.outline && task.state === "completed"}
                />
                {projectCanExportClient && <ClientShareMenu key={`approved-share:${detail.project.id}:${detail.project.version}`}
                  sourceProject={{ projectId: detail.project.id, revision: detail.project.version }}
                  disabled={dirty || saving || busy || conflict || generationPending || objectSelection.dirty} />}
                </div>
                <IconButton ref={shortcutTrigger} variant="ghost" label="更多项目操作"
                  popoverTarget={nativeMenu ? "pitch-project-actions" : undefined}
                  aria-controls="pitch-project-actions" aria-expanded={nativeMenu ? undefined : fallbackMenuOpen}
                  onClick={nativeMenu ? undefined : () => setFallbackMenuOpen(open => !open)}>
                  <Ellipsis size={16} />
                </IconButton>
                <div ref={shortcutMenu} id="pitch-project-actions" popover={nativeMenu ? "auto" : undefined}
                  hidden={!nativeMenu && !fallbackMenuOpen} data-fallback-open={fallbackMenuOpen || undefined}
                  className={styles.projectMenu}
                  role="group" aria-label="项目操作">
                  <div className={styles.menuGroup}>
                    <Button variant="ghost" disabled={busy || saving || conflict || (!dirty && !objectSelection.dirty)}
                      onClick={() => fromProjectMenu(() => void run(async () => { await flush(); }))}>
                      {saveFailed ? "重试保存" : "保存"}
                    </Button>
                    {saveFailed && !conflict && <Button variant="ghost" disabled={busy || saving}
                      onClick={() => fromProjectMenu(() => void run(conflictCopy))}>另存编辑副本</Button>}
                    <SharePanel key={detail.project.id} projectId={detail.project.id} version={detail.project.version}
                      pageIds={detail.slides.map(slide => slide.id)} active={active} selected={selected} call={call} flush={flush}
                      beforeOpen={() => fromProjectMenu(() => {})}
                      canCreate={!conflict && !generationPending} />
                    {!projectCanExportClient && <ClientShareMenu key={`share-history:${detail.project.id}:${detail.project.version}`}
                      sourceProject={{ projectId: detail.project.id, revision: detail.project.version }} historyOnly />}
                  </div>
                  {draft.context.buildingIds.length > 0 && <Button variant="ghost"
                    disabled={busy || saving || conflict || generationPending}
                    onClick={() => fromProjectMenu(() => void run(async () => {
                      const saved = await flush();
                      const href = caseCompareHref(saved.workspace.context.buildingIds, saved.project.id);
                      if (href) router.push(href);
                    }))}>{draft.context.buildingIds.length > 6 ? '在地图复核候选' : '复核项目候选'} · {draft.context.buildingIds.length} 栋</Button>}
                  <Button variant="ghost" onClick={() => fromProjectMenu(() => void run(() => copyProjectLink(detail.project.id)))}>
                    <Link2 size={16} /> 复制项目链接
                  </Button>
                  <Button variant="ghost" onClick={() => fromProjectMenu(() => setHistoryOpen(true))}>历史版本</Button>
                  {projectCanExportClient && draft.context.language === "zh" && (
                    <Button variant="ghost" disabled={busy || conflict || generationPending || (objectPage === active && objectSelection.dirty)}
                      onClick={() => fromProjectMenu(openClientCopy)}>
                      生成对客副本
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => fromProjectMenu(() => openInspector("design"))}>项目设计</Button>
                  {canGenerate && <Button variant="ghost" onClick={() => fromProjectMenu(() => openInspector("assist"))}>提案助手</Button>}
                  {page && canEditCanvas && (objectEdits || hasManualLayout) && <div className={styles.menuGroup}>
                    {objectEdits && <Button variant="ghost" disabled={saving}
                      onClick={() => fromProjectMenu(() => editPage({ objectMoves: undefined, objectTexts: undefined, objectOrder: undefined, objectGroups: undefined }))}>
                      丢弃未保存的对象修改
                    </Button>}
                    {hasManualLayout && <Button variant="ghost" disabled={busy || saving || conflict || rendering || objectEdits}
                      onClick={() => fromProjectMenu(() => setConfirmation({
                        title: "恢复自动布局？",
                        body: "此页手动摆放的位置将被替换。旧版可从项目历史恢复。",
                        run: async () => editPage({ resetObjectLayout: true }),
                      }))}>
                      恢复自动布局
                    </Button>}
                  </div>}
                  {page && libraryImages && canGenerate && <Button variant="ghost" onClick={() => fromProjectMenu(() => {
                    setImageTarget(previous => ({ slideId: active!, openId: (previous?.openId ?? 0) + 1 }));
                    openInspector("properties");
                  })}>更换本页图片</Button>}
                  <div className={styles.menuGroup} role="group" aria-label="前往 Pitch 板块">
                    {availableTabs.filter(tab => tab.id !== "projects").map(({ id, label }) =>
                      <Button key={id} variant="ghost" onClick={() => fromProjectMenu(() => openSection(id))}>{label}</Button>)}
                  </div>
                </div>
              </header>
              {task && (rendering || task.unconfirmed || task.state !== "completed" || task.outline || task.workflow === "proposal") && (
                <div role="status" className={styles.task}>
                  {task.unconfirmed ? (
                    <>
                      <span>提交结果待确认。再次查询会使用原任务编号。</span>
                      <Button variant="secondary" disabled={busy}
                        onClick={() => {
                          const command = task.unconfirmed;
                          if (command) void run(() => recoverOutline(command));
                        }}>
                        重新查询生成进度
                      </Button>
                    </>
                  ) : rendering ? (
                    <>
                      <span>
                        {taskReadState === "result_error" ? "页面已生成，暂时无法读取结果"
                          : taskReadState === "status_error" ? "暂时无法读取生成进度"
                          : recheckingTask ? "正在重新查询生成进度"
                          : taskReadState === "reading" ? "页面已生成，正在读取结果"
                          : task.state === "queued"
                            ? (task.outline ? "提纲已确认，正在排队" : "页面正在排队")
                            : task.stage === "preparing"
                              ? "正在复核数据和素材"
                              : task.stage === "assembling"
                                ? "正在组装提案页面"
                                : task.stage === "saved"
                                  ? "已保存，正在准备页面"
                                  : (task.outline ? "正在按已审阅提纲生成" : "正在生成页面，原页面可继续查看")}
                      </span>
                      {!recheckingTask && taskReadState !== "reading" && taskReadState !== "result_error" && (
                        <Button
                          variant="ghost"
                          onClick={() =>
                            void run(async () => {
                              const r = await call<typeof task>(
                                {
                                  action: "cancel",
                                  projectId: detail.project.id,
                                  taskId: task.id,
                                },
                                true,
                              );
                              setTask(r && { ...r, outline: task.outline, revisionBase: task.revisionBase });
                            })
                          }
                        >
                          取消生成
                        </Button>
                      )}
                      {(recheckingTask || taskReadState === "status_error" || taskReadState === "result_error") && (
                        <Button
                          variant="secondary"
                          disabled={recheckingTask}
                          onClick={() => {
                            setTaskReadState(taskReadState === "result_error" ? "checking_result" : "checking_status");
                            setMessage("");
                            setTask({ ...task });
                          }}
                        >
                          重新查询生成进度
                        </Button>
                      )}
                    </>
                  ) : task.state === "failed" ? (
                    <>
                      <span>
                        生成未完成，原页面已保留。
                        {proposalNeedsNewPlan
                          ? "原规划无法重用，请重新规划并确认。"
                          : task.error_code && taskFailureMessages.get(task.error_code)}
                      </span>
                      {proposalNeedsNewPlan ? (
                        <Button variant="secondary" onClick={() => openInspector("assist")}>返回提案助手</Button>
                      ) : <Button
                        variant="secondary"
                        disabled={busy || (task.attempts ?? 0) >= 3 || task.error_code === "PITCH_OUTLINE_SOURCE_CHANGED" || task.error_code === "PITCH_OUTLINE_DATA_CHANGED"}
                        onClick={() => void run(() => retryTask(detail.project.id, task))}
                      >
                        重试生成
                      </Button>}
                    </>
                  ) : task.state === "not_accepted" ? (
                    <span>生成请求未被接受。请核对当前项目和提纲后重新提交。</span>
                  ) : task.state === "cancelled" ? (
                    <span>生成已取消，原页面保留。</span>
                  ) : task.workflow === "proposal" && task.state === "completed" ? (
                    <>
                      <span>提案已生成并保存。</span>
                      {task.source_project_id && <Button variant="secondary" disabled={busy || conflict || (objectPage === active && objectSelection.dirty)}
                        onClick={() => void run(() => open(task.source_project_id!))}>打开生成的提案</Button>}
                    </>
                  ) : task.outline && task.state === "completed" ? (
                    <span>提案已生成并保存。确认页面后即可导出可编辑 PPTX。</span>
                  ) : null}
                </div>
              )}
              <div className={styles.mobileTabs} role="tablist" aria-label="工作区面板"
                onKeyDown={(event) => {
                  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                  const current = mobilePanes.findIndex(([id]) => id === (focusedCanvas ? "preview" : mobile));
                  const next = event.key === "Home" ? 0 : event.key === "End" ? mobilePanes.length - 1
                    : (current + (event.key === "ArrowLeft" ? -1 : 1) + mobilePanes.length) % mobilePanes.length;
                  const id = mobilePanes[next][0];
                  event.preventDefault();
                  changeMobilePane(id);
                  event.currentTarget.querySelector<HTMLButtonElement>(`[data-pane="${id}"]`)?.focus();
                }}>
                {mobilePanes.map(([id, label]) => {
                  const active = (focusedCanvas ? "preview" : mobile) === id;
                  return <button type="button" role="tab" key={id} data-pane={id}
                    aria-controls={id === "preview" ? "pitch-canvas" : id === "edit" ? "pitch-inspector" : "pitch-navigation"}
                    aria-selected={active} tabIndex={active ? 0 : -1} onClick={() => changeMobilePane(id)}>
                    {label}
                  </button>;
                })}
              </div>
              <div className={styles.panelTools} data-mobile={focusedCanvas ? "preview" : mobile} role="group" aria-label="画布控制">
                <IconButton size="sm" variant="ghost" label={left && !focusedCanvas ? "收起左栏" : "显示左栏"}
                  onClick={() => { setFocusedCanvas(false); setLeft((value) => focusedCanvas || !value); }}
                  aria-expanded={!focusedCanvas && left} className={styles.panelToggle}>
                  {left && !focusedCanvas ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
                </IconButton>
                <div className={styles.canvasActions}>
                  {currentIndex >= 0 && <div className={styles.currentPage} aria-label="当前页面">
                    <span>第 {currentIndex + 1} / {slidesForDisplay.length} 页</span>
                    <strong title={slidesForDisplay[currentIndex].title}>{slidesForDisplay[currentIndex].title}</strong>
                  </div>}
                  {canEditCanvas && <Button size="sm" variant="ghost"
                    disabled={busy || conflict || rendering || (!canvasEditing && (saving || !!pageEdit?.images || (dirty && !objectEdits)))}
                    onClick={canvasEditing ? returnToPreview : () => { setImageTarget(undefined); setObjectPage(active); setMobile("preview"); }}>
                    {canvasEditing ? "返回预览" : "调整画布对象"}
                  </Button>}
                  <IconButton size="sm" variant="ghost" className={styles.historyTool} label="撤销已保存的调整"
                    disabled={busy || dirty || saving || conflict || rendering || !savedCanvas?.undo.length}
                    onClick={() => void restoreCanvas("undo")}><Undo2 size={16} /></IconButton>
                  <IconButton size="sm" variant="ghost" className={styles.historyTool} label="重做已保存的调整"
                    disabled={busy || dirty || saving || conflict || rendering || !savedCanvas?.redo.length}
                    onClick={() => void restoreCanvas("redo")}><Redo2 size={16} /></IconButton>
                <IconButton size="sm" variant="ghost" label={focusedCanvas ? "退出专注画布" : "专注画布"}
                  onClick={openCanvas} aria-pressed={focusedCanvas}>
                  {focusedCanvas ? <Minimize size={16} /> : <Maximize size={16} />}
                </IconButton>
                </div>
                <IconButton size="sm" variant="ghost" label={right && !focusedCanvas ? "收起编辑" : "编辑页面"}
                  onClick={() => { setFocusedCanvas(false); setRight((value) => focusedCanvas || !value); }}
                  aria-expanded={!focusedCanvas && right} className={styles.panelToggle}>
                  {right && !focusedCanvas ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
                </IconButton>
              </div>
              <div
                className={styles.editor}
                data-mobile={focusedCanvas ? "preview" : mobile}
              >
                {left && !focusedCanvas && <PanelSeparator side="left" width={leftWidth} min={176} max={288} onResize={setLeftWidth} />}
                {right && !focusedCanvas && <PanelSeparator side="right" width={rightWidth} min={260} max={396} onResize={setRightWidth} />}
                <aside id="pitch-navigation" aria-label="页面与模板"
                  className={`${styles.left} ${!left ? styles.collapsed : ""} ${focusedCanvas ? styles.focusedAside : ""}`}
                >
                  <div className={styles.panelBody}>
                  <div className={styles.modeTabs}>
                    {[
                      ["pages", "页面"],
                      ["templates", "模板"],
                    ].map(([id, label]) => (
                      <button
                        key={id}
                        aria-pressed={leftTab === id}
                        onClick={() => {
                          setLeftTab(id);
                          setMobile(id === "pages" ? "pages" : "add");
                        }}
                      >
                        {label}
                      </button>
                    ))}
                    <Button
                      variant="ghost"
                      disabled={busy || rendering || !canGenerate}
                      onClick={openCustomPage}
                    >
                      自定义
                    </Button>
                  </div>
                  {leftTab === "pages" ? (
                    <SlideNavigator
                      key={detail.project.id}
                      slides={slidesForDisplay}
                      active={active}
                      selected={selected}
                      disabled={busy || rendering || conflict}
                      onOpen={(id) => {
                        selectSlide(id);
                        setMobile("preview");
                      }}
                      onSelect={setSelected}
                      onMove={reorder}
                      onCopy={(ids) => {
                        const copies = new Map(ids.map(id => [id, crypto.randomUUID()]));
                        edit((value) => ({
                          ...value,
                          pages: value.pages.flatMap((page) => {
                            const id = copies.get(page.id);
                            return id ? [page, { ...page, id, duplicateOf: page.duplicateOf ?? page.id }] : [page];
                          }),
                        }));
                        setSelected([]);
                      }}
                      onRemove={(ids) => void remove(ids)}
                      onRecommend={canGenerate ? recommendPage : undefined}
                      onUndoSave={!dirty && !saving && detail.history[0] ? () => void run(async () => {
                        accept(workspaceDetailSchema.parse(await call({
                          action: "restore",
                          projectId: detail.project.id,
                          expectedVersion: detail.project.version,
                          revision: detail.history[0].version,
                        }, true)));
                      }) : undefined}
                    />
                  ) : (
                    <TemplatePicker
                      call={call}
                      compact
                      templates={templates}
                      onChoose={(t) => void choose(t)}
                      favorites={preferences?.favorites ?? []}
                      recent={preferences?.recent ?? []}
                      onFavorite={(id) => void run(() => updatePreference(id))}
                    />
                  )}
                  </div>
                </aside>
                <div id="pitch-canvas" className={styles.center}
                  onDragOver={(event) => {
                    if (!canGenerate || busy || addingAssets || generationPending || conflict ||
                      objectPage === active && !!objectPage || !event.dataTransfer.types.includes(pitchAssetDragType)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "copy";
                  }}
                  onDrop={(event) => {
                    if (!event.dataTransfer.types.includes(pitchAssetDragType)) return;
                    event.preventDefault();
                    if (!canGenerate || busy || addingAssets || generationPending || conflict || objectPage === active && !!objectPage) return;
                    const asset = readAssetTransfer(event.dataTransfer);
                    if (asset?.projectId === detail.project.id) void addAssets(asset.ids, asset.layout)
                      .catch((error: Error) => setMessage(error.message));
                  }}>
                  {page && active && objectPage === active ? (
                    <ObjectCanvas
                      key={`${detail.project.id}:${page.id}`}
                      call={call}
                      projectId={detail.project.id}
                      slideId={page.id}
                      scene={page.scene}
                      content={page.content}
                      allowParagraphs={paragraphAccess.allowCanvasParagraphs}
                      lockedParagraphs={paragraphAccess.locked}
                      pendingMoves={pageEdit?.objectMoves}
                      pendingTexts={pageEdit?.objectTexts}
                      pendingOrder={pageEdit?.objectOrder}
                      pendingGroups={pageEdit?.objectGroups}
                      onSelectionChange={setObjectSelection}
                      bufferRef={canvasBuffer}
                      saving={saving}
                      imageReplacement={libraryImages && canGenerate ? {
                        identify: imageIndexForObject,
                        open: index => {
                          setImageTarget(previous => ({ slideId: active, index, openId: (previous?.openId ?? 0) + 1 }));
                          leaveEditor(() => { setObjectPage(null); openInspector("properties"); });
                        },
                      } : undefined}
                      photoReplacement={canGenerate && !busy && !saving && !generationPending && !conflict && !dirty &&
                        page.id === active && page.content.disclosure === "internal" && (page.scene.pagination?.count ?? 1) === 1 ? {
                          canOpen: id => !!pinnedBuildingPhoto(page, id),
                          open: objectId => setPhotoTarget({ projectId: detail.project.id, version: detail.project.version, pageId: active, objectId }),
                        } : undefined}
                      materialSource={materialKeys.size > 0 ? {
                        canOpen: element => element.kind === "image" && materialKeys.has(materialMediaKey({ id: element.mediaAssetId, version: element.mediaVersion })),
                        open: element => {
                          if (element.kind !== "image") return;
                          openInspector("data");
                          setMaterialTarget({ projectId: detail.project.id, pageId: page.id,
                            key: materialMediaKey({ id: element.mediaAssetId, version: element.mediaVersion }) });
                        },
                      } : undefined}
                      inspectorHost={right && !focusedCanvas && inspector === "properties" && !chosen ? objectInspector : null}
                      onChange={(before, after) => {
                        if (current.current.draft?.pages.find(item => item.id === active)?.images) return;
                        edit(updateCanvasDraft(active, page, before, after));
                      }}
                    />
                  ) : page ? (
                    <>
                      <PagePreview
                        slideId={active ?? page.id}
                        src={previews.images[page.id]}
                        error={previews.errors[page.id]}
                        title={pageEdit?.title ?? page.content.title}
                        pending={dirty || saving || saveFailed}
                        beforeFullscreen={() => flush()}
                        onRetry={previews.retry}
                      />
                      {slidesForDisplay.length > 1 && !focusedCanvas && (
                        <SlideFilmstrip slides={slidesForDisplay} active={active} onOpen={selectSlide} />
                      )}
                    </>
                  ) : (
                    <div className={styles.empty}>
                      <h2>添加第一张页面</h2>
                      <p>选择模板、企业素材，或添加自定义图文。</p>
                      <Button
                        onClick={() => {
                          setLeft(true);
                          setLeftTab("templates");
                          setMobile("add");
                        }}
                      >
                        添加内容
                      </Button>
                    </div>
                  )}
                </div>
                <aside id="pitch-inspector" aria-label="页面检查器"
                  className={`${styles.right} ${!right ? styles.collapsed : ""} ${focusedCanvas ? styles.focusedAside : ""}`}
                >
                  <div className={styles.panelBody}>
                  <div className={styles.modeTabs} role="group" aria-label="检查器">
                    {inspectorTabs.map(({ id, label }) => (
                      <button type="button" key={id} aria-pressed={!chosen && inspector === id}
                        disabled={id === "assist" && !canGenerate} onClick={() => openInspector(id)}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {assistOpened && <div hidden={!!chosen || inspector !== "assist"}>
                    <AiAssist
                      key={detail.project.id}
                      currentPageRevision={currentPageRevision}
                      initialQuestion={assistSeed}
                      autoPlan={!!assistSeed}
                      city={detail.project.city}
                      projectVersion={detail.project.version}
                      onProposalGenerated={open}
                      onPlanClient={projectCanExportClient && !(objectPage === active && objectSelection.dirty) ? openClientCopy : undefined}
                      revision={{
                        detail, active: active ?? undefined, selected,
                        objectIds: objectPage && objectPage === active ? objectSelection.ids : [],
                        disabled: busy || saving || dirty || generationPending || conflict || (!!objectPage && objectSelection.dirty),
                        onApplied: (value, previous) => {
                          if (acceptReviewedChange(value, previous, "AI 修改已应用。")) setObjectPage(null);
                        },
                        onOpenData: (period) => {
                          setRefreshSuggestion(period ? { projectId: detail.project.id, period } : undefined);
                          openInspector("data");
                        },
                        onAppend: (receipt, expectedVersion) => {
                          if (current.current.detail?.project.id !== detail.project.id) return;
                          setTaskReadState(null);
                          setTask({ ...receipt, state: receipt.state === "completed" ? "processing" : receipt.state,
                            revisionBase: expectedVersion });
                        },
                      }}
                      call={call}
                      projectId={detail.project.id}
                      buildingIds={draft.context.buildingIds}
                      projectBuildingIds={detail.workspace.context.buildingIds}
                      period={draft.context.period}
                      language={draft.context.language}
                      admin={catalog?.scopes.some((s) => s.canAdmin) ?? false}
                      busy={busy || generationPending || conflict}
                      outlineCanResubmit={task?.outline && ["cancelled", "not_accepted"].includes(task.state)}
                      onGenerate={generate}
                      revisionDestination={catalog?.categories.find(c => c.system_code === "general" && c.enabled) &&
                        catalog.scopes.some(s => s.canAdmin && s.canMaintain && s.organizationId === detail.project.organization_id &&
                          (s.region === null || s.region === detail.project.region) && (s.city === null || s.city === detail.project.city) &&
                          (s.businessLine === null || s.businessLine === detail.project.business_line)) ? {
                            categoryId: catalog.categories.find(c => c.system_code === "general" && c.enabled)!.id,
                            scope: { organizationId: detail.project.organization_id, region: detail.project.region,
                              city: detail.project.city, businessLine: detail.project.business_line },
                          } : undefined}
                      canvasTarget={canvasRevisionTarget}
                      onCanvasSaved={result => { acceptReviewedChange(workspaceDetailSchema.parse(result), detail.project.version, "所选文字已保存。"); }}
                      onGenerateOutline={startOutline}
                      onExport={() => setExportTrigger((v) => v + 1)}
                    />
                  </div>}
                  {chosen ? (
                    <>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setChosen(null);
                          setRegeneratePageId(undefined);
                        }}
                      >
                        返回页面编辑
                      </Button>
                      <TemplateParameters
                        key={chosen.id + ":" + (regeneratePageId ?? "new")}
                        call={call}
                        template={chosen}
                        buildingIds={draft.context.buildingIds}
                        period={draft.context.period}
                        busy={rendering || busy || saving || generationPending || conflict}
                        onGenerate={part => generate(part, regeneratePageId)}
                        actionLabel={regeneratePageId ? "重新生成页面" : undefined}
                        initial={
                          regeneratePageId
                            ? (detail.workspace.page_settings[regeneratePageId]?.part as
                                | Generation["parts"][number]
                                | undefined)
                            : undefined
                        }
                      />
                    </>
                  ) : inspector === "assets" ? (
                    <AssetPicker key={detail.project.id} call={call} onAdd={addAssets} categories={catalog?.categories ?? []} projectId={detail.project.id}
                      busy={busy || addingAssets || generationPending || conflict || !canGenerate} />
                  ) : inspector === "properties" ? (
                    <div className={styles.properties}>
                      {page ? (
                        <>
                          <label>
                            页面标题
                            <input
                              value={propertyText(anchorFor()) ?? pageEdit?.title ?? page.content.title}
                              maxLength={160}
                              readOnly={needsRelayout()}
                              {...compositionProps}
                              onChange={event => editPropertyText(event.target.value)}
                            />
                          </label>
                          {(needsRelayout() || paragraphs.some(({ index }) => !paragraphAccess.locked.has(index) && needsRelayout(index))) &&
                            <Button variant="ghost" onClick={allowRelayout}>恢复自动布局后编辑文字</Button>}
                          {paragraphs.length > 0 && ((page.scene.pagination?.count ?? 1) > 1 ? (
                            <p>此内容已分页。请在素材库修改后重新生成整组。</p>
                          ) : <>
                            {!paragraphAccess.current && bindings.status === "loading" && <p role="status">正在核对正文的数据来源…</p>}
                            {!paragraphAccess.current && bindings.status !== "loading" && <div>
                              <p role="alert">{bindings.status === "error" ? bindings.message : "正文与数据绑定未能核对。"}</p>
                              <Button variant="ghost" onClick={bindings.retry}>重试读取绑定</Button>
                            </div>}
                            {paragraphAccess.current && paragraphAccess.locked.size > 0 && (() => {
                              const locked = paragraphs.filter(({ index }) => paragraphAccess.locked.has(index));
                              return <section className={styles.protectedCopy} aria-label="正式正文">
                                <p>{locked[0]?.block.text}</p>
                                <details>
                                  <summary>查看正式正文（{locked.length} 段）</summary>
                                  {locked.map(({ block, index }) => <p key={index}>{block.text}</p>)}
                                </details>
                                <Button variant="ghost" size="sm" onClick={() => { openInspector("data"); setSourceRequest(value => value + 1); }}>
                                  查看数据与来源
                                </Button>
                              </section>;
                            })()}
                            {(() => {
                              const editable = paragraphs.map((paragraph, i) => ({ ...paragraph, i }))
                                .filter(({ index }) => !paragraphAccess.locked.has(index) || paragraphAccess.retainedEditable.has(index));
                              const selectedParagraph = editable.find(({ index }) => objectSelection.ids.includes(anchorFor(index) ?? ""));
                              const current = selectedParagraph ?? editable[0];
                              const field = ({ block, index, i }: typeof editable[number]) => <label key={index}>
                                <span id={`${paragraphLabelPrefix}-${index}`}>正文 {i + 1}</span>
                                <textarea aria-labelledby={`${paragraphLabelPrefix}-${index}`} rows={2}
                                  maxLength={4000} readOnly={paragraphAccess.locked.has(index) || needsRelayout(index)}
                                  value={propertyText(anchorFor(index)) ?? pageEdit?.paragraphs?.[i] ?? block.text}
                                  {...compositionProps} onChange={paragraphAccess.locked.has(index) ? undefined : event => editPropertyText(event.target.value, index)} />
                              </label>;
                              const others = editable.filter(item => item !== current);
                              return <>
                                {current && field(current)}
                                {!!others.length && <details>
                                  <summary>更多可编辑正文（{others.length} 段）</summary>
                                  <div className={styles.propertyFields}>{others.map(field)}</div>
                                </details>}
                              </>;
                            })()}
                          </>)}
                          {canvasEditing && <div ref={setObjectInspector} />}
                          {libraryImages && (pictureTarget || selectedImageIndex !== undefined) && <ImageReplacement
                            key={`${active}:${pictureTarget?.openId ?? 0}:${selectedImageIndex ?? ""}`}
                            call={call} originals={libraryImages} pending={pageEdit?.images} selectedIndex={pictureTarget?.index ?? selectedImageIndex}
                            autoOpen={!!pictureTarget}
                            disabled={!canGenerate || busy || saving || generationPending || conflict ||
                              (objectPage === active && objectSelection.dirty) ||
                              !!(pageEdit?.objectMoves || pageEdit?.objectTexts || pageEdit?.objectOrder || pageEdit?.objectGroups)}
                            onChange={replacePageImages} />}
                        </>
                      ) : <p>选择页面以编辑属性。</p>}
                    </div>
                  ) : inspector === "data" ? (
                    <div className={styles.form}>
                      {page ? (
                        <>
                          {active === page.id && (
                            <DataRefresh key={`${detail.project.id}:${detail.project.version}`}
                              call={call} detail={detail} slideId={page.id} bindings={bindings}
                              suggestedPeriod={suggestedPeriod}
                              disabled={dirty || saving || busy || addingAssets || generationPending || conflict}
                              onApplied={(result, expectedVersion) => {
                                setRefreshSuggestion(undefined);
                                acceptReviewedChange(result, expectedVersion, "正式数据已更新。");
                              }}
                            />
                          )}
                          {detail.workspace.page_settings[page.id]?.part && !detail.workspace.page_settings[page.id]?.example && !detail.workspace.page_settings[page.id]?.kit && (
                            <Button
                              variant="secondary"
                              disabled={rendering || dirty || busy}
                              onClick={() => {
                                const part = detail.workspace.page_settings[
                                  page.id
                                ].part as Generation["parts"][number];
                                const id =
                                  part.mode === "dynamic"
                                    ? part.parameters.templateId
                                    : part.templateId;
                                setChosen(
                                  templates.find((t) => t.id === id) ?? null,
                                );
                                setRegeneratePageId(page.id);
                              }}
                            >
                              调整参数并重新生成
                            </Button>
                          )}
                          <PageSources content={page.content}
                            evidence={materialEvidence} openRequest={sourceRequest} audit={bindings.status === "ready" && bindings.data.projectVersion === detail.project.version
                              ? bindings.data.pages.find(item => item.id === page.id)?.audit : undefined} focus={materialFocus} onClear={() => setMaterialTarget(undefined)} />
                        </>
                      ) : <p>选择页面以查看数据和来源。</p>}
                      {buildingSearch && <details open={dataBuildingsOpen}
                        onToggle={event => setDataBuildingsOpen(event.currentTarget.open)}>
                        <summary>查找楼宇数据</summary>
                        {dataBuildingsOpen && <div className={styles.form}>
                          <BuildingPicker call={call} ids={buildingDataIds} disabled={busy || saving}
                            label="加入页面的楼宇" onChange={ids => setBuildingDataSelection({ projectId: detail.project.id, ids })} />
                          <Button variant="secondary"
                            disabled={!buildingDataIds.length || dataReviewDisabled}
                            onClick={() => reviewBuildingData({ kind: "buildings", buildingIds: buildingDataIds })}>
                            核对季度数据
                          </Button>
                          {(availableVisualActions.length > 0 || canPlanBuildings) && <details>
                            <summary>楼宇资料页</summary>
                            <div className={styles.form}>
                              {canPlanBuildings && <Button variant="ghost" disabled={dataReviewDisabled}
                                onClick={planSelectedBuildings}>{buildingProposalPresets[selectedBuildingScenario].label}</Button>}
                              {availableVisualActions.map(({ templateId, label }) => <Button key={templateId} variant="ghost"
                                disabled={dataReviewDisabled}
                                onClick={() => void run(() => generate({ mode: "dynamic",
                                  parameters: defaultDynamicParameters(templateId, buildingDataIds, draft.context.period),
                                }))}>{label}</Button>)}
                            </div>
                          </details>}
                          {(leaseTransactions || leaseIndustry) && buildingDataIds.length > 0 && <BuildingLeaseReview
                            key={draft.context.period} buildingIds={buildingDataIds} period={draft.context.period}
                            transactions={leaseTransactions} industry={leaseIndustry} disabled={dataReviewDisabled}
                            onReview={reviewBuildingData} />}
                        </div>}
                      </details>}
                      <details open={projectSettingsOpen} onToggle={event => setProjectSettingsOpen(event.currentTarget.open)}>
                        <summary>项目设置</summary>
                        <ContextFields buildingSearch={buildingSearch && projectSettingsOpen} call={call} value={draft.context}
                          onChange={(value) => edit((d) => ({ ...d, context: value }))} />
                      </details>
                    </div>
                  ) : inspector === "design" ? (
                    <div className={styles.form}>
                      {canGenerate && selected.length > 1 && <BatchLayout
                        key={`${detail.project.id}:${detail.project.version}:${selected.join(",")}`}
                        call={call} detail={detail} selected={selected}
                        disabled={dirty || saving || busy || generationPending || conflict || (objectPage === active && objectSelection.dirty)}
                        onApplied={(result, version) => acceptReviewedChange(result, version, "所选页面的布局已更新。")} />}
                      {page && <>
                          <label>
                            页面布局
                            <select
                              disabled={page.scene.elements.some(element => element.editorId)}
                              value={pageEdit?.layoutId ?? page.scene.layoutId}
                              onChange={(e) =>
                                editPage({
                                  layoutId: e.target.value as LayoutId,
                                  variant: "standard",
                                })
                              }
                            >
                              {LAYOUTS.filter((l) =>
                                page.content.blocks.every((b) =>
                                  l.kinds.includes(b.kind),
                                ),
                              ).map((l) => (
                                <option key={l.id} value={l.id}>
                                  {l.zh}
                                </option>
                              ))}
                            </select>
                          </label>
                          {active === page.id && !page.scene.elements.some(element => element.editorId) && (
                            <LayoutVariants key={`${detail.project.version}:${page.id}`} call={call}
                              projectId={detail.project.id} pageIndex={detail.slides.indexOf(page)}
                              layoutId={pageEdit?.layoutId ?? page.scene.layoutId}
                              value={pageEdit?.variant ?? page.scene.variant ?? "standard"}
                              disabled={dirty || saving || busy || generationPending || conflict}
                              onChange={variant => editPage({ variant })} />
                          )}
                      </>}
                      <label>
                            整套设计主题
                            <select
                              value={JSON.stringify([
                                draft.themeId,
                                draft.themeVersion,
                              ])}
                              onChange={(e) => {
                                const [themeId, themeVersion] = JSON.parse(
                                  e.target.value,
                                ) as [string, number];
                                edit((d) => ({ ...d, themeId, themeVersion }));
                              }}
                            >
                              {catalog?.themes.map((t) => (
                                <option
                                  key={t.id}
                                  value={JSON.stringify([
                                    t.id,
                                    t.current_version,
                                  ])}
                                >
                                  {themeLabel(t.id)}
                                </option>
                              ))}
                            </select>
                          </label>
                    </div>
                  ) : null}
                  </div>
                </aside>
              </div>
            </>
          )}
        </>
      )}
      {handoff && catalog && !buildingProposal && !createOpen && !clientProposal && <HandoffReview source={handoff} call={call} theme={catalog.themes[0]} destination={handoff.destination}
        grants={grants.flatMap(scope => scope.region && scope.city && scope.businessLine
          ? [{ organizationId: scope.organizationId, region: scope.region, city: scope.city, businessLine: scope.businessLine }] : [])}
        buildingProposals={{ scenarios: availableBuildingProposals, open: setBuildingProposal }}
        onOpen={async id => { discardStoredHandoff(); await open(id); }} onClose={closeHandoff} />}
      {photoTarget && detail && photoTarget.projectId === detail.project.id && photoTarget.version === detail.project.version &&
        photoTarget.pageId === active && <PhotoReplacementPicker key={`${photoTarget.pageId}:${photoTarget.objectId}:${photoTarget.version}`}
          call={call} detail={detail} pageId={photoTarget.pageId} objectId={photoTarget.objectId} onClose={() => setPhotoTarget(undefined)}
          onApplied={(result, expectedVersion) => {
            if (acceptReviewedChange(result, expectedVersion, "楼宇照片已更换。")) setObjectPage(null);
          }} />}
      {buildingProposal && buildingPreset && <Dialog open dismissible={!proposalGenerating} title={buildingPreset.label} size="md"
        onOpenChange={value => { if (!value) setBuildingProposal(undefined); }}>
        <div className={`${styles.studio} ${styles.form}`}>
          <ProposalPreview key={buildingProposal.period} call={call} city={buildingProposal.scope.city}
            question={buildingPreset[buildingProposal.language]} language={buildingProposal.language} period={buildingProposal.period}
            buildingIds={buildingProposal.buildingIds} initialQuestion={buildingPreset[buildingProposal.language]} disabled={busy}
            buildingScenario={buildingProposal.scenario}
            onBuildingPeriodChange={period => setBuildingProposal({ ...buildingProposal, period })}
            onPlanClient={canPlanClient(buildingProposal.scope) ? question => {
              const { scope, buildingIds, period, language } = buildingProposal;
              openBriefProjectSettings(question, "client", scope, { buildingIds, period, language });
              setBuildingProposal(undefined);
            } : undefined}
            createProject={input => createScopedProposalProject(input, buildingProposal.scope)}
            onGenerating={setProposalGenerating} onGenerated={async id => {
              discardStoredHandoff();
              await open(id);
              setBuildingProposal(undefined);
              closeHandoff();
            }} />
        </div>
      </Dialog>}
      {homeProposal && homeGrant && <Dialog open dismissible={!proposalGenerating} title="核对提案" size="md"
        onOpenChange={(value) => { if (!value) setHomeProposal(""); }}
        footer={<div className={styles.actions}>
          <Button variant="ghost" disabled={proposalGenerating} onClick={() => openBriefProjectSettings(homeProposal)}>
            打开项目设置
          </Button>
        </div>}>
        <div className={`${styles.studio} ${styles.form}`}>
          <p>{homeProposal}</p>
          <ProposalPreview call={call} city={homeGrant.city ?? undefined}
            question={homeProposal} language="zh" period="" buildingIds={[]}
            initialQuestion={homeProposal} disabled={busy} createProject={createHomeProposalProject}
            onPlanClient={canPlanClient(homeGrant) ? question => openBriefProjectSettings(question, "client", homeGrant) : undefined}
            onGenerating={setProposalGenerating} onGenerated={async (id) => {
              await open(id);
              setHomeProposal("");
              setBrief("");
            }} />
        </div>
      </Dialog>}
      {clientProposal && <Dialog open title="核对对客提案" size="lg" dismissible={!proposalGenerating}
        onOpenChange={value => { if (!value) setClientProposal(undefined); }}>
        <div className={`${styles.studio} ${styles.form}`}>
          <ClientProposal key={clientProposal.projectId} projectId={clientProposal.projectId} question={clientProposal.question}
            call={call} onGenerating={setProposalGenerating} onGenerated={async id => {
              if (handoff) discardStoredHandoff();
              await open(id);
              if (handoff) closeHandoff();
              setClientProposal(undefined);
            }} />
        </div>
      </Dialog>}
      <Dialog
        open={createOpen}
        onOpenChange={(value) => {
          setCreateOpen(value);
          if (!value) { setCreationBrief(""); setCreationEntryScope(undefined); setCreateAudience("internal"); }
        }}
        title="新建 Pitch"
        size="md"
        footer={
          <Button
            disabled={busy || !name.trim() || !creationScope || (createAudience === "client" && !canCreateClient)}
            onClick={() =>
              void run(async () => {
                if (current.current.detail) await flush();
                if (!creationScope || (createAudience === "client" && !canCreateClient))
                  throw new Error("请核对提案用途及业务范围授权。");
                const value = workspaceDetailSchema.parse(
                    await call(
                      {
                        action: "create",
                        projectId: crypto.randomUUID(),
                        title: name.trim(),
                        scope: {
                          organizationId: creationScope.organizationId,
                          region: creationScope.region,
                          city: creationScope.city,
                          businessLine: creationScope.businessLine,
                        },
                        themeId: "colliers-default-v1",
                        themeVersion: 2,
                        context,
                      },
                      true,
                    ),
                  );
                accept(value);
                setCreateOpen(false);
                setPanel("quick");
                setLeft(true);
                setRight(true);
                setFocusedCanvas(false);
                setLeftTab(createFromBrief ? "pages" : "templates");
                setInspector(createFromBrief ? "assist" : "properties");
                setAssistOpened(createFromBrief);
                setMobile(chosen || createFromBrief ? "edit" : "add");
                setAssistSeed(creationBrief);
                if (createAudience === "client") {
                  setAssistOpened(false);
                  setClientProposal({ projectId: value.project.id, question: creationBrief || undefined });
                }
                if (createFromBrief) setBrief(value => value.trim() === creationBrief ? "" : value);
                setCreationBrief("");
                setCreationEntryScope(undefined);
                setCreateAudience("internal");
                setName("");
              })
            }
          >
            创建
          </Button>
        }
      >
        <div className={`${styles.studio} ${styles.form}`}>
          <label>
            Pitch 名称
            <input
              autoFocus
              value={name}
              maxLength={160}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            所属区域
            <select
              value={creationScopes[scopeIndex] ? scopeIndex : 0}
              onChange={(e) => setScopeIndex(+e.target.value)}
            >
              {creationScopes.map((g, i) => (
                <option key={i} value={i}>
                  {g.region} · {g.city} · {g.businessLine}
                </option>
              ))}
            </select>
          </label>
          {(canCreateClient || createAudience === "client") && (
            <label>
              提案用途
              <select value={createAudience} onChange={e => setCreateAudience(e.target.value === "client" ? "client" : "internal")}>
                <option value="internal">内部使用</option>
                <option value="client" disabled={!canCreateClient}>对客使用</option>
              </select>
            </label>
          )}
          {createAudience === "client" && !canCreateClient && <p role="status">请选有对客授权的业务范围和中文。</p>}
          <label>
            语言
            <select
              value={context.language}
              onChange={(e) =>
                setContext((v) => ({
                  ...v,
                  language: e.target.value as "zh" | "en",
                }))
              }
            >
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </label>
          <details>
            <summary>更多项目设置（可选）</summary>
            <ContextFields
              buildingSearch={buildingSearch}
              call={call}
              value={context}
              onChange={setContext}
            />
          </details>
          {!grants.length && <p>当前没有可生成页面的区域授权。</p>}
        </div>
      </Dialog>
      <Dialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        title="添加自定义图文"
        footer={
          <Button
            disabled={busy || !custom.title.trim() || !custom.body.trim()}
            onClick={() =>
              void run(async () => {
                const saved = await flush();
                accept(
                  workspaceDetailSchema.parse(
                    await call(
                      {
                        action: "custom",
                        projectId: saved.project.id,
                        expectedVersion: saved.project.version,
                        title: custom.title,
                        body: custom.body,
                        ...(custom.imageId
                          ? {
                              image: {
                                id: custom.imageId,
                                version: custom.imageVersion,
                                alt:
                                  media.find((m) => m.id === custom.imageId)
                                    ?.alt ?? "用户选择图片",
                              },
                            }
                          : {}),
                      },
                      true,
                    ),
                  ),
                );
                setCustomOpen(false);
                setCustom({
                  title: "",
                  body: "",
                  imageId: "",
                  imageVersion: 1,
                });
              })
            }
          >
            添加页面
          </Button>
        }
      >
        <div className={`${styles.studio} ${styles.form}`}>
          <label>
            自定义标题
            <input
              value={custom.title}
              maxLength={160}
              onChange={(e) =>
                setCustom((v) => ({ ...v, title: e.target.value }))
              }
            />
          </label>
          <label>
            自定义正文
            <textarea
              rows={8}
              maxLength={12000}
              value={custom.body}
              onChange={(e) =>
                setCustom((v) => ({ ...v, body: e.target.value }))
              }
            />
          </label>
          <label>
            配图（可选）
            <select
              value={custom.imageId}
              onChange={(e) =>
                setCustom((v) => ({
                  ...v,
                  imageId: e.target.value,
                  imageVersion:
                    media.find((m) => m.id === e.target.value)?.version ?? 1,
                }))
              }
            >
              <option value="">无配图</option>
              {media.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.alt || "企业图片"}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Dialog>
      <Dialog
        open={!!confirmation}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
        title={confirmation?.title ?? "确认操作"}
        footer={
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await confirmation?.run();
                setConfirmation(null);
              })
            }
          >
            继续
          </Button>
        }
      >
        <p className={styles.studio}>{confirmation?.body}</p>
      </Dialog>
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen} title="历史版本">
        <ul className={`${styles.studio} ${styles.rows}`}>
          {detail?.history.map((h) => (
            <li key={h.version}>
              <span>
                {new Date(h.created_at).toLocaleString("zh-CN")} · 版本{" "}
                {h.version}
              </span>
              <Button
                disabled={busy || dirty || rendering}
                variant="secondary"
                onClick={() =>
                  void run(async () => {
                    if (detail)
                      accept(
                        workspaceDetailSchema.parse(
                          await call(
                            {
                              action: "restore",
                              projectId: detail.project.id,
                              expectedVersion: detail.project.version,
                              revision: h.version,
                            },
                            true,
                          ),
                        ),
                      );
                    setHistoryOpen(false);
                  })
                }
              >
                恢复
              </Button>
            </li>
          ))}
        </ul>
        {!detail?.history.length && <p>保存编辑后可恢复历史版本。</p>}
      </Dialog>
    </div>
  );
}
function ContextFields({
  call,
  value,
  onChange,
  buildingSearch,
}: {
  buildingSearch: boolean;
  call: Call;
  value: Draft["context"];
  onChange: (value: Draft["context"]) => void;
}) {
  return (
    <div className={styles.form}>
      {buildingSearch && (
        <BuildingPicker
          call={call}
          ids={value.buildingIds}
          onChange={(buildingIds) => onChange({ ...value, buildingIds })}
        />
      )}{" "}
      {[
        ["client", "客户名称"],
        ["business", "业务类型"],
        ["period", "默认季度"],
      ].map(([key, label]) => (
        <label key={key}>
          {label}
          <input
            placeholder={key === "period" ? "2026-Q3" : undefined}
            value={value[key as "client" | "business" | "period"]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
          />
        </label>
      ))}
      <label>
        页面语言
        <select
          value={value.language}
          onChange={(e) =>
            onChange({ ...value, language: e.target.value as "zh" | "en" })
          }
        >
          <option value="zh">中文</option>
          <option value="en">English</option>
        </select>
      </label>
      <label>
        项目说明
        <textarea
          rows={3}
          value={value.notes}
          maxLength={2000}
          onChange={(e) => onChange({ ...value, notes: e.target.value })}
        />
      </label>
    </div>
  );
}
