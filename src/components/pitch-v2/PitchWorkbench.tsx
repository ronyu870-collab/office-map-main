'use client';

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRight, CheckCircle2, House } from 'lucide-react';
import { ZodError } from 'zod';
import type { PitchHandoffNavigation } from '@/src/lib/pitch-shared/handoff-navigation';
import { pitchHandoffPrompt } from '@/src/lib/pitch-v2/handoff';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import type { PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { pitchOutlinePlanSchema, type OutlineBuildingCandidate, type PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { isBusinessPitchDeck } from '@/src/lib/pitch-v2/business-slides';
import type { PitchGenerationOutline, PitchSlideReady } from '@/src/lib/pitch-v2/generation-stream';
import type { RefinePitchRequest, RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchRefineProgress } from '@/src/lib/pitch-v2/refine-stream';
import type { PersistedRefineTurn } from '@/src/lib/pitch-v2/refine-history';
import { pitchDeckSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';
import { createPitchDraftStore, type PitchDraft, type PitchDraftCloudStatus, type PitchDraftRecovery, type PitchDraftContent,
  type PitchDraftStep, type PitchDraftSyncResult } from '@/src/lib/pitch-v2/draft-store';
import { createPitchDraftCloud } from '@/src/lib/pitch-v2/draft-cloud';
import { mergeBriefMaterials, privatePitchPattern } from '@/src/lib/pitch-v2/brief-material';
import { withPitchUploadedPhotos } from '@/src/lib/pitch-v2/uploaded-photos';
import { cleanPitchText, MAX_PITCH_BRIEF_LENGTH } from '@/src/lib/pitch-v2/intake';
import { interviewQuestion, isInterviewQuestionId, usableInterviewAnswer } from '@/src/lib/pitch-v2/interview-questions';
import { pitchInterviewResponseSchema, type PitchInterviewAnswer, type PitchInterviewProgress } from '@/src/lib/pitch-v2/interview-contract';
import { GuidedBrief } from './GuidedBrief';
import { ApprovedPitchProjects } from './ApprovedPitchProjects';
import { defaultStudioTheme } from './TemplatePicker';
import { GuidedInterview, InterviewNotices, type InterviewAction, type StudioRequestStage } from './GuidedInterview';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { markdownSource } from '@/src/lib/pitch-v2/markdown-deck';
import { isNonOfficePitchScenario, type NonOfficePitchScenario } from '@/src/lib/pitch-v2/scenarios';
import { createPitchPreset, type PitchPresetId } from '@/src/lib/pitch-v2/sample-deck';
import { PitchGenerationPreview, PitchStudioV2Preview } from './PitchStudioV2Preview';
import { PitchStudioHome, type StudioStart } from './PitchStudioHome';
import type { AuthorizedBuildingPhoto } from './SlideCanvas';
import { OutlineEditor } from './OutlineEditor';
import { pitchHeaders, pitchRefineStream, pitchRequest } from './client';
import styles from './workbench.module.css';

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
const emptyInterview: PitchInterviewProgress = { round: 1, questions: [], notices: [], askedQuestionIds: [], answers: [] };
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
  const materials = attachments.flatMap(file => file.text ? [{ text: file.text, name: file.name }] : []);
  if (!hasOfficeSource(draft) && markdownSource(draft.prompt, materials)) return 'general-document';
  return pitchIntent([draft.prompt, ...materials.map(file => file.text)].join('\n'), undefined, undefined,
    !hasOfficeSource(draft)).scenario;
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
      deck: undefined, activeSlideId: undefined, generatedFrom: undefined, refineHistory: undefined, matchesPlan: false };
  }
  // Older drafts can carry an interview (including its prepared request) across scenarios.
  return { ...draft, ...clearedOfficeSource, selectedScenario: scenario, interview: undefined,
    plan: draft.plan && internalOutline(draft.plan, scenario),
    generatedFrom: draft.generatedFrom && internalOutline(draft.generatedFrom, scenario),
    language: draft.language ?? draft.interview?.language ?? draft.handoff?.language,
    step: draft.step === 'interview' ? 'brief' : draft.step };
}

