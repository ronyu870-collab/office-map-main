'use client';

import { startTransition, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, LockKeyhole, Sparkles, Trash2, X } from 'lucide-react';
import {
  isNonOfficePitchScenario, isOutlineSourcePage, MAX_PITCH_CANDIDATES, MAX_PITCH_OUTLINE_BODY_PAGES, MAX_PITCH_OUTLINE_PAGES,
  pitchOutlinePlanSchema,
  type OutlineBuildingCandidate, type OutlineSlideDraft, type PitchOutlinePlan,
} from '@/src/lib/pitch-v2/outline-types';
import type { OutlineEditResult } from '@/src/lib/pitch-v2/outline-edit';
import { isBusinessSlideKind } from '@/src/lib/pitch-v2/business-slides';
import { UNCONFIRMED_GUIDED_COST_INPUT } from '@/src/lib/pitch-v2/cost-model';
import { inferDirectorProfile } from '@/src/lib/pitch-v2/director-profile';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { pitchLayoutCatalog } from '@/src/lib/pitch-v2/layout-catalog';
import { isConsultingDiagramKind, pitchThemeIds, MAX_LEASE_TERM_MONTHS, pitchVariants, type PitchSlide, type SlideKind } from '@/src/lib/pitch-v2/types';
import { scenarioNames, slideNames, themeNames } from './labels';
import { pitchRequest } from './client';
import { LayoutThumbnail } from './LayoutThumbnail';
import { createSlide, illustrateSlideTemplates, variantSlide } from './slide-templates';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import styles from './workbench.module.css';

type Props = { plan: PitchOutlinePlan; onChange: (value: PitchOutlinePlan) => void };

function BuildingPicker({ plan, onChange }: Props) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<OutlineBuildingCandidate[]>([]);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setMessage('正在查找…');
      try {
        const result = await pitchRequest<{ buildings: OutlineBuildingCandidate[] }>('buildings?q=' + encodeURIComponent(query.trim()), undefined, controller.signal);
        if (!controller.signal.aborted) { setRows(result.buildings); setMessage(result.buildings.length ? '' : '没有找到可加入的楼宇。'); }
      } catch (e) { if (!controller.signal.aborted) setMessage(e instanceof Error ? e.message : '查找失败。'); }
    }, 240);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);
  function remove(id: string) {
    const candidates = plan.candidates.filter(row => row.id !== id);
    // Remove only pages explicitly bound to the removed property.
    const slides = plan.slides.filter(s => s.buildingId !== id || isOutlineSourcePage(s));
    if (slides.every(isOutlineSourcePage)) slides.unshift({ id: crypto.randomUUID(), kind: 'freeform',
      variant: 'two-column-story', title: '选址建议', purpose: '记录本轮需确认的事项。' });
    onChange({ ...plan, candidates, slides });
  }
  return <section className={styles.buildings}><h2>候选楼宇 <span>{plan.candidates.length}</span></h2>
    <ul>{plan.candidates.map(row => <li key={row.id}><div><strong>{row.name}</strong><small>{row.submarket}
      {row.matchStatus === 'relaxed' && ' · ' + row.matchReason}</small></div>
      <button type="button" aria-label={'移除' + row.name} onClick={() => remove(row.id)}><X size={17}/></button></li>)}</ul>
    <label>查找楼宇<input type="search" value={query} maxLength={100} placeholder="输入楼名或商圈"
      onChange={e => { setQuery(e.target.value); setRows([]); setMessage(''); }} /></label>
    {message && <p role="status">{message}</p>}
    {rows.length > 0 && <ul aria-label="搜索结果">{rows.map(row => {
      const added = plan.candidates.some(c => c.id === row.id);
      return <li key={row.id}><span>{row.name}</span><button type="button" disabled={added || plan.candidates.length >= MAX_PITCH_CANDIDATES}
        onClick={() => onChange({ ...plan, candidates: [...plan.candidates, row] })}>{added ? '已加入' : '加入'}</button></li>;
    })}</ul>}
  </section>;
}

const visualNames = { chart: '数据图表', table: '方案比选', diagram: '咨询图示', photo: '配图', metrics: '关键指标',
  cards: '策略要点', timeline: '时间轴', text: '结论与论据' } as const;

