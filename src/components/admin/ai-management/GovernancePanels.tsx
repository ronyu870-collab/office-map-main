'use client';
import * as React from 'react';
import { z } from 'zod';
import { alertRuleSchema, diagnosticsSchema, grantPolicies, grantsPageSchema, type Registry, type Evaluations } from '@/src/lib/intelligence/control/administrationView';
import { configurationDiff } from '@/src/lib/intelligence/control/managementView';
import type { ControlAction } from './common';
import { time,labels,usd } from './common';
const fieldLabels:Record<string,string>={"valid_until": "资格到期时间", "capabilities": "能力资格", "enabled": "启用资格", "fields": "可读业务字段", "all_submarkets": "全部子市场", "submarkets": "子市场范围", "all_buildings": "全部获权楼宇", "building_ids": "楼宇稳定 ID", "sources": "成交来源", "allow_details": "允许成交明细", "allow_financials": "允许财务字段", "allow_export": "允许导出", "min_group_size": "最小聚合样本", "modules": "业务模块", "profile_fields": "楼宇资料字段", "allow_submissions": "允许资料提报", "document_ids": "知识文档 ID", "allow_public_search": "允许公开搜索"};
const day=()=>new Date(Date.now()+86400000).toISOString();
const defaults:Record<keyof typeof grantPolicies,Record<string,unknown>>={
 management:{valid_until:day(),capabilities:[]},query:{enabled:false,valid_until:day(),capabilities:[],fields:[],all_submarkets:false,submarkets:[],all_buildings:false,building_ids:[]},audit_read:{valid_until:new Date(0).toISOString()},audit_export:{enabled:false,valid_until:day()},
 lease:{enabled:false,valid_until:day(),sources:[],allow_details:false,allow_financials:false,allow_export:false,min_group_size:3,all_submarkets:false,submarkets:[],all_buildings:false,building_ids:[]},
 business:{enabled:false,valid_until:day(),modules:[],profile_fields:[],allow_submissions:false,allow_export:false,all_submarkets:false,submarkets:[],all_buildings:false,building_ids:[]},knowledge:{enabled:false,valid_until:day(),document_ids:[],allow_public_search:false},
};
export function GrantsPanel({act,busy,actorId,onDirty,initialSearch,readGrants}:{
 act:ControlAction;busy:boolean;actorId:string;onDirty:(dirty:boolean)=>void;
 initialSearch?:string;readGrants?:(search:string,signal:AbortSignal)=>Promise<unknown>;
}){
 const [search,setSearch]=React.useState(initialSearch??''),[page,setPage]=React.useState<z.infer<typeof grantsPageSchema>|null>(null),[selected,setSelected]=React.useState<string|null>(null),[domain,setDomain]=React.useState<keyof typeof grantPolicies>('management'),[policy,setPolicy]=React.useState<Record<string,unknown>|null>(null),[reason,setReason]=React.useState(''),[confirmed,setConfirmed]=React.useState(false);
 const initialRequest=React.useRef<AbortController|null>(null);
 const [initialError,setInitialError]=React.useState(false);
 React.useEffect(()=>{
  if(!initialSearch||!readGrants)return;
  const request=new AbortController();
  initialRequest.current=request;
  void readGrants(initialSearch,request.signal).then(value=>{
   if(request.signal.aborted)return;
   const page=grantsPageSchema.parse(value);
   setPage(page);
   const exact=page.users.find(user=>user.id===initialSearch&&user.id!==actorId);
   if(exact)setSelected(exact.id);
  }).catch(()=>{if(!request.signal.aborted)setInitialError(true);});
  return()=>request.abort();
 },[initialSearch,readGrants,actorId]);
 const user=page?.users.find(u=>u.id===selected),old=user?.[domain]??null;
 React.useEffect(()=>{onDirty(policy!==null);return()=>onDirty(false);},[policy,onDirty]);
 const edit=(next:keyof typeof grantPolicies)=>{setDomain(next);setConfirmed(false);const source=user?.[next];setPolicy(Object.fromEntries(Object.keys(defaults[next]).map(k=>[k,source?.[k]??defaults[next][k]])));};
 return <section aria-label="用户资格管理"><p>此处可管理其他管理员的 AI 权限。</p>
  <form className="cc-row" onSubmit={(e)=>{void (async()=>{e.preventDefault();initialRequest.current?.abort();setInitialError(false);setPage(grantsPageSchema.parse(await act({action:'grants',search})));setPolicy(null);setSelected(null);})().catch(()=>{});}}><label>姓名或完整用户 ID<input value={search} maxLength={100} onChange={e=>setSearch(e.target.value)} /></label><button disabled={busy}>检索账号</button></form>
  {initialError&&<p role="status">暂时无法读取该账号的资格，请重新检索。</p>}
  {page?.users.length===0&&<p>没有找到匹配的账号。</p>}
  {page&&<><ul className="cc-list">{page.users.slice(0,25).map(u=><li key={u.id}><button disabled={u.id===actorId} onClick={()=>{setSelected(u.id);setPolicy(null);}}>{u.name||'未登记姓名'} · {u.role} · {u.id}</button><span>管理资格至 {typeof u.management?.valid_until==='string'?time(u.management.valid_until):'未授予'}</span></li>)}</ul>{page.users.length>25&&<button disabled={busy} onClick={()=>void act({action:'grants',search,beforeId:page.users[24].id}).then(v=>setPage(grantsPageSchema.parse(v))).catch(()=>{})}>下一页账号</button>}</>}
  {user&&<fieldset><legend>{user.name||user.id} 的独立资格</legend><div className="cc-row">{(Object.keys(grantPolicies) as (keyof typeof grantPolicies)[]).map(d=><button key={d} disabled={busy} onClick={()=>edit(d)}>{({management:'管理中心',query:'结构化数据与导出',audit_read:'审计正文',audit_export:'审计导出',lease:'成交研究',business:'业务资料及 Stacking',knowledge:'知识检索及公开搜索'})[d]}</button>)}</div>
   {policy&&<><div className="cc-grid">{Object.entries(policy).map(([key,value])=><label key={key}>{fieldLabels[key]??key}{typeof value==='boolean'?<input type="checkbox" checked={value} onChange={e=>{setPolicy({...policy,[key]:e.target.checked});setConfirmed(false);}}/>:<input value={Array.isArray(value)?value.join(','):String(value??'')} type={typeof value==='number'?'number':'text'} onChange={e=>{setPolicy({...policy,[key]:Array.isArray(value)?e.target.value.split(',').map(v=>v.trim()).filter(Boolean):typeof value==='number'?Number(e.target.value):e.target.value});setConfirmed(false);}} />}</label>)}</div>
    <p>有效期请注明时区，多个权限或范围用逗号分隔。</p>
    <details><summary>查看真实变更</summary><pre>{JSON.stringify(configurationDiff(old?Object.fromEntries(Object.keys(policy).map(k=>[k,old[k]])):null,policy),null,2)}</pre></details>
    <label>原因<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />确认目标账号、独立资格、有效期和数据范围。</label>
    <div className="cc-row"><button disabled={busy||!confirmed||!reason.trim()||!grantPolicies[domain].safeParse(policy).success} onClick={()=>{void (async()=>{await act({action:'grant',domain,targetId:user.id,expectedRevision:typeof old?.revision==='string'?old.revision:null,policy,reason});setPolicy(null);setPage(grantsPageSchema.parse(await act({action:'grants',search})));})().catch(()=>{});}}>应用资格变更</button><button onClick={()=>setPolicy(null)}>取消编辑</button></div></>}
  </fieldset>}
 </section>;
}
export function DiagnosticsPanel({data,act,busy,canEdit}:{data:z.infer<typeof diagnosticsSchema>|null;act:ControlAction;busy:boolean;canEdit:boolean}){
 const [rule,setRule]=React.useState({id:'request-failures',metric:'failure_rate' as z.infer<typeof alertRuleSchema>['metric'],enabled:true,threshold:20,minimumSamples:20,windowMinutes:60,cooldownMinutes:5}),[revision,setRevision]=React.useState<string|null>(null),[reason,setReason]=React.useState('');
 return <section aria-label="故障诊断"><h2>异常与告警</h2>
  <ul className="cc-list">{data?.alerts.map(a=><li key={a.id}><div><strong>{a.rule_id} · {labels[a.state]}</strong><p>观察值 {a.observed??'未知'} · 样本 {a.sample_count} · 最近 {time(a.last_at)}</p></div>{canEdit&&<div className="cc-row">{(['acknowledged','closed','silenced'] as const).map(state=><button key={state} disabled={busy||!reason.trim()} onClick={()=>void act({action:'alert_action',alertId:a.id,state,until:state==='silenced'?new Date(Date.now()+3600000).toISOString():null,reason}).catch(()=>{})}>{state==='silenced'?'静默一小时':labels[state]}</button>)}</div>}</li>)}</ul>{!data?.alerts.length&&<p>暂无告警</p>}
  <h2>工具与业务域被动健康</h2><div className="cc-table"><table><thead><tr><th>工具</th><th>调用 / 受限或失败</th><th>证据状态</th><th>最近成功 / 最近失败</th></tr></thead><tbody>{data?.toolsHealth.map(t=><tr key={t.name}><td>{t.name}</td><td>{t.calls} / {t.failures}</td><td>{Math.max(Date.parse(t.last_success??'')||0,Date.parse(t.last_failure??'')||0)<Date.parse(data.asOf)-15*60000?'数据过期':t.last_failure&&(!t.last_success||t.last_failure>t.last_success)?'降级 / 受限':'近期调用成功'}</td><td>{time(t.last_success)}<br/>{time(t.last_failure)}</td></tr>)}</tbody></table></div>{!data?.toolsHealth.length&&<p>近期未验证工具运行情况。</p>}
  <div className="cc-table"><table><thead><tr><th>分类代码 / 环节</th><th>模型 / 工具</th><th>影响请求</th><th>首次 / 最近</th></tr></thead><tbody>{data?.errors.map((e,i)=><tr key={i}><td>{e.code} · {e.phase??'未知'}</td><td>{e.provider} {e.model} {e.tool}</td><td>{e.requests}</td><td>{time(e.first_at)}<br/>{time(e.last_at)}</td></tr>)}</tbody></table></div>
  <details><summary>告警规则（最多 30 条）</summary><ul>{data?.rules.map(r=><li key={r.id}><button disabled={!canEdit} onClick={()=>{setRule(r.definition);setRevision(r.revision);}}>{r.id} · {r.definition.metric} · {r.definition.enabled?'启用':'停用'}</button></li>)}</ul>
   {canEdit&&<><div className="cc-grid"><label>规则 ID<input value={rule.id} onChange={e=>{setRule({...rule,id:e.target.value});setRevision(null);}}/></label><label>指标<select value={rule.metric} onChange={e=>setRule({...rule,metric:e.target.value as typeof rule.metric})}>{alertRuleSchema.shape.metric.options.map(m=><option key={m} value={m}>{{failure_rate:'请求失败率（%）',p95_ms:'P95 请求耗时（毫秒）',budget_percent:'预算占用（%）',unknown_percent:'未知用量（%）',fallback_percent:'模型回退（%）',file_failure_percent:'文件未完成（%）',stalled:'可能中断请求数',telemetry_gap:'投影缺口最短间隔（分钟）',calls_per_request:'平均每请求模型调用',estimated_usd:'区间估算 USD',consecutive_failures:'最近连续失败数',configuration_failures:'配置读取或凭据错误数'}[m]}</option>)}</select></label>{(['threshold','minimumSamples','windowMinutes','cooldownMinutes'] as const).map(k=><label key={k}>{{threshold:'阈值',minimumSamples:'最低样本数',windowMinutes:'窗口（分钟）',cooldownMinutes:'冷却（分钟）'}[k]}<input type="number" value={rule[k]} onChange={e=>setRule({...rule,[k]:Number(e.target.value)})}/></label>)}<label><input type="checkbox" checked={rule.enabled} onChange={e=>setRule({...rule,enabled:e.target.checked})}/>启用规则</label></div><button disabled={busy||!reason.trim()||!alertRuleSchema.safeParse(rule).success} onClick={()=>void act({action:'alert_rule',rule,expectedRevision:revision,reason}).catch(()=>{})}>保存规则</button></>}
  </details>{canEdit&&<label>告警操作原因<input value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>}
 </section>;
}
export function EvaluationPanel({registry,evaluations,act,busy,canTest}:{registry:Registry|null;evaluations:Evaluations|null;act:ControlAction;busy:boolean;canTest:boolean}){
 const [modelId,setModelId]=React.useState(''),[kind,setKind]=React.useState<'connection'|'structured'|'tools'|'stream'>('connection'),[maxUsd,setMaxUsd]=React.useState(.01),[confirmed,setConfirmed]=React.useState(false),[reason,setReason]=React.useState(''),[result,setResult]=React.useState<unknown>(null),[question,setQuestion]=React.useState('2026Q2全部获权楼宇净有效租金按子市场比较');
 const selected=registry?.models.find(m=>m.id===modelId);
 return <section aria-label="评估测试"><h2>离线测试</h2>
  <div className="cc-row"><button disabled={busy} onClick={()=>void act({action:'evaluate'}).then(setResult).catch(()=>{})}>运行注册离线回归（零费用）</button><label>路由模拟问题<input maxLength={2000} value={question} onChange={e=>setQuestion(e.target.value)}/></label><button disabled={busy||!question.trim()} onClick={()=>void act({action:'simulate',question}).then(setResult).catch(()=>{})}>模拟路由（零费用）</button></div>
  {canTest&&<fieldset><legend>供应商测试</legend><div className="cc-grid"><label>候选模型<select value={modelId} onChange={e=>{setModelId(e.target.value);setConfirmed(false);}}><option value="">选择已登记模型</option>{registry?.models.filter(m=>m.definition.enabled).map(m=><option key={m.id} value={m.id}>{m.definition.name}</option>)}</select></label>
   <label>测试类型<select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>{(['connection','structured','tools','stream'] as const).map(k=><option key={k} value={k}>{{connection:'最小连接',structured:'结构化 JSON',tools:'工具参数',stream:'流式响应'}[k]}</option>)}</select></label><label>本次费用硬上界（USD）<input type="number" step="0.001" min="0.000001" max="0.05" value={maxUsd} onChange={e=>{setMaxUsd(Number(e.target.value));setConfirmed(false);}}/></label><label>测试原因<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label></div>
   <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认向所选供应商发起一次真实测试，预计费用不超过 {usd(maxUsd)}。</label><button disabled={busy||!selected||!confirmed||!reason.trim()||maxUsd<=0||maxUsd>.05} onClick={()=>{void (async()=>{setConfirmed(false);setResult(await act({action:'test_run',modelId:selected!.id,expectedRevision:selected!.revision,kind,confirmed:true,maxUsd,reason}));})().catch(()=>{});}}>执行一次真实测试</button>
  </fieldset>}
  {result!=null&&<details open><summary>本次结果</summary><pre>{JSON.stringify(result,null,2)}</pre></details>}
  <h2>已保存离线结果与最近两次对比</h2><div className="cc-table"><table><thead><tr><th>时间 / 配置</th><th>套件</th><th>通过 / 总数</th><th>耗时</th></tr></thead><tbody>{evaluations?.runs.map(r=><tr key={r.id}><td>{time(r.created_at)}<br/>{r.configuration_version??'环境继承'}</td><td>{r.summary.suiteVersion}</td><td>{r.summary.results.filter(c=>c.state==='offline_passed').length} / {r.summary.results.length}<details><summary>断言结果</summary><ul>{r.summary.results.map(c=><li key={c.name}>{c.name} · {c.state==='offline_passed'?'离线通过':'失败'}</li>)}</ul></details></td><td>{r.summary.durationMs} ms</td></tr>)}</tbody></table></div>{!evaluations?.runs.length&&<p>未保存离线评估。</p>}{evaluations&&evaluations.runs.length>=2&&<p>最近两次通过项变化：{evaluations.runs[0].summary.results.filter(c=>c.state==='offline_passed').length-evaluations.runs[1].summary.results.filter(c=>c.state==='offline_passed').length}；均为零付费调用。</p>}
  <h2>同协议模型比较</h2><div className="cc-table"><table><thead><tr><th>模型 / 修订</th><th>状态 / 用量</th><th>耗时 / 估算 USD</th></tr></thead><tbody>{registry?.tests.filter((t,i,all)=>t.kind===kind&&all.findIndex(x=>x.kind===kind&&x.model_id===t.model_id)===i).map(t=><tr key={t.id}><td>{t.model_id}<br/>{t.catalog_revision}</td><td>{t.state==='passed'?'真实协议通过':t.state==='failed'?'失败':'待核对'} · {String(t.summary.inputTokens??'未知')} / {String(t.summary.outputTokens??'未知')}</td><td>{String(t.summary.durationMs??'未知')} ms / {typeof t.summary.estimateUsd==='number'?usd(t.summary.estimateUsd):'未知'}</td></tr>)}</tbody></table></div>
  <h2>已保存协议测试</h2><ul className="cc-list">{registry?.tests.map(t=><li key={t.id}><div>{t.model_id} · {t.kind} · {t.state==='passed'?'真实协议通过':t.state==='failed'?'失败':'运行中 / 待核对'}<p>{time(t.started_at)} · 目录修订 {t.catalog_revision}</p><details><summary>用量与费用</summary><pre>{JSON.stringify(t.summary,null,2)}</pre></details></div></li>)}</ul>{!registry?.tests.length&&<p>未执行真实模型测试。</p>}
 </section>;
}
