'use client';
import { activeEntries } from '@/src/lib/drafts/form';
import { useControlDraft } from './useControlDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { useDraftTarget } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry'
import * as React from 'react';
import { TOOL_GROUPS, TOOL_LABELS } from '@/src/features/colliers-ai/tool-labels';
import { controlConfigSchema, DEEP_CHAT_TIMEOUT_MS, SLOW_CHAT_OUTPUT_TOKENS, SLOW_CHAT_TIMEOUT_MS, type ControlConfig, type RegisteredModel } from '@/src/lib/intelligence/control/config';
import { configurationDiff, type ManagementRead } from '@/src/lib/intelligence/control/managementView';
import type { ControlAction } from './common';
import { labels } from './common';

type Props={read:ManagementRead;initial:ControlConfig|null;onDirty:(dirty:boolean)=>void;act:ControlAction;busy:boolean;budgetOnly?:boolean;availableTools?:string[];hardLimits?:{tokens:number;usd:number;outputTokens:number;timeoutMs:number;deepTimeoutMs?:number}};
export function defaultConfiguration(model:RegisteredModel,hard?:Props['hardLimits'],quickModel = model):ControlConfig{
 const policy={model:model.id,fallback:null,limits:{tokens:128000,usd:1.50,outputTokens:Math.min(SLOW_CHAT_OUTPUT_TOKENS,model.outputLimit??Infinity),timeoutMs:SLOW_CHAT_TIMEOUT_MS,attempts:4,tools:4}};
 if(hard)policy.limits={...policy.limits,tokens:hard.tokens,usd:hard.usd,timeoutMs:Math.min(hard.timeoutMs,SLOW_CHAT_TIMEOUT_MS),outputTokens:Math.min(hard.outputTokens,model.outputLimit??hard.outputTokens)};
 const deep={...policy,limits:{...policy.limits,timeoutMs:hard?.deepTimeoutMs??hard?.timeoutMs??DEEP_CHAT_TIMEOUT_MS}};
 const quick={...policy,model:quickModel.id,limits:{...policy.limits,outputTokens:Math.min(1800,quickModel.outputLimit??Infinity,policy.limits.outputTokens)}};
 return controlConfigSchema.parse({protocol:'ai-control-config/1',modes:{quick,professional:policy,deep},purposes:{semantic_intent:null,synthesis:null},budget:{kind:'observe',dailyUsd:1,monthlyUsd:10,testDailyUsd:0,warningPercent:[85],providerLimits:{deepseek:null,openai:null},modelLimits:{}},disabledTools:[]});
}
export function restoredControlConfiguration(config: ControlConfig | null): ControlConfig {
 if (!config?.budget) throw Error('配置格式已变化。');
 const result = controlConfigSchema.safeParse({
   ...config,
   budget: { ...config.budget, modelLimits: activeEntries(config.budget.modelLimits) },
 });
 if (!result.success) throw Error('配置格式已变化，请核对后重新填写。');
 return result.data;
}

function BudgetLimits({ config, models, canBudget, edit }: {
  config: ControlConfig; models: ManagementRead['models']; canBudget: boolean; edit: (next: ControlConfig) => void;
}) {
  const { budget } = config;
  return <details><summary>供应商及模型独立预算</summary>
    {['deepseek', 'openai', ...models.map(model => model.id)].map(key => {
      const provider = key === 'deepseek' || key === 'openai';
      const value = provider ? budget.providerLimits[key] : budget.modelLimits[key];
      const change = (next: { dailyUsd: number; monthlyUsd: number } | null) => {
        const limits = provider ? { providerLimits: { ...budget.providerLimits, [key]: next } }
          : { modelLimits: next ? { ...budget.modelLimits, [key]: next }
            : Object.fromEntries(Object.entries(budget.modelLimits).filter(([id]) => id !== key)) };
        edit({ ...config, budget: { ...budget, ...limits } });
      };
      return <div className="cc-row" key={key}>
        <label><input disabled={!canBudget} type="checkbox" checked={!!value} onChange={e =>
          change(e.target.checked ? { dailyUsd: budget.dailyUsd, monthlyUsd: budget.monthlyUsd } : null)} />{key}</label>
        {value && (['dailyUsd', 'monthlyUsd'] as const).map(field => <label key={field}>
          {field === 'dailyUsd' ? '日 USD' : '月 USD'}
          <input disabled={!canBudget} type="number" step="0.001" value={value[field]}
            onChange={e => change({ ...value, [field]: Number(e.target.value) })} />
        </label>)}
      </div>;
    })}
  </details>;
}

