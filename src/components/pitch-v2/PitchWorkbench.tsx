'use client';

import { useCallback, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { PitchHandoffNavigation } from '../pitch/PitchHandoffLink';
import { pitchOutlinePlanSchema, type OutlineBuildingCandidate, type PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import type { RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import { pitchDeckSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';
import { PitchStudioV2Preview } from './PitchStudioV2Preview';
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

export function PitchWorkbench({ handoff }: { handoff?: PitchHandoffNavigation | null }) {
  const source = handoff?.source;
  const pins = source?.kind === 'buildings' ? source.buildingIds : undefined;
  const ai = source?.kind === 'ai-evidence' ? source : undefined;
  const [prompt, setPrompt] = useState(pins ? '请比较所选的 ' + pins.length + ' 栋楼，整理租赁成本与带看建议。'
    : ai ? '请用这次对话中的研究结果，做一份四页的选址简报。' : '');
  const [plan, setPlan] = useState<PitchOutlinePlan>();
  const [deck, setDeck] = useState<PitchDeck>();
  const [generatedFrom, setGeneratedFrom] = useState<PitchOutlinePlan>();
  const [edition, setEdition] = useState(0);
  const [step, setStep] = useState<'brief' | 'outline' | 'deck'>('brief');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lifetime = usePitchRequestLifetime();

  const handleSyncBuildings = useCallback(async (currentDeck: PitchDeck, buildingIds: string[], signal: AbortSignal) => {
    const result = await pitchRequest<{ deck: PitchDeck; candidates: OutlineBuildingCandidate[]; summary: string }>('sync', {
      deck: currentDeck,
      buildingIds,
    }, signal);
    const parsedDeck = pitchDeckSchema.parse(result.deck);
    setGeneratedFrom(prev => prev ? { ...prev, candidates: result.candidates } : prev);
    setPlan(prev => prev ? { ...prev, candidates: result.candidates } : prev);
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
    if (busy) return;
    const { signal } = lifetime.current;
    setBusy(true); setError('');
    try {
      if (step === 'brief') {
        if (!plan || prompt.trim() !== plan.prompt) {
          setPlan(pitchOutlinePlanSchema.parse(await pitchRequest('plan', { prompt: prompt.trim(), pinnedBuildingIds: pins, aiEvidence: ai }, signal)));
        }
        setStep('outline');
      } else {
        if (!pitchOutlinePlanSchema.safeParse(plan).success) throw new Error('请补全方案标题、每页标题和要点，并检查测算条件。');
        if (deck && generatedFrom === plan) { setStep('deck'); return; }
        if (deck && !window.confirm('重新生成会替换当前成稿中的手动修改。继续生成？')) return;
        setDeck(pitchDeckSchema.parse(await pitchRequest('generate', { plan }, signal)));
        setGeneratedFrom(plan); setEdition(v => v + 1); setStep('deck');
      }
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : '请求未完成，请重试。');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return <>{deck && <div hidden={step !== 'deck'}><PitchStudioV2Preview key={edition} initialDeck={deck}
    candidates={generatedFrom?.candidates}
    onSyncBuildings={handleSyncBuildings}
    onRefine={handleRefine}
    loadBuildingPhotos={loadBuildingPhotos}
    onBack={() => setStep('outline')} downloadPlan={generatedFrom} /></div>}{step !== 'deck' && <main className={styles.shell}>
    <header className={styles.bar}><span>Pitch Studio</span><a href="/intelligence/pitch?classic=1">项目与旧版工作台</a></header>
    <section className={step === 'brief' ? styles.brief : styles.outline}>
      {step === 'brief' ? <div className={styles.composer}>
        <h1>这次要做什么提案？</h1>
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <label htmlFor="pitch-brief">客户需求</label>
          {(ai || pins) && <p>{ai ? '已带入 Colliers AI 查询结果' : '已带入地图选择的 ' + pins!.length + ' 栋楼'}</p>}
          <textarea id="pitch-brief" rows={4} maxLength={4000} value={prompt} disabled={busy}
            placeholder="例如，为律所比较北京 CBD 和望京的办公楼，约 2,000 ㎡。用四页讲清成本、通勤与谈判空间。"
            onChange={e => setPrompt(e.target.value)} required />
          <div className={styles.submit}><button className={styles.primary} disabled={busy || !prompt.trim()}>
            {busy ? '正在查资料、拟大纲…' : '生成大纲'} <ArrowRight size={18} /></button></div>
        </form>
        {!ai && !pins && <div className={styles.examples} aria-label="快捷需求示例">
          {quickExamples.map(item => (
            <button key={item.label} type="button" disabled={busy} onClick={() => setPrompt(item.prompt)}>{item.label}</button>
          ))}
        </div>}
        {error && <p role="alert">{error}</p>}
      </div> : plan && <>
        <button className={styles.back} disabled={busy} onClick={() => { setStep('brief'); setError(''); }}>← 修改需求</button>
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <fieldset className={styles.fieldset} disabled={busy}>
            <OutlineEditor plan={plan} onChange={setPlan} />
          </fieldset>
          <div className={styles.footer}>{error && <p role="alert">{error}</p>}
            <button className={styles.primary} disabled={busy}>{busy ? '正在核对资料、生成方案…' : deck && plan === generatedFrom ? '返回成稿' : '生成方案'} <ArrowRight size={18}/></button></div>
        </form></>}
    </section>
    {step === 'brief' && <div className={styles.photo} aria-hidden="true" />}
  </main>}</>;
}
