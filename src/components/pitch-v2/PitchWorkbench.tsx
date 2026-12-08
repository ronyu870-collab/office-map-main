'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import Image from 'next/image';
import type { PitchHandoffNavigation } from '@/src/lib/pitch/handoff-navigation';
import { classicPitchHref, pitchHandoffPrompt } from '@/src/lib/pitch-v2/handoff';
import { pitchLanguageLabels, pitchTones, type PitchTone, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { isNonOfficePitchScenario, pitchOutlinePlanSchema, type OutlineBuildingCandidate } from '@/src/lib/pitch-v2/outline-types';
import type { RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import { pitchDeckSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';
import { createPitchDraftStore, type PitchDraft, type PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import { mergeBriefMaterials, privatePitchPattern, splitPitchBrief } from '@/src/lib/pitch-v2/brief-material';
import { BriefAttachments } from './BriefAttachments';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { createPitchPreset, pitchPresets, type PitchPresetId } from '@/src/lib/pitch-v2/sample-deck';
import { PitchStudioV2Preview } from './PitchStudioV2Preview';
import { scenarioNames } from './labels';
import type { AuthorizedBuildingPhoto } from './SlideCanvas';
import { OutlineEditor } from './OutlineEditor';
import { pitchRequest, usePitchRequestLifetime } from './client';
import styles from './workbench.module.css';

const quickExamples = [
  { label: 'CBD + 望京 1,500㎡ 律所选址', prompt: '为北京外企律所做选址方案，优先 CBD 和望京，约 1,500 ㎡，预算不超过 280 元/㎡/月，2027年第一季度搬迁。关注地铁通勤与谈判风险。' },
  { label: '4 页老板急件对比 3 栋楼', prompt: '只要 4 页给老板快速对比 CBD 3 栋甲级写字楼，重点看成本测算和同楼成交参照。' },
  { label: '国贸写字楼招商代理提案', prompt: '为「国贸写字楼1座」做一份招商代理提案，对标 CBD 核心竞品，梳理楼层销控与招租去化策略。' },
  { label: '北京写字楼季度市场简报', prompt: '出一份北京甲级写字楼季度市场简报，重点看 CBD、金融街、中关村和望京的租金与空置走势。' },
] as const;

const formatDraftTime = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const sessionOnlyStatus = '浏览器暂时无法保存，草稿仅保留在当前页面';

function newDraft(handoff?: PitchHandoffNavigation | null, projectId?: string, language = handoff?.language): PitchDraftContent {
  const source = handoff?.source;
  const pinnedBuildingIds = source?.kind === 'buildings' ? source.buildingIds
    : source?.kind === 'stacking-plan' ? [source.buildingId] : undefined;
  const aiEvidence = source?.kind === 'ai-evidence' ? source : undefined;
  const prompt = pitchHandoffPrompt(handoff, projectId, language);
  return { id: crypto.randomUUID(), title: '未命名提案', scenario: pitchIntent(prompt).scenario, step: 'brief', prompt,
    pinnedBuildingIds, aiEvidence, handoff: handoff ?? undefined, projectId, language };
}

function namedDraft(draft: PitchDraftContent): PitchDraftContent {
  return {
    ...draft,
    title: (draft.deck?.title.trim() || draft.plan?.title.trim() || draft.prompt.trim().split(/\n/)[0] || draft.title).slice(0, 72),
    scenario: draft.plan?.scenario ?? pitchIntent(draft.prompt).scenario,
  };
}

export function PitchWorkbench({ userId, handoff, projectId, initialLanguage }: { userId: string; handoff?: PitchHandoffNavigation | null; projectId?: string; initialLanguage?: PitchLanguage }) {
  const store = useMemo(() => createPitchDraftStore(userId), [userId]);
  const [draft, setDraft] = useState(() => newDraft(handoff, projectId, initialLanguage));
  const [recent, setRecent] = useState<PitchDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [edition, setEdition] = useState(0);
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const lifetime = usePitchRequestLifetime();
  const [saveStatus, setSaveStatus] = useState('');
  const saved = useRef<PitchDraftContent | null>(null);
  const pending = useRef<PitchDraftContent | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(false);
  const importedHash = useRef('');
  const entry = useRef(draft);
  const { prompt, plan, deck, generatedFrom, step, pinnedBuildingIds: pins, aiEvidence: ai } = draft;
  const canResumeDeck = Boolean(deck && draft.matchesPlan);

  useEffect(() => {
    mounted.current = true;
    const incoming = Boolean(handoff || projectId || initialLanguage);
    importedHash.current = handoff ? window.location.hash : '';
    let cancelled = false;
    async function restore() {
      try {
        const [list, activeId] = await Promise.all([store.listDrafts(), store.getActiveDraftId()]);
        if (cancelled) return;
        setRecent(list);
        const active = incoming ? undefined : list.find(item => item.id === activeId);
        const opening = active ?? entry.current;
        saved.current = incoming ? null : opening;
        setDraft(opening);
        setSaveStatus(active ? '已自动保存' : '');
      } catch {
        if (cancelled) return;
        saved.current = incoming ? null : entry.current;
        setSaveStatus('暂时无法读取草稿');
      }
      if (!cancelled) setReady(true);
    }
    void restore();
    return () => { mounted.current = false; cancelled = true; };
  }, [handoff, projectId, initialLanguage, store]);

  const flush = useCallback(() => {
    const snapshot = pending.current;
    if (!snapshot) return queue.current;
    const task = queue.current.catch(() => undefined).then(async () => {
      if (pending.current !== snapshot) return;
      await store.saveDraft(namedDraft(snapshot));
      const sessionOnly = store.hasSessionOnlyDrafts();
      if (pending.current === snapshot) {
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

  const editDeck = useCallback((next: PitchDeck) => setDraft(current =>
    current.deck === next ? current : { ...current, deck: next }), []);
  const edit = (patch: Partial<PitchDraftContent>) => setDraft(current => ({ ...current, ...patch }));

  async function manage(action: 'new' | 'continue' | 'copy' | 'delete', id?: string) {
    if (changing || busy) return;
    if (action === 'delete' && !window.confirm('删除这份提案草稿？')) return;
    setChanging(true);
    setError('');
    try {
      await flush();
      if (action === 'copy' && id) await store.duplicateDraft(id);
      if (action === 'delete' && id) await store.deleteDraft(id);
      if (action === 'continue' || action === 'new' || (action === 'delete' && id === draft.id)) {
        const next = action === 'continue' && id ? await store.loadDraft(id) : newDraft();
        if (next) {
          await store.setActiveDraftId(action === 'continue' ? next.id : null);
          saved.current = next;
          setDraft(next);
          setEdition(value => value + 1);
          setSaveStatus(action === 'continue' ? '已自动保存' : '');
        }
      }
      if (store.hasSessionOnlyDrafts()) setSaveStatus(sessionOnlyStatus);
      setRecent(await store.listDrafts());
    } catch {
      setError('当前草稿尚未保存，请保留本页并重试。');
    } finally {
      setChanging(false);
    }
  }

  async function startPreset(id: PitchPresetId) {
    if (changing || busy) return;
    setChanging(true);
    setError('');
    try {
      await flush();
      const { deck, plan } = createPitchPreset(id, draft.language, draft.tone);
      const next = namedDraft({ ...newDraft(), prompt: plan.prompt, language: plan.language, tone: plan.tone, plan, generatedFrom: plan, deck, step: 'deck', matchesPlan: true });
      await store.saveDraft(next);
      saved.current = next;
      setDraft(next);
      setEdition(value => value + 1);
      setSaveStatus(store.hasSessionOnlyDrafts() ? sessionOnlyStatus : '已自动保存');
      setRecent(await store.listDrafts());
    } catch {
      setError('无法保存场景提案，请重试。');
    } finally {
      setChanging(false);
    }
  }

  const handleSyncBuildings = useCallback(async (currentDeck: PitchDeck, buildingIds: string[], signal: AbortSignal) => {
    const result = await pitchRequest<{ deck: PitchDeck; candidates: OutlineBuildingCandidate[]; summary: string }>('sync', {
      deck: currentDeck,
      buildingIds,
    }, signal);
    signal.throwIfAborted();
    const parsedDeck = pitchDeckSchema.parse(result.deck);
    setDraft(prev => ({
      ...prev,
      generatedFrom: prev.generatedFrom ? { ...prev.generatedFrom, candidates: result.candidates } : undefined,
      plan: prev.plan ? { ...prev.plan, candidates: result.candidates } : undefined,
    }));
    return { deck: parsedDeck, summary: result.summary };
  }, []);

  const handleRefine = useCallback(async (input: {
    deck: PitchDeck; activeSlideId: string; scope: 'slide' | 'deck'; instruction: string;
  }, signal: AbortSignal) => {
    const result = await pitchRequest<RefinePitchResult>('refine', input, signal);
    return { ...result, deck: pitchDeckSchema.parse(result.deck) };
  }, []);

  const loadBuildingPhotos = useCallback(async (buildingIds: string[], signal: AbortSignal) => {
    if (!buildingIds.length) return [];
    const result = await pitchRequest<{ photos: AuthorizedBuildingPhoto[] }>(
      'photos?buildingIds=' + encodeURIComponent(buildingIds.join(',')), undefined, signal,
    );
    return result.photos ?? [];
  }, []);

  async function submit() {
    if (busy || changing || reading) return;
    const { signal } = lifetime.current;
    setBusy(true); setError('');
    try {
      if (step === 'brief') {
        const privatePrompt = privatePitchPattern.test(prompt);
        const visible = privatePrompt ? splitPitchBrief(prompt) : undefined;
        const cleaned = (visible?.text ?? prompt.trim()) || '北京办公选址';
        const attachmentFacts = (draft.attachments ?? []).map(file => file.material);
        if (visible?.review) attachmentFacts.push({ markets: [], quotes: [], review: ['private-boundary'] });
        const briefMaterial = attachmentFacts.length ? mergeBriefMaterials(attachmentFacts) : undefined;
        if (!plan || cleaned !== plan.prompt || draft.language !== plan.language || draft.tone !== plan.tone) {
          const next = pitchOutlinePlanSchema.parse(await pitchRequest('plan', {
            prompt: cleaned, briefMaterial, privateBrief: privatePrompt ? true : undefined,
            pinnedBuildingIds: pins, aiEvidence: ai, handoff: draft.handoff, projectId: draft.projectId, language: draft.language, tone: draft.tone,
          }, signal));
          signal.throwIfAborted();
          edit({ plan: next, language: next.language, tone: next.tone, step: 'outline', matchesPlan: false });
        } else edit({ step: 'outline' });
      } else {
        if (!pitchOutlinePlanSchema.safeParse(plan).success) throw new Error('请补全方案标题、每页标题和要点，并检查测算条件。');
        if (canResumeDeck) { edit({ step: 'deck' }); return; }
        if (deck && !window.confirm('重新生成会替换当前成稿中的手动修改。继续生成？')) return;
        const next = pitchDeckSchema.parse(await pitchRequest('generate', { plan }, signal));
        signal.throwIfAborted();
        edit({ deck: next, generatedFrom: plan, matchesPlan: true, step: 'deck' });
        setEdition(value => value + 1);
      }
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : '请求未完成，请重试。');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  if (!ready) return <p role="status">正在打开提案…</p>;
  const internalDeck = isNonOfficePitchScenario(generatedFrom?.scenario);
  return <>{deck && <div hidden={step !== 'deck'}><PitchStudioV2Preview key={edition} initialDeck={deck} teamAccount={userId} teamProjectSource={draft.projectId || draft.handoff || draft.aiEvidence ? true : undefined}
    approvedProjectHref={internalDeck ? undefined : classicPitchHref(draft.projectId ?? draft.handoff?.caseProject)}
    candidates={internalDeck ? undefined : generatedFrom?.candidates}
    onSyncBuildings={internalDeck ? undefined : handleSyncBuildings}
    onRefine={handleRefine}
    loadBuildingPhotos={internalDeck ? undefined : loadBuildingPhotos}
    onDeckChange={editDeck}
    onNew={() => void manage('new')}
    saveStatus={error || saveStatus}
    onBack={() => edit({ step: 'outline' })} downloadPlan={generatedFrom ?? null} /></div>}{step !== 'deck' && <main className={styles.shell}>
    <header className={styles.bar}><span>Pitch Studio</span>
      <div className={styles.workbenchActions}>
        {saveStatus && <small role="status">{saveStatus}</small>}
        <button className={styles.textAction} disabled={busy || changing} type="button" onClick={() => void manage('new')}>新建提案</button>
        <a href={classicPitchHref(draft.projectId ?? draft.handoff?.caseProject)}>项目与旧版工作台</a>
      </div>
    </header>
    <section className={step === 'brief' ? styles.brief : styles.outline}>
      {step === 'brief' ? <div className={styles.composer}>
        <h1>这次要做什么提案？</h1>
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <label htmlFor="pitch-brief">客户需求</label>
          {(ai || pins || draft.handoff || draft.projectId) && <p>{ai ? '已带入 Colliers AI 查询结果' : pins ? '已带入选择的 ' + pins.length + ' 栋楼' : '已带入来源与查询条件'}</p>}
          <BriefAttachments key={draft.id} attachments={draft.attachments} disabled={busy || changing || reading}
            onReading={setReading} onChange={attachments => {
              setDraft(current => current.id === draft.id ? { ...current, attachments, plan: undefined, matchesPlan: false } : current);
            }}>
          <textarea id="pitch-brief" rows={4} maxLength={4000} value={prompt} disabled={busy || changing}
            placeholder="例如，为律所比较北京 CBD 和望京的办公楼，约 2,000 ㎡。用四页讲清成本、通勤与谈判空间。"
            onChange={e => edit({ prompt: e.target.value })} />
          </BriefAttachments>
          <div className={styles.preferences}>
            <label>提案语言<select value={draft.language ?? 'zh'} disabled={busy || changing}
              onChange={event => edit({ language: event.target.value as PitchLanguage })}>
              {Object.entries(pitchLanguageLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            <label>行业语气<select value={draft.tone ?? ''} disabled={busy || changing}
              onChange={event => edit({ tone: (event.target.value || undefined) as PitchTone | undefined })}>
              <option value="">按需求匹配</option>
              {Object.entries(pitchTones).map(([id, tone]) => <option key={id} value={id}>{tone.label}</option>)}
            </select></label>
          </div>
          <div className={styles.submit}><button className={styles.primary} disabled={busy || changing || reading || (!prompt.trim() && !draft.attachments?.length)}>
            {busy ? '正在查资料、拟大纲…' : '生成大纲'} <ArrowRight size={18} /></button></div>
        </form>
        {!ai && !pins && <div className={styles.examples} aria-label="快捷需求示例">
          {quickExamples.map(item => (
            <button key={item.label} type="button" disabled={busy || changing} onClick={() => edit({ prompt: item.prompt })}>{item.label}</button>
          ))}
        </div>}
        {error && <p role="alert">{error}</p>}
      </div> : plan && <>
        <button className={styles.back} disabled={busy || changing} onClick={() => { edit({ step: 'brief' }); setError(''); }}>← 修改需求</button>
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <fieldset className={styles.fieldset} disabled={busy || changing}>
            <OutlineEditor plan={plan} onChange={plan => edit({ plan, matchesPlan: false })} />
          </fieldset>
          <div className={styles.footer}>{error && <p role="alert">{error}</p>}
            <button className={styles.primary} disabled={busy || changing}>{busy ? '正在核对资料、生成方案…' : canResumeDeck ? '返回成稿' : '生成方案'} <ArrowRight size={18}/></button></div>
        </form></>}
    </section>
    {step === 'brief' && <>
      <div className={styles.photo} aria-hidden="true" />
      <section className={styles.presets} aria-labelledby="pitch-presets-heading">
        <h2 id="pitch-presets-heading">从场景提案开始</h2>
        <div className={styles.presetGrid}>{pitchPresets.map(item =>
          <button key={item.id} className={styles.preset} type="button" disabled={busy || changing} onClick={() => void startPreset(item.id)}>
            <span className={styles.presetPhoto}><Image src={item.photo.src} alt="" width={560} height={315}
              sizes="(max-width: 560px) 90vw, (max-width: 1000px) 45vw, 25vw" /></span>
            <strong>{item.title}</strong>
            <span className={styles.presetDetails}>{item.description}<ArrowRight size={17} aria-hidden="true" /></span>
          </button>)}</div>
      </section>
      {recent.length > 0 && <section className={styles.recent} aria-labelledby="pitch-recents-heading">
        <h2 id="pitch-recents-heading">最近提案</h2>
        <ul>{recent.map(item => <li key={item.id}>
          <div><button className={styles.draftTitle} type="button" disabled={busy || changing} onClick={() => void manage('continue', item.id)}>{item.title}</button>
            <div className={styles.draftDetails}><span>{scenarioNames[item.scenario]}</span><span>{item.slideCount} 页</span>
              <time dateTime={new Date(item.updatedAt).toISOString()}>{formatDraftTime.format(item.updatedAt)}</time></div>
          </div>
          <div className={styles.draftActions}>
            <button className={styles.textAction} type="button" aria-label={`复制一份 · ${item.title}`} disabled={busy || changing} onClick={() => void manage('copy', item.id)}>复制一份</button>
            <button className={styles.textAction} type="button" aria-label={`删除 · ${item.title}`} disabled={busy || changing} onClick={() => void manage('delete', item.id)}>删除</button>
          </div>
        </li>)}</ul>
      </section>}
    </>}
  </main>}</>;
}