export function ControlConfiguration({read,initial,onDirty,act,busy,budgetOnly=false,availableTools=[],hardLimits}:Props){
 const eligible=read.models.filter(m=>m.enabled&&m.verification!=='unverified'&&m.tools&&m.streaming);
 const first=eligible.find(m=>m.model==='deepseek-v4-pro')??eligible[0];
 const quick=eligible.find(m=>m.model==='deepseek-flash');
 const [modelSearch,setModelSearch]=React.useState(''),[provider,setProvider]=React.useState('');
 const [config,setConfig]=React.useState<ControlConfig|null>(initial??(first?defaultConfiguration(first,hardLimits,quick):null)),[reason,setReason]=React.useState(''),[preview,setPreview]=React.useState<unknown>(null),[draftId,setDraftId]=React.useState<string|null>(null);
 const [baseRevision,setBaseRevision]=React.useState(read.state.revision);
 const [baseline,setBaseline]=React.useState(()=>JSON.stringify(initial));
 const changed=JSON.stringify(config)!==baseline;
 const [editing, setEditing] = React.useState(false);
 const [edited, setEdited] = React.useState(false);
 const generation = React.useRef(0);
 const canModels=read.capabilities.includes('models:write'),canBudget=read.capabilities.includes('budgets:write');
 const target = useDraftTarget();
 const workspace = useControlDraft(formDraft('aiControl', budgetOnly ? 'budget' : 'config'),
   !!config && (canModels || canBudget) && (editing || edited || target?.form === 'aiControl'),
   { config, reason, revision: baseRevision },
   item => {
     const restored = restoredControlConfiguration(item.config);
     if (typeof item.reason !== 'string' || typeof item.revision !== 'string') throw Error('配置版本有误。');
     setBaseRevision(item.revision);
     generation.current++;
     setConfig(restored);
     setReason(item.reason);
     setPreview(null);
     setDraftId(null);
     setEdited(true);
   }, act, edited);
 React.useEffect(()=>{onDirty(changed);return()=>onDirty(false);},[changed,onDirty]);
 const models=read.models;
 const matches=(m:RegisteredModel)=>!provider||m.provider===provider;
 const options=(selected:string,needs:'agent'|'semantic',output:number,excludeProvider?:string)=>models.filter(m=>m.id===selected||((!excludeProvider||m.provider!==excludeProvider)&&matches(m)&&`${m.name} ${m.model} ${m.id}`.toLocaleLowerCase().includes(modelSearch.trim().toLocaleLowerCase()))).map(m=>{
  const unavailable=!m.enabled?'已停用':m.verification==='unverified'||m.verification==='verified'&&!m.verifiedAt?'未验证':needs==='agent'&&(!m.tools||!m.streaming)?'缺少工具或流式能力':needs==='semantic'&&!m.structured?'缺少结构化能力':m.outputLimit!==null&&m.outputLimit<output?'输出限额不足':null;
  return <option key={m.id} value={m.id} disabled={!!unavailable}>{m.id===selected?'已选 · ':''}{m.name} · {m.provider} · {unavailable??labels[m.verification]}</option>;
 });
 const edit=React.useCallback((next:ControlConfig)=>{
   generation.current++;
   setEdited(true); setConfig(next); setPreview(null); setDraftId(null);
 },[]);
 if(!config)return <p>请先在模型管理中登记并启用模型。</p>;
 const fields=['tokens','usd','outputTokens','timeoutMs','attempts','tools'] as const;
 const names={tokens:'请求 Token 上界',usd:'请求费用上界（USD）',outputTokens:'单次输出 Token',timeoutMs:'供应商超时（毫秒）',attempts:'最多模型尝试',tools:'最多工具调用'};
 const diff=configurationDiff(initial,config);
 const knownTools = new Set<string>(TOOL_GROUPS.flatMap(group => [...group.tools]));
 const groups = [
  ...TOOL_GROUPS.map(({ label, tools }) => ({ label, tools: availableTools.filter(name => tools.some(tool => tool === name)) })),
  { label: '其他工具', tools: availableTools.filter(name => !knownTools.has(name)) },
 ].filter(group => group.tools.length > 0);
 const enabledCount = availableTools.filter(name => !config.disabledTools.includes(name)).length;
 function setToolsEnabled(tools: string[], enabled: boolean) {
  if (!canModels || !config) return;
  const disabledTools = enabled ? config.disabledTools.filter(name => !tools.includes(name))
    : [...new Set([...config.disabledTools, ...tools])];
  edit({ ...config, disabledTools });
 }
 return <section aria-label="配置编辑" onFocusCapture={() => setEditing(true)}>
  <FormDraftPanel draft={workspace} />
  <fieldset className="contents" disabled={busy || workspace.saving}>
  <p>发布后，新请求使用新配置。</p>
  {!budgetOnly&&<details><summary>筛选可选模型</summary><div className="cc-row"><label>模型名称或 ID<input value={modelSearch} maxLength={120} onChange={e=>setModelSearch(e.target.value)}/></label><label>模型供应商<select value={provider} onChange={e=>setProvider(e.target.value)}><option value="">全部供应商</option><option value="deepseek">DeepSeek</option><option value="openai">OpenAI</option></select></label></div></details>}
  <div className="cc-grid">{(['quick','professional','deep'] as const).map(mode=><fieldset key={mode}><legend>{labels[mode]}</legend>
   {!budgetOnly&&<><label>模型<select disabled={!canModels} value={config.modes[mode].model} onChange={e=>edit({...config,modes:{...config.modes,[mode]:{...config.modes[mode],model:e.target.value}}})}>{options(config.modes[mode].model,'agent',config.modes[mode].limits.outputTokens)}</select></label>
   <label>跨供应商回退<select disabled={!canModels} value={config.modes[mode].fallback??''} onChange={e=>edit({...config,modes:{...config.modes,[mode]:{...config.modes[mode],fallback:e.target.value||null}}})}><option value="">停用</option>{options(config.modes[mode].fallback??'','agent',config.modes[mode].limits.outputTokens,models.find(m=>m.id===config.modes[mode].model)?.provider)}</select></label></>}
   {fields.map(key=><label key={key}>{names[key]}<input disabled={!canBudget} type="number" step={key==='usd'?'0.000001':'1'} value={config.modes[mode].limits[key]} onChange={e=>edit({...config,modes:{...config.modes,[mode]:{...config.modes[mode],limits:{...config.modes[mode].limits,[key]:Number(e.target.value)}}}})} /></label>)}
  </fieldset>)}</div>
  {!budgetOnly&&<><div className="cc-grid">{(['semantic_intent','synthesis'] as const).map(purpose=><label key={purpose}>{purpose==='semantic_intent'?'语义解析模型':'结果总结模型'}<select disabled={!canModels} value={config.purposes[purpose]??''} onChange={e=>edit({...config,purposes:{...config.purposes,[purpose]:e.target.value||null}})}><option value="">继承模式模型</option>{options(config.purposes[purpose]??'',purpose==='semantic_intent'?'semantic':'agent',Math.max(...Object.values(config.modes).map(m=>m.limits.outputTokens)))}</select></label>)}</div>
   <details className="cc-tools">
    <summary>可用工具（已启用 {enabledCount} / {availableTools.length}）</summary>
    {groups.map(({ label, tools }) => <fieldset key={label} className="cc-tool-group">
     <legend>{label}</legend>
     <div className="cc-row cc-tool-actions">
      <button type="button" disabled={!canModels || tools.every(name => !config.disabledTools.includes(name))}
        onClick={() => setToolsEnabled(tools, true)}>本组全开</button>
      <button type="button" disabled={!canModels || tools.every(name => config.disabledTools.includes(name))}
        onClick={() => setToolsEnabled(tools, false)}>本组全停</button>
     </div>
     <div className="cc-grid">
      {tools.map(name => <label key={name} className="cc-tool">
       <input type="checkbox" aria-label={TOOL_LABELS[name] ?? name} disabled={!canModels}
         checked={!config.disabledTools.includes(name)} onChange={event => setToolsEnabled([name], event.target.checked)} />
       <span>{TOOL_LABELS[name] ?? name}{TOOL_LABELS[name] && <small>{name}</small>}</span>
      </label>)}
     </div>
    </fieldset>)}
   </details></>}
  <fieldset><legend>跨请求预算</legend><div className="cc-grid">
   <label>控制方式<select disabled={!canBudget} value={config.budget.kind} onChange={e=>edit({...config,budget:{...config.budget,kind:e.target.value as ControlConfig['budget']['kind']}})}><option value="observe">仅观察</option><option value="soft">软提醒</option><option value="hard">硬限制</option></select></label>
   {(['dailyUsd','monthlyUsd','testDailyUsd'] as const).map(key=><label key={key}>{{dailyUsd:'日预算（USD）',monthlyUsd:'月预算（USD）',testDailyUsd:'测试日硬预算（USD）'}[key]}<input disabled={!canBudget} type="number" step="0.001" value={config.budget[key]} onChange={e=>edit({...config,budget:{...config.budget,[key]:Number(e.target.value)}})} /></label>)}
   <label>提醒阈值（%，逗号分隔）<input disabled={!canBudget} value={config.budget.warningPercent.join(',')} onChange={e=>edit({...config,budget:{...config.budget,warningPercent:e.target.value.split(',').map(Number)}})} /></label>
  </div>
  <BudgetLimits config={config} models={models} canBudget={canBudget} edit={edit} /></fieldset>
  {(canModels||canBudget)&&<><label>发布原因<input value={reason} maxLength={500} onChange={e=>{setEdited(true);setReason(e.target.value);}} /></label><div className="cc-row">
   <button disabled={busy} onClick={()=>{const check=generation.current;void act({action:'validate',config,expectedRevision:baseRevision}).then(result=>{ if (generation.current===check) setPreview(result); }).catch(()=>{});}}>校验并预览</button>
   <button disabled={busy||!preview} onClick={()=>{void (async()=>{const check=generation.current;const value=await act({action:'draft',config,expectedRevision:baseRevision}) as {draft:{id:string}};if (check===generation.current) setDraftId(value.draft.id);})().catch(()=>{});}}>保存草稿</button>
   <button disabled={busy||workspace.saving||!draftId||!reason.trim()} onClick={()=>{void (async()=>{const published=await workspace.execute({action:'publish',draftId:draftId!,expectedRevision:baseRevision,reason}) as {state:{revision:string}};setBaseRevision(published.state.revision);setBaseline(JSON.stringify(config));setReason('');setEdited(false);setEditing(false);setPreview(null);setDraftId(null);onDirty(false);})().catch(()=>{});}}>发布配置</button>
  </div></>}
  <details open={!!preview}><summary>变更预览 · {diff.length} 项</summary>{diff.length?<div className="cc-table"><table><thead><tr><th>路径</th><th>原值</th><th>新值</th></tr></thead><tbody>{diff.map(d=><tr key={d.path}><td>{d.path}</td><td>{JSON.stringify(d.before)}</td><td>{JSON.stringify(d.after)}</td></tr>)}</tbody></table></div>:<p>与当前配置相同。</p>}{preview!=null&&<p>校验通过</p>}</details>
  </fieldset>
 </section>;
}
