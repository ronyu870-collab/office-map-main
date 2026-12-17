import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { isOutlineSourcePage, type OutlineSlideDraft, type PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { compactCatalogForScenario, pitchLayoutCatalog } from '@/src/lib/pitch-v2/layout-catalog';
import { isSingleBuildingOutlineKind } from '@/src/lib/pitch-v2/outline-copy';
import type { StudioLayout } from '@/src/lib/shared-intelligence/design/spec';
import type { SlideKind } from '@/src/lib/pitch-v2/types';
import { slideNames } from './labels';
import ui from './studio.module.css';

const outlineGroups: readonly { label: string; kinds: readonly SlideKind[] }[] = [
  { label: '开篇与结构', kinds: ['cover', 'agenda', 'chapter-divider', 'executive-summary', 'closing-contact'] },
  { label: '数据与定位', kinds: ['chart-insight', 'kpi-showcase', 'positioning-matrix', 'location-schematic', 'market-overview'] },
  { label: '楼宇与成本', kinds: ['dual-showcase', 'comparison', 'spotlight', 'monograph-spread', 'property-gallery', 'project-highlights', 'cost-model', 'cost-waterfall'] },
  { label: '咨询图示与决策', kinds: ['decision-matrix', 'scenario-options', 'key-points', 'process-flow', 'funnel-stages', 'matrix-2x2', 'layered-architecture', 'pros-cons-split'] },
  { label: '推进与团队', kinds: ['timeline', 'workstream-roadmap', 'value-proposition', 'case-study', 'team-roster', 'freeform'] },
];

function source(plan:PitchOutlinePlan, page:OutlineSlideDraft) {
  if (isOutlineSourcePage(page)) return '已带入资料';
  const building = plan.candidates.find(item => item.id === page.buildingId);
  if (building) return [building.name, building.quarterLabel].filter(Boolean).join(' · ');
  if ((page.kind === 'chart-insight' || page.kind === 'market-overview') && plan.marketSnapshot?.series.length) return plan.marketSnapshot.quarterLabel + ' · 市场走势';
  if (page.kind.startsWith('cost-')) return [plan.assumptions.areaSqm+' ㎡',plan.assumptions.termMonths+' 个月'].join(' · ');
  if (['comparison', 'dual-showcase', 'positioning-matrix', 'location-schematic', 'property-gallery'].includes(page.kind) && plan.candidates.length) {
    return plan.candidates.length + ' 栋候选楼宇';
  }
  return plan.intake?.materials[0]?.name ?? '演示需求';
}

export function StudioOutline({plan,lockedIds,onChange}:{plan:PitchOutlinePlan;lockedIds?:string[];onChange:(next:PitchOutlinePlan)=>void}) {
  const dragging = useRef<number | null>(null);
  const fixed = (page:OutlineSlideDraft) => Boolean(isOutlineSourcePage(page) || page.locked || lockedIds?.includes(page.id));
  const update = (slides:OutlineSlideDraft[]) => onChange({...plan,slides,pageCount:Math.min(30,slides.filter(page=>!isOutlineSourcePage(page)).length)});
  const allowedKinds = new Set<SlideKind>(compactCatalogForScenario(plan.scenario ?? 'site-selection').map(item => item.kind));
  const groupedOptions = outlineGroups
    .map(group => ({ label: group.label, kinds: group.kinds.filter(kind => allowedKinds.has(kind)) }))
    .filter(group => group.kinds.length > 0);
  function move(from:number,to:number) {
    if (!plan.slides[to] || from===to || plan.slides.slice(Math.min(from,to),Math.max(from,to)+1).some(fixed)) return;
    const pages = [...plan.slides];
    pages.splice(to,0,pages.splice(from,1)[0]);
    update(pages);
  }
  const extra = plan.intake?.answers.find(answer=>answer.id==='general-focus')?.value ?? '';
  return <div className={ui.outline}>
    <div>
      <h1>演示大纲 <span>{plan.slides.length} 页</span></h1>
      <input className={ui.title} aria-label="方案标题" maxLength={160} value={plan.title} onChange={e=>onChange({...plan,title:e.target.value,manualTitle:true})}/>
      <ol>{plan.slides.map((page,i)=>{
        const locked = fixed(page);
        const change = (patch:Partial<OutlineSlideDraft>) => update(plan.slides.map(p=>p===page?{...p,...patch}:p));
        const label = '第 '+(i+1)+' 页';
        const singleBuilding = isSingleBuildingOutlineKind(page.kind);
        return <li key={page.id} draggable={!locked} onDragStart={e=>{dragging.current=i;e.dataTransfer.setData('text/plain',page.id);}}
          onDragOver={e=>{if(dragging.current!==null)e.preventDefault();}} onDragEnd={()=>{dragging.current=null;}}
          onDrop={e=>{e.preventDefault();if(dragging.current!==null)move(dragging.current,i);dragging.current=null;}}>
          <span className={ui.number}><GripVertical size={16}/>{String(i+1).padStart(2,'0')}</span>
          <div>
            <textarea rows={1} aria-label={label+'标题'} maxLength={160} value={page.title} disabled={locked}
              onChange={e=>change({title:e.target.value,manualTitle:true,coreClaim:e.target.value||undefined})}/>
            <div className={ui.tags}>
              <select aria-label={label+'版式'} disabled={locked} value={page.kind} onChange={e=>{
                const kind = e.target.value as StudioLayout;
                change({kind, variant:pitchLayoutCatalog[kind].variants[0], visualIntent:undefined,
                  buildingId:isSingleBuildingOutlineKind(kind)?page.buildingId??plan.candidates[0]?.id:undefined});
              }}>
                {!allowedKinds.has(page.kind) && <option value={page.kind}>{slideNames[page.kind]}</option>}
                {groupedOptions.map(group => <optgroup key={group.label} label={group.label}>
                  {group.kinds.map(kind => <option key={kind} value={kind}>{slideNames[kind]}</option>)}
                </optgroup>)}
              </select>
              {singleBuilding && plan.candidates.length ? <select aria-label={label+'楼宇'} disabled={locked} value={page.buildingId??''}
                onChange={e=>change({buildingId:e.target.value})}>{!page.buildingId&&<option value="">选择楼宇</option>}
                {plan.candidates.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select> : <span>{source(plan,page)}</span>}
            </div>
          </div>
          <div className={ui.moves}>
            <button type="button" aria-label={'上移'+label} disabled={locked || !i || fixed(plan.slides[i-1])} onClick={()=>move(i,i-1)}><ArrowUp size={16}/></button>
            <button type="button" aria-label={'下移'+label} disabled={locked || i===plan.slides.length-1 || fixed(plan.slides[i+1])} onClick={()=>move(i,i+1)}><ArrowDown size={16}/></button>
            <button type="button" aria-label={'删除'+label} disabled={locked || plan.slides.length===1 || plan.slides.slice(i+1).some(p=>lockedIds?.includes(p.id))}
              onClick={()=>update(plan.slides.filter(p=>p!==page))}><Trash2 size={16}/></button>
          </div>
        </li>;
      })}</ol>
      <button type="button" disabled={plan.slides.length>=30} onClick={()=>update([...plan.slides,{id:crypto.randomUUID(),kind:'key-points',
        variant:'anchor-split',title:plan.language==='en'?'Key takeaway':'新增要点',purpose:plan.clientSummary.slice(0,300)}])}><Plus size={18}/>添加一页</button>
    </div>
    {!!plan.optionalHints?.length && <aside>
      <h2>可补充信息</h2><p>不填也可直接生成</p>
      {plan.optionalHints.map((hint,i)=><p key={i}>{hint}</p>)}
      <textarea aria-label="可补充信息" placeholder="听众、重点或其他要求" rows={4} value={extra} maxLength={1000} onChange={e=>{
        const answers = plan.intake?.answers.filter(a=>a.id!=='general-focus') ?? [];
        if(e.target.value) answers.push({id:'general-focus',value:e.target.value});
        onChange({...plan,intake:{materials:[],...plan.intake,answers:answers.slice(-16)}});
      }}/>
    </aside>}
  </div>;
}
