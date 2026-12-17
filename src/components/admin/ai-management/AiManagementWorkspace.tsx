'use client';

import * as React from 'react';
import {
  Activity,
  AlertOctagon,
  Clock,
  Cpu,
  Gauge,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { z } from 'zod';
import { AiTraceAndFeedbackPanel } from './AiTraceAndFeedbackPanel';
import { AiReadinessOverview } from './AiReadinessOverview';
import { DeepSeekLiveSection } from './DeepSeekLiveSection';
import { AiRequestTrendChart } from './AiUsageTrendChart';
import { useRefreshSystemConfig } from '@/src/lib/system-config/refresh';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useAdminEditProtection } from '../AdminEditProtection';
import {
  requestAiManagement,
  requestDeepSeekUsage,
  ManagementError,
  type ManagementScope,
} from '@/src/services/aiManagementClient';
import {
  managementReadSchema,
  historySchema,
  type ManagementInput,
} from '@/src/lib/intelligence/control/managementView';
import { modelSchema } from '@/src/lib/intelligence/control/config';
import {
  budgetReadSchema,
  diagnosticsSchema,
  registrySchema,
  evaluationsSchema,
  type Evaluations,
  type Registry,
} from '@/src/lib/intelligence/control/administrationView';
import {
  operationsOverviewSchema,
  operationsTaskPageSchema,
  operationDetailSchema,
  type OperationsOverview,
} from '@/src/lib/intelligence/control/operationsView';
import type { DeepSeekUsageResponse } from '@/src/lib/intelligence/control/deepseekUsageView';
import { ControlConfiguration } from './ControlConfiguration';
import { ModelCatalog } from './ModelCatalog';
import { DiagnosticsPanel, EvaluationPanel } from './DiagnosticsAndEvaluations';
import {
  formatCurrency,
  formatDurationMs,
  formatModelLabel,
  formatTokens,
  formatUsd,
  labels,
  number,
  shortTime,
  time,
  usd,
  type ControlAction,
} from './common';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { resolveAdminTitleSegments } from '@/src/lib/pageTitle';
import './control-center.css';

const filterOptions: Record<string, string[]> = {
  provider: ['deepseek', 'openai'],
  mode: ['quick', 'professional', 'deep'],
  route: ['direct_response', 'deterministic_query', 'single_interpretation', 'bounded_agent', 'deep_research'],
  taskType: ['social', 'query', 'artifact', 'analysis', 'research'],
  state: ['received', 'running', 'completed', 'partial', 'incomplete', 'clarification', 'denied', 'cancelled', 'failed', 'unknown'],
  purpose: ['agent', 'semantic_intent', 'synthesis'],
  errorCategory: ['budget', 'configuration', 'security', 'cancelled', 'provider', 'tool', 'data', 'agent', 'unknown'],
  order: ['newest', 'oldest'],
};

const PERIOD_OPTIONS = [
  ['today', '今日'],
  ['24h', '近 24 小时'],
  ['7d', '近 7 天'],
  ['30d', '近 30 天'],
  ['month', '本月'],
  ['1h', '近 1 小时'],
  ['15m', '近 15 分钟'],
  ['yesterday', '昨日'],
  ['week', '本周'],
  ['custom', '自定义'],
] as const;

const QUICK_PERIODS = ['today', '24h', '7d', 'month'] as const;

const primaryTabs = ['运行总览', '模型与路由', '用量与预算', '任务监控', '追踪与差评复盘'] as const;
const modelTabs = ['模型管理', '路由策略'] as const;
const advancedTabs = ['故障诊断', '评估测试', '配置记录'] as const;
type ModelTab = (typeof modelTabs)[number];
type Tab = Exclude<(typeof primaryTabs)[number], '模型与路由'> | ModelTab | (typeof advancedTabs)[number];
const isModelTab = (tab: Tab): tab is ModelTab => tab === '模型管理' || tab === '路由策略';

const environmentSchema = z.object({
  tools: z.array(z.string()).default([]),
  models: z.array(modelSchema),
  limits: z.object({
    tokens: z.number(),
    usd: z.number(),
    outputTokens: z.number(),
    timeoutMs: z.number(),
    deepTimeoutMs: z.number().optional(),
  }).nullable(),
  invalid: z.boolean().default(false),
  providers: z.object({
    deepseek: z.object({ credentials: z.boolean(), enabled: z.boolean() }),
    openai: z.object({ credentials: z.boolean(), enabled: z.boolean() }),
  }),
  fallback: z.boolean(),
});

const readSchema = managementReadSchema.extend({ environment: environmentSchema });
type Read = z.infer<typeof readSchema>;

const dateInput = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(0, 16);

function interval(period: string, from: string, to: string) {
  const now = Date.now();
  const lengths: Record<string, number> = {
    '15m': 15 * 60000,
    '1h': 3600000,
    '24h': 86400000,
    '7d': 7 * 86400000,
    '30d': 30 * 86400000,
  };
  if (period === 'custom') {
    return {
      from: new Date(`${from}+08:00`).toISOString(),
      to: new Date(`${to}+08:00`).toISOString(),
    };
  }
  if (['today', 'yesterday', 'week'].includes(period)) {
    const bjt = new Date(now + 8 * 3600000);
    const midnight = Date.UTC(bjt.getUTCFullYear(), bjt.getUTCMonth(), bjt.getUTCDate()) - 8 * 3600000;
    const start = period === 'yesterday'
      ? midnight - 86400000
      : period === 'week'
        ? midnight - ((bjt.getUTCDay() + 6) % 7) * 86400000
        : midnight;
    return {
      from: new Date(start).toISOString(),
      to: new Date(period === 'yesterday' ? midnight : now).toISOString(),
    };
  }
  if (period === 'month') {
    const bjt = new Date(now + 8 * 3600000);
    return {
      from: new Date(Date.UTC(bjt.getUTCFullYear(), bjt.getUTCMonth(), 1) - 8 * 3600000).toISOString(),
      to: new Date(now).toISOString(),
    };
  }
  return { from: new Date(now - (lengths[period] ?? 86400000)).toISOString(), to: new Date(now).toISOString() };
}

function periodDisplayLabel(period: string) {
  return PERIOD_OPTIONS.find(([id]) => id === period)?.[1] ?? '所选时段';
}