function newDraft(handoff?: PitchHandoffNavigation | null, projectId?: string, language = handoff?.language): PitchDraftContent {
  const source = handoff?.source;
  const pinnedBuildingIds = source?.kind === 'buildings' ? source.buildingIds
    : source?.kind === 'stacking-plan' ? [source.buildingId] : undefined;
  const aiEvidence = source?.kind === 'ai-evidence' ? source : undefined;
  const prompt = pitchHandoffPrompt(handoff, projectId, language);
  return { id: crypto.randomUUID(), title: '未命名演示', scenario: pitchIntent(prompt).scenario, mode: 'guided', step: 'brief', prompt,
    pinnedBuildingIds, aiEvidence, handoff: handoff ?? undefined, projectId, language };
}

function hasDraftContent(draft: PitchDraftContent) {
  return Boolean(draft.prompt.trim() || draft.attachments?.length || draft.attachmentIssues?.length || draft.plan || draft.deck);
}

function namedDraft(draft: PitchDraftContent): PitchDraftContent {
  return {
    ...draft,
    title: (draft.deck?.title.trim() || draft.plan?.title.trim() || draft.prompt.trim().split(/\n/)[0] || draft.title).slice(0, 72),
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
    language: draft.language, tone: draft.tone, scenario: draft.selectedScenario, pageCount: draft.pageCount,
    ...(scenario === 'general-document' && { documentMode: Boolean(source)
      ? draft.documentMode ?? 'enrich' as const : 'enrich' as const }),
    commercialSources: !internal && Boolean(draft.commercialSources || hasOfficeSource(draft)),
    themeId: draft.themeId ?? (scenario === 'general-document' ? undefined : defaultStudioTheme),
    intake: {
      ...(uploadedPhotoCount && { uploadedPhotoCount }),
      answers: [
        ...(draft.audience?.trim() ? [{ id: scenario === 'general-document' ? 'general-audience' : 'audience', value: draft.audience.trim() }] : []),
        ...(draft.emphasis?.trim() ? [{ id: 'general-focus', value: draft.emphasis.trim() }] : []),
      ],
      materials: materials.flatMap(({ name, text, updatedAt, redaction }) => text ? [{ name, text, updatedAt, ...(redaction && { redaction }) }] : []),
    },
  };
}

