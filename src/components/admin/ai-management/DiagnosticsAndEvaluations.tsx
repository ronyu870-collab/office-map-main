'use client';
import * as React from 'react';
import { z } from 'zod';
import { alertRuleSchema, diagnosticsSchema, type Registry, type Evaluations } from '@/src/lib/intelligence/control/administrationView';
import type { ControlAction } from './common';
import { time,labels,usd } from './common';
export function DiagnosticsPanel({data,act,busy,canEdit}:{data:z.infer<typeof diagnosticsSchema>|null;act:ControlAction;busy:boolean;canEdit:boolean}){
 const [rule,setRule]=React.useState({id:'request-failures',metric:'failure_rate' as z.infer<typeof alertRuleSchema>['metric'],enabled:true,threshold:20,minimumSamples:20,windowMinutes:60,cooldownMinutes:5}),[revision,setRevision]=React.useState<string|null>(null),[reason,setReason]=React.useState('');
 const [saving, setSaving] = React.useState(false);
 const [missingRevision, setMissingRevision] = React.useState(false);
 const locked = busy || saving;
 async function saveRule() {
  if (!canEdit || locked || missingRevision) return;
  setSaving(true);
  try {
   const response = await act({ action: 'alert_rule', rule, expectedRevision: revision, reason });
   const saved = z.object({ result: z.object({ id: z.literal(rule.id), revision: z.uuid() }) }).safeParse(response);
   if (saved.success) setRevision(saved.data.result.revision);
   setMissingRevision(!saved.success);
   setReason('');
  } catch {
   // Retain the rule, reason and original revision for correction.
  } finally {
   setSaving(false);
  }
 }
 return <section aria-label="故障诊断"><h2>异常与告警</h2>
  <ul className="cc-list">{data?.alerts.map(a=><li key={a.id}><div><strong>{a.rule_id} · {labels[a.state]}</strong><p>观察值 {a.observed??'未知'} · 样本 {a.sample_count} · 最近 {time(a.last_at)}</p></div>{canEdit&&<div className="cc-row">{(['acknowledged','closed','silenced'] as const).map(state=><button key={state} disabled={busy||!reason.trim()} onClick={()=>void act({action:'alert_action',alertId:a.id,state,until:state==='silenced'?new Date(Date.now()+3600000).toISOString():null,reason}).catch(()=>{})}>{state==='silenced'?'静默一小时':labels[state]}</button>)}</div>}</li>)}</ul>{!data?.alerts.length&&<p>暂无告警</p>}
  <h2>工具与业务域被动健康</h2><div className="cc-table"><table><thead><tr><th>工具</th><th>调用 / 受限或失败</th><th>证据状态</th><th>最近成功 / 最近失败</th></tr></thead><tbody>{data?.toolsHealth.map(t=><tr key={t.name}><td>{t.name}</td><td>{t.calls} / {t.failures}</td><td>{Math.max(Date.parse(t.last_success??'')||0,Date.parse(t.last_failure??'')||0)<Date.parse(data.asOf)-15*60000?'数据过期':t.last_failure&&(!t.last_success||t.last_failure>t.last_success)?'降级 / 受限':'近期调用成功'}</td><td>{time(t.last_success)}<br/>{time(t.last_failure)}</td></tr>)}</tbody></table></div>{!data?.toolsHealth.length&&<p>近期未验证工具运行情况。</p>}
  <div className="cc-table"><table><thead><tr><th>分类代码 / 环节</th><th>模型 / 工具</th><th>影响请求</th><th>首次 / 最近</th></tr></thead><tbody>{data?.errors.map((e,i)=><tr key={i}><td>{e.code} · {e.phase??'未知'}</td><td>{e.provider} {e.model} {e.tool}</td><td>{e.requests}</td><td>{time(e.first_at)}<br/>{time(e.last_at)}</td></tr>)}</tbody></table></div>
  <details><summary>告警规则（最多 30 条）</summary><ul>{data?.rules.map(r=><li key={r.id}><button disabled={!canEdit || locked} onClick={()=>{setRule(r.definition);setRevision(r.revision);setMissingRevision(false);setReason('');}}>{r.id} · {r.definition.metric} · {r.definition.enabled?'启用':'停用'}</button></li>)}</ul>
   {canEdit&&<fieldset className="cc-editor-fields" disabled={locked}><div className="cc-grid"><label>规则 ID<input value={rule.id} onChange={e=>{setRule({...rule,id:e.target.value});setRevision(null);setMissingRevision(false);}}/></label><label>指标<select value={rule.metric} onChange={e=>setRule({...rule,metric:e.target.value as typeof rule.metric})}>{alertRuleSchema.shape.metric.options.map(m=><option key={m} value={m}>{{failure_rate:'请求失败率（%）',p95_ms:'P95 请求耗时（毫秒）',budget_percent:'预算占用（%）',unknown_percent:'未知用量（%）',fallback_percent:'模型回退（%）',file_failure_percent:'文件未完成（%）',stalled:'可能中断请求数',telemetry_gap:'投影缺口最短间隔（分钟）',calls_per_request:'平均每请求模型调用',estimated_usd:'区间估算 USD',consecutive_failures:'最近连续失败数',configuration_failures:'配置读取或凭据错误数'}[m]}</option>)}</select></label>{(['threshold','minimumSamples','windowMinutes','cooldownMinutes'] as const).map(k=><label key={k}>{{threshold:'阈值',minimumSamples:'最低样本数',windowMinutes:'窗口（分钟）',cooldownMinutes:'冷却（分钟）'}[k]}<input type="number" value={rule[k]} onChange={e=>setRule({...rule,[k]:Number(e.target.value)})}/></label>)}<label><input type="checkbox" checked={rule.enabled} onChange={e=>setRule({...rule,enabled:e.target.checked})}/>启用规则</label></div><button disabled={locked || missingRevision || !reason.trim() || !alertRuleSchema.safeParse(rule).success} onClick={()=>void saveRule()}>保存规则</button>
   {missingRevision && <p role="alert">规则已提交，请刷新并重新选择规则后再编辑。</p>}
   </fieldset>}
  </details>{canEdit&&<label>告警操作原因<input disabled={locked} value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>}
 </section>;
}
export function EvaluationPanel({registry,evaluations,act,busy,canTest}:{registry:Registry|null;evaluations:Evaluations|null;act:ControlAction;busy:boolean;canTest:boolean}){
 const [modelId,setModelId]=React.useState(''),[kind,setKind]=React.useState<'connection'|'structured'|'tools'|'stream'>('connection'),[maxUsd,setMaxUsd]=React.useState(.01),[confirmed,setConfirmed]=React.useState(false),[reason,setReason]=React.useState(''),[result,setResult]=React.useState<unknown>(null),[question,setQuestion]=React.useState('2026Q2全部获权楼宇净有效租金按子市场比较');
 const selected=registry?.models.find(m=>m.id===modelId);
 return <section aria-label="评估测试"><h2>离线测试</h2>
  <div className="cc-row"><button disabled={busy} onClick={()=>void act({action:'evaluate'}).then(setResult).catch(()=>{})}>运行注册离线回归（零费用）</button><label>路由模拟问题<input maxLength={2000} value={question} onChange={e=>setQuestion(e.target.value)}/></label><button disabled={busy||!question.trim()} onClick={()=>void act({action:'simulate',question}).then(setResult).catch(()=>{})}>模拟路由（零费用）</button></div>
  {canTest&&<fieldset disabled={busy}><legend>供应商测试</legend><div className="cc-grid"><label>候选模型<select value={modelId} onChange={e=>{setModelId(e.target.value);setConfirmed(false);}}><option value="">选择已登记模型</option>{registry?.models.filter(m=>m.definition.enabled).map(m=><option key={m.id} value={m.id}>{m.definition.name}</option>)}</select></label>
   <label>测试类型<select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>{(['connection','structured','tools','stream'] as const).map(k=><option key={k} value={k}>{{connection:'最小连接',structured:'结构化 JSON',tools:'工具参数',stream:'流式响应'}[k]}</option>)}</select></label><label>本次费用硬上界（USD）<input type="number" step="0.001" min="0.000001" max="0.05" value={maxUsd} onChange={e=>{setMaxUsd(Number(e.target.value));setConfirmed(false);}}/></label><label>测试原因<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label></div>
   <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认向所选供应商发起一次真实测试，预计费用不超过 {usd(maxUsd)}。</label><button disabled={busy||!selected||!confirmed||!reason.trim()||maxUsd<=0||maxUsd>.05} onClick={()=>{void (async()=>{setConfirmed(false);setResult(await act({action:'test_run',modelId:selected!.id,expectedRevision:selected!.revision,kind,confirmed:true,maxUsd,reason}));})().catch(()=>{});}}>执行一次真实测试</button>
  </fieldset>}
  {result!=null&&<details open><summary>本次结果</summary><pre>{JSON.stringify(result,null,2)}</pre></details>}
  <h2>已保存离线结果与最近两次对比</h2><div className="cc-table"><table><thead><tr><th>时间 / 配置</th><th>套件</th><th>通过 / 总数</th><th>耗时</th></tr></thead><tbody>{evaluations?.runs.map(r=><tr key={r.id}><td>{time(r.created_at)}<br/>{r.configuration_version??'环境继承'}</td><td>{r.summary.suiteVersion}</td><td>{r.summary.results.filter(c=>c.state==='offline_passed').length} / {r.summary.results.length}<details><summary>断言结果</summary><ul>{r.summary.results.map(c=><li key={c.name}>{c.name} · {c.state==='offline_passed'?'离线通过':'失败'}</li>)}</ul></details></td><td>{r.summary.durationMs} ms</td></tr>)}</tbody></table></div>{!evaluations?.runs.length&&<p>未保存离线评估。</p>}{evaluations&&evaluations.runs.length>=2&&<p>最近两次通过项变化：{evaluations.runs[0].summary.results.filter(c=>c.state==='offline_passed').length-evaluations.runs[1].summary.results.filter(c=>c.state==='offline_passed').length}；均为零付费调用。</p>}
  <h2>同协议模型比较</h2><div className="cc-table"><table><thead><tr><th>模型 / 修订</th><th>状态 / 用量</th><th>耗时 / 估算 USD</th></tr></thead><tbody>{registry?.tests.filter((t,i,all)=>t.kind===kind&&all.findIndex(x=>x.kind===kind&&x.model_id===t.model_id)===i).map(t=><tr key={t.id}><td>{t.model_id}<br/>{t.catalog_revision}</td><td>{t.state==='passed'?'真实协议通过':t.state==='failed'?'失败':'待核对'} · {String(t.summary.inputTokens??'未知')} / {String(t.summary.outputTokens??'未知')}</td><td>{String(t.summary.durationMs??'未知')} ms / {typeof t.summary.estimateUsd==='number'?usd(t.summary.estimateUsd):'未知'}</td></tr>)}</tbody></table></div>
  <h2>已保存协议测试</h2><ul className="cc-list">{registry?.tests.map(t=><li key={t.id}><div>{t.model_id} · {t.kind} · {t.state==='passed'?'真实协议通过':t.state==='failed'?'失败':'运行中 / 待核对'}<p>{time(t.started_at)} · 目录修订 {t.catalog_revision}</p><details><summary>用量与费用</summary><pre>{JSON.stringify(t.summary,null,2)}</pre></details></div></li>)}</ul>{!registry?.tests.length&&<p>未执行真实模型测试。</p>}
 </section>;
}
