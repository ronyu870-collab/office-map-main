'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2, X } from 'lucide-react';
import {
  isNonOfficePitchScenario, MAX_PITCH_CANDIDATES, MAX_PITCH_OUTLINE_BODY_PAGES, MAX_PITCH_OUTLINE_PAGES,
  type OutlineBuildingCandidate, type OutlineSlideDraft, type PitchOutlinePlan,
} from '@/src/lib/pitch-v2/outline-types';
import { isBusinessSlideKind } from '@/src/lib/pitch-v2/business-slides';
import { UNCONFIRMED_GUIDED_COST_INPUT } from '@/src/lib/pitch-v2/cost-model';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { MAX_LEASE_TERM_MONTHS, pitchVariants, type SlideKind } from '@/src/lib/pitch-v2/types';
import { scenarioNames, slideNames, themeNames } from './labels';
import { pitchRequest } from './client';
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
    const slides = plan.slides.filter(s => s.buildingId !== id);
    onChange({ ...plan, candidates, slides: slides.length ? slides : [{ id: crypto.randomUUID(), kind: 'freeform',
      variant: 'two-column-story', title: '选址建议', purpose: '记录本轮需确认的事项。' }] });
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

export function OutlineEditor({ plan, onChange }: Props) {
  const scenario = plan.scenario ?? pitchIntent(plan.prompt).scenario;
  const internal = isNonOfficePitchScenario(scenario);
  const document = scenario === 'general-document';
  const [kind, setKind] = useState<SlideKind>('freeform');
  const [after, setAfter] = useState('');
  const canAdd = plan.slides.length < MAX_PITCH_OUTLINE_PAGES
    && (document || plan.slides.filter(slide => !slide.handoffEvidence && !slide.aiEvidence).length < MAX_PITCH_OUTLINE_BODY_PAGES);
  const inserted = useRef<string | null>(null);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());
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
    if (!parsed.quarterlyBrief && area) items.push({ label: '测算面积', value: `${area.toLocaleString('zh-CN')} ㎡` });
    if (parsed.unitBudget) items.push({ label: '预算上限', value: `${parsed.unitBudget} 元/㎡/${parsed.unitPeriod}` });
    else if (parsed.monthlyTotal) items.push({ label: '月度预算', value: `${parsed.monthlyTotal.toLocaleString('zh-CN')} 元` });
    if (parsed.move) items.push({ label: '目标迁入', value: parsed.move });
    if (plan.quarterLabel) items.push({ label: '数据季度', value: plan.quarterLabel });
    return items;
  }, [internal, scenario, plan.prompt, plan.authoring, plan.briefMaterial?.areaSqm, plan.assumptions.areaSqm, plan.confirmedCostFields, plan.quarterLabel]);

  return <>
    <h1>确认提案大纲</h1>
    {plan.pageCount !== undefined && <p role="status">大纲 {plan.slides.length} 页{plan.pageCount !== plan.slides.length
      ? ` · 目标 ${plan.pageCount} 页` : plan.pageCount === 18 ? ' · 详案' : ''}</p>}
    {criteria.length > 0 && <dl className={styles.criteriaStrip} aria-label={internal ? '演示需求' : '本轮选址硬条件'}>
      {criteria.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
    </dl>}
    <label className={styles.titleLabel}>方案标题<input required maxLength={160} value={plan.title}
      onChange={e => onChange({ ...plan, title: e.target.value, manualTitle: true })}/></label>
    <div className={styles.columns}><section className={styles.pages}><h2>页面顺序 <span>{plan.slides.length} 页</span></h2>
      <ol>{plan.slides.map((slide, i) => <li key={slide.id}>
        <span className={styles.number}>{String(i + 1).padStart(2, '0')}</span>
        <div className={styles.pageFields}><input required aria-label={'第 ' + (i + 1) + ' 页标题'} value={slide.title} maxLength={160}
          ref={el => { if (el) inputRefs.current.set(slide.id, el); else inputRefs.current.delete(slide.id); }}
          onChange={e => updateSlide(slide.id, { title: e.target.value, manualTitle: true,
            ...(slide.customTopic && { customTopic: e.target.value }) })} />
          <input required aria-label={'第 ' + (i + 1) + ' 页要点'} value={slide.purpose} placeholder="这一页希望回答什么问题？" maxLength={300}
            onChange={e => updateSlide(slide.id, { purpose: e.target.value, manualPurpose: true })} /></div>
        <div className={styles.actions}>
          <button type="button" aria-label={'上移第 ' + (i + 1) + ' 页'} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={16}/></button>
          <button type="button" aria-label={'下移第 ' + (i + 1) + ' 页'} disabled={i === plan.slides.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16}/></button>
          <button type="button" aria-label={'删除第 ' + (i + 1) + ' 页'} disabled={plan.slides.length === 1}
            onClick={() => onChange({ ...plan, slides: plan.slides.filter(s => s.id !== slide.id) })}><Trash2 size={16}/></button>
        </div></li>)}</ol>
      <div className={styles.add}><select aria-label="新增页类型" value={kind} onChange={e => setKind(e.target.value as SlideKind)}>
        {Object.entries(slideNames).filter(([key]) => !document || isBusinessSlideKind(key as SlideKind)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <select aria-label="插入位置" value={plan.slides.some(s => s.id === after) ? after : ''} onChange={e => setAfter(e.target.value)}>
          <option value="">放在末尾</option>{plan.slides.map((s, i) => <option value={s.id} key={s.id}>第 {i + 1} 页之后</option>)}</select>
        <button type="button" onClick={add} disabled={!canAdd}>＋ 加一页</button></div>
    </section><aside>{!internal && <BuildingPicker plan={plan} onChange={onChange}/>}
      <details><summary>{internal ? '方案配色' : '配色与测算条件'}</summary>
        <label>方案配色<select value={plan.themeId} onChange={e => onChange({ ...plan, themeId: e.target.value as PitchOutlinePlan['themeId'] })}>
          {Object.entries(themeNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {!internal && ([['areaSqm','租赁面积（㎡）'], ['termMonths','租期（月）'], ['fitOutPerSqm','装修单价（元/㎡）'], ['depositMonths','押金（月）']] as const).map(([key, label]) =>
          <label key={key}>{label}<input type="number" required step="any" min={key === 'areaSqm' || key === 'termMonths' ? 0.01 : 0}
            max={key === 'termMonths' ? MAX_LEASE_TERM_MONTHS : undefined} value={Number.isFinite(plan.assumptions[key]) ? plan.assumptions[key] : ''}
            onChange={e => updateAssumption(key, e.target.valueAsNumber)} /></label>)}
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
      {plan.dataNotes.length > 0 && <details><summary>资料与口径</summary><ul>{plan.dataNotes.map(n => <li key={n}>{n}</li>)}</ul></details>}
    </aside></div></>;
}
