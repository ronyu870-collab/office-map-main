'use client';

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, House } from 'lucide-react';
import { ZodError } from 'zod';
import type { PitchHandoffNavigation } from '@/src/lib/pitch/handoff-navigation';
import { classicPitchHref, pitchHandoffPrompt } from '@/src/lib/pitch-v2/handoff';
import { pitchLanguageLabels, pitchTones, type PitchTone, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { pitchOutlinePlanSchema, type OutlineBuildingCandidate, type PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { isBusinessPitchDeck } from '@/src/lib/pitch-v2/business-slides';
import type { PitchGenerationOutline, PitchSlideReady } from '@/src/lib/pitch-v2/generation-stream';
import type { RefinePitchRequest, RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchRefineProgress } from '@/src/lib/pitch-v2/refine-stream';
import type { PersistedRefineTurn } from '@/src/lib/pitch-v2/refine-history';
import { pitchDeckSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';
import { createPitchDraftStore, type PitchDraft, type PitchDraftRecovery, type PitchDraftContent, type PitchDraftStep } from '@/src/lib/pitch-v2/draft-store';
import { mergeBriefMaterials, privatePitchPattern, splitPitchBrief } from '@/src/lib/pitch-v2/brief-material';
import { cleanPitchText, MAX_PITCH_BRIEF_LENGTH } from '@/src/lib/pitch-v2/intake';
import { interviewQuestion, isInterviewQuestionId, usableInterviewAnswer } from '@/src/lib/pitch-v2/interview-questions';
import { pitchInterviewResponseSchema, type PitchInterviewAnswer, type PitchInterviewProgress } from '@/src/lib/pitch-v2/interview-contract';
import { BriefAttachments } from './BriefAttachments';
import { DocumentModeChoice, GuidedBrief } from './GuidedBrief';
import { defaultStudioTheme } from './TemplatePicker';
import { ScenarioChooser } from './ScenarioChooser';
import { GuidedInterview, InterviewNotices, type InterviewAction, type StudioRequestStage } from './GuidedInterview';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { markdownSource } from '@/src/lib/pitch-v2/markdown-deck';
import { isNonOfficePitchScenario, type NonOfficePitchScenario } from '@/src/lib/pitch-v2/scenarios';
import { createPitchPreset, type PitchPresetId } from '@/src/lib/pitch-v2/sample-deck';
import { PitchGenerationPreview, PitchStudioV2Preview } from './PitchStudioV2Preview';
import { PitchStudioHome } from './PitchStudioHome';
import type { AuthorizedBuildingPhoto } from './SlideCanvas';
import { OutlineEditor } from './OutlineEditor';
import { pitchRefineStream, pitchRequest } from './client';
import styles from './workbench.module.css';

const sessionOnlyStatus = '浏览器暂时无法保存，草稿仅保留在当前页面';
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

function briefScenario(draft: PitchDraftContent, guided = draft.mode === 'guided') {
  const attachments = draft.attachments ?? [];
  if (draft.selectedScenario) return draft.selectedScenario;
  const materials = attachments.flatMap(file => file.text ? [{ text: file.text, name: file.name }] : []);
  if (guided && !hasOfficeSource(draft) && markdownSource(draft.prompt, materials)) return 'general-document';
  return pitchIntent([draft.prompt, ...materials.map(file => file.text)].join('\n'), undefined, undefined,
    guided && !hasOfficeSource(draft)).scenario;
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

function briefSource(draft: PitchDraftContent, guided: boolean) {
  const privatePrompt = privatePitchPattern.test(draft.prompt);
  const safe = guided ? cleanPitchText(draft.prompt) : undefined;
  const prompt = (safe?.text ?? (privatePrompt ? splitPitchBrief(draft.prompt).text : draft.prompt.trim())).slice(0, MAX_PITCH_BRIEF_LENGTH);
  const materials = draft.attachments ?? [];
  const facts = materials.map(file => file.material);
  const scenario = draftScenario(draft);
  const internal = isNonOfficePitchScenario(scenario);
  const privateBrief = privatePrompt || safe?.privateMaterial || safe?.redactedContact
    || facts.some(material => material.review?.includes('private-boundary'));
  if (privateBrief) facts.push({ markets: [], quotes: [], review: ['private-boundary'] });
  return {
    prompt,
    privateBrief: privateBrief ? true as const : undefined,
    modelWithheld: privateBrief && !prompt && !materials.some(file => cleanPitchText(file.text ?? '').text)
      ? true as const : undefined,
    briefMaterial: !internal && facts.length ? mergeBriefMaterials(facts) : undefined,
    ...(internal ? clearedOfficeSource : {
      pinnedBuildingIds: draft.pinnedBuildingIds, aiEvidence: draft.aiEvidence, handoff: draft.handoff, projectId: draft.projectId,
    }),
    language: draft.language, tone: draft.tone, scenario: draft.selectedScenario, themeId: draft.themeId, pageCount: draft.pageCount,
    ...(scenario === 'general-document' && { documentMode: draft.documentMode ?? 'enrich' as const }),
    ...(guided && {
      commercialSources: !internal && Boolean(draft.commercialSources || hasOfficeSource(draft)),
      themeId: draft.themeId ?? (scenario === 'general-document' ? undefined : defaultStudioTheme),
      intake: {
        answers: [
          ...(draft.audience?.trim() ? [{ id: scenario === 'general-document' ? 'general-audience' : 'audience', value: draft.audience.trim() }] : []),
          ...(draft.emphasis?.trim() ? [{ id: 'general-focus', value: draft.emphasis.trim() }] : []),
        ],
        materials: materials.flatMap(({ name, text }) => text ? [{ name, text }] : []),
      },
    }),
  };
}

export function PitchWorkbench({ userId, handoff, projectId, initialLanguage }: { userId: string; handoff?: PitchHandoffNavigation | null; projectId?: string; initialLanguage?: PitchLanguage }) {
  const store = useMemo(() => createPitchDraftStore(userId), [userId]);
  const [draft, setDraft] = useState(() => newDraft(handoff, projectId, initialLanguage));
  const draftRef = useRef(draft);
  const [recent, setRecent] = useState<PitchDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [home, setHome] = useState(true);
  const queuedHistory = useRef(false);
  const homeHeading = useRef<HTMLHeadingElement>(null);
  const focusHome = useRef(false);
  const [edition, setEdition] = useState(0);
  const generatedSelection = useRef<string | undefined>(undefined);
  const [generatingDeck, setGeneratingDeck] = useState<{ outline: PitchGenerationOutline; pages: Map<string, PitchSlideReady> }>();
  const [stage, setStage] = useState<StudioRequestStage | null>(null);
  const [adjustingOutline, setAdjustingOutline] = useState(false);
  const [changing, setChanging] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const switching = useRef(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [recovered, setRecovered] = useState(false);
  const saved = useRef<PitchDraftContent | null>(null);
  const pending = useRef<PitchDraftContent | null>(null);
  const recovery = useRef<PitchDraftRecovery | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(false);
  const importedHash = useRef('');
  const entry = useRef(draft);
  const { prompt, plan, deck, generatedFrom, step, pinnedBuildingIds: pins, aiEvidence: ai, interview } = draft;
  const visibleDrafts = recent.filter(hasDraftContent);
  const mode = draft.mode ?? 'outline';
  const busy = Boolean(stage);
  const canResumeDeck = Boolean(deck && draft.matchesPlan);
  const sourceLabel = ai ? '已带入 Colliers AI 查询结果' : pins ? '已带入选择的 ' + pins.length + ' 栋楼'
    : draft.handoff || draft.projectId ? '已带入来源与查询条件' : undefined;

  useEffect(() => {
    mounted.current = true;
    const incoming = Boolean(handoff || projectId || initialLanguage);
    importedHash.current = handoff ? window.location.hash : '';
    let cancelled = false;
    async function restore() {
      try {
        const { drafts: list, recovered } = await store.restoreDrafts();
        if (cancelled) return;
        setRecent(list);
        setRecovered(recovered);
        const requestedId = readDraftLocation();
        const active = incoming ? undefined : list.find(item => item.id === requestedId);
        const original = active ?? entry.current;
        const opening = clearStaleInternalSource(original);
        saved.current = incoming ? null : original;
        draftRef.current = opening;
        setDraft(opening);
        setHome(!incoming && !active);
        if (incoming) writeDraftLocation(opening.id, true);
        else if (requestedId && !active) writeDraftLocation(null, true);
        setSaveStatus(active ? '已自动保存' : '');
      } catch {
        if (cancelled) return;
        saved.current = incoming ? null : entry.current;
        setHome(!incoming);
        setSaveStatus('暂时无法读取草稿');
      }
      if (!cancelled) setReady(true);
    }
    void restore();
    return () => {
      mounted.current = false;
      cancelled = true;
      request.current?.abort();
      request.current = null;
    };
  }, [handoff, projectId, initialLanguage, store]);

  const flush = useCallback(() => {
    const snapshot = pending.current;
    if (!snapshot) return queue.current;
    const task = queue.current.catch(() => undefined).then(async () => {
      if (pending.current !== snapshot) return;
      const journal = recovery.current;
      await store.saveDraft(namedDraft(snapshot), journal);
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
  }, [store]);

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

  const edit = useCallback((patch: Partial<PitchDraftContent>, saveNow = false) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    pending.current = next;
    recovery.current = store.stageRecovery(namedDraft(next));
    setDraft(next);
    if (saveNow) void flush().catch(() => undefined);
  }, [flush, store]);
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
    if (draftRef.current.activeSlideId !== activeSlideId) edit({ activeSlideId });
  }, [edit]);
  const editRefineHistory = useCallback((refineHistory: PersistedRefineTurn[]) => {
    if (JSON.stringify(draftRef.current.refineHistory ?? []) !== JSON.stringify(refineHistory)) edit({ refineHistory });
  }, [edit]);
  function editBrief(patch: Partial<PitchDraftContent>) {
    const current = draftRef.current;
    if (current.id !== draft.id || current.mode !== draft.mode || switching.current) return;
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
      && (after !== 'site-selection' || briefScenario({ ...next, ...clearedOfficeSource }, true) === 'site-selection');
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
        isInterviewQuestionId(question.id) ? interviewQuestion(question.id, language) : question);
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
            ...briefSource(next, true).intake?.answers.filter(answer => audience(answer.id)) ?? []].slice(-16),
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

  function switchMode(next: NonNullable<PitchDraftContent['mode']>) {
    if (next === mode || switching.current) return;
    cancelRequest();
    setReading(false);
    edit({ mode: next, step: next === 'guided' && interview?.questions.length ? 'interview' : 'brief' }, true);
  }

  function openStep(next: PitchDraftStep) {
    if (draftRef.current.step === next || switching.current) return;
    cancelRequest();
    setReading(false);
    edit({ step: next }, true);
  }

  function openDraft(next: PitchDraftContent, status: string) {
    saved.current = next;
    const clean = clearStaleInternalSource(next);
    draftRef.current = clean;
    setDraft(clean);
    setEdition(value => value + 1);
    setSaveStatus(status);
    setHome(false);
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

  async function manage(action: 'home' | 'new' | 'continue' | 'copy' | 'delete', id?: string, fromHistory = false) {
    if (switching.current) return;
    if (action === 'delete' && !window.confirm('删除这份演示草稿？')) return;
    if (!fromHistory && action === 'continue' && !home && id === draftRef.current.id) return;
    if (request.current && (action === 'copy' || action === 'delete' && id !== draftRef.current.id)) return;
    switching.current = true;
    cancelRequest();
    if (action === 'home' || action === 'new' || action === 'continue') setReading(false);
    setChanging(true);
    try {
      await flush();
      if (queuedHistory.current) return;
      if (action === 'copy' && id) await store.duplicateDraft(id);
      if (action === 'delete' && id) await store.deleteDraft(id);
      if (action === 'new' || action === 'continue') {
        const persisted = action === 'continue' && id ? await store.loadDraft(id) : undefined;
        if (persisted) await store.setActiveDraftId(persisted.id);
        if (queuedHistory.current) return;
        const blank = id === draftRef.current.id && !hasDraftContent(draftRef.current) ? draftRef.current : undefined;
        const next = action === 'new' ? newDraft() : persisted ?? blank;
        if (next) {
          openDraft(next, persisted ? '已自动保存' : '');
          if (!fromHistory) writeDraftLocation(next.id);
        } else {
          focusHome.current = true;
          setHome(true);
          writeDraftLocation(null, true);
          setError('未找到这份草稿');
        }
      } else if (action === 'home' || action === 'delete' && !home && id === draftRef.current.id) {
        focusHome.current = true;
        setHome(true);
        if (!fromHistory) writeDraftLocation(null);
      }
      if (store.hasSessionOnlyDrafts()) setSaveStatus(sessionOnlyStatus);
      setRecent(await store.listDrafts());
    } catch {
      setError('当前草稿尚未保存，请保留本页并重试。');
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
      const { deck, plan } = createPitchPreset(id, draft.language, draft.tone);
      const next = namedDraft({ ...newDraft(), prompt: plan.prompt, language: plan.language, tone: plan.tone, plan, generatedFrom: plan, deck, step: 'deck', matchesPlan: true });
      await store.saveDraft(next);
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
    const scenario = input.deck.scenario ?? origin?.scenario ?? briefScenario(current, true);
    const fromDraft = briefSource(current, true);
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
    if (scenario === 'general-document') confirmed.documentMode = current.documentMode ?? plan.documentMode ?? 'enrich';
    setStage(scenario === 'general-document' ? confirmed.documentMode === 'faithful' ? '正在按原稿排版…' : 'AI 正在充实内容并排版…'
      : guided ? '正在生成整套 PPT…' : '正在核对资料、生成方案…');
    generatedSelection.current = undefined;
    const next = pitchDeckSchema.parse(await pitchRequest('generate', { plan: confirmed,
      ...(priorDeck && { deck: priorDeck, regenerateLocked: true, applyEditedOutline: true }) }, signal, event => {
      if (signal.aborted) return;
      if (event.type === 'evidence_ready') setStage('正在生成整套 PPT…');
      if (event.type === 'outline_ready') setGeneratingDeck({ outline: event.outline, pages: new Map() });
      if (event.type === 'slide_ready') {
        generatedSelection.current ??= event.slideId;
        setGeneratingDeck(previous => previous && { ...previous, pages: new Map(previous.pages).set(event.slideId, event) });
      }
    }));
    signal.throwIfAborted();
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
      if (action === 'outline') { edit({ step: 'outline' }, true); return; }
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
      const raw = await pitchRequest('interview', {
        ...briefSource(current, true), scenario: current.selectedScenario
          ?? (briefScenario(current, true) === 'general-document' ? 'general-document' : prior.scenario), round, skip: action !== 'continue',
        askedQuestionIds: prior.askedQuestionIds,
        answers: prior.answers.map(answer => ({ ...answer, text: answer.text?.trim() })),
      }, signal);
      signal.throwIfAborted();
      const result = pitchInterviewResponseSchema.parse(raw);
      if (result.round !== round || action !== 'continue' && result.status !== 'ready'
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
    const plan = pitchOutlinePlanSchema.parse(await pitchRequest('plan', prepared, signal));
    signal.throwIfAborted();
    if (action === 'outline') {
      edit({ plan, language: plan.language, tone: plan.tone, pageCount: current.pageCount ?? plan.pageCount,
        step: 'outline', briefChanged: undefined, matchesPlan: false }, true);
      return;
    }
    await generate(current, plan, signal, true);
  }

  async function submit(action: InterviewAction = 'continue') {
    if (request.current || switching.current || reading || adjustingOutline) return;
    const previous = draftRef.current;
    const current = clearStaleInternalSource(previous);
    if (current !== previous) edit(current, true);
    if (current.step === 'brief' && current.mode === 'guided' && current.interview?.questions.length && !current.interview.prepared) {
      edit({ step: 'interview' }, true);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setError('');
    try {
      if (current.step === 'interview' || current.step === 'brief' && current.mode === 'guided') {
        if (!current.prompt.trim() && !current.attachments?.length) return;
        await guide(current, action, signal);
      } else if (current.step === 'brief') {
        if (!current.prompt.trim() && !current.attachments?.length) return;
        if (current.interview || current.attachments?.some(file => file.text)) {
          if (current.plan) edit({ step: 'outline' }, true);
          else await guide(current, 'outline', signal);
          return;
        }
        const source = briefSource(current, false);
        const cleaned = source.prompt || '北京办公选址';
        const savedPlan = current.plan;
        const samePrompt = savedPlan && (cleaned === savedPlan.prompt || cleanPitchText(cleaned).text.normalize('NFKC') === savedPlan.prompt.normalize('NFKC'));
        if (!samePrompt || current.language !== savedPlan.language || current.tone !== savedPlan.tone) {
          setStage('正在查资料、拟大纲…');
          const next = pitchOutlinePlanSchema.parse(await pitchRequest('plan', {
            ...source, prompt: cleaned,
          }, signal));
          signal.throwIfAborted();
          edit({ plan: next, language: next.language, tone: next.tone, step: 'outline', briefChanged: undefined, matchesPlan: false }, true);
        } else edit({ step: 'outline' }, true);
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
  const workspaceNavigation = <header className={styles.draftNavigation} data-canvas={showingDeck || undefined}>
    <button className={styles.homeLink} disabled={navigationLocked} type="button" onClick={() => void manage('home')}>
      <House size={18} aria-hidden="true" />PPT Studio 首页
    </button>
    <nav className={styles.draftSteps} aria-label="制作步骤">
      <button type="button" aria-current={!showingDeck && (step === 'brief' || step === 'interview') ? 'step' : undefined}
        disabled={navigationLocked} onClick={() => openStep('brief')}>需求</button>
      <button type="button" aria-current={!showingDeck && step === 'outline' ? 'step' : undefined}
        disabled={navigationLocked || !plan} onClick={() => openStep('outline')}>大纲</button>
      <button type="button" aria-current={showingDeck ? 'step' : undefined}
        disabled={navigationLocked || !deck} onClick={() => openStep('deck')}>成稿</button>
    </nav>
    <div className={styles.workbenchActions}>
      {(showingDeck ? error || saveStatus : saveStatus) && <small role="status" className={styles.saveStatus}
        data-saved={saveStatus === '已自动保存' && !error || undefined}>
        {saveStatus === '已自动保存' && !error && <CheckCircle2 size={14} aria-hidden="true" />}
        {showingDeck ? error || saveStatus : saveStatus}
      </small>}
      <button className={styles.textAction} disabled={navigationLocked} type="button" onClick={() => void manage('new')}>新建演示</button>
    </div>
  </header>;
  const internalDeck = deck && isBusinessPitchDeck({ title: deck.title, scenario: deck.scenario ?? generatedFrom?.scenario });

  return <>{recovered && <div className={styles.recoveryNotice}>
    <span role="status">已重置无法读取的本地草稿记录</span>
    <button className={styles.textAction} type="button" onClick={() => setRecovered(false)}>关闭提示</button>
  </div>}
  {!home && deck && <div hidden={step !== 'deck' || !!generatingDeck} inert={changing}><PitchStudioV2Preview key={edition} initialDeck={deck} teamAccount={userId}
    teamProjectSource={draft.projectId || draft.handoff || draft.aiEvidence ? true : undefined}
    approvedProjectHref={internalDeck ? undefined : classicPitchHref(draft.projectId ?? draft.handoff?.caseProject)}
    candidates={internalDeck ? undefined : generatedFrom?.candidates}
    onSyncBuildings={internalDeck ? undefined : handleSyncBuildings}
    onRefine={handleRefine}
    initialRefineHistory={draft.refineHistory}
    onRefineHistoryChange={editRefineHistory}
    loadBuildingPhotos={internalDeck ? undefined : loadBuildingPhotos}
    onDeckChange={editDeck}
    initialActiveSlideId={draft.activeSlideId}
    onActiveSlideChange={editActiveSlide}
    navigation={workspaceNavigation}
    workspaceVisible={step === 'deck' && !generatingDeck}
    intakeNotices={interview?.notices}
    onOpenBrief={() => openStep('brief')}
    targetPageCount={deck.generation?.targetPageCount ?? draft.pageCount ?? generatedFrom?.pageCount}
    downloadPlan={generatedFrom ?? null} /></div>}
  {home ? <PitchStudioHome heading={homeHeading} drafts={visibleDrafts} busy={changing} error={error}
    saveNotice={saveStatus === sessionOnlyStatus || saveStatus === '暂时无法读取草稿' ? saveStatus : undefined}
    onNew={() => void manage('new')} onDraft={(action, id) => void manage(action, id)} />
  : generatingDeck ? <PitchGenerationPreview {...generatingDeck} navigation={workspaceNavigation} onCancel={cancelRequest}
    onSelect={id => { generatedSelection.current = id; }} />
  : (step !== 'deck' || !deck) && <main className={styles.shell}>
    {workspaceNavigation}
    <section className={step === 'outline' ? styles.outline : mode === 'guided' ? styles.guidedWorkspace : styles.brief}>
      {step === 'interview' && interview ? <GuidedInterview progress={interview} language={draft.language ?? interview.language ?? draft.handoff?.language ?? plan?.language}
        stage={stage} locked={changing} error={error} onReviewFirstRound={reviewFirstRound}
        onAnswer={editAnswer} onSubmit={action => void submit(action)} onCancel={cancelRequest} />
      : step === 'brief' && mode === 'guided' ? <GuidedBrief key={draft.id} draft={draft} sourceLabel={sourceLabel} stage={stage} locked={changing}
        reading={reading} error={error} onReading={setReading} onChange={editBrief}
        onSubmit={() => void submit()} onCancel={cancelRequest} onReview={() => openStep('interview')}
        onPreset={id => void startPreset(id)} />
      : step === 'brief' ? <div className={styles.composer}>
        <h1>这次要做什么提案？</h1>
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <label htmlFor="pitch-brief">客户需求</label>
          {sourceLabel && <p>{sourceLabel}</p>}
          <BriefAttachments key={draft.id} attachments={draft.attachments} disabled={busy || changing || reading}
            onReading={setReading} onChange={attachments => editBrief({ attachments })}>
          <textarea id="pitch-brief" rows={4} maxLength={MAX_PITCH_BRIEF_LENGTH} value={prompt} disabled={busy || changing}
            placeholder="例如，为律所比较北京 CBD 和望京的办公楼，约 2,000 ㎡。用四页讲清成本、通勤与谈判空间。"
            onChange={e => editBrief({ prompt: e.target.value })} />
          </BriefAttachments>
          {briefScenario(draft) === 'general-document' && <DocumentModeChoice value={draft.documentMode}
            disabled={busy || changing || reading} onChange={documentMode => editBrief({ documentMode })} />}
          <div className={styles.preferences}>
            <label>提案语言<select value={draft.language ?? 'zh'} disabled={busy || changing}
              onChange={event => editBrief({ language: event.target.value as PitchLanguage })}>
              {Object.entries(pitchLanguageLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            <label>行业语气<select value={draft.tone ?? ''} disabled={busy || changing}
              onChange={event => editBrief({ tone: (event.target.value || undefined) as PitchTone | undefined })}>
              <option value="">按需求匹配</option>
              {Object.entries(pitchTones).map(([id, tone]) => <option key={id} value={id}>{tone.label}</option>)}
            </select></label>
          </div>
          <div className={styles.submit}>{stage && <button type="button" className={styles.textAction} onClick={cancelRequest}>取消</button>}
            <button className={styles.primary} disabled={busy || changing || reading || (!prompt.trim() && !draft.attachments?.length)}>
            {busy ? '正在查资料、拟大纲…' : '生成大纲'} <ArrowRight size={18} /></button></div>
        </form>
        <ScenarioChooser scenario={draft.selectedScenario} disabled={busy || changing || reading}
          hasSource={Boolean(sourceLabel)} hasInput={Boolean(prompt.trim() || draft.attachments?.length)}
          onChange={editBrief} onPreset={id => void startPreset(id)} />
        {error && <p role="alert">{error}</p>}
      </div> : plan && <>
        <InterviewNotices notices={interview?.notices} />
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <fieldset className={styles.fieldset} disabled={busy || changing}>
            <OutlineEditor plan={plan} onAdjusting={setAdjustingOutline} onChange={updated => edit({ plan: updated, matchesPlan: false,
              ...(updated.pageCount !== plan.pageCount && { pageCount: updated.pageCount }) })} />
          </fieldset>
          <div className={styles.footer}>{error && <p role="alert">{error}</p>}
            {stage && <button type="button" className={styles.textAction} onClick={cancelRequest}>取消生成</button>}
            <button className={styles.primary} disabled={busy || changing || adjustingOutline}>{stage ?? (canResumeDeck ? '返回成稿' : '生成方案')} <ArrowRight size={18}/></button></div>
        </form></>}
    </section>
    {step !== 'outline' && <div className={styles.modeWrap}>
      <div className={styles.modeSwitcher} role="group" aria-label="制作模式">
        <button type="button" aria-pressed={mode === 'guided'} disabled={changing} onClick={() => switchMode('guided')}>AI 引导直出</button>
        <button type="button" aria-pressed={mode === 'outline'} disabled={changing} onClick={() => switchMode('outline')}>大纲模式</button>
      </div>
    </div>}
    {step === 'brief' && mode === 'outline' && <div className={styles.photo} aria-hidden="true" />}
  </main>}</>;
}