function outlineVisualLabel(slide: OutlineSlideDraft, template: PitchSlide) {
  if (isOutlineSourcePage(slide)) return '引用来源';
  if (isConsultingDiagramKind(slide.kind)) return slideNames[slide.kind];
  if (slide.kind === 'executive-summary') return '董事会摘要';
  if (slide.kind === 'cost-waterfall') return '财务瀑布图';
  if (slide.kind === 'decision-matrix') return '加权评分矩阵';
  if (slide.kind === 'kpi-showcase') return '核心指标速览';
  if (slide.kind === 'freeform' || slide.kind === 'key-points') {
    if (slide.visualIntent === 'photo' || 'image' in template && template.image) return '实景图文';
    return slide.visualIntent ? visualNames[slide.visualIntent] : '结论与论据';
  }
  return slideNames[slide.kind];
}

export function OutlineEditor({ personal, plan, onChange, onAdjusting, lockedIds }: Props & { personal?: boolean; lockedIds?: string[]; onAdjusting?: (adjusting: boolean) => void }) {
  const scenario = plan.scenario ?? pitchIntent(plan.prompt).scenario;
  const internal = isNonOfficePitchScenario(scenario);
  const profile = plan.directorProfile ?? inferDirectorProfile(plan.prompt, plan.title);
  const document = (scenario === 'general-document' || scenario === 'general-business');
  const [kind, setKind] = useState<SlideKind>('freeform');
  const [after, setAfter] = useState('');
  const [instruction, setInstruction] = useState('');
  const instructionId = useId();
  const [adjustment, setAdjustment] = useState<{ pending?: boolean; error?: boolean; message: string }>();
  const pending = useRef<AbortController | null>(null);
  const composing = useRef(false);
  const latestPlan = useRef(plan);
  useLayoutEffect(() => { latestPlan.current = plan; }, [plan]);
  useEffect(() => () => {
    if (pending.current) {
      pending.current.abort();
      pending.current = null;
      onAdjusting?.(false);
    }
  }, [onAdjusting]);
  const examples = useMemo(() => createSampleSiteSelectionDeck().slides, []);
  const catalog = useMediaCatalog(!personal);
  const assets = useMemo(() => personal ? [] : catalog, [personal, catalog]);
  const [previewPlan, setPreviewPlan] = useState(plan);
  const [composingPageText, setComposingPageText] = useState(false);
  useEffect(() => {
    if (composingPageText || previewPlan === plan) return;
    const timer = setTimeout(() => startTransition(() => setPreviewPlan(plan)), 300);
    return () => clearTimeout(timer);
  }, [composingPageText, plan, previewPlan]);
  const templates = useMemo(() => {
    const { title, themeId, language, scenario, slides } = previewPlan;
    const illustrated = illustrateSlideTemplates({ title, themeId, language, scenario,
      slides: slides.map(slide => variantSlide(createSlide(slide.kind, slide.id, examples, language), slide.variant as PitchSlide['variant'])),
    }, assets, [], new Map(slides.map(slide => [slide.id, `${slide.title} ${slide.purpose}`])));
    return new Map(illustrated.map(slide => [slide.id, slide]));
  }, [assets, examples, previewPlan]);
  const currentBodyCount = plan.slides.filter(slide => !isOutlineSourcePage(slide)).length;
  const canAdd = plan.slides.length < MAX_PITCH_OUTLINE_PAGES
    && (document || currentBodyCount < MAX_PITCH_OUTLINE_BODY_PAGES);
  const inserted = useRef<string | null>(null);
  const inputRefs = useRef(new Map<string, HTMLTextAreaElement>());
  useEffect(() => {
    if (inserted.current) { inputRefs.current.get(inserted.current)?.focus(); inserted.current = null; }
  }, [plan.slides]);
  function updateSlide(id: string, changes: Partial<OutlineSlideDraft>) {
    onChange({ ...plan, slides: plan.slides.map(s => s.id === id ? { ...s, ...changes } : s) });
  }
  function updateAssumption(key: keyof PitchOutlinePlan['assumptions'], value: number) {
    onChange({
      ...plan, assumptions: { ...plan.assumptions, [key]: value },
      ...(Number.isFinite(value) && value > 0 && (key === 'areaSqm' || key === 'termMonths')
        && { confirmedCostFields: [...new Set([...plan.confirmedCostFields ?? [], key])] }),
    });
  }
  function move(i: number, by: number) {
    const slides = [...plan.slides];
    [slides[i], slides[i + by]] = [slides[i + by], slides[i]];
    onChange({ ...plan, slides });
  }
  async function adjustOutline() {
    const text = instruction.trim();
    if (text.length < 2 || pending.current || composing.current) return;
    const controller = new AbortController();
    pending.current = controller;
    onAdjusting?.(true);
    setAdjustment({ pending: true, message: '正在调整大纲…' });
    try {
      const { slides } = await pitchRequest<OutlineEditResult>('outline-edit', {
        instruction: text, scenario, language: plan.language, modelWithheld: plan.modelWithheld, slides: plan.slides, ...(lockedIds?.length && { lockedIds }),
      }, controller.signal);
      if (controller.signal.aborted) return;
      if (latestPlan.current !== plan) {
        setAdjustment({ error: true, message: '大纲已更新，请按当前版本重试。' });
        return;
      }
      const bodyCount = slides.filter(slide => !isOutlineSourcePage(slide)).length;
      const resized = slides.length !== plan.slides.length && (!document || Boolean(plan.directorProfile));
      const updated = pitchOutlinePlanSchema.parse({ ...plan, slides, pageCount: resized ? bodyCount : plan.pageCount });
      onChange(updated);
      setInstruction(value => value.trim() === text ? '' : value);
      setAdjustment({ message: '大纲已调整' });
    } catch (error) {
      if (!controller.signal.aborted) setAdjustment({ error: true, message: error instanceof Error && 'status' in error
        ? error.message : '未能调整大纲，原大纲已保留。请重试。' });
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        onAdjusting?.(false);
      }
    }
  }
  function cancelAdjustment() {
    pending.current?.abort();
    pending.current = null;
    onAdjusting?.(false);
    setAdjustment({ message: '已取消调整' });
  }
  function add() {
    if (!canAdd) return;
    const id = crypto.randomUUID();
    const slides = [...plan.slides];
    const index = slides.findIndex(s => s.id === after);
    slides.splice(index < 0 ? slides.length : index + 1, 0, { id, kind, variant: pitchVariants[kind][0],
      title: kind === 'freeform' ? '自定义专题' : slideNames[kind], purpose: kind === 'freeform' ? '' : slideNames[kind] + '与本轮决策相关的要点。',
      ...(kind === 'freeform' && { customTopic: '自定义专题' }) });
    inserted.current = id; onChange({ ...plan, slides });
  }
  const criteria = useMemo(() => {
    const items: { label: string; value: string }[] = [
      { label: '提案场景', value: scenarioNames[scenario] },
    ];
    if (internal) return items;
    const parsed = pitchIntent(plan.prompt, undefined, scenario);
    if (parsed.submarkets.length) items.push({ label: '目标商圈', value: parsed.submarkets.join('、') });
    const area = plan.authoring && plan.assumptions.areaSqm === UNCONFIRMED_GUIDED_COST_INPUT
      && !plan.briefMaterial?.areaSqm && !plan.confirmedCostFields?.includes('areaSqm') ? undefined : plan.assumptions.areaSqm;
    const estimated = plan.areaEstimate && !plan.confirmedCostFields?.includes('areaSqm');
    if (!parsed.quarterlyBrief && area) items.push({ label: estimated ? '估算面积' : '测算面积', value: `${area.toLocaleString('zh-CN')} ㎡` });
    if (parsed.unitBudget) items.push({ label: '预算上限', value: `${parsed.unitBudget} 元/㎡/${parsed.unitPeriod}` });
    else if (parsed.monthlyTotal) items.push({ label: '月度预算', value: `${parsed.monthlyTotal.toLocaleString('zh-CN')} 元` });
    if (parsed.move) items.push({ label: '目标迁入', value: parsed.move });
    if (plan.quarterLabel) items.push({ label: '数据季度', value: plan.quarterLabel });
    return items;
  }, [internal, scenario, plan.prompt, plan.authoring, plan.areaEstimate, plan.briefMaterial?.areaSqm, plan.assumptions.areaSqm, plan.confirmedCostFields, plan.quarterLabel]);

  return <>
    <h1>演示大纲</h1>
      {!personal && <div className={styles.outlineAdjustment}>
        <label htmlFor={instructionId}>一句话 AI 调大纲</label>
        <div className={styles.outlineAdjustmentRow}>
          <input id={instructionId} value={instruction} maxLength={600} placeholder="把季度走势放在案例前，整套压到 8 页"
            onChange={event => setInstruction(event.currentTarget.value)}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229) return;
              event.preventDefault(); void adjustOutline();
            }} />
          {adjustment?.pending
            ? <button className={styles.textAction} type="button" onClick={cancelAdjustment}>取消调整</button>
            : <button className={styles.primary} type="button" disabled={instruction.trim().length < 2}
              onClick={() => void adjustOutline()}><Sparkles size={16} aria-hidden="true"/>调整大纲</button>}
        </div>
        {adjustment && <p role={adjustment.error ? 'alert' : 'status'}>{adjustment.message}</p>}
      </div>}
    {plan.pageCount !== undefined && plan.pageCount !== currentBodyCount
      && <p role="status">目标 {plan.pageCount} 页</p>}
    {criteria.length > 0 && <dl className={styles.criteriaStrip} aria-label={internal ? '演示需求' : '本轮选址硬条件'}>
      {criteria.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
    </dl>}
    <label className={styles.titleLabel}>方案标题<input required maxLength={160} value={plan.title}
      onCompositionStart={() => setComposingPageText(true)} onCompositionEnd={() => setComposingPageText(false)}
      onChange={e => onChange({ ...plan, title: e.target.value, manualTitle: true })}/></label>
    <div className={styles.columns}><section className={styles.pages}><h2>页面顺序 <span>{plan.slides.length} 页</span></h2>
      <ol onCompositionStart={() => setComposingPageText(true)} onCompositionEnd={() => setComposingPageText(false)}>{plan.slides.map((slide, i) => {
        const locked = lockedIds?.includes(slide.id);
        const source = isOutlineSourcePage(slide) || locked;
        const illustrated = templates.get(slide.id);
        const template = illustrated?.kind === slide.kind && illustrated.variant === slide.variant ? illustrated
          : variantSlide(createSlide(slide.kind, slide.id, examples, plan.language), slide.variant as PitchSlide['variant']);
        return <li key={slide.id}>
          <div className={styles.pageThumbnail} role="img" aria-label={`第 ${i + 1} 页版式预览`}>
            <LayoutThumbnail slide={template} themeId={plan.themeId} language={plan.language} />
          </div>
          <div className={styles.pageFields}>
            <div className={styles.pageLabel}><span className={styles.number}>{String(i + 1).padStart(2, '0')}</span>
              <span>{outlineVisualLabel(slide, template)}</span>{locked && <span><LockKeyhole size={14}/>已锁定</span>}</div>
            <textarea rows={1} required readOnly={source} aria-label={'第 ' + (i + 1) + ' 页标题'} value={slide.title} maxLength={160}
            ref={el => { if (el) inputRefs.current.set(slide.id, el); else inputRefs.current.delete(slide.id); }}
            onChange={e => updateSlide(slide.id, { title: e.target.value, manualTitle: true,
              ...(slide.customTopic && { customTopic: e.target.value }) })} />
            {slide.coreClaim && slide.coreClaim !== slide.title && slide.coreClaim !== slide.purpose && <p>{slide.coreClaim}</p>}
            <textarea rows={2} required readOnly={source} aria-label={'第 ' + (i + 1) + ' 页要点'} value={slide.purpose} placeholder="这一页希望回答什么问题？" maxLength={300}
              onChange={e => updateSlide(slide.id, { purpose: e.target.value, manualPurpose: true })} /></div>
          <div className={styles.actions}>
            <button type="button" aria-label={'上移第 ' + (i + 1) + ' 页'} disabled={source || !i || lockedIds?.includes(plan.slides[i - 1]?.id)} onClick={() => move(i, -1)}><ArrowUp size={16}/></button>
            <button type="button" aria-label={'下移第 ' + (i + 1) + ' 页'} disabled={source || i === plan.slides.length - 1 || lockedIds?.includes(plan.slides[i + 1]?.id)} onClick={() => move(i, 1)}><ArrowDown size={16}/></button>
            <button type="button" aria-label={'删除第 ' + (i + 1) + ' 页'} disabled={source || currentBodyCount <= 1}
              onClick={() => onChange({ ...plan, slides: plan.slides.filter(s => s.id !== slide.id) })}><Trash2 size={16}/></button>
          </div>
        </li>;
      })}</ol>
      <div className={styles.add}><select aria-label="新增页类型" value={kind} onChange={e => setKind(e.target.value as SlideKind)}>
        {Object.entries(slideNames).filter(([key]) => Object.hasOwn(pitchLayoutCatalog, key) && (!document || isBusinessSlideKind(key as SlideKind)))
          .map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <select aria-label="插入位置" value={plan.slides.some(s => s.id === after) ? after : ''} onChange={e => setAfter(e.target.value)}>
          <option value="">放在末尾</option>{plan.slides.map((s, i) => <option value={s.id} key={s.id}>第 {i + 1} 页之后</option>)}</select>
        <button type="button" onClick={add} disabled={!canAdd}>＋ 加一页</button></div>
    </section><aside><h2>AI 导演编排摘要</h2>
      <dl className={styles.directorSummary}>
        <div><dt>叙事主线</dt><dd>{plan.title}</dd></div>
        <div><dt>叙事框架</dt><dd>{{SCQA:'情境、挑战与解答',PREP:'结论、依据与建议',STAR:'情境、任务、行动与成果',AIDA:'需求、价值与行动'}[profile.framework]}</dd></div>
        <div><dt>视觉风格</dt><dd>{themeNames[plan.themeId]}</dd></div>
      </dl>
      <h3>全套视觉节奏</h3><div className={styles.rhythmStrip} aria-label="各页视觉节奏">
        {plan.slides.map((slide, i) => <button type="button" key={slide.id} title={slide.title} aria-label={`定位第 ${i+1} 页`}
          data-intent={slide.visualIntent ?? slide.kind} onClick={() => { const field=inputRefs.current.get(slide.id); field?.focus(); field?.scrollIntoView?.({block:'center'}); }} />)}
      </div>{!personal && !internal && <BuildingPicker plan={plan} onChange={onChange}/>}
      <details><summary>{internal ? '方案配色' : '配色与测算条件'}</summary>
        <label>方案配色<select value={plan.themeId} onChange={e => onChange({ ...plan, themeId: e.target.value as PitchOutlinePlan['themeId'] })}>
          {pitchThemeIds.map(id => <option key={id} value={id}>{themeNames[id]}</option>)}</select></label>
        {!internal && ([['areaSqm','租赁面积（㎡）'], ['termMonths','租期（月）'], ['fitOutPerSqm','装修单价（元/㎡）'], ['depositMonths','押金（月）']] as const).map(([key, label]) =>
          <label key={key}>{label}<input type="number" required step="any" min={key === 'areaSqm' || key === 'termMonths' ? 0.01 : 0}
            max={key === 'termMonths' ? MAX_LEASE_TERM_MONTHS : undefined} value={Number.isFinite(plan.assumptions[key]) ? plan.assumptions[key] : ''}
            onChange={e => updateAssumption(key, e.target.valueAsNumber)} /></label>)}
        {!internal && plan.areaEstimate && !plan.confirmedCostFields?.includes('areaSqm') && <button type="button" className={styles.textAction}
          onClick={() => updateAssumption('areaSqm', plan.assumptions.areaSqm)}>确认估算面积</button>}
        {!internal && plan.briefMaterial && (['monthlyBudget', 'rentBudget'] as const).map(key => {
          const material = plan.briefMaterial!;
          if (material[key] === undefined) return null;
          const label = key === 'monthlyBudget' ? '月度预算（元）' : '租金预算（元/㎡/月）';
          return <label key={key}>{label}<input type="number" min={1} step="any" value={material[key]} onChange={event => {
            const value = event.target.valueAsNumber;
            if (Number.isFinite(value) && value > 0) onChange({ ...plan, briefMaterial: { ...material, [key]: value,
              ...(key === 'monthlyBudget' && { budgetInput: { amount: value, period: 'month' } }),
            } });
          }} /></label>;
        })}
      </details>
      {(plan.optionalHints ?? plan.dataNotes).length > 0 && <details><summary>可选补充</summary><ul>{(plan.optionalHints ?? plan.dataNotes).map(n => <li key={n}>{n}</li>)}</ul></details>}
    </aside></div></>;
}