function Observations({ overview, read }: { overview: OperationsOverview; read: Read }) {
  const m = overview.metrics;
  const u = overview.usage;
  const terminal = m.businessEnded;
  const tokens = u.inputTokens === null || u.outputTokens === null ? null : u.inputTokens + u.outputTokens;
  const completionRate = terminal ? `${((m.businessCompleted / terminal) * 100).toFixed(1)}%` : '未知';

  const tiles = [
    { label: 'AI 请求', value: number(m.requests), sub: m.formalResults ? `正式交付 ${m.formalResults}` : '含对话与查询' },
    { label: '业务任务完成率', value: completionRate, sub: terminal ? `完成 ${m.businessCompleted} / ${terminal}` : '暂无已结束样本' },
    { label: '执行中', value: number(m.running), sub: m.possiblyInterrupted ? `疑似中断 ${m.possiblyInterrupted}` : '当前实时并发' },
    { label: 'P95 响应', value: m.p95Ms === null ? '未知' : formatDurationMs(m.p95Ms), sub: m.failed ? `失败 ${m.failed} 次` : '端到端响应' },
    { label: '已报告 Token', value: tokens === null ? '未知' : formatTokens(tokens), sub: u.calls ? `模型调用 ${u.calls} 次` : '模型统计口径' },
    { label: '已知估算费用', value: u.estimatedUsd === null ? '未知' : formatUsd(u.estimatedUsd), sub: '按登记费率估算' },
  ];

  const totalRoutes = Math.max(1, overview.routes.reduce((sum, item) => sum + item.requests, 0));

  return (
    <div className="cc-ops-stack">
      {/* Core KPI Strip */}
      <div className="cc-metrics">
        {tiles.map(tile => (
          <div key={tile.label} className="cc-kpi-card">
            <span className="cc-kpi-label">{tile.label}</span>
            <strong className="cc-kpi-value cc-num">{tile.value}</strong>
            <span className="cc-kpi-sub">{tile.sub}</span>
          </div>
        ))}
      </div>

      {/* Trend + Provider Status */}
      <div className="cc-analytics-grid">
        <article className="cc-card cc-chart-card">
          <div className="cc-card-head">
            <div className="cc-card-title-row">
              <Activity size={17} aria-hidden="true" />
              <h2>请求趋势</h2>
            </div>
            <span className="cc-meta-inline">
              {shortTime(overview.from)} — {shortTime(overview.to)} · 北京时间 · {overview.bucket === 'minute' ? '分钟' : overview.bucket === 'hour' ? '小时' : '日'}
            </span>
          </div>
          <AiRequestTrendChart data={overview.trend} bucket={overview.bucket} />
        </article>

        <article className="cc-card">
          <div className="cc-card-head">
            <div className="cc-card-title-row">
              <Cpu size={17} aria-hidden="true" />
              <h2>供应商运行状态</h2>
            </div>
          </div>
          <div className="cc-provider-list">
            {(['deepseek', 'openai'] as const).map(provider => {
              const rows = overview.models.filter(x => x.provider === provider);
              const success = rows.map(x => x.last_success).filter((x): x is string => Boolean(x)).sort().at(-1);
              const failure = rows.map(x => x.last_failure).filter((x): x is string => Boolean(x)).sort().at(-1);
              const env = read.environment.providers[provider];
              const state = !env.credentials
                ? '未配置'
                : !env.enabled
                  ? '未启用'
                  : read.state.paused || read.state.disabled_providers.includes(provider)
                    ? '已暂停'
                    : !success && !failure
                      ? '未验证'
                      : Math.max(Date.parse(success ?? '') || 0, Date.parse(failure ?? '') || 0) < Date.parse(overview.asOf) - 15 * 60000
                        ? '数据过期'
                        : failure && (!success || failure > success)
                          ? '异常'
                          : '近期调用成功';
              const tone = state === '近期调用成功'
                ? 'healthy'
                : state === '异常' || state === '已暂停'
                  ? 'danger'
                  : state === '数据过期'
                    ? 'warning'
                    : 'neutral';

              return (
                <div key={provider} className="cc-provider-item">
                  <div className="cc-provider-top">
                    <strong>{provider === 'deepseek' ? 'DeepSeek' : 'OpenAI'}</strong>
                    <span className={`cc-pill cc-pill-${tone}`}>
                      <span className="cc-dot" aria-hidden="true" />
                      {state}
                    </span>
                  </div>
                  <div className="cc-provider-meta">
                    <span>凭据：{env.credentials ? '已配置' : '未配置'}</span>
                    <span>最近成功：{shortTime(success)}</span>
                    {failure && <span>最近失败：{shortTime(failure)}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </article>
      </div>

      {/* Delivery Quality & Route Mix */}
      <div className="cc-columns">
        <article className="cc-card">
          <div className="cc-card-head">
            <div className="cc-card-title-row">
              <Gauge size={17} aria-hidden="true" />
              <h2>回答与交付质量</h2>
            </div>
          </div>
          <dl className="cc-quality-grid">
            <div>
              <dt>部分完成</dt>
              <dd className="cc-num">{number(m.partial)}</dd>
            </div>
            <div>
              <dt>未完成</dt>
              <dd className="cc-num">{number(m.incomplete)}</dd>
            </div>
            <div>
              <dt>失败</dt>
              <dd className="cc-num">{number(m.failed)}</dd>
            </div>
            <div>
              <dt>文件完成率</dt>
              <dd className="cc-num">{m.fileTasks ? `${((m.fileTasksCompleted / m.fileTasks) * 100).toFixed(1)}%` : '未知'}</dd>
            </div>
          </dl>
          {overview.efficiency && (
            <div className="cc-efficiency-strip">
              <span>零付费直答 {overview.efficiency.zeroPaidRequests} / {m.requests}</span>
              <span>平均模型调用 {number(overview.efficiency.modelCallsPerRequest)} 次</span>
              <span>工具复用 {number(overview.efficiency.reusedTools)} 次</span>
              <span>回退请求 {overview.efficiency.fallbackRequests} 次</span>
            </div>
          )}
        </article>

        <article className="cc-card">
          <div className="cc-card-head">
            <div className="cc-card-title-row">
              <Sparkles size={17} aria-hidden="true" />
              <h2>执行路径分布</h2>
            </div>
          </div>
          {overview.routes.length > 0 ? (
            <ul className="cc-route-bars">
              {overview.routes.map(r => {
                const pct = (r.requests / totalRoutes) * 100;
                return (
                  <li key={r.route}>
                    <div className="cc-route-bar-head">
                      <span>{labels[r.route] ?? '历史路径未知'}</span>
                      <strong className="cc-num">{r.requests} 次</strong>
                    </div>
                    <div className="cc-bar-track cc-bar-thin" aria-hidden="true">
                      <div className="cc-bar-fill cc-bar-healthy" style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="cc-empty-hint">所选时段内暂无执行路径分布记录。</p>
          )}
        </article>
      </div>

      <details className="cc-disclosure-subtle">
        <summary>统计口径与覆盖范围</summary>
        <p>
          业务完成率按已结束的业务任务计算；单用户与模型费用按登记费率估算，DeepSeek 账户可用余额直接同步自 DeepSeek 官方接口。
          统计起始 {time(overview.coverage.firstProjectedAt)} · 已纳入请求 {overview.coverage.projectedRequests} / {overview.coverage.auditRequests} · 缺失事件 {overview.coverage.missingEvents}。
        </p>
      </details>
    </div>
  );
}

function UsageLedgerDetails({
  overview,
  budget,
}: {
  overview: OperationsOverview | null;
  budget: z.infer<typeof budgetReadSchema> | null;
}) {
  if (!overview && !budget) return null;
  return (
    <details className="cc-card cc-disclosure-card">
      <summary>展开底层模型性能与账本明细</summary>
      <div className="cc-disclosure-body">
        {overview && (
          <>
            <div className="cc-table">
              <table>
                <thead>
                  <tr>
                    <th>模型</th>
                    <th>发送 / 拦截 / 未知</th>
                    <th>输入 / 输出 Token</th>
                    <th>已知估算</th>
                    <th>业务完成 · 失败 / 回退</th>
                    <th>P50 / P95</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.models.map(m => (
                    <tr key={m.provider + m.model}>
                      <td><strong>{formatModelLabel(m.model)}</strong><br /><span className="cc-muted-sub">{m.provider} · {m.model}</span></td>
                      <td className="cc-num">{m.calls} / {m.not_sent} / {m.unknown_usage}</td>
                      <td className="cc-num">{formatTokens(m.input_tokens)} / {formatTokens(m.output_tokens)}</td>
                      <td className="cc-num">{formatUsd(m.estimated_usd)}</td>
                      <td className="cc-num">{m.business_completed ?? '—'} / {m.business_requests ?? '—'} · {m.failed_calls ?? 0} / {m.fallback_calls ?? 0}</td>
                      <td className="cc-num">{formatDurationMs(m.p50_ms)} / {formatDurationMs(m.p95_ms)}</td>
                    </tr>
                  ))}
                  {!overview.models.length && (
                    <tr>
                      <td colSpan={6} className="cc-empty-cell">当前时段暂无模型明细。</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {overview.costRanking && overview.costRanking.length > 0 && (
              <details className="cc-disclosure-subtle">
                <summary>单次高消耗请求排行（最多 20 项）</summary>
                <div className="cc-table">
                  <table>
                    <thead>
                      <tr>
                        <th>请求 ID</th>
                        <th>状态 / 类型</th>
                        <th>模型调用 / 耗时</th>
                        <th>估算费用</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.costRanking.map(t => (
                        <tr key={t.request_id}>
                          <td className="cc-mono">{t.request_id.slice(0, 8)}…</td>
                          <td>{labels[t.state] ?? t.state} · {labels[t.task_type ?? ''] ?? t.task_type ?? '未知'}</td>
                          <td className="cc-num">{t.calls} 次 / {formatDurationMs(t.duration_ms)}</td>
                          <td className="cc-num">{formatUsd(t.estimated_usd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </>
        )}

        {budget && (
          <div className="cc-ledger-meta">
            <span>账本更新时间：{time(budget.asOf)}</span>
            <span>待结算记录：{budget.unsettledAttempts} 次</span>
            {budget.totals.length > 0 && (
              <div className="cc-table">
                <table>
                  <thead>
                    <tr>
                      <th>预算范围</th>
                      <th>周期开始日</th>
                      <th>周期</th>
                      <th>占用金额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {budget.totals.map(t => (
                      <tr key={t.scope + t.period}>
                        <td>{t.scope}</td>
                        <td className="cc-num">{t.startsOn}</td>
                        <td>{t.period === 'day' ? '日' : '月'}</td>
                        <td className="cc-num" title={usd(t.occupiedUsd)}>{formatUsd(t.occupiedUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

export function ManagementConsole({ scope }: { scope: ManagementScope }) {
  const refreshConfig = useRefreshSystemConfig();
  const [readinessRevision, refreshReadiness] = React.useReducer(value => value + 1, 0);
  const [evaluations, setEvaluations] = React.useState<Evaluations | null>(null);
  const [tab, setTab] = React.useState<Tab>('运行总览');
  const [traceActor, setTraceActor] = React.useState<string | undefined>(undefined);
  const [read, setRead] = React.useState<Read | null>(null);
  const [overview, setOverview] = React.useState<OperationsOverview | null>(null);
  const [deepSeekUsage, setDeepSeekUsage] = React.useState<DeepSeekUsageResponse | null>(null);
  const [deepSeekStatus, setDeepSeekStatus] = React.useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [registry, setRegistry] = React.useState<Registry | null>(null);
  const [budget, setBudget] = React.useState<z.infer<typeof budgetReadSchema> | null>(null);
  const [diagnostics, setDiagnostics] = React.useState<z.infer<typeof diagnosticsSchema> | null>(null);
  const [history, setHistory] = React.useState<z.infer<typeof historySchema> | null>(null);
  const [tasks, setTasks] = React.useState<z.infer<typeof operationsTaskPageSchema> | null>(null);
  const [detail, setDetail] = React.useState<z.infer<typeof operationDetailSchema> | null>(null);
  const [modelTab, setModelTab] = React.useState<ModelTab>('模型管理');

  useDocumentTitle(resolveAdminTitleSegments({ section: 'ai-management', aiTab: tab }));

  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const advancedId = React.useId();
  const inAdvanced = advancedTabs.some(name => name === tab);

  const [usageFilters, setUsageFilters] = React.useState<Record<string, string>>({});
  const [usageDraft, setUsageDraft] = React.useState<Record<string, string>>({});
  const [period, setPeriod] = React.useState('7d');
  const [from, setFrom] = React.useState(() => dateInput(Date.now() - 86400000));
  const [to, setTo] = React.useState(() => dateInput(Date.now()));
  const [auto, setAuto] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('正在检查访问权限…');
  const [dirty, setDirty] = React.useState(false);
  const [filters, setFilters] = React.useState<Record<string, string>>({});
  const [draftFilters, setDraftFilters] = React.useState<Record<string, string>>({});
  const [reason, setReason] = React.useState('');
  const [emergency, setEmergency] = React.useState(false);
  const [confirmed, setConfirmed] = React.useState(false);
  const [rollback, setRollback] = React.useState('');

  const running = React.useRef(false);
  const controller = React.useRef<AbortController | null>(null);
  const stopped = React.useRef(false);
  const lastFocus = React.useRef<HTMLElement | null>(null);
  const detailRef = React.useRef<HTMLDivElement>(null);
  const { register, requestNavigation } = useAdminEditProtection();

  const clear = React.useCallback(() => {
    setRead(null);
    setOverview(null);
    setDeepSeekUsage(null);
    setDeepSeekStatus('loading');
    setRegistry(null);
    setBudget(null);
    setDiagnostics(null);
    setHistory(null);
    setTasks(null);
    setDetail(null);
    setEvaluations(null);
  }, []);

  const onDirty = React.useCallback((value: boolean) => setDirty(value), []);

  React.useEffect(() => {
    if (!dirty) return;
    const off = register(Symbol('ai-control-editor'), async () => window.confirm('存在未发布的修改。离开并放弃本地修改？'));
    const before = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', before);
    return () => {
      off();
      window.removeEventListener('beforeunload', before);
    };
  }, [dirty, register]);

  const call = React.useCallback(async (input: ManagementInput, signal: AbortSignal) => {
    const value = await requestAiManagement(scope, input, signal);
    signal.throwIfAborted();
    return value;
  }, [scope]);

  const failure = React.useCallback((error: unknown) => {
    if (error instanceof ManagementError && error.reason === 'denied') {
      clear();
      stopped.current = true;
      setMessage('管理权限已失效。');
    } else if (error instanceof ManagementError && error.reason === 'conflict') {
      setMessage('配置或目录已被其他操作更新。保留本地修改，请刷新并核对差异后重新编辑。');
    } else {
      setMessage('操作未完成，请刷新后重试。');
    }
  }, [clear]);

  const load = React.useCallback(async (signal: AbortSignal) => {
    const latest = readSchema.parse(await call({ action: 'read' }, signal));
    if (signal.aborted) return;
    setRead(latest);
    const ops = latest.capabilities.includes('operations:read');
    if (!ops) {
      setOverview(null);
      setDeepSeekUsage(null);
      setTasks(null);
      setDetail(null);
      setBudget(null);
      setDiagnostics(null);
    }
    if (ops && ['运行总览', '用量与预算'].includes(tab)) {
      const range = interval(period, from, to);
      const usagePromise = requestDeepSeekUsage(scope, range, signal)
        .then(result => {
          if (!signal.aborted) {
            setDeepSeekUsage(result);
            setDeepSeekStatus('ready');
          }
        })
        .catch(() => {
          if (!signal.aborted) setDeepSeekStatus('unavailable');
        });
      setOverview(operationsOverviewSchema.parse(await call({
        action: 'overview',
        ...range,
        ...Object.fromEntries(Object.entries(usageFilters).filter(([, v]) => v)),
      } as ManagementInput, signal)));
      setBudget(budgetReadSchema.parse(await call({ action: 'budget' }, signal)));
      await usagePromise;
    }
    if (['模型管理', '评估测试'].includes(tab)) {
      setRegistry(registrySchema.parse(await call({ action: 'registry' }, signal)));
    }
    if (tab === '评估测试') {
      setEvaluations(evaluationsSchema.parse(await call({ action: 'evaluations' }, signal)));
    }
    if (ops && tab === '故障诊断') {
      setDiagnostics(diagnosticsSchema.parse(await call({ action: 'diagnostics' }, signal)));
    }
    if (ops && tab === '任务监控') {
      setTasks(operationsTaskPageSchema.parse(await call({
        action: 'tasks',
        ...interval(period, from, to),
        ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
      } as ManagementInput, signal)));
    }
    if (tab === '配置记录' && latest.capabilities.some(c => c === 'operations:read' || c === 'models:write' || c === 'budgets:write')) {
      setHistory(historySchema.parse(await call({ action: 'history' }, signal)));
    }
    setMessage('');
  }, [call, scope, tab, period, from, to, filters, usageFilters]);

  const refresh = React.useCallback(async () => {
    if (running.current || document.visibilityState !== 'visible') return;
    running.current = true;
    setBusy(true);
    const c = new AbortController();
    controller.current = c;
    try {
      await load(c.signal);
    } catch (e) {
      if (!c.signal.aborted) failure(e);
    } finally {
      running.current = false;
      if (!c.signal.aborted) setBusy(false);
    }
  }, [load, failure]);

  const refreshRef = React.useRef(refresh);
  const mountedRef = React.useRef(false);

  React.useEffect(() => {
    refreshRef.current = refresh;
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (document.visibilityState === 'visible' && !stopped.current) {
      controller.current?.abort();
      running.current = false;
      void refresh();
    }
  }, [refresh]);

  React.useEffect(() => {
    const c = new AbortController();
    let lease = new AbortController();
    let first = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async (active: AbortSignal) => {
      if (c.signal.aborted || active.aborted || stopped.current || document.visibilityState !== 'visible') return;
      await refreshRef.current();
      if (auto && !stopped.current && !c.signal.aborted && !active.aborted) {
        timer = setTimeout(() => void tick(active), 30000);
      }
    };
    const stop = () => {
      lease.abort();
      if (timer) clearTimeout(timer);
      controller.current?.abort();
      running.current = false;
      setBusy(false);
    };
    const start = () => {
      if (document.visibilityState !== 'visible') return;
      const active = new AbortController();
      lease = active;
      if (auto && navigator.locks) {
        void navigator.locks.request(`colliers-ai-control-${scope.actorId}`, { ifAvailable: true }, async lock => {
          if (active.signal.aborted || c.signal.aborted) return;
          if (!lock) {
            if (first) {
              first = false;
              await refreshRef.current();
            }
            setMessage('另一标签页正在自动刷新，本页可手动刷新。');
            timer = setTimeout(start, 30000);
            return;
          }
          await tick(active.signal);
          await new Promise<void>(resolve => {
            if (active.signal.aborted) resolve();
            else active.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        }).catch(() => {});
      } else {
        void tick(active.signal);
      }
    };
    const visibility = () => {
      if (document.visibilityState !== 'visible') {
        stop();
        clear();
        setMessage('页面已隐藏，刷新已停止，管理数据已清除。返回后重新核对权限。');
      } else {
        start();
      }
    };

    start();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', stop);
    return () => {
      c.abort();
      stop();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', stop);
    };
  }, [auto, scope.actorId, clear]);

  const act: ControlAction = async input => {
    if (running.current) throw new ManagementError('unavailable');
    running.current = true;
    setBusy(true);
    const c = new AbortController();
    controller.current = c;
    try {
      const value = await call(input, c.signal);
      refreshReadiness();
      void refreshConfig().catch(() => {});
      setMessage('操作已完成。');
      await load(c.signal);
      return value;
    } catch (error) {
      if (!c.signal.aborted) failure(error);
      throw error;
    } finally {
      running.current = false;
      if (!c.signal.aborted) setBusy(false);
    }
  };

  const safeAct: ControlAction = input => act(input);

  function selectTab(next: Tab, nextTraceActor?: string) {
    if (next === tab && nextTraceActor === traceActor) return;
    void requestNavigation(() => {
      setDirty(false);
      setDetail(null);
      setTraceActor(next === '追踪与差评复盘' ? nextTraceActor : undefined);
      if (isModelTab(next)) setModelTab(next);
      setTab(next);
    });
  }

  const caps = read?.capabilities ?? [];
  const ops = caps.includes('operations:read');
  const showPeriod = ops && ['运行总览', '用量与预算', '任务监控'].includes(tab);
  const serviceTone = !read
    ? 'neutral'
    : read.globalControl?.enabled === false
      ? 'danger'
      : read.state.paused
        ? 'warning'
        : 'healthy';
  const serviceText = !read
    ? '资格待核对'
    : read.globalControl?.enabled === false
      ? 'AI 全局停用'
      : read.state.paused
        ? '新增付费调用已暂停'
        : '付费入口未暂停';

  const headerWallet = deepSeekUsage?.balance.status === 'connected'
    ? (deepSeekUsage.balance.balances.find(b => b.currency === 'CNY') ?? deepSeekUsage.balance.balances[0] ?? null)
    : null;

  return (
    <div className="ai-control-center">
      <div className="cc-shell">
        <header className="cc-header">
          <div className="cc-header-title">
            <h1>AI 管理</h1>
            <span className={`cc-pill cc-pill-${serviceTone}`}>
              <span className="cc-dot" aria-hidden="true" />
              {serviceText}
            </span>
            {headerWallet && (
              <button
                type="button"
                className="cc-pill cc-pill-teal cc-pill-button"
                onClick={() => selectTab('用量与预算')}
              >
                <Wallet size={13} aria-hidden="true" />
                DeepSeek 余额 {formatCurrency(headerWallet.totalBalance, headerWallet.currency)}
              </button>
            )}
          </div>
          <div className="cc-row">
            <button
              type="button"
              className="cc-btn cc-btn-secondary"
              disabled={busy}
              onClick={() => {
                stopped.current = false;
                refreshReadiness();
                void refresh();
              }}
            >
              <RefreshCw size={15} className={busy ? 'cc-spin' : undefined} aria-hidden="true" />
              刷新
            </button>
            {caps.includes('emergency:write') && (
              <button
                type="button"
                className={`cc-btn ${emergency ? 'cc-btn-danger-active' : 'cc-btn-danger-outline'}`}
                onClick={() => {
                  setEmergency(!emergency);
                  setConfirmed(false);
                }}
              >
                <ShieldAlert size={15} aria-hidden="true" />
                紧急控制
              </button>
            )}
          </div>
        </header>

        <nav className="cc-navigation" aria-label="AI 管理标签">
          <div className="cc-tabs">
            {primaryTabs.map(name => {
              const selected = name === '模型与路由' ? isModelTab(tab) : tab === name;
              return (
                <button
                  type="button"
                  key={name}
                  aria-current={selected ? 'page' : undefined}
                  onClick={() => selectTab(name === '模型与路由' ? modelTab : name)}
                >
                  {name}
                </button>
              );
            })}
            <button
              type="button"
              className="cc-more"
              aria-expanded={advancedOpen}
              aria-controls={advancedId}
              data-current={inAdvanced || undefined}
              onClick={() => setAdvancedOpen(open => !open)}
            >
              {inAdvanced ? `更多设置 · ${tab}` : '更多设置'}
            </button>
          </div>
          {isModelTab(tab) && (
            <div className="cc-subtabs" role="group" aria-label="模型与路由工具">
              {modelTabs.map(name => (
                <button
                  type="button"
                  key={name}
                  aria-pressed={tab === name}
                  onClick={() => selectTab(name)}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
          <div id={advancedId} className="cc-subtabs" role="group" aria-label="更多设置工具" hidden={!advancedOpen}>
            {advancedTabs.map(name => (
              <button
                type="button"
                key={name}
                aria-pressed={tab === name}
                onClick={() => selectTab(name)}
              >
                {name}
              </button>
            ))}
          </div>
        </nav>

        {tab === '追踪与差评复盘' ? (
          <AiTraceAndFeedbackPanel scope={scope} actor={traceActor} revision={readinessRevision} />
        ) : (
          <>
            {showPeriod && (
              <div className="cc-toolbar">
                <div className="cc-period-pills" role="group" aria-label="快捷时段">
                  {QUICK_PERIODS.map(id => (
                    <button
                      type="button"
                      key={id}
                      className={period === id ? 'cc-period-pill cc-period-active' : 'cc-period-pill'}
                      onClick={() => setPeriod(id)}
                    >
                      {periodDisplayLabel(id)}
                    </button>
                  ))}
                </div>
                <div className="cc-toolbar-right">
                  <label className="cc-inline-field">
                    <span>统计范围</span>
                    <select value={period} onChange={e => setPeriod(e.target.value)}>
                      {PERIOD_OPTIONS.map(([id, label]) => (
                        <option key={id} value={id}>{label}</option>
                      ))}
                    </select>
                  </label>
                  {period === 'custom' && (
                    <>
                      <label className="cc-inline-field">
                        <span>开始（北京时间）</span>
                        <input type="datetime-local" value={from} onChange={e => setFrom(e.target.value)} />
                      </label>
                      <label className="cc-inline-field">
                        <span>结束（北京时间）</span>
                        <input type="datetime-local" value={to} onChange={e => setTo(e.target.value)} />
                      </label>
                    </>
                  )}
                  <label className="cc-toggle-label">
                    <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />
                    <span>自动刷新</span>
                  </label>
                </div>
              </div>
            )}

            {!showPeriod && (
              <div className="cc-toolbar cc-toolbar-compact">
                <label className="cc-toggle-label">
                  <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />
                  <span>自动刷新</span>
                </label>
              </div>
            )}

            {(busy || message) && (
              <p className="cc-status" role="status">
                {busy ? '正在同步实时数据… ' : ''}
                {message}
              </p>
            )}

            {read?.environment.invalid && (
              <div className="cc-alert-banner" role="alert">
                <AlertOctagon size={16} aria-hidden="true" />
                <span>付费限制配置异常，请核对部署设置。</span>
              </div>
            )}

            {emergency && read && (
              <fieldset className="cc-emergency-panel">
                <legend>紧急控制</legend>
                <div className="cc-emergency-form">
                  <label>
                    原因
                    <input
                      maxLength={500}
                      placeholder="请填写本次紧急操作的原因"
                      value={reason}
                      onChange={e => setReason(e.target.value)}
                    />
                  </label>
                  <label>
                    <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
                    确认变更付费调用设置
                  </label>
                </div>
                <div className="cc-row">
                  <button
                    type="button"
                    className="cc-btn cc-btn-danger-outline"
                    disabled={busy || !confirmed || !reason.trim()}
                    onClick={() => void safeAct({
                      action: 'emergency',
                      expectedRevision: read.state.revision,
                      reason,
                      paused: !read.state.paused,
                      disabledProviders: read.state.disabled_providers,
                      disabledModels: read.state.disabled_models,
                    }).catch(() => {})}
                  >
                    {read.state.paused ? '恢复付费准入' : '暂停新增付费调用'}
                  </button>
                  {(['deepseek', 'openai'] as const).map(provider => (
                    <button
                      type="button"
                      key={provider}
                      className="cc-btn cc-btn-secondary"
                      disabled={busy || !confirmed || !reason.trim()}
                      onClick={() => void safeAct({
                        action: 'emergency',
                        expectedRevision: read.state.revision,
                        reason,
                        paused: read.state.paused,
                        disabledModels: read.state.disabled_models,
                        disabledProviders: read.state.disabled_providers.includes(provider)
                          ? read.state.disabled_providers.filter(p => p !== provider)
                          : [...read.state.disabled_providers, provider],
                      }).catch(() => {})}
                    >
                      {read.state.disabled_providers.includes(provider) ? '恢复' : '暂停'} {provider}
                    </button>
                  ))}
                  {Array.from(new Map([...read.models, ...read.environment.models].map(m => [m.id, m])).values()).map(model => (
                    <button
                      type="button"
                      key={model.id}
                      className="cc-btn cc-btn-secondary"
                      disabled={busy || !confirmed || !reason.trim()}
                      onClick={() => void safeAct({
                        action: 'emergency',
                        expectedRevision: read.state.revision,
                        reason,
                        paused: read.state.paused,
                        disabledProviders: read.state.disabled_providers,
                        disabledModels: read.state.disabled_models.includes(model.id)
                          ? read.state.disabled_models.filter(id => id !== model.id)
                          : [...read.state.disabled_models, model.id],
                      }).catch(() => {})}
                    >
                      {read.state.disabled_models.includes(model.id) ? '恢复' : '暂停'}模型 {model.name}
                    </button>
                  ))}
                  {read.globalControl && (
                    <button
                      type="button"
                      className="cc-btn cc-btn-danger-active"
                      disabled={busy || !confirmed || !reason.trim()}
                      onClick={() => void safeAct({
                        action: 'global',
                        expectedRevision: read.globalControl!.revision,
                        enabled: !read.globalControl!.enabled,
                        reason,
                      }).catch(() => {})}
                    >
                      {read.globalControl.enabled ? '全局停用 AI' : '恢复全局 AI（保留独立资格）'}
                    </button>
                  )}
                </div>
              </fieldset>
            )}

            {/* Show readiness at top when operational data is unavailable or on non-analytics tabs */}
            {(!read || !ops || !['运行总览', '用量与预算'].includes(tab)) && (
              <AiReadinessOverview scope={scope} revision={readinessRevision} showModules={tab === '运行总览'} />
            )}

            {read && (
              <div className="cc-content">
                {tab === '运行总览' && (
                  ops ? (
                    <>
                      <DeepSeekLiveSection
                        data={deepSeekUsage}
                        status={deepSeekStatus}
                        busy={busy}
                        mode="compact"
                        periodLabel={periodDisplayLabel(period)}
                        onRefresh={() => {
                          stopped.current = false;
                          void refresh();
                        }}
                        onOpenFullUsage={() => selectTab('用量与预算')}
                        onInspectUserFeedback={userId => selectTab('追踪与差评复盘', userId)}
                      />
                      {overview ? <Observations overview={overview} read={read} /> : <p className="cc-empty-hint">当前时段暂无统计</p>}
                      <AiReadinessOverview scope={scope} revision={readinessRevision} showModules />
                    </>
                  ) : (
                    <p className="cc-card cc-empty-hint">需要独立运营读取资格。</p>
                  )
                )}

                {tab === '模型管理' && (
                  <div className="cc-card">
                    <ModelCatalog
                      registry={registry}
                      inherited={read.environment.models}
                      act={safeAct}
                      canEdit={caps.includes('models:write')}
                      busy={busy}
                      onDirty={onDirty}
                    />
                  </div>
                )}

                {tab === '路由策略' && (
                  <div className="cc-card">
                    <ControlConfiguration
                      read={read}
                      hardLimits={read.environment.limits ?? undefined}
                      availableTools={read.environment.tools}
                      initial={read.drafts[0]?.config ?? read.config}
                      onDirty={onDirty}
                      act={safeAct}
                      busy={busy}
                    />
                  </div>
                )}

                {tab === '用量与预算' && (
                  ops ? (
                    <>
                      <DeepSeekLiveSection
                        data={deepSeekUsage}
                        status={deepSeekStatus}
                        busy={busy}
                        mode="full"
                        periodLabel={periodDisplayLabel(period)}
                        onRefresh={() => {
                          stopped.current = false;
                          void refresh();
                        }}
                        onInspectUserFeedback={userId => selectTab('追踪与差评复盘', userId)}
                      />
                      <details className="cc-filter-bar">
                        <summary>
                          <SlidersHorizontal size={14} aria-hidden="true" />
                          <span>按维度筛选底层请求账本</span>
                        </summary>
                        <form
                          onSubmit={e => {
                            e.preventDefault();
                            setUsageFilters({ ...usageDraft });
                          }}
                        >
                          <div className="cc-grid">
                            {(['provider', 'model', 'taskType', 'mode', 'route', 'state', 'purpose'] as const).map(key => (
                              <label key={key}>
                                {{
                                  provider: '供应商',
                                  model: '实际 Model ID',
                                  taskType: '任务类型',
                                  mode: '模式',
                                  route: '执行路径',
                                  state: '请求状态',
                                  purpose: '调用职责',
                                }[key]}
                                {filterOptions[key] ? (
                                  <select
                                    value={usageDraft[key] ?? ''}
                                    onChange={e => setUsageDraft({ ...usageDraft, [key]: e.target.value })}
                                  >
                                    <option value="">全部</option>
                                    {filterOptions[key].map(value => (
                                      <option key={value} value={value}>{labels[value] ?? value}</option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    value={usageDraft[key] ?? ''}
                                    onChange={e => setUsageDraft({ ...usageDraft, [key]: e.target.value })}
                                  />
                                )}
                              </label>
                            ))}
                            <label>
                              请求排行
                              <select
                                value={usageDraft.costOrder ?? 'estimated_usd'}
                                onChange={e => setUsageDraft({ ...usageDraft, costOrder: e.target.value })}
                              >
                                {[
                                  ['estimated_usd', '已知估算费用'],
                                  ['tokens', '已报告 Token'],
                                  ['calls', '模型调用次数'],
                                  ['tools', '工具调用次数'],
                                  ['duration', '请求耗时'],
                                  ['failed', '未成功任务费用'],
                                ].map(([value, label]) => (
                                  <option key={value} value={value}>{label}</option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <div className="cc-row">
                            <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>应用统计筛选</button>
                          </div>
                        </form>
                      </details>
                      <UsageLedgerDetails overview={overview} budget={budget} />
                      <div className="cc-card">
                        <div className="cc-card-head">
                          <h2>预算上限与阈值设置</h2>
                        </div>
                        <ControlConfiguration
                          read={read}
                          hardLimits={read.environment.limits ?? undefined}
                          availableTools={read.environment.tools}
                          initial={read.drafts[0]?.config ?? read.config}
                          onDirty={onDirty}
                          act={safeAct}
                          busy={busy}
                          budgetOnly
                        />
                      </div>
                    </>
                  ) : (
                    <p className="cc-card cc-empty-hint">需要独立运营读取资格。</p>
                  )
                )}

                {tab === '任务监控' && (
                  ops ? (
                    <section className="cc-card">
                      <div className="cc-card-head">
                        <div className="cc-card-title-row">
                          <Clock size={17} aria-hidden="true" />
                          <h2>当前与历史任务</h2>
                        </div>
                      </div>
                      <form
                        onSubmit={e => {
                          e.preventDefault();
                          setFilters({ ...draftFilters });
                        }}
                      >
                        <div className="cc-grid">
                          <label>
                            状态
                            <select
                              value={draftFilters.state ?? ''}
                              onChange={e => setDraftFilters({ ...draftFilters, state: e.target.value })}
                            >
                              <option value="">全部状态</option>
                              {['received', 'running', 'completed', 'partial', 'incomplete', 'clarification', 'denied', 'cancelled', 'failed', 'unknown'].map(s => (
                                <option key={s} value={s}>{labels[s]}</option>
                              ))}
                            </select>
                          </label>
                          {(['provider', 'model', 'mode', 'route', 'taskType', 'errorCategory', 'errorCode', 'configurationVersion', 'order'] as const).map(k => (
                            <label key={k}>
                              {{
                                provider: '供应商',
                                model: '模型 ID',
                                mode: '模式',
                                route: '执行路径',
                                taskType: '任务类型',
                                errorCategory: '故障类别',
                                errorCode: '错误代码',
                                configurationVersion: '配置版本',
                                order: '时间排序',
                              }[k]}
                              {filterOptions[k] ? (
                                <select
                                  value={draftFilters[k] ?? ''}
                                  onChange={e => setDraftFilters({ ...draftFilters, [k]: e.target.value })}
                                >
                                  <option value="">全部</option>
                                  {filterOptions[k].map(value => (
                                    <option key={value} value={value}>{labels[value] ?? value}</option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  value={draftFilters[k] ?? ''}
                                  onChange={e => setDraftFilters({ ...draftFilters, [k]: e.target.value })}
                                />
                              )}
                            </label>
                          ))}
                        </div>
                        <div className="cc-row">
                          <button type="submit" className="cc-btn cc-btn-primary" disabled={busy}>应用筛选</button>
                        </div>
                      </form>

                      <ul className="cc-list">
                        {tasks?.items.map(t => (
                          <li key={t.request_id}>
                            <button
                              type="button"
                              className="cc-task-row"
                              disabled={busy}
                              onClick={e => {
                                void (async () => {
                                  lastFocus.current = e.currentTarget;
                                  setDetail(operationDetailSchema.parse(await safeAct({ action: 'detail', requestId: t.request_id })));
                                  setTimeout(() => detailRef.current?.focus(), 0);
                                })().catch(() => {});
                              }}
                            >
                              <span className="cc-task-main">
                                <strong>{labels[t.state] ?? t.state}</strong>
                                <span className="cc-mono">{t.request_id}</span>
                              </span>
                              <span className="cc-task-sub">
                                {time(t.received_at)} · {labels[t.metadata.route ?? ''] ?? '路径未知'} · {labels[t.metadata.mode ?? ''] ?? '模式未知'}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {!tasks?.items.length && <p className="cc-empty-hint">当前筛选无任务</p>}
                      {tasks?.hasMore && (
                        <button
                          type="button"
                          className="cc-btn cc-btn-secondary"
                          disabled={busy}
                          onClick={() => {
                            void (async () => {
                              const last = tasks.items.at(-1)!;
                              setTasks(operationsTaskPageSchema.parse(await safeAct({
                                action: 'tasks',
                                ...interval(period, from, to),
                                ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
                                beforeTime: last.received_at,
                                beforeId: last.request_id,
                              } as ManagementInput)));
                            })().catch(() => {});
                          }}
                        >
                          下一页任务
                        </button>
                      )}
                      {detail && (
                        <div className="cc-detail" ref={detailRef} tabIndex={-1}>
                          <div className="cc-card-head">
                            <h2>请求 {detail.request?.request_id ?? '不存在'}</h2>
                            <button
                              type="button"
                              className="cc-btn cc-btn-ghost cc-btn-sm"
                              onClick={() => {
                                setDetail(null);
                                lastFocus.current?.focus();
                              }}
                            >
                              关闭详情
                            </button>
                          </div>
                          <ol className="cc-event-timeline">
                            {detail.events.map(e => (
                              <li key={e.event_id}>
                                <strong>{e.sequence} · {e.metadata.kind} · {time(e.at)}</strong>
                                <p>
                                  {e.metadata.provider} {e.metadata.model}
                                  {e.metadata.errorCategory
                                    ? ` · ${labels[e.metadata.errorCategory] ?? e.metadata.errorCategory} · ${e.metadata.errorCode ?? ''}`
                                    : e.metadata.errorCode ? ` · ${e.metadata.errorCode}` : ''}
                                </p>
                                <details>
                                  <summary>执行、预算和上下文元数据</summary>
                                  <pre>{JSON.stringify(e.metadata, null, 2)}</pre>
                                </details>
                              </li>
                            ))}
                          </ol>
                          {detail.hasMore && <p className="cc-muted">完整记录请在审计中查看。</p>}
                        </div>
                      )}
                    </section>
                  ) : (
                    <p className="cc-card cc-empty-hint">需要独立运营读取资格。</p>
                  )
                )}

                {tab === '故障诊断' && (
                  ops ? (
                    <div className="cc-card">
                      <DiagnosticsPanel data={diagnostics} act={safeAct} busy={busy} canEdit={caps.includes('emergency:write')} />
                    </div>
                  ) : (
                    <p className="cc-card cc-empty-hint">需要独立运营读取资格。</p>
                  )
                )}

                {tab === '评估测试' && (
                  <div className="cc-card">
                    <EvaluationPanel
                      evaluations={evaluations}
                      registry={registry}
                      act={safeAct}
                      busy={busy}
                      canTest={caps.includes('tests:run')}
                    />
                  </div>
                )}

                {tab === '配置记录' && (
                  <section className="cc-card">
                    <div className="cc-card-head">
                      <h2>配置版本与回滚</h2>
                      <span className="cc-meta-inline">
                        当前版本 {read.state.version ?? '沿用部署设置'} · 最近变更 {time(read.state.changed_at)}
                      </span>
                    </div>
                    <ul className="cc-list">
                      {history?.versions.map(v => (
                        <li key={v.version}>
                          <div className="cc-version-row">
                            <div>
                              <strong className="cc-mono">{v.version}</strong>
                              <p className="cc-muted">{time(v.created_at)} · 操作人 {v.actor_id} · {v.reason}</p>
                              <details className="cc-disclosure-subtle">
                                <summary>查看完整运营配置</summary>
                                <pre>{JSON.stringify(v.config, null, 2)}</pre>
                              </details>
                            </div>
                            {caps.some(c => c === 'models:write' || c === 'budgets:write') && (
                              <button
                                type="button"
                                className="cc-btn cc-btn-secondary cc-btn-sm"
                                disabled={busy}
                                onClick={() => {
                                  setRollback(v.version);
                                  setConfirmed(false);
                                }}
                              >
                                选择此版本回滚
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    {!history?.versions.length && <p className="cc-empty-hint">尚无已发布动态版本。</p>}
                    {rollback && (
                      <fieldset>
                        <legend>回滚到 {rollback}</legend>
                        <p className="cc-muted">回滚生成新版本，仍受当前权限和紧急控制约束。</p>
                        <label>
                          回滚原因
                          <input maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
                        </label>
                        <label>
                          <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
                          已核对历史配置与现行资格。
                        </label>
                        <button
                          type="button"
                          className="cc-btn cc-btn-primary"
                          disabled={busy || !confirmed || !reason.trim()}
                          onClick={() => {
                            void (async () => {
                              await safeAct({ action: 'rollback', version: rollback, expectedRevision: read.state.revision, reason });
                              setRollback('');
                            })().catch(() => {});
                          }}
                        >
                          确认回滚
                        </button>
                      </fieldset>
                    )}
                  </section>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function AiManagementWorkspace() {
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();
  const actorId = session?.session.user.id;
  const sessionId = session?.sessionId;
  const scope = React.useMemo(() => ({ actorId: actorId ?? '', sessionId: sessionId ?? '' }), [actorId, sessionId]);
  if (status === 'loading') return <p className="p-4" role="status">正在核对登录状态。</p>;
  if (
    status !== 'authenticated'
    || session?.role !== 'admin'
    || !actorId
    || !sessionId
    || session.user.id !== actorId
    || isImpersonating
    || targetUserId
  ) {
    return <p className="p-4" role="status">仅限当前真实管理员本人。请退出用户模拟并核对登录状态。</p>;
  }
  return <ManagementConsole key={`${actorId}:${sessionId}`} scope={scope} />;
}