export function PitchWorkbench({ personalOrg, userId, handoff, projectId, initialLanguage }: { personalOrg?: string; userId: string; handoff?: PitchHandoffNavigation | null; projectId?: string; initialLanguage?: PitchLanguage }) {
  const personal = Boolean(personalOrg);
  const endpoint = (name: string) => personal ? 'personal?operation=' + name : name;
  const cloud = useMemo(() => createPitchDraftCloud(userId, pitchHeaders, personalOrg), [userId, personalOrg]);
  const store = useMemo(() => createPitchDraftStore(personalOrg ? JSON.stringify([userId, personalOrg, 'personal']) : userId, cloud), [userId, cloud, personalOrg]);
  const [draft, setDraft] = useState(() => newDraft(handoff, projectId, initialLanguage));
  const draftRef = useRef(draft);
  const [recent, setRecent] = useState<PitchDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [home, setHome] = useState(true);
  const [approvedProjectsOpen, setApprovedProjectsOpen] = useState(false);
  const catalog = useMediaCatalog(home && !personal);
  const assets = useMemo(() => personal ? [] : catalog, [personal, catalog]);
  const queuedHistory = useRef(false);
  const homeHeading = useRef<HTMLHeadingElement>(null);
  const focusHome = useRef(false);
  const [edition, setEdition] = useState(0);
  const manualRetries = useRef(new Set<string>());
  const draftUndo = useRef<{ before: PitchDraftContent[]; after: PitchDraftContent[] }>({ before: [], after: [] });
  const generatedSelection = useRef<string | undefined>(undefined);
  const [generatingDeck, setGeneratingDeck] = useState<{ outline: PitchGenerationOutline; pages: Map<string, PitchSlideReady>; writing: ReadonlySet<string>; retrying: ReadonlySet<string> }>();
  const [stage, setStage] = useState<StudioRequestStage | null>(null);
  const [adjustingOutline, setAdjustingOutline] = useState(false);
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
  const saved = useRef<PitchDraftContent | null>(null);
  const pending = useRef<PitchDraftContent | null>(null);
  const recovery = useRef<PitchDraftRecovery | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(false);
  const importedHash = useRef('');
  const entry = useRef(draft);
  const { plan, deck, generatedFrom, step, pinnedBuildingIds: pins, aiEvidence: ai, interview } = draft;
  const visibleDrafts = recent.filter(hasDraftContent);
  const busy = Boolean(stage);
  const canResumeDeck = Boolean(deck && draft.matchesPlan);
  const sourceLabel = ai ? '已带入 Colliers AI 查询结果' : pins ? '已带入选择的 ' + pins.length + ' 栋楼'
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
        const { drafts: list, recovered, cloudStatus } = await store.restoreDrafts();
        if (cancelled) return;
        setRecent(list);
        setRecovered(recovered);
        if (cloudStatus) setCloudStatus(cloudStatus);
        const requestedId = readDraftLocation();
        const active = incoming ? undefined : list.find(item => item.id === requestedId);
        if (active) {
          openDraft(active, store.hasSessionOnlyDrafts() ? sessionOnlyStatus : '已自动保存', active.updatedAt);
        } else if (incoming) {
          openDraft(entry.current, '');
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
      || cloudStatus.failure === 'expired' || cloudStatus.failure === 'denied') return;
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
      const journal = recovery.current;
      await store.saveDraft(namedDraft(snapshot), journal);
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
      if (mounted.current) setSaveStatus('草稿未保存');
      throw failure;
    });
    queue.current = task;
    return task;
  }, [store, watchCloudWrite]);

  useEffect(() => () => { void flush().catch(() => undefined); }, [flush]);

  useEffect(() => {
    if (!home || !focusHome.current) return;
    focusHome.current = false;
    homeHeading.current?.focus();
  }, [home]);

  useEffect(() => {
    if (!ready || saved.current === draft) return;
    pending.current = draft;
    setSaveStatus('正在保存…');
    const timer = window.setTimeout(() => void flush().catch(() => undefined), 800);
    return () => window.clearTimeout(timer);
  }, [draft, flush, ready]);

  useEffect(() => {
    if (saveStatus !== '正在保存…' && saveStatus !== '草稿未保存' && saveStatus !== sessionOnlyStatus) return;
    function protect(event: BeforeUnloadEvent) {
      if (!pending.current && !store.hasSessionOnlyDrafts()) return;
      event.preventDefault();
      event.returnValue = '';
    }
    function saveWhenHidden() {
      if (document.visibilityState === 'hidden') void flush().catch(() => undefined);
    }
    window.addEventListener('beforeunload', protect);
    document.addEventListener('visibilitychange', saveWhenHidden);
    return () => {
      window.removeEventListener('beforeunload', protect);
      document.removeEventListener('visibilitychange', saveWhenHidden);
    };
  }, [flush, saveStatus, store]);

  const edit = useCallback((patch: Partial<PitchDraftContent>, saveNow = false, replace?: PitchDraftContent) => {
    if (patch.step && patch.step !== draftRef.current.step) draftUndo.current = { before: [], after: [] };
    const next = replace ?? { ...draftRef.current, ...patch };
    draftRef.current = next;
    pending.current = next;
    recovery.current = store.stageRecovery(namedDraft(next));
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
    if (busy || changing || reading || adjustingOutline) return;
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
    if (!structureChanged || !oldPlan || deck.scenario !== 'general-document') {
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
  const adjustDraftOutline = useCallback((active: boolean) => {
    if (active) linkedDraft.current = null;
    setAdjustingOutline(active);
  }, []);
  function editBrief(patch: Partial<PitchDraftContent>) {
    const current = draftRef.current;
    if (current.id !== draft.id || switching.current) return;
    if (Object.keys(patch).length === 1 && 'attachmentIssues' in patch) {
      edit(patch, true);
      return;
    }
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
    const promptChangedScenario = 'prompt' in patch && !next.selectedScenario && next.prompt.trim()
      && (after !== 'site-selection' || briefScenario({ ...next, ...clearedOfficeSource }) === 'site-selection');
    const documentAttachmentChanged = 'attachments' in patch && (before === 'general-document' || after === 'general-document');
    if (before !== after && ('selectedScenario' in patch || promptChangedScenario || documentAttachmentChanged)) {
      edit({ ...patch, ...clearedOfficeSource, step: 'brief', interview: undefined, plan: current.generatedFrom,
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
    } else if (prior && patch.attachments && (after !== 'general-document' || !markdownSource(next.prompt,
      patch.attachments.flatMap(file => file.text ? [{ name: file.name, text: file.text }] : [])))) {
      interview = { ...prior, prepared: undefined, notices: [] };
    }
    edit({ ...patch, interview, plan: current.generatedFrom, briefChanged: true, matchesPlan: false });
    setError('');
  }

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

  async function manage(action: 'home' | 'new' | 'continue' | 'copy' | 'delete', id?: string, fromHistory = false, seed?: StudioStart) {
    if (switching.current) return;
    if (action === 'delete' && !window.confirm('删除这份演示草稿？')) return;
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
      if (queuedHistory.current) return;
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
        const next = action === 'new' ? namedDraft({ ...newDraft(), ...seed }) : persisted ?? blank;
        if (next) {
          openDraft(next, persisted ? '已自动保存' : '', persisted?.updatedAt);
          if (action === 'new' && seed && hasDraftContent(next)) edit(seed, true);
          if (!fromHistory) writeDraftLocation(next.id);
        } else {
          focusHome.current = true;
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
        focusHome.current = true;
        setHome(true);
        if (!fromHistory) writeDraftLocation(null);
      }
      if (store.hasSessionOnlyDrafts()) setSaveStatus(sessionOnlyStatus);
      setRecent(await store.listDrafts());
    } catch (failure) {
      setError(failure instanceof Error && failure.message === '草稿已更新，请核对后再删除。'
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

  async function startPreset(id: PitchPresetId) {
    if (switching.current || request.current || reading) return;
    switching.current = true;
    setChanging(true);
    setError('');
    try {
      await flush();
      const { deck, plan } = createPitchPreset(id, draft.language, draft.tone, assets);
      const next = namedDraft({ ...newDraft(), prompt: plan.prompt, language: plan.language, tone: plan.tone, plan, generatedFrom: plan, deck, step: 'deck', matchesPlan: true });
      await store.saveDraft(next);
      watchCloudWrite(next.id);
      if (queuedHistory.current) return;
      openDraft(next, store.hasSessionOnlyDrafts() ? sessionOnlyStatus : '已自动保存');
      writeDraftLocation(next.id);
      setRecent(await store.listDrafts());
    } catch {
      setError('无法保存场景提案，请重试。');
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
    const includeOriginal = !input.gapPath && (scenario === 'general-document' || origin?.intake?.materials.length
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
    const result = personal ? await pitchRequest<RefinePitchResult>('personal?operation=refine', payload, signal)
      : onProgress ? await pitchRefineStream(payload, onProgress, signal)
      : await pitchRequest<RefinePitchResult>('refine', payload, signal);
    signal.throwIfAborted();
    return { ...result, deck: pitchDeckSchema.parse(result.deck) };
  }, [personal]);

  const loadBuildingPhotos = useCallback(async (buildingIds: string[], signal: AbortSignal) => {
    if (!buildingIds.length) return [];
    const result = await pitchRequest<{ photos: AuthorizedBuildingPhoto[] }>(
      'photos?buildingIds=' + encodeURIComponent(buildingIds.join(',')), undefined, signal,
    );
    return result.photos ?? [];
  }, []);

  function editAnswer(answer: PitchInterviewAnswer) {
    const draft = draftRef.current;
    const current = draft.interview;
    if (!current || request.current || switching.current) return;
    const answers = current.answers.filter(item => item.questionId !== answer.questionId);
    if (answer.text !== undefined || answer.optionIds?.length) answers.push(answer);
    edit({ interview: { ...current, answers, prepared: undefined }, plan: draft.generatedFrom, briefChanged: true, matchesPlan: false });
    setError('');
  }

  function reviewFirstRound(reviewing: boolean) {
    const current = draftRef.current.interview;
    if (!current || current.round !== 2 || request.current || switching.current) return;
    edit({ interview: { ...current, reviewingFirstRound: reviewing ? true : undefined } }, true);
  }

  async function generate(current: PitchDraftContent, plan: PitchOutlinePlan, signal: AbortSignal, guided = false) {
    const priorDeck = current.deck?.slides.some(page => page.locked) ? pitchDeckSchema.parse(current.deck) : undefined;
    if (current.deck && !window.confirm(priorDeck ? '按新大纲更新未锁定页面，保留锁页和原位置。继续生成？'
      : '重新生成会替换当前成稿中的手动修改。继续生成？')) return;
    const scenario = current.selectedScenario ?? plan.scenario ?? draftScenario(current);
    const confirmed = isNonOfficePitchScenario(scenario) ? internalOutline(plan, scenario) : { ...plan };
    if (scenario === 'general-document') confirmed.documentMode = plan.documentMode ?? briefSource(current).documentMode ?? 'enrich';
    setStage(personal ? '正在按自备资料排版…' : scenario === 'general-document' ? confirmed.documentMode === 'faithful' ? '正在按原稿排版…' : 'AI 正在充实内容并排版…'
      : guided ? '正在生成整套 PPT…' : '正在核对资料、生成方案…');
    generatedSelection.current = undefined;
    manualRetries.current.clear();
    let generated = pitchDeckSchema.parse(await pitchRequest(endpoint('generate'), { plan: confirmed,
      ...(priorDeck && { deck: priorDeck, regenerateLocked: true, applyEditedOutline: true }) }, signal, event => {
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
    }));
    signal.throwIfAborted();
    for (const id of manualRetries.current) {
      const original = generated.slides.find(page => page.id === id);
      if (!original || original.locked || !generated.generation?.fallbackPageIds?.includes(id)) continue;
      try {
        const retry = pitchDeckSchema.parse(await pitchRequest(endpoint('generate'), { plan: confirmed, deck: generated, retrySlideId: id }, signal));
        signal.throwIfAborted();
        const updated = retry.slides.find(page => page.id === id);
        if (updated && retry.generation?.pageSources?.[id] === 'ai' && !retry.generation.fallbackPageIds?.includes(id)) {
          generated = { ...generated, slides: generated.slides.map(page => page.id === id ? updated : page),
            generation: retry.generation, sourceReceipt: retry.sourceReceipt, sourceRecordId: retry.sourceRecordId };
        }
      } catch { signal.throwIfAborted(); } // Preserve the completed deck if the single-page retry fails.
    }
    const next = withPitchUploadedPhotos(generated, confirmed, current.attachments ?? []);
    if (priorDeck && (priorDeck.sourceReceipt && priorDeck.sourceReceipt !== next.sourceReceipt
      || priorDeck.slides.some((page, index) => page.locked && JSON.stringify(page) !== JSON.stringify(next.slides[index])))) {
      throw new Error('重新生成未能保留锁页位置、内容或来源。当前成稿已保留。');
    }
    edit({ plan: confirmed, deck: next, generatedFrom: confirmed, language: confirmed.language, tone: confirmed.tone,
      pageCount: current.pageCount ?? confirmed.pageCount, matchesPlan: true, briefChanged: undefined, step: 'deck', activeSlideId: generatedSelection.current, refineHistory: undefined }, true);
    setEdition(value => value + 1);
  }

  async function guide(current: PitchDraftContent, action: InterviewAction, signal: AbortSignal) {
    const prior = current.interview ?? emptyInterview;
    if (current.plan && !current.briefChanged) {
      if (action !== 'direct') { edit({ step: 'outline' }, true); return; }
      if (current.deck && current.matchesPlan) { edit({ step: 'deck' }, true); return; }
      const checked = pitchOutlinePlanSchema.safeParse(current.plan);
      if (!checked.success) {
        edit({ step: 'outline' }, true);
        throw new Error('请补全方案标题、每页标题和要点，并检查测算条件。');
      }
      await generate(current, checked.data, signal, true);
      return;
    }
    let prepared = prior.prepared;
    if (!prepared) {
      const round = current.step === 'interview' && action === 'continue' ? 2 : prior.round;
      setStage('正在阅读资料…');
      const raw = await pitchRequest(endpoint('interview'), {
        ...briefSource(current), scenario: current.selectedScenario
          ?? (briefScenario(current) === 'general-document' ? 'general-document' : prior.scenario), round, skip: action !== 'continue',
        askedQuestionIds: prior.askedQuestionIds,
        answers: prior.answers.map(answer => ({ ...answer, text: answer.text?.trim() })),
      }, signal);
      signal.throwIfAborted();
      const result = pitchInterviewResponseSchema.parse(raw);
      if (result.round !== round
        || result.questions.some(({ id }) => prior.askedQuestionIds.includes(id) && !prior.answers.some(answer =>
          answer.questionId === id && answer.text !== undefined && !usableInterviewAnswer(id, answer.text)))) {
        throw new Error('引导结果未能读取，请重试。');
      }
      const progress: PitchInterviewProgress = {
        ...prior, scenario: result.planInput.scenario, language: result.planInput.language ?? prior.language, notices: result.notices,
      };
      if (result.status === 'questions') {
        edit({ interview: { ...progress, round: result.round, questions: result.questions,
          firstRoundQuestions: result.round === 2 ? prior.questions : undefined,
          askedQuestionIds: [...new Set([...prior.askedQuestionIds, ...result.questions.map(question => question.id)])] },
        step: 'interview' }, true);
        return;
      }
      prepared = prior.notices.some(({ code }) => code === 'ai-fallback')
        ? { ...result.planInput, generationFallback: true } : result.planInput;
      edit({ interview: { ...progress, prepared, ...(result.prepared && { questions: [] }) } }, true);
    }
    setStage('正在整理大纲…');
    const plan = pitchOutlinePlanSchema.parse(await pitchRequest(endpoint('plan'), prepared, signal));
    signal.throwIfAborted();
    if (action !== 'direct') {
      edit({ plan, language: plan.language, tone: plan.tone, pageCount: current.pageCount ?? plan.pageCount,
        step: 'outline', briefChanged: undefined, matchesPlan: false }, true);
      return;
    }
    await generate(current, plan, signal, true);
  }

  async function submit(action: InterviewAction = 'continue') {
    if (request.current || switching.current || reading || adjustingOutline) return;
    linkedDraft.current = null;
    const previous = draftRef.current;
    const current = clearStaleInternalSource(previous);
    if (current !== previous) edit(current, true);
    if (current.step === 'brief' && current.interview?.questions.length && !current.interview.prepared) {
      edit({ step: 'interview' }, true);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setError('');
    try {
      if (current.step === 'interview' || current.step === 'brief') {
        if (!current.prompt.trim() && !current.attachments?.length) return;
        await guide(current, action, signal);
      } else if (current.step === 'outline') {
        const checked = pitchOutlinePlanSchema.safeParse(current.plan);
        if (!checked.success) throw new Error('请补全方案标题、每页标题和要点，并检查测算条件。');
        if (current.deck && current.matchesPlan) { edit({ step: 'deck' }, true); return; }
        await generate(current, checked.data, signal);
      }
    } catch (failure) {
      if (!signal.aborted) {
        const malformed = failure instanceof ZodError || failure instanceof SyntaxError;
        setError(malformed ? '未能读取返回内容，请重试。草稿已保留。'
          : failure instanceof Error && failure.name === 'TimeoutError' ? '请求超时，请稍后重试。当前草稿已保留。'
          : failure instanceof Error && !(failure instanceof TypeError) ? failure.message : '请求未完成。草稿已保留，请检查网络后重试。');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setStage(null);
        setGeneratingDeck(undefined);
      }
    }
  }

  if (!ready) return <p role="status">正在打开 PPT Studio…</p>;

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
    : cloudStatus.failure === 'denied' ? '当前账号暂无云端草稿权限，内容已保存在本机'
    : cloudStatus.failure === 'timeout' ? '同步超时，已存本机，可重试'
    : '云端暂不可用，已存本机';
  const currentPending = cloudStatus.pending.includes(draft.id);
  const cloudNotice = store.hasSessionOnlyDrafts() ? sessionOnlyStatus
    : cloudStatus.failure === 'denied' ? '当前账号暂无云端草稿权限'
    : cloudStatus.failure === 'expired' ? '登录已过期，重新登录后可继续同步'
    : linkUnavailable ? '暂时无法读取云端草稿。'
    : cloudStatus.conflicts.length ? conflictNotice : cloudStatus.rejections.length ? rejectionNotice
    : cloudStatus.localOnly.length ? formerTeamNotice : cloudStatus.pending.length ? pendingCloudNotice : undefined;
  const currentSaveStatus = saveStatus !== '已自动保存' ? saveStatus
    : cloudStatus.conflicts.includes(draft.id) ? conflictNotice
    : cloudStatus.rejections.includes(draft.id) ? rejectionNotice
    : cloudStatus.localOnly.includes(draft.id) ? formerTeamNotice : currentPending ? pendingCloudNotice
    : cloudStatus.confirmed?.includes(draft.id) ? syncedNotice : saveStatus;
  const savedSuccessfully = currentSaveStatus === '已自动保存' || currentSaveStatus === syncedNotice;
  const retryLabel = retryingCloud ? '正在重试…' : '重试同步';
  const workspaceNavigation = <header className={styles.draftNavigation} data-canvas={showingDeck || undefined}>
    <button className={styles.homeLink} disabled={navigationLocked} type="button" onClick={() => void manage('home')}>
      <House size={18} aria-hidden="true" />PPT Studio 首页
    </button>
    <nav className={styles.draftSteps} aria-label="制作步骤">
      <button type="button" aria-current={!showingDeck && (step === 'brief' || step === 'interview') ? 'step' : undefined}
        disabled={navigationLocked} onClick={() => openStep('brief')}>需求</button>
      <button type="button" aria-current={!showingDeck && step === 'outline' ? 'step' : undefined}
        disabled={navigationLocked || !plan} onClick={() => openStep('outline')}>蓝图</button>
      <button type="button" aria-current={showingDeck ? 'step' : undefined}
        disabled={navigationLocked || !deck} onClick={() => openStep('deck')}>成稿</button>
    </nav>
    <div className={styles.workbenchActions}>
      {(showingDeck ? error || currentSaveStatus : currentSaveStatus) && <small role="status" className={styles.saveStatus}
        data-saved={savedSuccessfully && !error || undefined}>
        {savedSuccessfully && !error && <CheckCircle2 size={14} aria-hidden="true" />}
        {showingDeck && error ? error : currentSaveStatus === syncedNotice ? <ConfirmedSyncTime key={draft.id} /> : currentSaveStatus}
      </small>}
      {currentPending && !offline && !syncing && <button className={styles.textAction} disabled={retryingCloud || navigationLocked} type="button"
        onClick={() => void retryCloudSync().catch(() => undefined)}>{retryLabel}</button>}
      {!showingDeck && !generatingDeck && <div className={styles.historyButtons}>
        <button type="button" disabled={navigationLocked || !draftUndo.current.before.length} aria-label="撤销修改" onClick={() => travelDraft(false)}>撤销</button>
        <button type="button" disabled={navigationLocked || !draftUndo.current.after.length} aria-label="重做修改" onClick={() => travelDraft(true)}>重做</button>
      </div>}
      <button className={styles.textAction} disabled={navigationLocked} type="button" onClick={() => void manage('new')}>新建演示</button>
    </div>
  </header>;
  const internalDeck = personal || deck && isBusinessPitchDeck({ title: deck.title, scenario: deck.scenario ?? generatedFrom?.scenario });

  return <>{approvedProjectsOpen && <ApprovedPitchProjects currentProjectId={draft.projectId ?? draft.handoff?.caseProject}
    onClose={() => setApprovedProjectsOpen(false)} />}
  {recovered && <div className={styles.recoveryNotice}>
    <span role="status">已重置无法读取的本地草稿记录</span>
    <button className={styles.textAction} type="button" onClick={() => setRecovered(false)}>关闭提示</button>
  </div>}
  {!home && deck && <div hidden={step !== 'deck' || !!generatingDeck} inert={changing}
    onInputCapture={protectDraftFromRefresh} onChangeCapture={protectDraftFromRefresh}
    onDragStartCapture={protectDraftFromRefresh}><PitchStudioV2Preview key={edition} initialDeck={deck} teamAccount={personal ? undefined : userId}
    personalExport={personal ? async () => {
      await flush();
      const status = await store.pushPendingCloud();
      const current = await store.lookupDraft(draft.id);
      if (pending.current || current.status !== 'found' || !status?.confirmed?.includes(draft.id)
        || status.pending.includes(draft.id) || status.conflicts.includes(draft.id) || !current.revision) {
        throw new Error('请等当前草稿同步完成后重新下载。');
      }
      return { id: draft.id, revision: current.revision };
    } : undefined}
    teamProjectSource={draft.projectId || draft.handoff || draft.aiEvidence ? true : undefined}
    onOpenApprovedProjects={personal ? undefined : () => setApprovedProjectsOpen(true)}
    shareProjectId={internalDeck ? undefined : draft.projectId ?? draft.handoff?.caseProject}
    candidates={internalDeck ? undefined : generatedFrom?.candidates}
    onSyncBuildings={internalDeck ? undefined : handleSyncBuildings}
    onRefine={handleRefine}
    initialRefineHistory={draft.refineHistory}
    onRefineHistoryChange={editRefineHistory}
    loadBuildingPhotos={internalDeck ? undefined : loadBuildingPhotos}
    onDeckChange={editDeck}
    onLocalWork={protectDraftFromRefresh}
    initialActiveSlideId={draft.activeSlideId}
    onActiveSlideChange={editActiveSlide}
    navigation={workspaceNavigation}
    workspaceVisible={step === 'deck' && !generatingDeck}
    intakeNotices={interview?.notices}
    onOpenBrief={() => openStep('brief')}
    targetPageCount={deck.generation?.targetPageCount ?? draft.pageCount ?? generatedFrom?.pageCount}
    downloadPlan={generatedFrom ?? null} /></div>}
  {home ? <PitchStudioHome heading={homeHeading} drafts={visibleDrafts} cloudStatus={cloudStatus} busy={changing} error={error}
    saveNotice={cloudNotice ?? (saveStatus === sessionOnlyStatus || saveStatus === '暂时无法读取草稿' ? saveStatus : undefined)}
    retrySync={!offline && !syncing && (linkUnavailable || cloudStatus.pending.length > 0)
      ? { label: retryLabel, disabled: retryingCloud, action: () => void retryCloudSync().catch(() => undefined) } : undefined}
    onNew={seed => void manage('new', undefined, false, seed)} onOpenApprovedProjects={personal ? undefined : () => setApprovedProjectsOpen(true)} onDraft={(action, id) => void manage(action, id)} />
  : generatingDeck ? <PitchGenerationPreview {...generatingDeck} navigation={workspaceNavigation} onCancel={cancelRequest}
    onSelect={id => { generatedSelection.current = id; }} onRetryPage={id => { manualRetries.current.add(id); }} />
  : (step !== 'deck' || !deck) && <main className={styles.shell} onKeyDown={event => {
    if (event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || !['z','y'].includes(event.key.toLowerCase())) return;
    if ((event.target as Element).closest('textarea,input:not([type=radio]),[contenteditable=true]')) return;
    event.preventDefault(); travelDraft(event.shiftKey || event.key.toLowerCase() === 'y');
  }} onInputCapture={protectDraftFromRefresh} onChangeCapture={protectDraftFromRefresh}>
    {workspaceNavigation}
    <section className={step === 'outline' ? styles.outline : styles.guidedWorkspace}>
      {step === 'interview' && interview ? <GuidedInterview progress={interview} language={draft.language ?? interview.language ?? draft.handoff?.language ?? plan?.language}
        stage={stage} locked={changing} error={error} onReviewFirstRound={reviewFirstRound}
        onAnswer={editAnswer} onSubmit={action => void submit(action)} onCancel={cancelRequest} />
      : step === 'brief' ? <GuidedBrief personal={personal} key={draft.id} draft={draft} sourceLabel={sourceLabel} stage={stage} locked={changing}
        reading={reading} error={error} onReading={readDraftMaterial} onChange={patch => recordDraftEdit(() => editBrief(patch))}
        onSubmit={() => void submit()} onCancel={cancelRequest} onReview={() => openStep('interview')}
        onPreset={id => void startPreset(id)} />
      : plan && <>
        <InterviewNotices notices={interview?.notices} />
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <fieldset className={styles.fieldset} disabled={busy || changing}>
            <OutlineEditor personal={personal} plan={plan} lockedIds={draft.deck?.slides.filter(slide => slide.locked).map(slide => slide.id)} onAdjusting={adjustDraftOutline} onChange={updated => recordDraftEdit(() => edit({ plan: updated, matchesPlan: false,
              ...(updated.pageCount !== plan.pageCount && { pageCount: updated.pageCount }) }))} />
          </fieldset>
          <div className={styles.footer}>{error && <p role="alert">{error}</p>}
            {stage && <button type="button" className={styles.textAction} onClick={cancelRequest}>取消生成</button>}
            <button className={styles.primary} disabled={busy || changing || adjustingOutline}>{stage ?? (canResumeDeck ? '返回成稿' : '生成 PPT')} <ArrowRight size={18}/></button></div>
        </form></>}
    </section>
  </main>}</>;
}
