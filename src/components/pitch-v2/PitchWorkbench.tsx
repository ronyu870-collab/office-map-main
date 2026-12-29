'use client';

import { withRequestTimeout } from '@/src/lib/requestTimeout';

import { useDraftTarget, useDraftEntry } from '@/src/hooks/useDraftTarget';
import Link from 'next/link';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRight, CheckCircle2, ChevronLeft, House } from 'lucide-react';
import { ZodError } from 'zod';
import { isPublicationHandoff, type PitchHandoffNavigation } from '@/src/lib/pitch-shared/handoff-navigation';
import { paginateCandidatePages } from '@/src/lib/pitch-v2/candidate-pages';
import { canRegeneratePitchSlide, preserveEditedPages, retainsRegeneratedPitchSource, retryPropertyCleanup } from '@/src/lib/pitch-v2/regenerate';
import { orderPitchRegeneration, runPitchDeckPages } from '@/src/lib/pitch-v2/per-slide-runner';
import { pitchHandoffPrompt } from '@/src/lib/pitch-v2/handoff';
import type { PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { pitchOutlinePlanSchema, type OutlineBuildingCandidate, type PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { isBusinessPitchDeck } from '@/src/lib/pitch-v2/business-slides';
import type { PitchGenerationOutline, PitchSlideReady } from '@/src/lib/pitch-v2/generation-stream';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { truncateTitleSegment } from '@/src/lib/pageTitle';
import type { RefinePitchRequest, RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchRefineProgress } from '@/src/lib/pitch-v2/refine-stream';
import type { PersistedRefineTurn } from '@/src/lib/pitch-v2/refine-history';
import { pitchDeckSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';
import { backgroundJournal } from '@/src/lib/pitch-v2/draft-background';
import { createPitchDraftStore, type PitchDraft, type PitchDraftCloudStatus, type PitchDraftRecovery, type PitchDraftContent,
  type PitchDraftStep, type PitchDraftSyncResult } from '@/src/lib/pitch-v2/draft-store';
import { createPitchDraftCloud } from '@/src/lib/pitch-v2/draft-cloud';
import { mergeBriefMaterials, privatePitchPattern } from '@/src/lib/pitch-v2/brief-material';
import { withPitchUploadedPhotos } from '@/src/lib/pitch-v2/uploaded-photos';
import { cleanPitchText, MAX_PITCH_BRIEF_LENGTH } from '@/src/lib/pitch-v2/intake';
import { interviewQuestion, isInterviewQuestionId } from '@/src/lib/pitch-v2/interview-questions';
import { pitchInterviewResponseSchema, type PitchInterviewProgress } from '@/src/lib/pitch-v2/interview-contract';
import { CanvasDraft } from './CanvasDraft';
import { usePitchBriefDraft } from './usePitchBriefDraft';
import { StudioStart } from './StudioStart';
import { StudioOutline } from './StudioOutline';
import ui from './studio.module.css';
import { formDraft } from '@/src/lib/drafts/registry';
import { Dialog } from '@/src/components/ui/Dialog';
import { Button } from '@/src/components/ui/Button';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { useTeamSlides } from './useTeamSlides';
import { ProtectedReasonDialog } from '@/src/components/drafts/ProtectedReasonDialog';
import { PitchDraftArchive } from './PitchDraftArchive';
import { ApprovedPitchProjects } from './ApprovedPitchProjects';
import { defaultStudioTheme } from './TemplatePicker';
import { GuidedInterview, type InterviewAction, type StudioRequestStage } from './GuidedInterview';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { markdownSource } from '@/src/lib/pitch-v2/markdown-deck';
import { isNonOfficePitchScenario, type NonOfficePitchScenario } from '@/src/lib/pitch-v2/scenarios';
import { PitchLoadingScreen } from './PitchLoadingScreen';
import { PitchGenerationPreview, PitchStudioV2Preview } from './PitchStudioV2Preview';
import type { AuthorizedBuildingPhoto } from './SlideCanvas';
import { pitchHeaders, pitchPrepareRegeneration, pitchRefineStream, pitchRequest } from './client';
import styles from './workbench.module.css';

const sensitiveNotice = '含敏感信息，已暂停保存。移除后可继续。';
const loginRevokedNotice = '当前登录已更新，请重新登录后继续同步，草稿已保存在本机';
const sessionOnlyStatus = '浏览器暂时无法保存，草稿仅保留在当前页面';
function subscribeNetwork(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

const syncedNotice = '已同步云端草稿（刚刚）';

function ConfirmedSyncTime() {
  const [minutes, setMinutes] = useState(0);
  useEffect(() => {
    const checked = Date.now();
    const timer = window.setInterval(() => setMinutes(Math.floor((Date.now() - checked) / 60_000)), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (minutes < 1) return syncedNotice;
  const age = minutes < 60 ? minutes + '分钟前' : Math.floor(minutes / 60) + '小时前';
  return '已同步云端草稿（' + age + '）';
}
type LinkedDraft = { id: string; view: PitchDraftContent; updatedAt?: number };
const clearedOfficeSource = { pinnedBuildingIds: undefined, aiEvidence: undefined, handoff: undefined, projectId: undefined };

function readDraftLocation() {
  return new URL(window.location.href).searchParams.get('draft');
}

function writeDraftLocation(id: string | null, replace = false) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('draft', id);
  else {
    url.searchParams.delete('draft');
    url.searchParams.delete('project');
    url.searchParams.delete('fromProject');
    url.searchParams.delete('language');
    if (url.hash.startsWith('#add-to-pitch=')) url.hash = '';
  }
  if (url.href === window.location.href) return;
  if (replace) window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  else window.history.pushState(null, '', url.pathname + url.search + url.hash);
}

function hasOfficeSource(draft: Pick<PitchDraftContent, keyof typeof clearedOfficeSource>) {
  return Boolean(draft.pinnedBuildingIds?.length || draft.aiEvidence || draft.handoff || draft.projectId);
}

function briefScenario(draft: PitchDraftContent) {
  const attachments = draft.attachments ?? [];
  if (draft.selectedScenario) return draft.selectedScenario;
  if (!draft.prompt.trim() && !draft.attachments?.length && !draft.projectId && !draft.handoff) return 'site-selection';
  const materials = attachments.flatMap(file => file.text ? [{ text: file.text, name: file.name }] : []);
  const inferred = pitchIntent([draft.prompt, ...materials.map(file => file.text)].join('\n'), undefined, undefined,
    !hasOfficeSource(draft)).scenario;
  if (markdownSource(draft.prompt, materials) && inferred === 'general-business') return 'general-business';
  if (hasOfficeSource(draft)) return 'site-selection';
  return inferred;
}

function draftScenario(draft: PitchDraftContent) {
  return (!draft.briefChanged ? draft.plan?.scenario : undefined) ?? draft.interview?.scenario ?? briefScenario(draft);
}

function hasOutlineHandoff(plan?: PitchOutlinePlan) {
  return Boolean(plan && (hasOfficeSource(plan) || plan.handoffFingerprint));
}

function internalOutline(plan: PitchOutlinePlan, scenario: NonOfficePitchScenario): PitchOutlinePlan {
  const clean = { ...plan, scenario };
  delete clean.projectId;
  delete clean.handoff;
  delete clean.handoffFingerprint;
  return clean;
}

function clearStaleInternalSource(draft: PitchDraftContent): PitchDraftContent {
  const scenario = draft.selectedScenario ?? (isNonOfficePitchScenario(draft.scenario) ? draft.scenario : draftScenario(draft));
  if (!isNonOfficePitchScenario(scenario) || !(hasOfficeSource(draft) || hasOutlineHandoff(draft.plan)
    || hasOutlineHandoff(draft.generatedFrom) || draft.interview?.prepared && hasOfficeSource(draft.interview.prepared))) return draft;
  const stalePlan = draft.plan?.scenario && draft.plan.scenario !== scenario;
  const staleDeck = draft.deck && !isBusinessPitchDeck({
    title: draft.deck.title, scenario: draft.deck.scenario ?? draft.generatedFrom?.scenario,
  });
  if (stalePlan || staleDeck) {
    return { ...draft, ...clearedOfficeSource, selectedScenario: scenario, step: 'brief', interview: undefined, plan: undefined,
      deck: undefined, activeSlideId: undefined, generatedFrom: undefined, regenerationCheckpoint: undefined,
      refineHistory: undefined, matchesPlan: false };
  }
  // Older drafts can carry an interview (including its prepared request) across scenarios.
  return { ...draft, ...clearedOfficeSource, selectedScenario: scenario, interview: undefined,
    regenerationCheckpoint: undefined,
    plan: draft.plan && internalOutline(draft.plan, scenario),
    generatedFrom: draft.generatedFrom && internalOutline(draft.generatedFrom, scenario),
    language: draft.language ?? draft.interview?.language ?? draft.handoff?.language,
    step: draft.step === 'interview' ? 'brief' : draft.step };
}

function newDraft(handoff?: PitchHandoffNavigation | null, projectId?: string, language = handoff?.language): PitchDraftContent {
  const source = handoff?.source;
  const pinnedBuildingIds = source?.kind === 'buildings' ? source.buildingIds
    : source?.kind === 'stacking-plan' ? [source.buildingId] : undefined;
  const aiEvidence = source?.kind === 'ai-evidence' && !source.turnId ? source : undefined;
  const prompt = pitchHandoffPrompt(handoff, projectId, language);
  if (isPublicationHandoff(handoff)) return { id: crypto.randomUUID(), title: '季报单图', prompt,
    scenario: 'quarterly-brief', selectedScenario: 'quarterly-brief', pageCount: 1, mode: 'guided',
    step: 'brief', handoff: handoff ?? undefined, projectId, language };
  return { id: crypto.randomUUID(), title: '未命名演示', scenario: pinnedBuildingIds?.length || aiEvidence || projectId || handoff ? 'site-selection' : pitchIntent(prompt).scenario, mode: 'guided', step: 'brief', prompt,
    pinnedBuildingIds, aiEvidence, handoff: handoff ?? undefined, projectId, language };
}

function hasDraftContent(draft: PitchDraftContent) {
  return Boolean(draft.prompt.trim() || draft.pinnedBuildingIds?.length || draft.attachments?.length || draft.attachmentIssues?.length || draft.plan || draft.deck);
}

function namedDraft(draft: PitchDraftContent): PitchDraftContent {
  return {
    ...draft,
    title: (draft.deck?.title.trim() || draft.plan?.title.trim() || (draft.title !== '未命名演示' && draft.title) || draft.prompt.trim().split(/\n/)[0] || draft.title).slice(0, 72),
    scenario: draftScenario(draft),
  };
}

function briefSource(draft: PitchDraftContent) {
  const privatePrompt = privatePitchPattern.test(draft.prompt);
  const safe = cleanPitchText(draft.prompt);
  const prompt = safe.text.slice(0, MAX_PITCH_BRIEF_LENGTH);
  const materials = draft.attachments ?? [];
  const uploadedPhotoCount = materials.filter(file => file.photo).length;
  const facts = materials.map(file => file.material);
  const scenario = draftScenario(draft);
  const internal = isNonOfficePitchScenario(scenario);
  const privateBrief = privatePrompt || safe.privateMaterial || safe.redactedContact
    || facts.some(material => material.review?.includes('private-boundary'));
  if (privateBrief) facts.push({ markets: [], quotes: [], review: ['private-boundary'] });
  const source = markdownSource(prompt, materials.flatMap(({ name, text }) => text ? [{ name, text }] : []));
  return {
    prompt,
    privateBrief: privateBrief ? true as const : undefined,
    modelWithheld: privateBrief && !prompt && !materials.some(file => cleanPitchText(file.text ?? '').text)
      ? true as const : undefined,
    briefMaterial: !internal && facts.length ? mergeBriefMaterials(facts) : undefined,
    ...(internal ? clearedOfficeSource : {
      pinnedBuildingIds: draft.pinnedBuildingIds, aiEvidence: draft.aiEvidence, handoff: draft.handoff, projectId: draft.projectId,
    }),
    language: draft.language, tone: draft.tone, scenario: draft.selectedScenario ?? scenario, pageCount: draft.pageCount ?? (internal && source ? undefined : pitchIntent(prompt).pageCount ?? 12),
    ...(scenario === 'general-business' && { documentMode: Boolean(source)
      ? draft.documentMode ?? (materials.length || prompt.length > 280 ? 'faithful' as const : 'enrich' as const) : 'enrich' as const }),
    commercialSources: !internal,
    themeId: draft.themeId ?? (scenario === 'general-business' ? undefined : defaultStudioTheme),
    intake: {
      ...(internal && uploadedPhotoCount && { uploadedPhotoCount }),
      answers: [
        ...(draft.audience?.trim() ? [{ id: scenario === 'general-business' ? 'general-audience' : 'audience', value: draft.audience.trim() }] : []),
        ...(draft.emphasis?.trim() ? [{ id: 'general-focus', value: draft.emphasis.trim() }] : []),
      ],
      materials: materials.flatMap(({ name, text, updatedAt, redaction }) => text ? [{ name, text, updatedAt, ...(redaction && { redaction }) }] : []),
    },
  };
}

function TeamDraftRecovery({ userId, organization, close }: { userId: string; organization: string; close: () => void }) {
  const team = useTeamSlides(userId, organization, true);
  const [message, setMessage] = useState('');
  return <Dialog open title="待同步的团队范例" size="md" dismissible={!team.busy} onOpenChange={open => { if (!open) close(); }}>
    <FormDraftPanel draft={team.draft} />
    <p>只恢复个人暂存的版式。核对后逐页选择是否同步到团队。</p>
    {team.items.filter(item => team.localIds.includes(item.id)).map(item =>
      <div className={styles.recoveryNotice} key={item.id}>
        <span>{item.slide.title}</span>
        <Button variant="secondary" disabled={!team.sync || team.busy || team.draft.offered || !!team.draft.cloud.cloud?.conflict_count}
          onClick={() => void team.sync?.(item.id).then(result => setMessage(result ?? '请核对当前账号。'))
            .catch(() => setMessage('同步失败，仍可在这里重试。'))}>同步到团队</Button>
      </div>)}
    {message && <p role="status">{message}</p>}
  </Dialog>;
}

export function PitchWorkbench({ userId, canManage = false, handoff: incomingHandoff, projectId, initialLanguage }: {
  userId: string; canManage?: boolean; handoff?: PitchHandoffNavigation | null; projectId?: string; initialLanguage?: PitchLanguage }) {
  const handoff = !canManage && incomingHandoff?.source.kind === 'stacking-plan' ? undefined : incomingHandoff;
  const cloud = useMemo(() => createPitchDraftCloud(userId, pitchHeaders), [userId]);
  const store = useMemo(() => createPitchDraftStore(userId, cloud, canManage), [userId, cloud, canManage]);
  const [draft, setDraft] = useState(() => newDraft(handoff, projectId, initialLanguage));
  const draftRef = useRef(draft);
  const [recent, setRecent] = useState<PitchDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [home, setHome] = useState(true);
  const [approvedProjectsOpen, setApprovedProjectsOpen] = useState(false);
  const resumeProject = useDraftTarget();
  const requestedProject = resumeProject?.form === 'pitchShare' ? resumeProject.parts[0] :
    resumeProject?.form === 'pitchProjects' && ['selection', 'materials'].includes(resumeProject.parts[0]) ? resumeProject.parts[1] : undefined;
  const validProject = requestedProject && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestedProject);
  useDraftEntry('pitchShare', () => {
    if (!validProject) return false;
    setApprovedProjectsOpen(true);
    return true;
  });
  useDraftEntry('pitchProjects', () => {
    if (!validProject && requestedProject !== 'home') return false;
    setApprovedProjectsOpen(true);
    return true;
  });
  const [teamRecovery, setTeamRecovery] = useState<string>();
  const [renaming, setRenaming] = useState<PitchDraft>();
  useDraftEntry('pitchRename', target => {
    if (!ready || renaming) return false;
    const item = recent.find(row => formDraft('pitchRename', row.id).draftId === target.draft_id);
    if (!item || (store.draftScope(item.id) ?? 'colliers-china') !== target.organization_id) return false;
    setRenaming(item);
    return true;
  });
  const [archivesOpen, setArchivesOpen] = useState(false);
  const queuedHistory = useRef(false);
  const [edition, setEdition] = useState(0);
  const manualRetries = useRef(new Set<string>());
  const draftUndo = useRef<{ before: PitchDraftContent[]; after: PitchDraftContent[] }>({ before: [], after: [] });
  const generatedSelection = useRef<string | undefined>(undefined);
  const [generatingDeck, setGeneratingDeck] = useState<{ outline: PitchGenerationOutline; pages: Map<string, PitchSlideReady>; writing: ReadonlySet<string>; retrying: ReadonlySet<string> }>();
  const [stage, setStage] = useState<StudioRequestStage | null>(null);
  const [changing, setChanging] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const switching = useRef(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [cloudStatus, setCloudStatus] = useState<PitchDraftCloudStatus>({ conflicts: [], rejections: [], localOnly: [], pending: [] });
  const [linkUnavailable, setLinkUnavailable] = useState(false);
  const offline = useSyncExternalStore(subscribeNetwork, () => !navigator.onLine, () => false);
  const [syncing, setSyncing] = useState(false);
  const backoff = useRef(0);
  const [retryingCloud, setRetryingCloud] = useState(false);
  const linkedDraft = useRef<LinkedDraft | null>(null);
  const cloudStatusRequest = useRef(0);
  const [recovered, setRecovered] = useState(false);
  const [archivedInput, setArchivedInput] = useState(false);
  const saved = useRef<PitchDraftContent | null>(null);
  const pending = useRef<PitchDraftContent | null>(null);
  const recovery = useRef<{ snapshot: PitchDraftContent; content: PitchDraftContent;
    journal?: PitchDraftRecovery | Promise<PitchDraftRecovery | undefined> } | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(false);
  const importedHash = useRef('');
  const entry = useRef(draft);
  const { plan, deck, generatedFrom, step, pinnedBuildingIds: pins, aiEvidence: ai, interview } = draft;
  const activeDeckTitle = !home
    ? truncateTitleSegment(
      deck?.title?.trim() || plan?.title?.trim() || (draft.title !== '未命名演示' ? draft.title : ''),
      14,
    )
    : null;
  useDocumentTitle(activeDeckTitle ? [activeDeckTitle, 'PPT'] : ['PPT Studio']);
  const visibleDrafts = recent.filter(hasDraftContent);
  const busy = Boolean(stage);
  const canResumeDeck = Boolean(deck && draft.matchesPlan);
  const sourceLabel = ai || draft.handoff?.source.kind === 'ai-evidence' ? '已带入 Colliers AI 查询结果' : pins ? '已带入选择的 ' + pins.length + ' 栋楼'
    : draft.handoff || draft.projectId ? '已带入来源与查询条件' : undefined;

  const openDraft = useCallback((next: PitchDraftContent, status: string, updatedAt?: number) => {
    draftUndo.current = { before: [], after: [] };
    const clean = clearStaleInternalSource(next);
    const scenario = clean.generatedFrom?.scenario;
    const view = clean.deck && !clean.deck.scenario && scenario ? { ...clean, deck: { ...clean.deck, scenario } } : clean;
    saved.current = clean === next ? view : next;
    draftRef.current = view;
    linkedDraft.current = updatedAt === undefined ? null : { id: next.id, view, updatedAt };
    setDraft(view);
    setEdition(value => value + 1);
    setSaveStatus(status);
    setLinkUnavailable(false);
    setHome(false);
  }, []);

  const invalidateCloudStatus = useCallback(() => { cloudStatusRequest.current++; }, []);
  const recordCloudStatus = useCallback(async (task: Promise<PitchDraftSyncResult | undefined>) => {
    const sequence = ++cloudStatusRequest.current;
    setSyncing(true);
    const result = await task.catch(() => undefined);
    if (mounted.current && cloudStatusRequest.current === sequence) setSyncing(false);
    if (!result || !mounted.current || cloudStatusRequest.current !== sequence) return;
    setCloudStatus({ failure: result.failure, reasons: result.reasons, conflicts: result.conflicts, localOnly: result.localOnly, rejections: result.rejections,
      pending: result.pending, confirmed: result.confirmed });
    return result;
  }, []);

  const watchCloudWrite = useCallback((id?: string) => {
    if (!cloud) return;
    if (id) setCloudStatus(previous => ({
      ...previous,
      pending: previous.pending.includes(id) ? previous.pending : [...previous.pending, id],
      rejections: previous.rejections.filter(rejected => rejected !== id),
    }));
    void recordCloudStatus(store.pushPendingCloud());
  }, [cloud, recordCloudStatus, store]);

  const syncDrafts = useCallback(async () => {
    const target = linkedDraft.current;
    const result = await recordCloudStatus(store.syncCloud());
    if (!result || !mounted.current) return;
    setRecent(result.drafts);
    const targetStillOpen = () => target && linkedDraft.current === target && readDraftLocation() === target.id
      && draftRef.current === target.view && !pending.current && !switching.current && !request.current;
    if (!target || !targetStillOpen()) return;

    if (target.updatedAt !== undefined) {
      const refreshed = result.drafts.find(item => item.id === target.id);
      if (refreshed && refreshed.updatedAt > target.updatedAt && store.acceptCloudRefresh(refreshed)) {
        openDraft(refreshed, '已自动保存', refreshed.updatedAt);
      }
      return;
    }

    const lookup = await store.lookupDraft(target.id);
    if (!mounted.current || !targetStillOpen()) return;
    if (lookup.status === 'unavailable') {
      setLinkUnavailable(true);
    } else if (lookup.status === 'found') {
      store.acceptDraftVersion(lookup.draft, lookup.revision);
      openDraft(lookup.draft, '已自动保存', lookup.draft.updatedAt);
    } else {
      linkedDraft.current = null;
      setLinkUnavailable(false);
      writeDraftLocation(null, true);
      setError('未找到这份草稿');
    }
  }, [openDraft, recordCloudStatus, store]);

  async function retryCloudSync() {
    backoff.current = 0;
    setRetryingCloud(true);
    try { await syncDrafts(); }
    finally { if (mounted.current) setRetryingCloud(false); }
  }

  useEffect(() => {
    mounted.current = true;
    const incoming = Boolean(handoff || projectId || initialLanguage);
    importedHash.current = handoff ? window.location.hash : '';
    let cancelled = false;
    let restoring = true;

    async function restore() {
      try {
        const { drafts: list, recovered, archivedInput, cloudStatus } = await store.restoreDrafts();
        if (cancelled) return;
        setRecent(list);
        setRecovered(recovered);
        setArchivedInput(archivedInput);
        if (cloudStatus) setCloudStatus(cloudStatus);
        const requestedId = readDraftLocation();
        const active = incoming ? undefined : list.find(item => item.id === requestedId);
        if (active) {
          openDraft(active, store.hasSessionOnlyDrafts() ? sessionOnlyStatus : '已自动保存', active.updatedAt);
        } else if (incoming) {
          let initial = entry.current;
          if (isPublicationHandoff(handoff)) {
            try {
              const plan = pitchOutlinePlanSchema.parse(await pitchRequest('plan', { ...briefSource(initial), authoring: 'guided' }));
              if (cancelled) return;
              initial = { ...initial, plan, step: 'outline', title: plan.title, language: plan.language };
            } catch {
              if (cancelled) return;
              setError('暂时无法读取季报单图，请确认权限后重试。');
            }
          } else if (handoff?.source.kind === 'ai-evidence' && handoff.source.turnId) {
            try {
              const preview = await pitchRequest<Pick<PitchDraftContent, 'prompt' | 'pinnedBuildingIds' | 'selectedScenario'>>(
                'plan', { previewHandoff: handoff });
              if (cancelled) return;
              initial = { ...initial, ...preview };
            } catch {
              if (cancelled) return;
              setError('未能读取问答摘要。生成大纲时会再次核对来源。');
            }
          }
          openDraft(initial, '');
          saved.current = null;
          writeDraftLocation(draftRef.current.id, true);
        } else {
          saved.current = entry.current;
          if (requestedId) linkedDraft.current = { id: requestedId, view: draftRef.current };
        }
      } catch {
        if (cancelled) return;
        saved.current = incoming ? null : entry.current;
        setHome(!incoming);
        setSaveStatus('暂时无法读取草稿');
      }
      if (!cancelled) {
        restoring = false;
        setReady(true);
        void syncDrafts().catch(() => undefined);
      }
    }
    void restore();
    function syncOnResume() {
      if (navigator.onLine && !restoring && !cancelled) void syncDrafts().catch(() => undefined);
    }
    window.addEventListener('online', syncOnResume);
    window.addEventListener('focus', syncOnResume);
    return () => {
      mounted.current = false;
      cancelled = true;
      invalidateCloudStatus();
      request.current?.abort();
      request.current = null;
      window.removeEventListener('online', syncOnResume);
      window.removeEventListener('focus', syncOnResume);
    };
  }, [handoff, projectId, initialLanguage, invalidateCloudStatus, openDraft, store, syncDrafts]);

  useEffect(() => {
    if (!cloudStatus.pending.length) backoff.current = 0;
    if (!cloud || offline || syncing || !cloudStatus.pending.length || backoff.current >= 3
      || cloudStatus.failure === 'expired' || cloudStatus.failure === 'revoked' || cloudStatus.failure === 'denied') return;
    const timer = window.setTimeout(() => {
      backoff.current++;
      void syncDrafts().catch(() => undefined);
    }, [10_000, 30_000, 60_000][backoff.current]);
    return () => window.clearTimeout(timer);
  }, [cloud, cloudStatus.pending, cloudStatus.failure, offline, syncing, syncDrafts]);

  const flush = useCallback(() => {
    const snapshot = pending.current;
    if (!snapshot) return queue.current;
    const task = queue.current.catch(() => undefined).then(async () => {
      if (pending.current !== snapshot) return;
      const staged = recovery.current?.snapshot === snapshot ? recovery.current : undefined;
      const journal = await staged?.journal;
      if (pending.current !== snapshot) return;
      await store.saveDraft(staged?.content ?? namedDraft(snapshot), journal);
      if (mounted.current) watchCloudWrite(snapshot.id);
      const sessionOnly = store.hasSessionOnlyDrafts();
      if (pending.current === snapshot) {
        if (journal && !sessionOnly) store.clearRecovery(journal);
        recovery.current = undefined;
        pending.current = null;
        saved.current = snapshot;
        if (mounted.current) setSaveStatus(sessionOnly ? sessionOnlyStatus : '已自动保存');
      }
      if (!sessionOnly && mounted.current && snapshot.id === entry.current.id && window.location.hash === importedHash.current) {
        const url = new URL(window.location.href);
        if (importedHash.current.startsWith('#add-to-pitch=')) url.hash = '';
        if (entry.current.projectId) {
          url.searchParams.delete('project');
          url.searchParams.delete('fromProject');
        }
        if (entry.current.language) url.searchParams.delete('language');
        if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      }
      if (mounted.current) {
        const list = await store.listDrafts().catch(() => undefined);
        if (list && mounted.current) setRecent(list);
      }
    }).catch(failure => {
      if (mounted.current) setSaveStatus(failure instanceof Error && failure.message === 'DRAFT_SENSITIVE_INPUT' ? sensitiveNotice : '草稿未保存');
      throw failure;
    });
    queue.current = task;
    return task;
  }, [store, watchCloudWrite]);

  const wasHome = useRef(home);
  useEffect(() => {
    if (!wasHome.current && home) document.getElementById('studio-start-heading')?.focus();
    wasHome.current = home;
  }, [home]);

  useEffect(() => () => { void flush().catch(() => undefined); }, [flush]);

  useEffect(() => {
    if (!ready || saved.current === draft) return;
    pending.current = draft;
    setSaveStatus('正在保存…');
    const timer = window.setTimeout(() => void flush().catch(() => undefined), 800);
    return () => window.clearTimeout(timer);
  }, [draft, flush, ready]);

  useEffect(() => {
    if (saveStatus !== '正在保存…' && saveStatus !== '草稿未保存' && saveStatus !== sensitiveNotice && saveStatus !== sessionOnlyStatus) return;
    function protect(event: BeforeUnloadEvent) {
      if (!pending.current && !store.hasSessionOnlyDrafts()) return;
      event.preventDefault();
      event.returnValue = '';
    }
    function saveWhenHidden() {
      if (document.visibilityState === 'hidden') void flush().catch(() => undefined);
    }
    function leavingPage() {
      // pagehide can terminate a worker before it returns. Rebuild the last
      // journal synchronously on that path only, never on a canvas keystroke.
      const staged = recovery.current;
      if (staged && staged.snapshot === pending.current && staged.journal instanceof Promise) {
        staged.journal = store.stageRecovery(staged.content);
      }
    }
    window.addEventListener('pagehide', leavingPage);
    window.addEventListener('beforeunload', protect);
    document.addEventListener('visibilitychange', saveWhenHidden);
    return () => {
      window.removeEventListener('pagehide', leavingPage);
      window.removeEventListener('beforeunload', protect);
      document.removeEventListener('visibilitychange', saveWhenHidden);
    };
  }, [flush, saveStatus, store]);

  const edit = useCallback((patch: Partial<PitchDraftContent>, saveNow = false, replace?: PitchDraftContent) => {
    if (patch.step && patch.step !== draftRef.current.step) draftUndo.current = { before: [], after: [] };
    if (!replace && ('deck' in patch || 'plan' in patch || patch.briefChanged || 'attachments' in patch)) {
      patch = { regenerationCheckpoint: undefined, ...patch };
    }
    const next = replace ?? { ...draftRef.current, ...patch };
    draftRef.current = next;
    pending.current = next;
    const content = namedDraft(next);
    const journal = store.stageEdit(content, backgroundJournal);
    recovery.current = { snapshot: next, content, journal };
    if (journal instanceof Promise) void journal.then(ticket => {
      if (recovery.current?.journal === journal) recovery.current.journal = ticket;
    });
    setDraft(next);
    if (saveNow) void flush().catch(() => undefined);
  }, [flush, store]);
  function recordDraftEdit(action: () => void) {
    const previous = draftRef.current;
    action();
    if (draftRef.current === previous || draftRef.current.step !== previous.step) return;
    const past = draftUndo.current.before;
    draftUndo.current = { before: [...past.slice(-39), previous], after: [] };
  }
  function travelDraft(redo: boolean) {
    if (busy || changing || reading) return;
    const history = draftUndo.current;
    const target = (redo ? history.after : history.before).pop();
    if (!target || target.id !== draftRef.current.id || target.step !== draftRef.current.step) return;
    (redo ? history.before : history.after).push(draftRef.current);
    edit({}, true, target);
  }
  const editDeck = useCallback((deck: PitchDeck) => {
    const current = draftRef.current;
    if (current.deck === deck) return;
    const oldPlan = current.plan;
    const structureChanged = deck.slides.length !== current.deck?.slides.length
      || deck.slides.some((slide, index) => slide.id !== current.deck?.slides[index]?.id);
    if (!structureChanged || !oldPlan || deck.scenario !== 'general-business') {
      edit({ deck });
      return;
    }
    const originals = new Map(oldPlan.slides.map(slide => [slide.id, slide]));
    const slides = deck.slides.map(({ id, kind, title, variant, subtitle, speakerNotes }) => ({
      ...originals.get(id), id, kind, variant, title,
      purpose: (subtitle || speakerNotes || originals.get(id)?.purpose || title).slice(0, 300).trim(),
    }));
    const pageCount = deck.generation?.targetPageCount ?? (current.deck?.generation?.targetPageCount === undefined
      ? current.pageCount : current.generatedFrom?.pageCount ?? current.pageCount);
    edit({ deck, pageCount, plan: { ...oldPlan, title: deck.title, pageCount, slides } }, true);
  }, [edit]);
  const editActiveSlide = useCallback((activeSlideId: string) => {
    const current = draftRef.current;
    const previous = current.deck?.slides.find(slide => slide.id === current.activeSlideId) ?? current.deck?.slides[0];
    if (previous?.id !== activeSlideId) edit({ activeSlideId });
  }, [edit]);
  const editRefineHistory = useCallback((refineHistory: PersistedRefineTurn[]) => {
    if (JSON.stringify(draftRef.current.refineHistory ?? []) !== JSON.stringify(refineHistory)) edit({ refineHistory });
  }, [edit]);
  const protectDraftFromRefresh = useCallback(() => { linkedDraft.current = null; }, []);
  const readDraftMaterial = useCallback((active: boolean) => {
    if (active) linkedDraft.current = null;
    setReading(active);
  }, []);
  function editBrief(patch: Partial<PitchDraftContent>) {
    const current = draftRef.current;
    if (current.id !== draft.id || switching.current) return;
    if (Object.keys(patch).length === 1 && 'attachmentIssues' in patch) {
      edit(patch, true);
      return;
    }
    if (home) { setHome(false); writeDraftLocation(current.id); }
    if (patch.language) patch = { ...patch, languageLocked: true };
    if (Object.entries(patch).every(([key, value]) => current[key as keyof PitchDraftContent] === value)) return;
    const sourceChanged = 'prompt' in patch || 'attachments' in patch;
    if (sourceChanged && !current.languageLocked && !patch.languageLocked) patch = { ...patch, language: undefined };
    const prior = current.interview;
    if (patch.documentMode) {
      const documentMode = patch.documentMode;
      edit({ documentMode, matchesPlan: false, plan: current.plan && { ...current.plan, documentMode },
        interview: prior?.prepared ? { ...prior, prepared: { ...prior.prepared, documentMode } } : prior }, true);
      setError('');
      return;
    }
    const next = { ...current, ...patch };
    const before = draftScenario(current);
    const after = briefScenario(next);
    patch = { ...patch, scenario: after };
    const promptChangedScenario = 'prompt' in patch && !next.selectedScenario && next.prompt.trim()
      && (after !== 'site-selection' || briefScenario({ ...next, ...clearedOfficeSource }) === 'site-selection');
    const documentAttachmentChanged = 'attachments' in patch && (before === 'general-business' || after === 'general-business');
    if (before !== after && ('selectedScenario' in patch || promptChangedScenario || documentAttachmentChanged)) {
      edit({ ...patch, ...(isNonOfficePitchScenario(after) || patch.selectedScenario ? clearedOfficeSource : {}), step: 'brief', interview: undefined, plan: current.generatedFrom,
        briefChanged: true, matchesPlan: false },
      Boolean(hasOfficeSource(current) || current.interview || current.plan || current.deck));
      setError('');
      return;
    }
    if (patch.themeId) {
      const themeId = patch.themeId;
      const plan = current.plan && { ...current.plan, themeId };
      const prepared = prior?.prepared && { ...prior.prepared, themeId };
      edit({ ...patch, plan, interview: prior && { ...prior, prepared },
        matchesPlan: current.matchesPlan && current.plan?.themeId === themeId });
      setError('');
      return;
    }
    let interview: PitchInterviewProgress | undefined;
    if (prior && patch.language) {
      const language = patch.language;
      const translate = (questions: PitchInterviewProgress['questions']) => questions.map(question =>
        !question.dynamic && isInterviewQuestionId(question.id) ? interviewQuestion(question.id, language) : question);
      interview = { ...prior, language, prepared: undefined, notices: [], questions: translate(prior.questions),
        firstRoundQuestions: prior.firstRoundQuestions && translate(prior.firstRoundQuestions) };
    } else if (prior && ('pageCount' in patch || 'audience' in patch)) {
      const prepared = prior.prepared;
      const audience = (id: string) => /^(?:general-)?audience$/.test(id);
      interview = { ...prior, prepared: prepared && {
        ...prepared, pageCount: 'pageCount' in patch ? patch.pageCount : prepared.pageCount,
        intake: 'audience' in patch ? {
          materials: prepared.intake?.materials ?? [],
          answers: [...prepared.intake?.answers.filter(answer => !audience(answer.id)) ?? [],
            ...briefSource(next).intake?.answers.filter(answer => audience(answer.id)) ?? []].slice(-16),
        } : prepared.intake,
      } };
    } else if (prior && patch.attachments && (after !== 'general-business' || !markdownSource(next.prompt,
      patch.attachments.flatMap(file => file.text ? [{ name: file.name, text: file.text }] : [])))) {
      interview = { ...prior, prepared: undefined, notices: [] };
    }
    edit({ ...patch, interview, plan: current.generatedFrom, briefChanged: true, matchesPlan: false });
    setError('');
  }

  const organizationId = store.draftScope(draft.id);
  useDraftEntry('pitchExample', target => {
    if (!ready || target.draft_id !== formDraft('pitchExample', 'pending').draftId ||
      (organizationId ?? 'colliers-china') !== target.organization_id || target.owner_id !== userId) return false;
    setTeamRecovery(target.organization_id);
    return true;
  });
  useDraftEntry(['pitchEditor', 'pitchCanvas'], target => {
    if (!ready || home || draft.id !== target.parts[0] || target.organization_id !== organizationId) return false;
    if (target.form === 'pitchCanvas' && !draft.deck) return false;
    const next = target.form === 'pitchCanvas' ? 'deck' : 'brief';
    if (step !== next && !(next === 'brief' && step === 'interview')) {
      // Merely selecting the editor must not create a business save or regenerate a slide.
      const view: PitchDraftContent = { ...draft, step: next };
      draftRef.current = view;
      setDraft(view);
    }
    return true;
  });
  const briefDraft = usePitchBriefDraft({ draft, organizationId, edit, change: editBrief,
    enabled: ready && !home && (draft.step === 'brief' || draft.step === 'interview' || !!draft.pendingOriginalIds?.length) });

  function cancelRequest() {
    request.current?.abort();
    request.current = null;
    setStage(null);
    setGeneratingDeck(undefined);
    setError('');
  }

  function openStep(next: PitchDraftStep) {
    if (draftRef.current.step === next || switching.current) return;
    cancelRequest();
    setReading(false);
    edit({ step: next }, true);
  }

  function followBrowser() {
    if (switching.current) {
      queuedHistory.current = true;
      return;
    }
    const id = readDraftLocation();
    void manage(id ? 'continue' : 'home', id ?? undefined, true);
  }

  const onBrowserNavigation = useEffectEvent(followBrowser);
  useEffect(() => {
    if (!ready) return;
    const onPopState = () => onBrowserNavigation();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [ready]);

  async function renameDraft(item: PitchDraft, title: string) {
    if (title === item.title) return;
    const lookup = await store.lookupDraft(item.id);
    if (lookup.status !== 'found' || lookup.draft.updatedAt !== item.updatedAt) {
      throw new Error('草稿已有更新，请刷新后再重命名。');
    }
    store.acceptDraftVersion(lookup.draft, lookup.revision);
    await store.saveDraft({ ...item, title, regenerationCheckpoint: undefined,
      deck: item.deck && { ...item.deck, title }, plan: item.plan && { ...item.plan, title, manualTitle: true } });
    watchCloudWrite(item.id);
    setRecent(await store.listDrafts());
  }

  async function manage(action: 'home' | 'new' | 'continue' | 'copy' | 'delete' | 'rename', id?: string, fromHistory = false) {
    if (switching.current) return;
    if (action === 'new' && home && !linkedDraft.current && !hasDraftContent(draftRef.current)) {
      setHome(false);
      writeDraftLocation(draftRef.current.id);
      return;
    }
    if (action === 'delete' && !window.confirm('归档这份演示草稿？之后可从已归档草稿中恢复。')) return;
    if (!fromHistory && action === 'continue' && !home && id === draftRef.current.id) return;
    if (request.current && (action === 'copy' || action === 'delete' && id !== draftRef.current.id)) return;
    switching.current = true;
    if (action === 'home' || action === 'new' || action === 'continue') {
      linkedDraft.current = null;
      setLinkUnavailable(false);
    }
    cancelRequest();
    if (action === 'home' || action === 'new' || action === 'continue') setReading(false);
    setChanging(true);
    try {
      await flush();
      await briefDraft.waitLocal();
      if (queuedHistory.current) return;
      if (action === 'rename' && id) {
        setRenaming(recent.find(row => row.id === id));
      }
      if (action === 'copy' && id) {
        const copy = await store.duplicateDraft(id);
        if (copy) watchCloudWrite(copy.id);
      }
      if (action === 'delete' && id) {
        await store.deleteDraft(id, recent.find(item => item.id === id)?.updatedAt);
        watchCloudWrite();
      }
      if (action === 'new' || action === 'continue') {
        let lookup = action === 'continue' && id ? await store.lookupDraft(id) : undefined;
        if (lookup?.status === 'unavailable' && id && id !== draftRef.current.id) {
          await recordCloudStatus(store.syncCloud());
          if (queuedHistory.current) return;
          lookup = await store.lookupDraft(id);
        }
        const persisted = lookup?.status === 'found' ? lookup.draft : undefined;
        if (persisted) await store.setActiveDraftId(persisted.id);
        if (queuedHistory.current) return;
        if (lookup?.status === 'found') store.acceptDraftVersion(lookup.draft, lookup.revision);
        const blank = id === draftRef.current.id && !hasDraftContent(draftRef.current) ? draftRef.current : undefined;
        const next = action === 'new' ? newDraft() : persisted ?? blank;
        if (next) {
          openDraft(next, persisted ? '已自动保存' : '', persisted?.updatedAt);

          if (!fromHistory) writeDraftLocation(next.id);
        } else {
          setHome(true);
          if (lookup?.status === 'unavailable' && id) {
            linkedDraft.current = { id, view: draftRef.current };
            setLinkUnavailable(true);
            if (!fromHistory) writeDraftLocation(id);
          } else {
            writeDraftLocation(null, true);
            setError('未找到这份草稿');
          }
        }
      } else if (action === 'home' || action === 'delete' && !home && id === draftRef.current.id) {
        openDraft(newDraft(), '');
        setHome(true);
        if (!fromHistory) writeDraftLocation(null);
      }
      if (store.hasSessionOnlyDrafts()) setSaveStatus(sessionOnlyStatus);
      setRecent(await store.listDrafts());
    } catch (failure) {
      setError(failure instanceof Error && failure.message === '草稿已更新，请核对后再归档。'
        ? failure.message : '当前草稿尚未保存，请保留本页并重试。');
    } finally {
      switching.current = false;
      setChanging(false);
      if (queuedHistory.current) {
        queuedHistory.current = false;
        followBrowser();
      }
    }
  }

  const handleSyncBuildings = useCallback(async (currentDeck: PitchDeck, buildingIds: string[], signal: AbortSignal) => {
    const result = await pitchRequest<{ deck: PitchDeck; candidates: OutlineBuildingCandidate[]; summary: string }>('sync', {
      deck: currentDeck,
      buildingIds,
    }, signal);
    signal.throwIfAborted();
    const parsedDeck = pitchDeckSchema.parse(result.deck);
    const prev = draftRef.current;
    edit({
      generatedFrom: prev.generatedFrom ? { ...prev.generatedFrom, candidates: result.candidates } : undefined,
      plan: prev.plan ? { ...prev.plan, candidates: result.candidates } : undefined,
    });
    return { deck: parsedDeck, summary: result.summary };
  }, [edit]);

  const handleRefine = useCallback(async (input: RefinePitchRequest, signal: AbortSignal, onProgress?: (event: PitchRefineProgress) => void) => {
    const current = draftRef.current;
    const origin = current.generatedFrom ?? current.plan;
    const scenario = input.deck.scenario ?? origin?.scenario ?? briefScenario(current);
    const fromDraft = briefSource(current);
    const includeOriginal = !input.gapPath && (scenario === 'general-business' || origin?.intake?.materials.length
      || fromDraft.intake?.materials.length);
    const currentAnswers = fromDraft.intake?.answers ?? [];
    const sourceAnswers = new Map([...origin?.intake?.answers ?? [], ...currentAnswers].map(answer => [answer.id, answer]));
    const documentSource = includeOriginal ? {
      prompt: fromDraft.prompt || origin?.prompt || input.deck.title,
      intake: { answers: [...sourceAnswers.values()].slice(-16),
        materials: fromDraft.intake?.materials.length ? fromDraft.intake.materials : origin?.intake?.materials ?? [] },
      pageCount: input.deck.generation?.targetPageCount ?? current.pageCount ?? origin?.pageCount ?? current.interview?.prepared?.pageCount,
      documentMode: current.documentMode ?? origin?.documentMode,
      modelWithheld: origin?.modelWithheld,
    } : undefined;
    const payload = { ...input, scenario, documentSource };
    const result = onProgress ? await pitchRefineStream(payload, onProgress, signal)
      : await pitchRequest<RefinePitchResult>('refine', payload, signal);
    signal.throwIfAborted();
    return { ...result, deck: pitchDeckSchema.parse(result.deck) };
  }, []);

  const loadBuildingPhotos = useCallback(async (buildingIds: string[], signal: AbortSignal) => {
    if (!buildingIds.length) return [];
    const result = await pitchRequest<{ photos: AuthorizedBuildingPhoto[] }>(
      'photos?buildingIds=' + encodeURIComponent(buildingIds.join(',')), undefined, signal,
    );
    return result.photos ?? [];
  }, []);

  async function generate(current: PitchDraftContent, plan: PitchOutlinePlan, signal: AbortSignal, guided = false) {
    const resumeInitial = !current.regenerationCheckpoint && current.deck && current.deck.slides.length <= plan.slides.length
      && !current.matchesPlan && !current.briefChanged
      && current.deck.generation?.targetPageCount === plan.slides.length
      && JSON.stringify(pitchOutlinePlanSchema.safeParse(current.generatedFrom).data) === JSON.stringify(pitchOutlinePlanSchema.parse(plan)) ? current.deck : undefined;
    const revised = current.deck && !resumeInitial ? pitchDeckSchema.parse(current.deck) : undefined;
    const retained = revised?.slides.filter(page => !canRegeneratePitchSlide(page)) ?? [];
    const retainedDeck = revised && retained.length ? { ...revised, slides: retained } : undefined;
    const checkpoint = revised && current.regenerationCheckpoint;
    if (revised && !checkpoint && !window.confirm(retainedDeck ? '按新大纲更新未锁定页面，保留锁页和原位置。继续生成？'
      : '按新大纲更新成稿，保留未改动页的精修内容。继续生成？')) return;
    const scenario = current.selectedScenario ?? plan.scenario ?? draftScenario(current);
    let confirmed = isNonOfficePitchScenario(scenario) ? internalOutline(plan, scenario) : { ...plan };
    if (scenario === 'general-business') confirmed.documentMode = plan.documentMode ?? briefSource(current).documentMode ?? 'enrich';
    if (revised) confirmed = orderPitchRegeneration(confirmed, revised, current.generatedFrom);
    setStage(scenario === 'general-business' ? confirmed.documentMode === 'faithful' ? '正在按原稿排版…' : 'AI 正在充实内容并排版…'
      : guided ? '正在生成整套 PPT…' : '正在核对资料、生成方案…');
    generatedSelection.current = undefined;
    manualRetries.current.clear();
    const progress = (event: import('@/src/lib/pitch-v2/generation-stream').PitchGenerationProgress) => {
      if (signal.aborted) return;
      if (event.type === 'evidence_ready') setStage('正在生成整套 PPT…');
      if (event.type === 'outline_ready') setGeneratingDeck({ outline: event.outline, pages: new Map(), writing: new Set(), retrying: new Set() });
      if (event.type === 'slide_writing') {
        setGeneratingDeck(previous => previous && { ...previous, writing: new Set(previous.writing).add(event.slideId) });
      }
      if (event.type === 'slide_retrying') {
        setGeneratingDeck(previous => previous && { ...previous, retrying: new Set(previous.retrying).add(event.slideId) });
      }
      if (event.type === 'slide_ready') {
        generatedSelection.current ??= event.slideId;
        setGeneratingDeck(previous => previous && { ...previous, pages: new Map(previous.pages).set(event.slideId, event) });
      }
    };
    const approvedRetained = retainedDeck && await pitchPrepareRegeneration(confirmed, retainedDeck, signal);
    const preparedRevision = approvedRetained && approvedRetained !== retainedDeck ? approvedRetained.sourceReceipt?.split('.').at(-1) : undefined;
    const staged = checkpoint?.preparedRevision === preparedRevision ? checkpoint : undefined;
    const jobId = staged?.jobId ?? (resumeInitial ? current.generationJobId : undefined) ?? crypto.randomUUID();
    const retainedIds = new Set(retained.map(page => page.id));
    const failedIds = (deck?: PitchDeck) => new Set(deck?.slides.flatMap(page =>
      !retainedIds.has(page.id) && page.generationStatus === 'failed' ? [page.id] : []));
    const run: Parameters<typeof runPitchDeckPages>[0] = {
      plan: confirmed, jobId, signal, retainedDeck: approvedRetained, onProgress: progress,
      generate: (page, signal) => pitchRequest('generate-slide', page, signal),
      checkpoint: async deck => {
        if (draftRef.current.id !== current.id) throw Error('草稿已切换。');
        if (revised) edit({ regenerationCheckpoint: { jobId, deck, preparedRevision } });
        else edit({ plan: confirmed, generatedFrom: confirmed, generationJobId: jobId, deck, step: 'outline', briefChanged: undefined,
          matchesPlan: false, refineHistory: undefined });
        // edit() already holds the page in memory and stages its recovery copy.
        // Preserve sequential checkpoints when storage is healthy. A blocked
        // disk or unavailable draft cloud must not stop the next page request.
        await withRequestTimeout(100, signal, flush).catch(() => signal.throwIfAborted());
        signal.throwIfAborted();
        if (draftRef.current.id !== current.id) throw Error('草稿已切换。');
      },
    };
    let generated = await runPitchDeckPages({ ...run, resume: staged?.deck ?? resumeInitial, retryPageIds: failedIds(staged?.deck) });
    signal.throwIfAborted();
    if (revised) {
      const retryPageIds = new Set([...failedIds(generated)].filter(id => manualRetries.current.has(id)));
      if (retryPageIds.size) generated = await runPitchDeckPages({ ...run, resume: generated, retryPageIds });
    } else {
      for (const id of manualRetries.current) {
        const original = generated.slides.find(page => page.id === id);
        if (!original || !canRegeneratePitchSlide(original) || !generated.generation?.fallbackPageIds?.includes(id)) continue;
        try {
          const retry = pitchDeckSchema.parse(await pitchRequest('generate', { plan: confirmed, deck: generated, retrySlideId: id, jobId }, signal));
          signal.throwIfAborted();
          if (!retainsRegeneratedPitchSource(generated, retry)) continue;
          const updated = retry.slides.find(page => page.id === id);
          generated = updated && updated.generationStatus !== 'failed' && !retry.generation?.fallbackPageIds?.includes(id)
            ? retry : retryPropertyCleanup(generated, retry, id)?.(generated) ?? generated;
        } catch { signal.throwIfAborted(); } // Keep the completed deck if an optional manual retry fails.
      }
    }
    signal.throwIfAborted();
    const failures = failedIds(generated).size;
    if (revised && failures) {
      throw new Error(failures + ' 页未能生成，当前成稿已保留。重试时将继续生成这些页面。');
    }
    if (revised && current.generatedFrom) {
      generated = preserveEditedPages(revised, generated, current.generatedFrom, confirmed);
    }
    const next = isNonOfficePitchScenario(scenario)
      ? withPitchUploadedPhotos(generated, confirmed, current.attachments ?? []) : generated;
    const approvedPages = new Map(approvedRetained?.slides.map(page => [page.id, page]));
    const original = revised && { ...revised, slides: revised.slides.map(page => approvedPages.get(page.id) ?? page) };
    if (approvedRetained && original && !retainsRegeneratedPitchSource(original, next)) {
      throw new Error('重新生成未能保留锁页位置、内容或来源。当前成稿已保留。');
    }
    edit({ plan: confirmed, deck: next, generatedFrom: confirmed, generationJobId: jobId, language: confirmed.language, tone: confirmed.tone,
      pageCount: current.pageCount ?? confirmed.pageCount, matchesPlan: true, briefChanged: undefined, step: 'deck', activeSlideId: generatedSelection.current, refineHistory: undefined }, true);
    setEdition(value => value + 1);
  }

  async function submit(action?: InterviewAction) {
    if (request.current || switching.current || reading) return;
    linkedDraft.current = null;

    const previous = draftRef.current;
    const current = clearStaleInternalSource(previous);
    if (current !== previous) edit(current, true);
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setError('');
    try {
      if (current.step === 'interview' || current.step === 'brief') {
        if (!current.prompt.trim() && !current.attachments?.length && !current.pinnedBuildingIds?.length) return;
        if (home) { setHome(false); writeDraftLocation(current.id); }
        if (current.plan && !current.briefChanged && !action) { edit({ step:'outline' },true); return; }
        const source = briefSource(current);
        const progress = current.interview;
        let intake = progress?.prepared;
        if (progress && !intake && (action || progress.answers.length)) {
          setStage('正在阅读资料…');
          const response = pitchInterviewResponseSchema.parse(await pitchRequest('interview', {
            ...source, askedQuestionIds: progress.askedQuestionIds, answers: progress.answers,
            round: 2, skip: action !== 'continue',
          }, signal));
          signal.throwIfAborted();
          if (response.status === 'questions' && action === 'continue') {
            edit({ step: 'interview', interview: { ...progress,
              reviewingFirstRound: undefined, firstRoundQuestions: progress.firstRoundQuestions ?? progress.questions,
              round: response.round, questions: response.questions, notices: response.notices,
              askedQuestionIds: [...new Set([...progress.askedQuestionIds, ...response.questions.map(item => item.id)])].slice(-8),
            } }, true);
            return;
          }
          intake = response.planInput;
          edit({ interview: { ...progress, prepared: intake, notices: response.notices } }, true);
        }
        setStage('正在整理大纲…');
        const prepared = intake ?? {...source,authoring:'guided',
          prompt:source.prompt || source.intake.materials[0]?.name || '按已选楼宇制作商办提案'};
        const plan = pitchOutlinePlanSchema.parse(await pitchRequest('plan',prepared,signal));
        signal.throwIfAborted();
        edit({plan,language:plan.language,tone:plan.tone,pageCount:current.pageCount ?? plan.pageCount,
          step:'outline',briefChanged:undefined,matchesPlan:false},true);
      } else if (current.step === 'outline') {
        const checked = pitchOutlinePlanSchema.safeParse(current.plan);
        if (!checked.success) throw new Error('请补全方案标题、每页标题和要点，并检查测算条件。');
        if (current.deck && current.matchesPlan) { edit({ step: 'deck' }, true); return; }
        await generate(current, paginateCandidatePages(checked.data), signal);
      }
    } catch (failure) {
      if (!signal.aborted) {
        const malformed = failure instanceof ZodError || failure instanceof SyntaxError;
        setError(malformed ? '没能打开生成的内容。草稿已保留，请重试。'
          : failure instanceof Error && failure.name === 'TimeoutError' ? '生成时间较长，草稿已保留，请稍后重试。'
          : failure instanceof Error && !(failure instanceof TypeError) && /[\u4e00-\u9fff]/.test(failure.message) && !/[a-f0-9]{32,}|\b(?:SQL|RPC|HTTP)\b/i.test(failure.message) ? failure.message : '连接中断，草稿已保留。请检查网络后重试。');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setStage(null);
        setGeneratingDeck(undefined);
      }
    }
  }

  if (!ready) return <PitchLoadingScreen />;

  const showingDeck = step === 'deck' || !!generatingDeck;
  const navigationLocked = changing || !!generatingDeck;
  const conflictNotice = '草稿在另一设备已更新，本机版本已保留。可复制草稿继续编辑。';
  const rejectionNotice = cloudStatus.reasons?.[draft.id] === 'size' ? '草稿超出同步大小，请减少图片或附件。'
    : cloudStatus.reasons?.[draft.id] === 'quota' ? '云端草稿已满，请先整理旧草稿。'
    : cloudStatus.reasons?.[draft.id] === 'invalid' ? '草稿内容校验未通过，请检查后重试。'
    : '草稿已保存在本机，修改后会再次同步。';
  const formerTeamNotice = '原团队的草稿已保存在本机。';
  const pendingCloudNotice = offline ? '离线暂存本机，联网后自动同步'
    : syncing ? '正在同步云端草稿…'
    : cloudStatus.failure === 'expired' ? '登录已过期，重新登录后可继续同步'
    : cloudStatus.failure === 'revoked' ? loginRevokedNotice
    : cloudStatus.failure === 'denied' ? '当前账号暂无云端草稿权限，内容已保存在本机'
    : cloudStatus.failure === 'timeout' ? '同步超时，已存本机，可重试'
    : '云端暂不可用，已存本机';
  const currentPending = cloudStatus.pending.includes(draft.id);
  const cloudNotice = store.hasSessionOnlyDrafts() ? sessionOnlyStatus
    : cloudStatus.failure === 'revoked' ? loginRevokedNotice
    : cloudStatus.failure === 'denied' ? '当前账号暂无云端草稿权限'
    : cloudStatus.failure === 'expired' ? '登录已过期，重新登录后可继续同步'
    : linkUnavailable ? '暂时无法读取云端草稿。'
    : cloudStatus.conflicts.length ? conflictNotice : cloudStatus.rejections.length ? rejectionNotice
    : cloudStatus.localOnly.length ? formerTeamNotice : cloudStatus.pending.length ? pendingCloudNotice : undefined;
  const currentSaveStatus = saveStatus !== '已自动保存' ? saveStatus
    : cloudStatus.conflicts.includes(draft.id) ? conflictNotice
    : cloudStatus.rejections.includes(draft.id) ? rejectionNotice
    : cloudStatus.localOnly.includes(draft.id) ? formerTeamNotice
    : draft.pendingOriginalIds?.length ? '有原件待同步' : currentPending ? pendingCloudNotice
    : cloudStatus.confirmed?.includes(draft.id) ? syncedNotice : saveStatus;
  const savedSuccessfully = currentSaveStatus === '已自动保存' || currentSaveStatus === syncedNotice;
  const retryLabel = retryingCloud ? '正在重试…' : '重试同步';
  const workspaceNavigation = <header className={ui.nav} data-canvas={showingDeck || undefined}>
    <div className={ui.navLead}>
      <Link href="/" prefetch={false} className={ui.backHome}>
        <ChevronLeft size={16} aria-hidden="true" />返回首页
      </Link>
      <span className={ui.navDivider} aria-hidden="true" />
      <button className={ui.home} disabled={navigationLocked} type="button" onClick={() => void manage('home')}>
        <House size={16} aria-hidden="true" />PPT 草稿列表
      </button>
    </div>
    <nav className={ui.steps} aria-label="制作步骤">
      <button type="button" aria-current={!showingDeck && (step === 'brief' || step === 'interview') ? 'step' : undefined}
        disabled={navigationLocked} onClick={() => openStep('brief')}>需求</button>
      <button type="button" aria-current={!showingDeck && step === 'outline' ? 'step' : undefined}
        disabled={navigationLocked || !plan} onClick={() => openStep('outline')}>大纲</button>
      <button type="button" aria-current={showingDeck ? 'step' : undefined}
        disabled={navigationLocked || !deck} onClick={() => openStep('deck')}>成稿</button>
    </nav>
    <div className={ui.actions}>
      {showingDeck && !!draft.pendingOriginalIds?.length && <details>
        <summary>需求原件</summary>{briefDraft.panel}
      </details>}
      {(showingDeck ? error || currentSaveStatus : currentSaveStatus) && <small role="status" className={ui.saved}
        data-saved={savedSuccessfully && !error || undefined}>
        {savedSuccessfully && !error && <CheckCircle2 size={14} aria-hidden="true" />}
        {showingDeck && error ? error : currentSaveStatus === syncedNotice ? <ConfirmedSyncTime key={draft.id} /> : currentSaveStatus}
      </small>}
      {currentPending && !offline && !syncing && <button className={styles.textAction} disabled={retryingCloud || navigationLocked} type="button"
        onClick={() => void retryCloudSync().catch(() => undefined)}>{retryLabel}</button>}
      {!showingDeck && !generatingDeck && <div className={ui.moves}>
        <button type="button" disabled={navigationLocked || !draftUndo.current.before.length} aria-label="撤销修改" onClick={() => travelDraft(false)}>撤销</button>
        <button type="button" disabled={navigationLocked || !draftUndo.current.after.length} aria-label="重做修改" onClick={() => travelDraft(true)}>重做</button>
      </div>}
      <button className={styles.textAction} disabled={navigationLocked} type="button" onClick={() => void manage('new')}>新建演示</button>
    </div>
  </header>;
  const internalDeck = deck && isBusinessPitchDeck({ title: deck.title, scenario: deck.scenario ?? generatedFrom?.scenario });

  return <>
  {renaming && <ProtectedReasonDialog title="重命名草稿" label="草稿名称" confirmLabel="保存名称" limit={72}
    form={formDraft('pitchRename',renaming.id)} initialValue={renaming.title} organizationId={store.draftScope(renaming.id)}
    onClose={() => setRenaming(undefined)} onConfirm={title => renameDraft(renaming, title)}>{null}</ProtectedReasonDialog>}
  {teamRecovery && (organizationId ?? 'colliers-china') === teamRecovery &&
    <TeamDraftRecovery userId={userId} organization={teamRecovery} close={() => setTeamRecovery(undefined)} />}
  {archivesOpen && <PitchDraftArchive store={store} cloud={cloud} close={() => setArchivesOpen(false)}
    onRestored={async id => {
      await syncDrafts();
      if ((await store.lookupDraft(id)).status !== 'found') throw new Error();
      await manage('continue', id);
    }} />}
  {approvedProjectsOpen && <ApprovedPitchProjects organizationId={organizationId} currentProjectId={validProject ? requestedProject : requestedProject === 'home' ? undefined : draft.projectId ?? draft.handoff?.caseProject}
    onClose={() => setApprovedProjectsOpen(false)} />}
  {archivedInput && <div className={styles.recoveryNotice}>
    <span role="status">其他窗口已更新或归档这份提案。中断前的编辑已另存到本机归档。</span>
    <button className={styles.textAction} type="button" onClick={() => { setArchivedInput(false); setArchivesOpen(true); }}>查看中断的编辑</button>
    <button className={styles.textAction} type="button" onClick={() => setArchivedInput(false)}>关闭提示</button>
  </div>}
  {recovered && <div className={styles.recoveryNotice}>
    <span role="status">已重置无法读取的本地草稿记录</span>
    <button className={styles.textAction} type="button" onClick={() => setRecovered(false)}>关闭提示</button>
  </div>}
  {!home && deck && <div hidden={step !== 'deck' || !!generatingDeck} inert={changing}
    onInputCapture={protectDraftFromRefresh} onChangeCapture={protectDraftFromRefresh}
    onDragStartCapture={protectDraftFromRefresh}>
    <CanvasDraft.Provider value={{ slideId: draft.activeSlideId ?? deck.slides[0].id, inputs: draft.canvasInputs,
      moveCells: update => {
        const entries = draftRef.current.canvasInputs;
        if (!entries?.length) return;
        const active = draft.activeSlideId ?? deck.slides[0].id;
        const next = entries.flatMap(item => {
          if (item.slideId !== active) return [item];
          const field = update(item.field);
          return field ? [{ ...item, field }] : [];
        });
        edit({ canvasInputs: next.length ? next : undefined });
      },
      change: input => {
        const entries = (draftRef.current.canvasInputs ?? []).filter(row => row.slideId !== input.slideId || row.field !== input.field);
        if (input.chart || input.text !== undefined) entries.push(input);
        edit({ canvasInputs: entries.length ? entries : undefined });
      } }}>
    <PitchStudioV2Preview key={edition} initialDeck={deck} teamAccount={userId} draftId={draft.id} organizationId={organizationId}
    teamProjectSource={draft.projectId || draft.handoff || draft.aiEvidence ? true : undefined}
    onOpenApprovedProjects={() => setApprovedProjectsOpen(true)}
    shareProjectId={internalDeck ? undefined : draft.projectId ?? draft.handoff?.caseProject}
    candidates={internalDeck ? undefined : generatedFrom?.candidates}
    onSyncBuildings={internalDeck ? undefined : handleSyncBuildings}
    onRefine={handleRefine}
    initialRefineHistory={draft.refineHistory}
    onRefineHistoryChange={editRefineHistory}
    loadBuildingPhotos={internalDeck ? undefined : loadBuildingPhotos}
    onDeckChange={editDeck}
    generationJobId={draft.generationJobId}
    onGenerationJobChange={generationJobId => edit({ generationJobId }, true)}
    onLocalWork={protectDraftFromRefresh}
    initialActiveSlideId={draft.activeSlideId}
    onActiveSlideChange={editActiveSlide}
    navigation={workspaceNavigation}
    workspaceVisible={step === 'deck' && !generatingDeck}
    intakeNotices={interview?.notices}
    onOpenBrief={() => openStep('brief')}
    targetPageCount={deck.generation?.targetPageCount ?? draft.pageCount ?? generatedFrom?.pageCount}
    downloadPlan={generatedFrom ?? null} /></CanvasDraft.Provider></div>}
  {generatingDeck ? <PitchGenerationPreview {...generatingDeck} navigation={workspaceNavigation} onCancel={cancelRequest}
    onSelect={id => { generatedSelection.current = id; }} onRetryPage={id => { manualRetries.current.add(id); }} />
  : (step !== 'deck' || !deck) && <main className={ui.root} onKeyDown={event => {
    if (event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || !['z','y'].includes(event.key.toLowerCase())) return;
    if ((event.target as Element).closest('textarea,input:not([type=radio]),[contenteditable=true]')) return;
    event.preventDefault(); travelDraft(event.shiftKey || event.key.toLowerCase() === 'y');
  }} onInputCapture={protectDraftFromRefresh} onChangeCapture={protectDraftFromRefresh}>
    {workspaceNavigation}
    {step === 'interview' && interview ? <>
      {briefDraft.panel}
      <GuidedInterview progress={interview} language={draft.language} stage={stage} locked={changing} error={error}
        onCancel={cancelRequest} onSubmit={action => void submit(action)}
        onReviewFirstRound={reviewing => edit({ interview: { ...interview, reviewingFirstRound: reviewing || undefined } })}
        onAnswer={answer => {
          briefDraft.touch();
          const answers = [...interview.answers.filter(item => item.questionId !== answer.questionId), answer];
          recordDraftEdit(() => edit({ interview: { ...interview, answers, prepared: undefined },
            matchesPlan: false, briefChanged: true }));
        }} />
    </> : step !== 'outline' || !plan ? <StudioStart key={draft.id} draft={draft} scenario={briefScenario(draft)}
      onOriginals={briefDraft.updateOriginals}
      change={patch => {
        if ('prompt' in patch || 'audience' in patch || 'emphasis' in patch) briefDraft.touch();
        recordDraftEdit(() => editBrief(patch));
      }} reading={reading} onReading={readDraftMaterial}
      disabled={changing} stage={stage} submit={() => void submit()} cancel={cancelRequest}
      drafts={visibleDrafts.filter(row=>row.id!==draft.id)} onDraft={(action,id)=>void manage(action,id)}
      sourceLabel={sourceLabel} onArchive={() => setArchivesOpen(true)} onProjects={()=>setApprovedProjectsOpen(true)}>
      {briefDraft.panel}
      {error && <p role="alert">{error}</p>}
      {home && cloudNotice && <p role="status">{cloudNotice}</p>}
      {home && !offline && !syncing && (linkUnavailable || cloudStatus.pending.length>0) &&
        <button type="button" disabled={retryingCloud} onClick={()=>void retryCloudSync()}>{retryLabel}</button>}
    </StudioStart> : <form className={ui.plan} onSubmit={event=>{event.preventDefault(); void submit();}}>
      <fieldset disabled={busy || changing}>
        {!!draft.pendingOriginalIds?.length && briefDraft.panel}
        <StudioOutline plan={plan} lockedIds={deck?.slides.filter(page=>page.locked).map(page=>page.id)}
          onChange={updated=>recordDraftEdit(()=>edit({plan:updated,matchesPlan:false,pageCount:updated.pageCount}))}/>
      </fieldset>
      <div className={ui.generate}>
        {error && <p role="alert">{error}</p>}
        {stage && <button type="button" onClick={cancelRequest}>取消生成</button>}
        <button className={ui.primary} disabled={busy || changing}>{stage ?? (error ? '重试' : canResumeDeck ? '返回成稿' : '生成 PPT')}<ArrowRight size={18}/></button>
      </div>
    </form>}
  </main>}</>;
}
