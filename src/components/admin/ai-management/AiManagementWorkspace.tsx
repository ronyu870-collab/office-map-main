'use client';

import { AiTraceAndFeedbackPanel } from './AiTraceAndFeedbackPanel';
import { AiReadinessOverview } from './AiReadinessOverview';
import * as React from 'react';
import { useRefreshSystemConfig } from '@/src/lib/system-config/refresh';
import { z } from 'zod';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useAdminEditProtection } from '../AdminEditProtection';
import { requestAiManagement, ManagementError, type ManagementScope } from '@/src/services/aiManagementClient';
import { managementReadSchema, historySchema, type ManagementInput, type ManagementRead } from '@/src/lib/intelligence/control/managementView';
import { modelSchema } from '@/src/lib/intelligence/control/config';
import { budgetReadSchema, diagnosticsSchema, registrySchema, evaluationsSchema, type Evaluations, type Registry } from '@/src/lib/intelligence/control/administrationView';
import { operationsOverviewSchema, operationsTaskPageSchema, operationDetailSchema, type OperationsOverview } from '@/src/lib/intelligence/control/operationsView';
import { ControlConfiguration } from './ControlConfiguration';
import { ModelCatalog } from './ModelCatalog';
import { DiagnosticsPanel, EvaluationPanel } from './DiagnosticsAndEvaluations';
import { labels,number,time,usd, type ControlAction } from './common';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { resolveAdminTitleSegments } from '@/src/lib/pageTitle';
import './control-center.css';
const filterOptions:Record<string,string[]>={provider:['deepseek','openai'],mode:['quick','professional','deep'],route:['direct_response','deterministic_query','single_interpretation','bounded_agent','deep_research'],taskType:['social','query','artifact','analysis','research'],state:['received','running','completed','partial','incomplete','clarification','denied','cancelled','failed','unknown'],purpose:['agent','semantic_intent','synthesis'],errorCategory:['budget','configuration','security','cancelled','provider','tool','data','agent','unknown'],order:['newest','oldest']};
const primaryTabs=['运行总览','模型与路由','用量与预算','任务监控','追踪与差评复盘'] as const;
const modelTabs=['模型管理','路由策略'] as const;
const advancedTabs=['故障诊断','评估测试','配置记录'] as const;
type ModelTab=typeof modelTabs[number];
type Tab=Exclude<typeof primaryTabs[number],'模型与路由'>|ModelTab|typeof advancedTabs[number];
const isModelTab=(tab:Tab):tab is ModelTab=>tab==='模型管理'||tab==='路由策略';
const environmentSchema=z.object({tools:z.array(z.string()).default([]),models:z.array(modelSchema),limits:z.object({tokens:z.number(),usd:z.number(),outputTokens:z.number(),timeoutMs:z.number(),deepTimeoutMs:z.number().optional()}).nullable(),invalid:z.boolean().default(false),providers:z.object({deepseek:z.object({credentials:z.boolean(),enabled:z.boolean()}),openai:z.object({credentials:z.boolean(),enabled:z.boolean()})}),fallback:z.boolean()});
const readSchema=managementReadSchema.extend({environment:environmentSchema});
type Read=z.infer<typeof readSchema>;
const dateInput=(ms:number)=>new Date(ms+8*3600000).toISOString().slice(0,16);
function interval(period:string,from:string,to:string){
 const now=Date.now(),lengths:Record<string,number>={'15m':15*60000,'1h':3600000,'24h':86400000,'7d':7*86400000,'30d':30*86400000};
 if(period==='custom')return {from:new Date(from+'+08:00').toISOString(),to:new Date(to+'+08:00').toISOString()};
 if(['today','yesterday','week'].includes(period)){const bjt=new Date(now+8*3600000),midnight=Date.UTC(bjt.getUTCFullYear(),bjt.getUTCMonth(),bjt.getUTCDate())-8*3600000,start=period==='yesterday'?midnight-86400000:period==='week'?midnight-((bjt.getUTCDay()+6)%7)*86400000:midnight;return {from:new Date(start).toISOString(),to:new Date(period==='yesterday'?midnight:now).toISOString()};}
 if(period==='month'){const bjt=new Date(now+8*3600000);return {from:new Date(Date.UTC(bjt.getUTCFullYear(),bjt.getUTCMonth(),1)-8*3600000).toISOString(),to:new Date(now).toISOString()};}
 return {from:new Date(now-lengths[period]).toISOString(),to:new Date(now).toISOString()};
}
function Observations({overview,read}:{overview:OperationsOverview;read:Read}){
 const m=overview.metrics,u=overview.usage,terminal=m.businessEnded;
 const tokens=u.inputTokens===null||u.outputTokens===null?null:u.inputTokens+u.outputTokens;
 const tiles=[['AI 请求',number(m.requests)],['业务任务完成率',terminal?`${(m.businessCompleted/terminal*100).toFixed(1)}%`:'未知'],['执行中',number(m.running)],['P95 响应',m.p95Ms===null?'未知':`${number(m.p95Ms)} ms`],['已报告 Token',number(tokens)],['已知估算费用',usd(u.estimatedUsd)]];
 const max=Math.max(1,...overview.trend.map(x=>x.requests));
 const lines=[['requests','请求'],['completed','完成'],['partial','部分完成'],['failed','失败'],['cancelled','取消'],['denied','安全拒绝'],['budget','预算停止']] as const;
 return <><div className="cc-metrics">{tiles.map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
  <section><h2>回答与交付质量</h2><div className="cc-metrics"><div><span>部分完成</span><strong>{number(m.partial)}</strong></div><div><span>未完成</span><strong>{number(m.incomplete)}</strong></div><div><span>失败</span><strong>{number(m.failed)}</strong></div><div><span>文件完成率</span><strong>{m.fileTasks ? `${(m.fileTasksCompleted/m.fileTasks*100).toFixed(1)}%` : '未知'}</strong></div></div></section>
  <section><h2>请求趋势</h2><p>{time(overview.from)} — {time(overview.to)} · 北京时间 · {overview.bucket==='minute'?'分钟':overview.bucket==='hour'?'小时':'日'}</p>
   <svg className="cc-chart" viewBox="0 0 900 150" role="img" aria-label="请求与完成状态连续时间趋势"><path d="M0 145H900" stroke="currentColor" opacity=".2"/>{lines.map(([key],i)=><polyline key={key} fill="none" stroke={['#356858','#435f91','#9c824b','#a34d4d','#807687','#84704e','#9c596b'][i]} strokeWidth="2" points={overview.trend.map((v,j)=>`${j*900/Math.max(1,overview.trend.length-1)},${145-v[key]/max*135}`).join(' ')}/>)}</svg>
   <details><summary>查看可访问趋势数据</summary><div className="cc-table"><table><thead><tr><th>北京时间</th>{lines.map(([,name])=><th key={name}>{name}</th>)}</tr></thead><tbody>{overview.trend.map(row=><tr key={row.at}><td>{time(row.at)}</td>{lines.map(([key])=><td key={key}>{row[key]}</td>)}</tr>)}</tbody></table></div></details>
  </section>
  <div className="cc-columns"><section><h2>执行路径</h2><ul className="cc-list">{overview.routes.map(r=><li key={r.route}><span>{labels[r.route]??'历史路径未知'}</span><strong>{r.requests}</strong></li>)}</ul><p>正式结果 {m.formalResults}；文件任务交付 {m.fileTasksCompleted}/{m.fileTasks}；可能中断 {m.possiblyInterrupted}</p>{overview.efficiency&&<p>已确认零付费请求 {overview.efficiency.zeroPaidRequests} / {m.requests}；已覆盖请求平均模型调用 {number(overview.efficiency.modelCallsPerRequest)}，工具调用 {number(overview.efficiency.toolCallsPerRequest)}；工具复用 {number(overview.efficiency.reusedTools)}；供应商回退涉及 {overview.efficiency.fallbackRequests} 个请求。当前覆盖的合法恢复准备率 {number(overview.efficiency.legalRecoveryRate)}%（{overview.efficiency.recoveryCompleted??0}/{overview.efficiency.recoveryRequests??0}）。恢复须重新验证身份、当前数据来源和资格；准备交付不代表浏览器已收取。</p>}</section>
  <section><h2>供应商运行状态</h2>{(['deepseek','openai'] as const).map(provider=>{
    const rows=overview.models.filter(x=>x.provider===provider),success=rows.map(x=>x.last_success).filter((x):x is string=>!!x).sort().at(-1),failure=rows.map(x=>x.last_failure).filter((x):x is string=>!!x).sort().at(-1),env=read.environment.providers[provider];
    const state=!env.credentials?'未配置':!env.enabled?'未启用':read.state.paused||read.state.disabled_providers.includes(provider)?'已暂停':!success&&!failure?'未验证':Math.max(Date.parse(success??'' )||0,Date.parse(failure??'')||0)<Date.parse(overview.asOf)-15*60000?'数据过期':failure&&(!success||failure>success)?'异常':'近期调用成功';
    return <div key={provider}><strong>{provider} · {state}</strong><p>凭据 {env.credentials?'已配置':'未配置'}；最近成功 {time(success)}；最近失败 {time(failure)}。</p></div>;
  })}</section></div>
  <details><summary>统计口径与覆盖范围</summary><p>业务完成率按已结束的业务任务计算，费用按登记费率估算。</p><p>统计起始 {time(overview.coverage.firstProjectedAt)} · 已纳入请求 {overview.coverage.projectedRequests} / {overview.coverage.auditRequests} · 缺失事件 {overview.coverage.missingEvents}</p></details>
 </>;
}
function Usage({overview,budget,config}:{config:ManagementRead['config'];overview:OperationsOverview|null;budget:z.infer<typeof budgetReadSchema>|null}){
 return <section><h2>用量与占用</h2>{overview&&<><p>实际发送 {overview.usage.calls} 次；发送前拒绝 {overview.usage.notSent} 次；未知用量 {overview.usage.unknownUsage} 次。输入 {number(overview.usage.inputTokens)} / 输出 {number(overview.usage.outputTokens)} / 缓存输入 {number(overview.usage.cachedInputTokens)} / 推理 {number(overview.usage.reasoningTokens)} Token；累计预留 {number(overview.usage.reservationTokens)} / 最终记入请求账本 {number(overview.usage.chargedTokens)} Token。</p><p>已知估算 {usd(overview.usage.estimatedUsd)}；未知保留预留 {usd(overview.usage.reservedUnknownUsd)}；供应商真实账单未取得，账户余额未接通。</p><div className="cc-table"><table><thead><tr><th>模型</th><th>发送 / 未发送 / 未知</th><th>输入 / 输出</th><th>已知估算 USD</th><th>业务完成 / 样本 · 失败 / 回退</th><th>P50 / P95 ms</th></tr></thead><tbody>{overview.models.map(m=><tr key={m.provider+m.model}><td>{m.provider} · {m.model}</td><td>{m.calls}/{m.not_sent}/{m.unknown_usage}</td><td>{number(m.input_tokens)}/{number(m.output_tokens)}</td><td>{usd(m.estimated_usd)}</td><td>{m.business_completed??'未知'} / {m.business_requests??'未知'} · {m.failed_calls??'未知'} / {m.fallback_calls??'未知'}</td><td>{number(m.p50_ms)}/{number(m.p95_ms)}</td></tr>)}</tbody></table></div></>}
 {overview?.usageTrend&&<details><summary>按时间查看用量与费用</summary><div className="cc-table"><table><thead><tr><th>北京时间</th><th>调用</th><th>输入 / 输出 Token</th><th>已知估算 / 未知预留 USD</th></tr></thead><tbody>{overview.usageTrend.map(t=><tr key={t.at}><td>{time(t.at)}</td><td>{t.calls}</td><td>{number(t.inputTokens)} / {number(t.outputTokens)}</td><td>{usd(t.estimatedUsd)} / {usd(t.reservedUnknownUsd)}</td></tr>)}</tbody></table></div></details>}
 {overview?.costRanking&&<details><summary>当前完整区间请求排行（最多 20 项，按所选指标）</summary><div className="cc-table"><table><thead><tr><th>请求 / 配置版本</th><th>状态 / 类型</th><th>调用 / 时延 ms</th><th>已知估算 / 未知预留 USD</th></tr></thead><tbody>{overview.costRanking.map(t=><tr key={t.request_id}><td>{t.request_id}<br/>{t.configuration_version??'未知'}</td><td>{labels[t.state]??t.state} · {t.task_type??'未知'}</td><td>{t.calls} / {number(t.duration_ms)}</td><td>{usd(t.estimated_usd)} / {usd(t.reserved_unknown_usd)}</td></tr>)}</tbody></table></div></details>}
 {overview?.costDimensions&&<details><summary>任务、路径、模式、状态与获权用户成本</summary><div className="cc-table"><table><thead><tr><th>维度 / 值</th><th>请求 / 完成</th><th>已知估算 / 未知预留 USD</th><th>每请求 / 每成功请求 USD</th><th>未成功消耗 USD</th></tr></thead><tbody>{overview.costDimensions.map(d=><tr key={d.dimension+d.value}><td>{({taskType:'任务类型',route:'路径',mode:'模式',state:'状态',actor:'获权用户'})[d.dimension]??d.dimension} · {labels[d.value]??d.value}</td><td>{d.requests} / {d.completed}</td><td>{usd(d.estimated_usd)} / {usd(d.reserved_unknown_usd)}</td><td>{usd(d.average_usd)} / {usd(d.average_success_usd)}</td><td>{usd(d.unsuccessful_usd)}</td></tr>)}</tbody></table></div></details>}
 {budget&&config&&<div className="cc-row">{(['day','month'] as const).map(period=>{const cap=config.budget[period==='day'?'dailyUsd':'monthlyUsd'],occupied=budget.totals.find(t=>t.scope==='global'&&t.period===period)?.occupiedUsd??0,percent=occupied/cap*100,warning=config.budget.warningPercent.filter(p=>percent>=p).sort((a,b)=>b-a)[0];return <p key={period}>{period==='day'?'今日':'本月'}占用 {usd(occupied)} / {usd(cap)}，剩余估算额度 {usd(Math.max(0,cap-occupied))} · {config.budget.kind==='hard'?'硬限制':config.budget.kind==='soft'?'软提醒':'仅观察'}{warning?` · 已达到 ${warning}% 提醒阈值`:''}</p>;})}</div>}
 {budget&&<><p>账本更新时间 {time(budget.asOf)} · 未完成结算 / 未知预留 {budget.unsettledAttempts} 次</p><div className="cc-table"><table><thead><tr><th>预算范围</th><th>周期开始日</th><th>周期</th><th>占用 USD</th></tr></thead><tbody>{budget.totals.map(t=><tr key={t.scope+t.period}><td>{t.scope}</td><td>{t.startsOn}</td><td>{t.period==='day'?'日':'月'}</td><td>{usd(t.occupiedUsd)}</td></tr>)}</tbody></table></div></>}
 </section>;
}
export function ManagementConsole({scope}:{scope:ManagementScope}){
 const refreshConfig = useRefreshSystemConfig();
 const [readinessRevision, refreshReadiness] = React.useReducer(value => value + 1, 0);
 const [evaluations,setEvaluations]=React.useState<Evaluations|null>(null),[tab,setTab]=React.useState<Tab>('运行总览'),[read,setRead]=React.useState<Read|null>(null),[overview,setOverview]=React.useState<OperationsOverview|null>(null),[registry,setRegistry]=React.useState<Registry|null>(null),[budget,setBudget]=React.useState<z.infer<typeof budgetReadSchema>|null>(null),[diagnostics,setDiagnostics]=React.useState<z.infer<typeof diagnosticsSchema>|null>(null),[history,setHistory]=React.useState<z.infer<typeof historySchema>|null>(null),[tasks,setTasks]=React.useState<z.infer<typeof operationsTaskPageSchema>|null>(null),[detail,setDetail]=React.useState<z.infer<typeof operationDetailSchema>|null>(null);
 const [modelTab,setModelTab]=React.useState<ModelTab>('模型管理');
 useDocumentTitle(resolveAdminTitleSegments({ section: 'ai-management', aiTab: tab }));
 const [advancedOpen,setAdvancedOpen]=React.useState(false);
 const advancedId=React.useId();
 const inAdvanced=advancedTabs.some(name=>name===tab);
 const [usageFilters,setUsageFilters]=React.useState<Record<string,string>>({}),[usageDraft,setUsageDraft]=React.useState<Record<string,string>>({}),[period,setPeriod]=React.useState('24h'),[from,setFrom]=React.useState(()=>dateInput(Date.now()-86400000)),[to,setTo]=React.useState(()=>dateInput(Date.now())),[auto,setAuto]=React.useState(true),[busy,setBusy]=React.useState(false),[message,setMessage]=React.useState('正在检查访问权限…'),[dirty,setDirty]=React.useState(false),[filters,setFilters]=React.useState<Record<string,string>>({}),[draftFilters,setDraftFilters]=React.useState<Record<string,string>>({}),[reason,setReason]=React.useState(''),[emergency,setEmergency]=React.useState(false),[confirmed,setConfirmed]=React.useState(false),[rollback,setRollback]=React.useState('');
 const running=React.useRef(false),controller=React.useRef<AbortController|null>(null),stopped=React.useRef(false),lastFocus=React.useRef<HTMLElement|null>(null),detailRef=React.useRef<HTMLDivElement>(null);
 const {register,requestNavigation}=useAdminEditProtection();
 const clear=React.useCallback(()=>{setRead(null);setOverview(null);setRegistry(null);setBudget(null);setDiagnostics(null);setHistory(null);setTasks(null);setDetail(null);setEvaluations(null);},[]);
 const onDirty=React.useCallback((value:boolean)=>setDirty(value),[]);
 React.useEffect(()=>{if(!dirty)return;const off=register(Symbol('ai-control-editor'),async()=>window.confirm('存在未发布的修改。离开并放弃本地修改？'));const before=(e:BeforeUnloadEvent)=>e.preventDefault();window.addEventListener('beforeunload',before);return()=>{off();window.removeEventListener('beforeunload',before);};},[dirty,register]);
 const call=React.useCallback(async(input:ManagementInput,signal:AbortSignal)=>{const value=await requestAiManagement(scope,input,signal);signal.throwIfAborted();return value;},[scope]);
 const failure=React.useCallback((error:unknown)=>{
  if(error instanceof ManagementError&&error.reason==='denied'){clear();stopped.current=true;setMessage('管理权限已失效。');}
  else if(error instanceof ManagementError&&error.reason==='conflict')setMessage('配置或目录已被其他操作更新。保留本地修改，请刷新并核对差异后重新编辑。');
  else setMessage('操作未完成，请刷新后重试。');
 },[clear]);
 const load=React.useCallback(async(signal:AbortSignal)=>{
  const latest=readSchema.parse(await call({action:'read'},signal));if(signal.aborted)return;setRead(latest);
  const ops=latest.capabilities.includes('operations:read');
  if(!ops){setOverview(null);setTasks(null);setDetail(null);setBudget(null);setDiagnostics(null);}
  if(ops&&['运行总览','用量与预算'].includes(tab)){
   const range=interval(period,from,to);setOverview(operationsOverviewSchema.parse(await call({action:'overview',...range,...Object.fromEntries(Object.entries(usageFilters).filter(([,v])=>v))} as ManagementInput,signal)));setBudget(budgetReadSchema.parse(await call({action:'budget'},signal)));
  }
  if(['模型管理','评估测试'].includes(tab))setRegistry(registrySchema.parse(await call({action:'registry'},signal)));
  if(tab==='评估测试')setEvaluations(evaluationsSchema.parse(await call({action:'evaluations'},signal)));
  if(ops&&tab==='故障诊断')setDiagnostics(diagnosticsSchema.parse(await call({action:'diagnostics'},signal)));
  if(ops&&tab==='任务监控')setTasks(operationsTaskPageSchema.parse(await call({action:'tasks',...interval(period,from,to),...Object.fromEntries(Object.entries(filters).filter(([,v])=>v))} as ManagementInput,signal)));
  if(tab==='配置记录'&&latest.capabilities.some(c=>c==='operations:read'||c==='models:write'||c==='budgets:write'))setHistory(historySchema.parse(await call({action:'history'},signal)));
  setMessage('');
 },[call,tab,period,from,to,filters,usageFilters]);
 const refresh=React.useCallback(async()=>{
  if(running.current||document.visibilityState!=='visible')return;running.current=true;setBusy(true);const c=new AbortController();controller.current=c;
  try{await load(c.signal);}catch(e){if(!c.signal.aborted)failure(e);}finally{running.current=false;if(!c.signal.aborted)setBusy(false);}
 },[load,failure]);
 React.useEffect(()=>{
  const c=new AbortController();let lease=new AbortController();let first=true;let timer:ReturnType<typeof setTimeout>|undefined;
  const tick=async(active:AbortSignal)=>{if(c.signal.aborted||active.aborted||stopped.current||document.visibilityState!=='visible')return;await refresh();if(auto&&!stopped.current&&!c.signal.aborted&&!active.aborted)timer=setTimeout(()=>void tick(active),30000);};
  const stop=()=>{lease.abort();if(timer)clearTimeout(timer);controller.current?.abort();running.current=false;setBusy(false);};
  const start=()=>{if(document.visibilityState!=='visible')return;const active=new AbortController();lease=active;
   // Chrome rejects an AbortSignal on a non-blocking Web Locks request.
   if(auto&&navigator.locks)void navigator.locks.request(`colliers-ai-control-${scope.actorId}`,{ifAvailable:true},async lock=>{if(active.signal.aborted||c.signal.aborted)return;if(!lock){if(first){first=false;await refresh();}setMessage('另一标签页正在自动刷新，本页可手动刷新。');timer=setTimeout(start,30000);return;}await tick(active.signal);await new Promise<void>(resolve=>{if(active.signal.aborted)resolve();else active.signal.addEventListener('abort',()=>resolve(),{once:true});});}).catch(()=>{});
   else void tick(active.signal);};
  const visibility=()=>{if(document.visibilityState!=='visible'){stop();clear();setMessage('页面已隐藏，刷新已停止，管理数据已清除。返回后重新核对权限。');}else start();};
  start();document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',stop);
  return()=>{c.abort();stop();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',stop);};
 },[refresh,auto,scope.actorId,clear]);
 const act:ControlAction=async input=>{
  if(running.current)throw new ManagementError('unavailable');running.current=true;setBusy(true);const c=new AbortController();controller.current=c;
  try{const value=await call(input,c.signal);refreshReadiness();void refreshConfig().catch(()=>{});setMessage('操作已完成。');await load(c.signal);return value;}
  catch(error){if(!c.signal.aborted)failure(error);throw error;}finally{running.current=false;if(!c.signal.aborted)setBusy(false);}
 };
 // Child event handlers receive a rejecting promise for control flow; catch at the
 // event boundary as well so failed actions never become unhandled rejections.
 const safeAct:ControlAction=input=>act(input);
 function selectTab(next:Tab) {
  if (next===tab) return;
  void requestNavigation(()=>{
   setDirty(false);
   setDetail(null);
   if (isModelTab(next)) setModelTab(next);
   setTab(next);
  });
 }
 const caps=read?.capabilities??[],ops=caps.includes('operations:read');
 const showPeriod=ops&&['运行总览','用量与预算','任务监控'].includes(tab);
 return <div className="ai-control-center" ><header><div><h1>AI 管理</h1></div><div className="cc-row"><span>{read?read.globalControl?.enabled===false?'AI 全局停用':read.state.paused?'新增付费调用已暂停':'付费入口未暂停':'资格待核对'}</span><button disabled={busy} onClick={()=>{stopped.current=false;refreshReadiness();void refresh();}}>刷新</button>{caps.includes('emergency:write')&&<button onClick={()=>{setEmergency(!emergency);setConfirmed(false);}}>紧急控制</button>}</div></header>
  <nav className="cc-navigation" aria-label="AI 管理标签">
   <div className="cc-tabs">
    {primaryTabs.map(name=>{
     const selected=name==='模型与路由'?isModelTab(tab):tab===name;
     return <button type="button" key={name} aria-current={selected?'page':undefined}
      onClick={()=>selectTab(name==='模型与路由'?modelTab:name)}>{name}</button>;
    })}
    <button type="button" className="cc-more" aria-expanded={advancedOpen} aria-controls={advancedId} data-current={inAdvanced || undefined}
     onClick={()=>setAdvancedOpen(open=>!open)}>{inAdvanced?`更多设置 · ${tab}`:'更多设置'}</button>
   </div>
   {isModelTab(tab)&&<div className="cc-subtabs" role="group" aria-label="模型与路由工具">
    {modelTabs.map(name=><button type="button" key={name} aria-pressed={tab===name} onClick={()=>selectTab(name)}>{name}</button>)}
   </div>}
   <div id={advancedId} className="cc-subtabs" role="group" aria-label="更多设置工具" hidden={!advancedOpen}>
    {advancedTabs.map(name=><button type="button" key={name} aria-pressed={tab===name} onClick={()=>selectTab(name)}>{name}</button>)}
   </div>
  </nav>
  {tab==='追踪与差评复盘' ? <AiTraceAndFeedbackPanel scope={scope} revision={readinessRevision}/> : <>
  <AiReadinessOverview scope={scope} revision={readinessRevision} showModules={tab==='运行总览'} />
  <div className="cc-toolbar">{showPeriod&&<><label>统计范围<select value={period} onChange={e=>setPeriod(e.target.value)}>{[['15m','最近 15 分钟'],['1h','最近 1 小时'],['24h','最近 24 小时'],['7d','最近 7 天'],['30d','最近 30 天'],['today','今日'],['yesterday','昨日'],['week','本周'],['month','本月'],['custom','自定义']].map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>{period==='custom'&&<><label>开始（北京时间）<input type="datetime-local" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>结束（北京时间）<input type="datetime-local" value={to} onChange={e=>setTo(e.target.value)}/></label></>}</>}<label><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>自动刷新</label></div>
  {(busy||message)&&<p className="cc-status" role="status">{busy?'正在处理… ':''}{message}</p>}
  {read?.environment.invalid&&<p role="alert">付费限制配置异常，请核对部署设置。</p>}
  {emergency&&read&&<fieldset><legend>紧急控制</legend><label>原因<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认变更付费调用设置</label><div className="cc-row"><button disabled={busy||!confirmed||!reason.trim()} onClick={()=>void safeAct({action:'emergency',expectedRevision:read.state.revision,reason,paused:!read.state.paused,disabledProviders:read.state.disabled_providers,disabledModels:read.state.disabled_models}).catch(()=>{})}>{read.state.paused?'恢复付费准入':'暂停新增付费调用'}</button>{(['deepseek','openai'] as const).map(provider=><button key={provider} disabled={busy||!confirmed||!reason.trim()} onClick={()=>void safeAct({action:'emergency',expectedRevision:read.state.revision,reason,paused:read.state.paused,disabledModels:read.state.disabled_models,disabledProviders:read.state.disabled_providers.includes(provider)?read.state.disabled_providers.filter(p=>p!==provider):[...read.state.disabled_providers,provider]}).catch(()=>{})}>{read.state.disabled_providers.includes(provider)?'恢复':'暂停'} {provider}</button>)}{Array.from(new Map([...read.models,...read.environment.models].map(m=>[m.id,m])).values()).map(model=><button key={model.id} disabled={busy||!confirmed||!reason.trim()} onClick={()=>void safeAct({action:'emergency',expectedRevision:read.state.revision,reason,paused:read.state.paused,disabledProviders:read.state.disabled_providers,disabledModels:read.state.disabled_models.includes(model.id)?read.state.disabled_models.filter(id=>id!==model.id):[...read.state.disabled_models,model.id]}).catch(()=>{})}>{read.state.disabled_models.includes(model.id)?'恢复':'暂停'}模型 {model.name}</button>)}{read.globalControl&&<button disabled={busy||!confirmed||!reason.trim()} onClick={()=>void safeAct({action:'global',expectedRevision:read.globalControl!.revision,enabled:!read.globalControl!.enabled,reason}).catch(()=>{})}>{read.globalControl.enabled?'全局停用 AI':'恢复全局 AI（保留独立资格）'}</button>}</div></fieldset>}
  {ops&&['运行总览','用量与预算'].includes(tab)&&<details><summary>统计筛选与成本排序</summary><form onSubmit={e=>{e.preventDefault();setUsageFilters({...usageDraft});}}><div className="cc-grid">{(['provider','model','taskType','mode','route','state','purpose'] as const).map(key=><label key={key}>{{provider:'供应商',model:'实际 Model ID',taskType:'任务类型',mode:'模式',route:'执行路径',state:'请求状态',purpose:'调用职责'}[key]}{filterOptions[key]?<select value={usageDraft[key]??''} onChange={e=>setUsageDraft({...usageDraft,[key]:e.target.value})}><option value="">全部</option>{filterOptions[key].map(value=><option key={value} value={value}>{labels[value]??value}</option>)}</select>:<input value={usageDraft[key]??''} onChange={e=>setUsageDraft({...usageDraft,[key]:e.target.value})}/>}</label>)}{caps.includes('grants:write')&&<label>用户稳定 ID<input value={usageDraft.actorId??''} onChange={e=>setUsageDraft({...usageDraft,actorId:e.target.value})}/></label>}<label>请求排行<select value={usageDraft.costOrder??'estimated_usd'} onChange={e=>setUsageDraft({...usageDraft,costOrder:e.target.value})}>{[['estimated_usd','已知估算费用'],['tokens','已报告 Token'],['calls','模型调用次数'],['tools','工具调用次数'],['duration','请求耗时'],['failed','未成功任务费用']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label></div><button disabled={busy}>应用统计筛选</button></form></details>}
  {read&&<div className="cc-content">
   {tab==='运行总览'&&(ops?overview?<Observations overview={overview} read={read}/>:<p>当前时段暂无统计</p>:<p>需要独立运营读取资格。</p>)}
   {tab==='模型管理'&&<ModelCatalog registry={registry} inherited={read.environment.models} act={safeAct} canEdit={caps.includes('models:write')} busy={busy} onDirty={onDirty}/>}
   {tab==='路由策略'&&<ControlConfiguration read={read} hardLimits={read.environment.limits??undefined} availableTools={read.environment.tools} initial={read.drafts[0]?.config??read.config} onDirty={onDirty} act={safeAct} busy={busy}/>}
   {tab==='用量与预算'&&<><Usage overview={overview} budget={budget} config={read.config}/><ControlConfiguration read={read} hardLimits={read.environment.limits??undefined} availableTools={read.environment.tools} initial={read.drafts[0]?.config??read.config} onDirty={onDirty} act={safeAct} busy={busy} budgetOnly/></>}
   {tab==='任务监控'&&(ops?<section><h2>当前与历史任务</h2><form onSubmit={e=>{e.preventDefault();setFilters({...draftFilters});}}><div className="cc-grid"><label>状态<select value={draftFilters.state??''} onChange={e=>setDraftFilters({...draftFilters,state:e.target.value})}><option value="">全部状态</option>{['received','running','completed','partial','incomplete','clarification','denied','cancelled','failed','unknown'].map(s=><option key={s} value={s}>{labels[s]}</option>)}</select></label>{(['provider','model','mode','route','taskType','errorCategory','errorCode','configurationVersion','order'] as const).map(k=><label key={k}>{{provider:'供应商',model:'模型 ID',mode:'模式',route:'执行路径',taskType:'任务类型',errorCategory:'故障类别',errorCode:'错误代码',configurationVersion:'配置版本',order:'时间排序'}[k]}{filterOptions[k]?<select value={draftFilters[k]??''} onChange={e=>setDraftFilters({...draftFilters,[k]:e.target.value})}><option value="">全部</option>{filterOptions[k].map(value=><option key={value} value={value}>{labels[value]??value}</option>)}</select>:<input value={draftFilters[k]??''} onChange={e=>setDraftFilters({...draftFilters,[k]:e.target.value})}/>}</label>)}</div><button disabled={busy}>应用筛选</button></form>
    <ul className="cc-list">{tasks?.items.map(t=><li key={t.request_id}><button disabled={busy} onClick={(e)=>{void (async()=>{lastFocus.current=e.currentTarget;setDetail(operationDetailSchema.parse(await safeAct({action:'detail',requestId:t.request_id})));setTimeout(()=>detailRef.current?.focus(),0);})().catch(()=>{});}}>{labels[t.state]??t.state} · {t.request_id}<br/>{time(t.received_at)} · {labels[t.metadata.route??'']??'路径未知'} · {labels[t.metadata.mode??'']??'模式未知'}</button></li>)}</ul>{!tasks?.items.length&&<p>当前筛选无任务</p>}{tasks?.hasMore&&<button disabled={busy} onClick={()=>{void (async()=>{const last=tasks.items.at(-1)!;setTasks(operationsTaskPageSchema.parse(await safeAct({action:'tasks',...interval(period,from,to),...Object.fromEntries(Object.entries(filters).filter(([,v])=>v)),beforeTime:last.received_at,beforeId:last.request_id} as ManagementInput)));})().catch(()=>{});}}>下一页任务</button>}
    {detail&&<div className="cc-detail" ref={detailRef} tabIndex={-1}><button onClick={()=>{setDetail(null);lastFocus.current?.focus();}}>关闭详情</button><h2>请求 {detail.request?.request_id??'不存在'}</h2><ol>{detail.events.map(e=><li key={e.event_id}><strong>{e.sequence} · {e.metadata.kind} · {time(e.at)}</strong><p>{e.metadata.provider} {e.metadata.model} · {e.metadata.errorCategory?`${labels[e.metadata.errorCategory]??e.metadata.errorCategory} · ${e.metadata.errorCode??''}`:e.metadata.errorCode??''}</p><details><summary>执行、预算和上下文元数据</summary><pre>{JSON.stringify(e.metadata,null,2)}</pre></details></li>)}</ol>{detail.hasMore&&<p>完整记录请在审计中查看。</p>}</div>}
   </section>:<p>需要独立运营读取资格。</p>)}
   {tab==='故障诊断'&&(ops?<DiagnosticsPanel data={diagnostics} act={safeAct} busy={busy} canEdit={caps.includes('emergency:write')}/>:<p>需要独立运营读取资格。</p>)}
   {tab==='评估测试'&&<EvaluationPanel evaluations={evaluations} registry={registry} act={safeAct} busy={busy} canTest={caps.includes('tests:run')}/>}
   {tab==='配置记录'&&<section><h2>配置版本与回滚</h2><p>当前版本 {read.state.version??'沿用部署设置'} · 最近变更 {time(read.state.changed_at)}</p><ul className="cc-list">{history?.versions.map(v=><li key={v.version}><div><strong>{v.version}</strong><p>{time(v.created_at)} · 实际操作人 {v.actor_id} · {v.reason}</p><details><summary>查看完整运营配置</summary><pre>{JSON.stringify(v.config,null,2)}</pre></details>{caps.some(c=>c==='models:write'||c==='budgets:write')&&<button disabled={busy} onClick={()=>{setRollback(v.version);setConfirmed(false);}}>选择此版本回滚</button>}</div></li>)}</ul>{!history?.versions.length&&<p>尚无已发布动态版本。</p>}{rollback&&<fieldset><legend>回滚到 {rollback}</legend><p>回滚生成新版本，仍受当前权限和紧急控制约束。</p><label>回滚原因<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>已核对历史配置与现行资格。</label><button disabled={busy||!confirmed||!reason.trim()} onClick={()=>{void (async()=>{await safeAct({action:'rollback',version:rollback,expectedRevision:read.state.revision,reason});setRollback('');})().catch(()=>{});}}>确认回滚</button></fieldset>}</section>}
  </div>}
  </>}
 </div>;
}
export function AiManagementWorkspace(){
 const {session,status}=useAppSession(),{isImpersonating,targetUserId}=useImpersonation();
 const actorId=session?.session.user.id,sessionId=session?.sessionId;
 const scope=React.useMemo(()=>({actorId:actorId??'',sessionId:sessionId??''}),[actorId,sessionId]);
 if(status==='loading')return <p className="p-4" role="status">正在核对登录状态。</p>;
 if(status!=='authenticated'||session?.role!=='admin'||!actorId||!sessionId||session.user.id!==actorId||isImpersonating||targetUserId)return <p className="p-4" role="status">仅限当前真实管理员本人。请退出用户模拟并核对登录状态。</p>;
 return <ManagementConsole key={`${actorId}:${sessionId}`} scope={scope}/>;
}
