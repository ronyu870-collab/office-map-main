'use client';
import { useControlDraft } from './useControlDraft'
import { FormDraftPanel, DraftPicker } from '@/src/components/drafts/FormDraftPanel'
import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { businessKeyPart, formDraft } from '@/src/lib/drafts/registry'
import * as React from 'react';
import { modelSchema, type RegisteredModel } from '@/src/lib/intelligence/control/config';
import type { Registry } from '@/src/lib/intelligence/control/administrationView';
import type { ControlAction } from './common';
import { labels,time,usd } from './common';
const empty:RegisteredModel={id:'',provider:'deepseek',model:'',name:'',enabled:true,verification:'unverified',verifiedAt:null,tools:false,structured:false,streaming:false,reasoning:null,continuation:false,vision:false,contextLimit:null,outputLimit:null,inputRate:0,cachedInputRate:null,outputRate:0,currency:'USD',priceSource:'',priceDate:null};
// Only fields actually presented by this editor may cross the private draft boundary.
function modelFields(model: RegisteredModel) {
 const { id, provider, model: nameId, name, enabled, tools, structured, streaming, reasoning,
   continuation, vision, contextLimit, outputLimit, inputRate, cachedInputRate, outputRate, priceSource, priceDate } = model;
 return { id, provider, model: nameId, name, enabled, tools, structured, streaming, reasoning,
   continuation, vision: !!vision, contextLimit, outputLimit, inputRate, cachedInputRate, outputRate, priceSource, priceDate };
}
export function ModelCatalog({registry,inherited,act,canEdit,busy,onDirty}:{registry:Registry|null;inherited:RegisteredModel[];act:ControlAction;canEdit:boolean;busy:boolean;onDirty:(dirty:boolean)=>void}){
 const [editing,setEditing]=React.useState(false),[definition,setDefinition]=React.useState(empty),[revision,setRevision]=React.useState<string|null>(null),[reason,setReason]=React.useState(''),[confirmed,setConfirmed]=React.useState(false);
 const [task, setTask] = React.useState('');
 const [modified, setModified] = React.useState(false);
 const workspace = useControlDraft(formDraft('aiModel', revision ? 'edit' : 'new', task), canEdit && editing,
   { definition: modelFields(definition), reason, revision }, item => {
     if (!item.definition || typeof item.reason !== 'string' || typeof item.definition.name !== 'string' || item.revision !== revision ||
       (revision && item.definition.id !== definition.id)) throw Error('模型版本已变化。');
     setDefinition({ ...definition, ...modelFields({ ...definition, ...item.definition }) });
     setReason(item.reason);
     setConfirmed(false);
     setModified(true);
   }, act, modified);
 const [original, setOriginal] = React.useState(empty);
 const dirty = editing && canEdit && (reason !== '' || confirmed || JSON.stringify(original) !== JSON.stringify(definition));
 React.useEffect(() => onDirty(dirty), [dirty, onDirty]);
 React.useEffect(() => () => onDirty(false), [onDirty]);
 const begin = (id?: string, resume?: string) => {
  if (busy || workspace.saving || !canEdit || editing && (id ?? '') === original.id) return;
  if (dirty && !window.confirm('当前模型有未保存的修改。放弃修改并切换模型？')) return;
  const row = registry?.models.find(model => model.id === id);
  setTask(row?.id ?? resume ?? crypto.randomUUID());
  setModified(false);
  setOriginal(row?.definition ?? empty);
  setDefinition(row?.definition ?? empty);
  setRevision(row?.revision ?? null);
  setReason('');
  setEditing(true);
  setConfirmed(false);
 };
 useDraftEntry('aiModel', target => {
   if (!canEdit || editing || busy || workspace.saving) return false;
   const [kind, id] = target.parts;
   if (kind === 'new' && id) begin(undefined, id);
   else {
     const row = registry?.models.find(model => businessKeyPart(model.id) === id);
     if (!row || kind !== 'edit') return false;
     begin(row.id);
   }
   return true;
 });
 return <section aria-label="模型目录">
  <p>修改候选模型后需重新验证。</p>
  {canEdit&&<div className="cc-row"><button disabled={busy} onClick={()=>begin()}>登记候选模型</button>{inherited.filter(m=>!registry?.models.some(r=>r.id===m.id)).map(m=><button disabled={busy} key={m.id} onClick={()=>void act({action:'inherit',modelId:m.id,reason:'显式登记现有部署模型及原费率，不改变生产配置'}).catch(()=>{})}>登记现有 {m.model}</button>)}</div>}
  <div className="cc-table"><table><thead><tr><th>模型</th><th>验证与启用</th><th>能力与限额</th><th>费率（USD / 百万 Token）</th><th>操作</th></tr></thead><tbody>{registry?.models.map(row=><tr key={row.id}><td>{row.definition.name}<br/>{row.definition.provider} · {row.definition.model}<br/>{row.id}</td><td>{labels[row.definition.verification]} · {row.definition.enabled?'已启用':'已停用'}<br/>{time(row.definition.verifiedAt)}</td><td>工具 {row.definition.tools?'支持':'未声明'} · 结构化 {row.definition.structured?'支持':'未声明'} · 流式 {row.definition.streaming?'支持':'未声明'} · 识图 {row.definition.vision?'支持':'未声明'}<br/>上下文 {row.definition.contextLimit??'未知'} / 输出 {row.definition.outputLimit??'未知'}</td><td>输入 {usd(row.definition.inputRate)} / 缓存 {usd(row.definition.cachedInputRate)} / 输出 {usd(row.definition.outputRate)}<br/>{row.definition.priceSource} · {row.definition.priceDate??'价格日期未知'}</td><td>{canEdit&&<button disabled={busy} onClick={()=>begin(row.id)}>编辑 / 批准</button>}</td></tr>)}</tbody></table></div>
  {!registry?.models.length&&<p>尚未登记模型，当前使用部署配置。</p>}
  {canEdit && !editing && <DraftPicker prefix={formDraft('aiModel', 'new')} onSelect={id => begin(undefined, id.split(':').at(-1))} />}
  {canEdit && editing && <FormDraftPanel draft={workspace} />}
  {canEdit && editing && <fieldset disabled={busy || workspace.saving} onChangeCapture={event => {
    if (event.target.getAttribute('name') !== 'approval') { setModified(true); setConfirmed(false); }
  }}><legend>{revision?'编辑候选':'登记候选'}</legend><div className="cc-grid">
   {(['id','model','name','priceSource','priceDate'] as const).map(k=><label key={k}>{{id:'内部稳定标识',model:'供应商 Model ID',name:'名称',priceSource:'价格来源',priceDate:'价格适用日期（空为未知）'}[k]}<input disabled={k==='id'&&!!revision} value={definition[k]??''} type={k==='priceDate'?'date':'text'} onChange={e=>setDefinition({...definition,[k]:k==='priceDate'&&!e.target.value?null:e.target.value})} /></label>)}
   <label>供应商<select value={definition.provider} onChange={e=>setDefinition({...definition,provider:e.target.value as RegisteredModel['provider']})}><option value="deepseek">DeepSeek</option><option value="openai">OpenAI</option></select></label>
   {(['inputRate','cachedInputRate','outputRate','contextLimit','outputLimit'] as const).map(k=><label key={k}>{{inputRate:'输入费率',cachedInputRate:'缓存输入费率（空为未知）',outputRate:'输出费率',contextLimit:'上下文限制（空为未知）',outputLimit:'输出限制（空为未知）'}[k]}<input type="number" min="0" step={k.endsWith('Rate')?'0.001':'1'} value={definition[k]??''} onChange={e=>setDefinition({...definition,[k]:e.target.value===''?null:Number(e.target.value)})} /></label>)}
   <label>推理能力<select value={definition.reasoning===null?'unknown':String(definition.reasoning)} onChange={e=>setDefinition({...definition,reasoning:e.target.value==='unknown'?null:e.target.value==='true'})}><option value="unknown">未知</option><option value="true">支持</option><option value="false">不支持</option></select></label>
  </div><div className="cc-row">{(['enabled','tools','structured','streaming','continuation','vision'] as const).map(k=><label key={k}><input type="checkbox" checked={Boolean(definition[k])} onChange={e=>setDefinition({...definition,[k]:e.target.checked})} />{{enabled:'启用',tools:'工具调用',structured:'结构化输出',streaming:'流式响应',continuation:'原生续接',vision:'视觉识图'}[k]}</label>)}</div>
  <label>变更原因<input value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} /></label>
  <label><input type="checkbox" name="approval" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />已核实填写的能力、限制和费率；批准仅证明固定协议测试，复杂业务验收另计。</label>
  <div className="cc-row"><button disabled={busy||!reason.trim()||!confirmed||!modelSchema.safeParse(definition).success} onClick={()=>{void (async()=>{setConfirmed(false);await workspace.execute({action:'catalog',definition,expectedRevision:revision,reason});setEditing(false);})().catch(()=>{});}}>保存候选（清除验证）</button>
   {revision&&<button disabled={busy||!confirmed||!reason.trim()||!registry?.models.some(r=>r.id===definition.id&&JSON.stringify(r.definition)===JSON.stringify(definition))} onClick={()=>{void (async()=>{setConfirmed(false);await workspace.execute({action:'approve',modelId:definition.id,expectedRevision:revision,reason});setEditing(false);})().catch(()=>{});}}>以当前四项协议证据批准</button>}
   <button disabled={busy || workspace.saving} onClick={()=>setEditing(false)}>取消</button></div></fieldset>}
 </section>;
}
