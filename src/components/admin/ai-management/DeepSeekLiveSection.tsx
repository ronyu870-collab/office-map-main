'use client';

import * as React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Coins,
  RefreshCw,
  Search,
  Users,
  Wallet,
  Zap,
} from 'lucide-react';
import type { DeepSeekUsageResponse, UserQuotaUsage } from '@/src/lib/intelligence/control/deepseekUsageView';
import { AiSpendTrendChart } from './AiUsageTrendChart';
import {
  formatCurrency,
  formatModelLabel,
  formatTokens,
  formatUsd,
  roleLabel,
  shortTime,
} from './common';

type SortKey = 'rangeUsd' | 'monthUsd' | 'todayUsd' | 'rangeCalls' | 'tokens' | 'lastUsedAt';

const BUDGET_MODE_LABELS = {
  observe: '仅观察',
  soft: '软提醒',
  hard: '硬限制',
} as const;

const BALANCE_ERROR_COPY: Record<string, string> = {
  missing_key: '服务端尚未配置 DeepSeek API Key，请先在环境变量中配置后即可自动拉取余额。',
  invalid_config: 'DeepSeek 接口地址配置异常，请检查环境变量。',
  unauthorized: 'DeepSeek API Key 校验未通过，请核对密钥是否有效或已被吊销。',
  rate_limited: 'DeepSeek 余额查询触发频控，稍后点击刷新即可重试。',
  timeout: '连接 DeepSeek 官方接口超时，请点击刷新重试。',
  provider_unavailable: '暂时无法连接 DeepSeek 官方接口，请稍后重试。',
  invalid_response: 'DeepSeek 余额接口返回格式异常，请稍后重试。',
};

function budgetTone(percent: number, warningThresholds: number[]) {
  const warn = warningThresholds.length ? Math.min(...warningThresholds) : 85;
  if (percent >= 95) return 'danger';
  if (percent >= warn) return 'warning';
  return 'healthy';
}

function userInitial(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return '成';
  return Array.from(trimmed)[0]?.toUpperCase() ?? '成';
}

function sortUsers(users: UserQuotaUsage[], sortBy: SortKey) {
  return [...users].sort((a, b) => {
    if (sortBy === 'monthUsd') return b.monthUsd - a.monthUsd || b.monthCalls - a.monthCalls;
    if (sortBy === 'todayUsd') return b.todayUsd - a.todayUsd || b.todayCalls - a.todayCalls;
    if (sortBy === 'rangeCalls') return b.rangeCalls - a.rangeCalls || b.rangeUsd - a.rangeUsd;
    if (sortBy === 'tokens') {
      return (b.rangeInputTokens + b.rangeOutputTokens) - (a.rangeInputTokens + a.rangeOutputTokens);
    }
    if (sortBy === 'lastUsedAt') {
      return (Date.parse(b.lastUsedAt ?? '') || 0) - (Date.parse(a.lastUsedAt ?? '') || 0);
    }
    return b.rangeUsd - a.rangeUsd || b.monthUsd - a.monthUsd || b.rangeCalls - a.rangeCalls;
  });
}

function estimateDaysLeft(data: DeepSeekUsageResponse): { days: number; currency: string } | null {
  const { balance, summary } = data;
  if (balance.status !== 'connected' || !balance.balances.length) return null;
  const dailyUsd = summary.last7dUsd > 0 ? summary.last7dUsd / 7 : summary.last30dUsd > 0 ? summary.last30dUsd / 30 : 0;
  if (dailyUsd <= 0) return null;
  const usdWallet = balance.balances.find(item => item.currency === 'USD');
  if (usdWallet && usdWallet.totalBalance > 0) {
    return { days: Math.floor(usdWallet.totalBalance / dailyUsd), currency: 'USD' };
  }
  const cnyWallet = balance.balances.find(item => item.currency === 'CNY');
  if (cnyWallet && cnyWallet.totalBalance > 0) {
    // Reference conversion at ~7.2 CNY/USD solely for rough runway indication
    const approxDailyCny = dailyUsd * 7.2;
    return { days: Math.floor(cnyWallet.totalBalance / approxDailyCny), currency: 'CNY' };
  }
  return null;
}

export function DeepSeekLiveSection({
  data,
  status,
  busy,
  mode,
  periodLabel,
  onRefresh,
  onOpenFullUsage,
  onInspectUserFeedback,
}: {
  data: DeepSeekUsageResponse | null;
  status: 'loading' | 'ready' | 'unavailable';
  busy: boolean;
  mode: 'compact' | 'full';
  periodLabel: string;
  onRefresh: () => void;
  onOpenFullUsage?: () => void;
  onInspectUserFeedback?: (userId: string) => void;
}) {
  const [search, setSearch] = React.useState('');
  const [sortBy, setSortBy] = React.useState<SortKey>('rangeUsd');
  const [expandedUserId, setExpandedUserId] = React.useState<string | null>(null);

  if (status === 'loading' && !data) {
    return (
      <section className="cc-live-shell" aria-label="DeepSeek 实时余额与成员额度">
        <div className="cc-hero-grid">
          <div className="cc-card cc-skeleton-card" />
          <div className="cc-card cc-skeleton-card" />
          <div className="cc-card cc-skeleton-card" />
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="cc-card cc-live-error" aria-label="DeepSeek 实时余额与成员额度">
        <div className="cc-card-head">
          <div className="cc-card-title-row">
            <Wallet size={18} aria-hidden="true" />
            <h2>DeepSeek 实时消耗与成员额度</h2>
          </div>
          <button type="button" className="cc-btn cc-btn-secondary" disabled={busy} onClick={onRefresh}>
            <RefreshCw size={14} aria-hidden="true" />
            重试连接
          </button>
        </div>
        <p className="cc-muted">暂时未能读取 DeepSeek 实时账户余额与成员额度数据，请刷新重试。</p>
      </section>
    );
  }

  const { balance, summary, budget, users, models, trend } = data;
  const primaryWallet = balance.balances.find(b => b.currency === 'CNY') ?? balance.balances[0] ?? null;
  const secondaryWallets = balance.balances.filter(b => b !== primaryWallet);
  const runway = estimateDaysLeft(data);

  const dailyCap = budget.dailyUsd;
  const monthlyCap = budget.monthlyUsd;
  const dailyUsed = budget.todayGlobalUsd || summary.todayUsd;
  const monthlyUsed = budget.monthGlobalUsd || summary.monthUsd;
  const dailyPct = dailyCap && dailyCap > 0 ? Math.min(100, (dailyUsed / dailyCap) * 100) : 0;
  const monthlyPct = monthlyCap && monthlyCap > 0 ? Math.min(100, (monthlyUsed / monthlyCap) * 100) : 0;
  const totalRangeTokens = summary.rangeInputTokens + summary.rangeOutputTokens;

  const normalizedQuery = search.trim().toLocaleLowerCase();
  const filteredUsers = sortUsers(
    users.filter(user => {
      if (!normalizedQuery) return true;
      return `${user.displayName} ${user.email ?? ''} ${roleLabel(user.role)}`
        .toLocaleLowerCase()
        .includes(normalizedQuery);
    }),
    sortBy,
  );
  const visibleUsers = mode === 'compact' ? filteredUsers.slice(0, 5) : filteredUsers;
  const maxUserSpend = Math.max(0.000001, ...users.map(u => u.rangeUsd));
  const totalModelUsd = models.reduce((acc, m) => acc + m.estimatedUsd, 0);

  return (
    <section className="cc-live-shell" aria-label="DeepSeek 实时消耗与成员额度">
      <div className="cc-hero-grid">
        {/* 1. Real-time DeepSeek Official Account Balance */}
        <article className="cc-card cc-balance-card">
          <div className="cc-card-head">
            <div className="cc-card-title-row">
              <span className="cc-icon-badge cc-icon-teal" aria-hidden="true">
                <Wallet size={17} />
              </span>
              <h2>DeepSeek 账户实时余额</h2>
            </div>
            <button
              type="button"
              className="cc-btn cc-btn-ghost cc-btn-sm"
              disabled={busy}
              onClick={onRefresh}
              aria-label="刷新 DeepSeek 实时余额"
            >
              <RefreshCw size={14} className={busy ? 'cc-spin' : undefined} aria-hidden="true" />
              刷新
            </button>
          </div>

          <div className="cc-live-status-row">
            <span className={`cc-pill cc-pill-${balance.status === 'connected' ? (balance.isAvailable ? 'healthy' : 'danger') : balance.status === 'not_configured' ? 'neutral' : 'warning'}`}>
              <span className="cc-dot" aria-hidden="true" />
              {balance.status === 'connected'
                ? (balance.isAvailable ? '已实时直连 · 账户可用' : '已连接 · 余额不足')
                : balance.status === 'not_configured'
                  ? '未配置 DeepSeek 密钥'
                  : balance.status === 'unauthorized'
                    ? '密钥校验未通过'
                    : '直连暂不可达'}
            </span>
            {balance.latencyMs !== null && (
              <span className="cc-meta-inline">响应 {balance.latencyMs} ms</span>
            )}
            <span className="cc-meta-inline">{shortTime(balance.fetchedAt)} 同步</span>
          </div>

          {balance.status === 'connected' && primaryWallet ? (
            <>
              <div className="cc-balance-amount">
                <strong>{formatCurrency(primaryWallet.totalBalance, primaryWallet.currency)}</strong>
                {secondaryWallets.map(wallet => (
                  <span key={wallet.currency} className="cc-balance-secondary">
                    {formatCurrency(wallet.totalBalance, wallet.currency)}
                  </span>
                ))}
              </div>
              <dl className="cc-balance-split">
                <div>
                  <dt>充值余额</dt>
                  <dd>{formatCurrency(primaryWallet.toppedUpBalance, primaryWallet.currency)}</dd>
                </div>
                <div>
                  <dt>赠送额度</dt>
                  <dd>{formatCurrency(primaryWallet.grantedBalance, primaryWallet.currency)}</dd>
                </div>
                <div>
                  <dt>预计续航</dt>
                  <dd>{runway ? `约 ${runway.days} 天` : '暂无日均消耗'}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="cc-balance-fallback">
              {BALANCE_ERROR_COPY[balance.errorCode ?? 'provider_unavailable']}
            </p>
          )}
        </article>

        {/* 2. Platform Budget Waterline (Today + Month) */}
        <article className="cc-card cc-budget-card">
          <div className="cc-card-head">
            <div className="cc-card-title-row">
              <span className="cc-icon-badge cc-icon-slate" aria-hidden="true">
                <Coins size={17} />
              </span>
              <h2>预算水位与管控</h2>
            </div>
            <span className={`cc-pill cc-pill-${budget.kind === 'hard' ? 'warning' : 'neutral'}`}>
              {BUDGET_MODE_LABELS[budget.kind]}
            </span>
          </div>

          <div className="cc-waterlines">
            <div className="cc-waterline">
              <div className="cc-waterline-head">
                <span>今日已消耗</span>
                <strong>
                  {formatUsd(dailyUsed)}
                  {dailyCap ? <span className="cc-muted-val"> / {formatUsd(dailyCap)}</span> : null}
                </strong>
              </div>
              <div className="cc-bar-track" aria-hidden="true">
                <div
                  className={`cc-bar-fill cc-bar-${budgetTone(dailyPct, budget.warningPercent)}`}
                  style={{ width: `${dailyCap ? Math.max(dailyUsed > 0 ? 3 : 0, dailyPct) : 0}%` }}
                />
              </div>
              <div className="cc-waterline-foot">
                <span>今日调用 {summary.todayCalls.toLocaleString('zh-CN')} 次</span>
                <span>{dailyCap ? `剩余 ${formatUsd(Math.max(0, dailyCap - dailyUsed))}` : '未设日上限'}</span>
              </div>
            </div>

            <div className="cc-waterline">
              <div className="cc-waterline-head">
                <span>本月累计消耗</span>
                <strong>
                  {formatUsd(monthlyUsed)}
                  {monthlyCap ? <span className="cc-muted-val"> / {formatUsd(monthlyCap)}</span> : null}
                </strong>
              </div>
              <div className="cc-bar-track" aria-hidden="true">
                <div
                  className={`cc-bar-fill cc-bar-${budgetTone(monthlyPct, budget.warningPercent)}`}
                  style={{ width: `${monthlyCap ? Math.max(monthlyUsed > 0 ? 3 : 0, monthlyPct) : 0}%` }}
                />
              </div>
              <div className="cc-waterline-foot">
                <span>本月调用 {summary.monthCalls.toLocaleString('zh-CN')} 次</span>
                <span>{monthlyCap ? `剩余 ${formatUsd(Math.max(0, monthlyCap - monthlyUsed))}` : '未设月上限'}</span>
              </div>
            </div>
          </div>
        </article>

        {/* 3. Selected Period Burn & Activity Snapshot */}
        <article className="cc-card cc-period-card">
          <div className="cc-card-head">
            <div className="cc-card-title-row">
              <span className="cc-icon-badge cc-icon-amber" aria-hidden="true">
                <Activity size={17} />
              </span>
              <h2>{periodLabel}消耗概览</h2>
            </div>
            {summary.unsettledAttempts > 0 && (
              <span className="cc-pill cc-pill-warning" title="尚未完成最终结算的调用记录">
                <AlertTriangle size={12} aria-hidden="true" />
                {summary.unsettledAttempts} 笔待结算
              </span>
            )}
          </div>

          <dl className="cc-mini-kpis">
            <div>
              <dt>区间估算费用</dt>
              <dd>{formatUsd(summary.rangeUsd)}</dd>
            </div>
            <div>
              <dt>活跃成员</dt>
              <dd>{summary.activeUsers} 人</dd>
            </div>
            <div>
              <dt>DeepSeek 调用</dt>
              <dd>{summary.rangeDeepseekCalls.toLocaleString('zh-CN')} 次</dd>
            </div>
            <div>
              <dt>总 Token 消耗</dt>
              <dd>{formatTokens(totalRangeTokens)}</dd>
            </div>
          </dl>

          {totalRangeTokens > 0 && (
            <p className="cc-token-breakdown">
              输入 {formatTokens(summary.rangeInputTokens)} · 输出 {formatTokens(summary.rangeOutputTokens)}
              {summary.rangeCachedTokens > 0 ? ` · 缓存命中 ${formatTokens(summary.rangeCachedTokens)}` : ''}
            </p>
          )}
        </article>
      </div>

      {/* Full Mode: Trend Chart + Model Split Side-by-Side */}
      {mode === 'full' && (
        <div className="cc-analytics-grid">
          <article className="cc-card cc-chart-card">
            <div className="cc-card-head">
              <div className="cc-card-title-row">
                <Zap size={17} aria-hidden="true" />
                <h2>消耗与调用趋势（{periodLabel}）</h2>
              </div>
              <span className="cc-meta-inline">
                北京时间 · 按{data.bucket === 'hour' ? '小时' : '日'}聚合
              </span>
            </div>
            <AiSpendTrendChart data={trend} bucket={data.bucket} />
          </article>

          <article className="cc-card cc-models-card">
            <div className="cc-card-head">
              <div className="cc-card-title-row">
                <Coins size={17} aria-hidden="true" />
                <h2>模型费用分布</h2>
              </div>
              <span className="cc-meta-inline">{models.length} 个活跃模型</span>
            </div>
            {models.length ? (
              <ul className="cc-model-bars">
                {models.map(item => {
                  const share = totalModelUsd > 0 ? (item.estimatedUsd / totalModelUsd) * 100 : 0;
                  return (
                    <li key={`${item.provider}:${item.model}`}>
                      <div className="cc-model-bar-head">
                        <div>
                          <strong>{formatModelLabel(item.model)}</strong>
                          <span className="cc-tag-soft">{item.provider === 'deepseek' ? 'DeepSeek' : 'OpenAI'}</span>
                        </div>
                        <span className="cc-num">
                          <strong>{formatUsd(item.estimatedUsd)}</strong>
                          <span className="cc-muted-val"> ({share.toFixed(1)}%)</span>
                        </span>
                      </div>
                      <div className="cc-bar-track" aria-hidden="true">
                        <div className="cc-bar-fill cc-bar-healthy" style={{ width: `${Math.max(4, share)}%` }} />
                      </div>
                      <div className="cc-model-bar-meta">
                        <span>{item.calls.toLocaleString('zh-CN')} 次调用</span>
                        <span>Token {formatTokens(item.inputTokens + item.outputTokens)}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="cc-empty-hint">所选时段内暂无模型调用记录。</p>
            )}
          </article>
        </div>
      )}

      {/* Per-User Quota & Consumption Table */}
      <article className="cc-card cc-users-card">
        <div className="cc-card-head cc-users-head">
          <div className="cc-card-title-row">
            <span className="cc-icon-badge cc-icon-teal" aria-hidden="true">
              <Users size={17} />
            </span>
            <div>
              <h2>成员额度消耗明细</h2>
              <p className="cc-card-sub">
                {data.usageSource === 'fallback'
                  ? '数据库汇总接口待升级，当前已实时连接 DeepSeek 余额；升级数据库后自动展示按成员拆分的额度排行。'
                  : `统计覆盖 Colliers AI 对话与 PPT Studio 全部模型调用 · 共 ${users.length} 位成员有消耗记录`}
              </p>
            </div>
          </div>

          <div className="cc-users-controls">
            {mode === 'full' && (
              <>
                <label className="cc-search-box">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="按成员姓名或邮箱筛选"
                    placeholder="搜索成员姓名或邮箱"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
                <label className="cc-sort-box">
                  <span className="cc-sr-only">排序方式</span>
                  <select
                    aria-label="成员消耗排序"
                    value={sortBy}
                    onChange={e => setSortBy(e.target.value as SortKey)}
                  >
                    <option value="rangeUsd">按{periodLabel}消耗</option>
                    <option value="monthUsd">按本月累计</option>
                    <option value="todayUsd">按今日消耗</option>
                    <option value="rangeCalls">按调用次数</option>
                    <option value="tokens">按 Token 消耗</option>
                    <option value="lastUsedAt">按最近使用</option>
                  </select>
                </label>
              </>
            )}
            {mode === 'compact' && onOpenFullUsage && (
              <button type="button" className="cc-btn cc-btn-secondary cc-btn-sm" onClick={onOpenFullUsage}>
                查看全部成员与趋势
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {visibleUsers.length > 0 ? (
          <div className="cc-table">
            <table className="cc-user-table">
              <thead>
                <tr>
                  <th>成员</th>
                  <th>{periodLabel}消耗与占比</th>
                  <th>今日 / 本月累计</th>
                  <th>调用与 Token</th>
                  <th>使用场景</th>
                  <th>最近使用</th>
                  <th aria-label="展开详情" />
                </tr>
              </thead>
              <tbody>
                {visibleUsers.map(user => {
                  const shareOfTotal = summary.rangeUsd > 0 ? (user.rangeUsd / summary.rangeUsd) * 100 : 0;
                  const barPct = Math.max(user.rangeUsd > 0 ? 4 : 0, (user.rangeUsd / maxUserSpend) * 100);
                  const totalTok = user.rangeInputTokens + user.rangeOutputTokens;
                  const expanded = expandedUserId === user.userId;
                  return (
                    <React.Fragment key={user.userId}>
                      <tr className={expanded ? 'cc-row-expanded' : undefined}>
                        <td>
                          <div className="cc-user-identity">
                            <span className="cc-avatar" aria-hidden="true">{userInitial(user.displayName)}</span>
                            <div className="cc-user-meta">
                              <div className="cc-user-name-line">
                                <strong>{user.displayName}</strong>
                                <span className="cc-tag-soft">{roleLabel(user.role)}</span>
                                {user.isOffboarded && <span className="cc-tag-muted">已离职</span>}
                              </div>
                              {user.email && <span className="cc-user-email">{user.email}</span>}
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="cc-spend-cell">
                            <div className="cc-spend-cell-top">
                              <strong className="cc-num">{formatUsd(user.rangeUsd)}</strong>
                              <span className="cc-muted-val">{shareOfTotal.toFixed(1)}%</span>
                            </div>
                            <div className="cc-bar-track cc-bar-thin" aria-hidden="true">
                              <div className="cc-bar-fill cc-bar-healthy" style={{ width: `${barPct}%` }} />
                            </div>
                          </div>
                        </td>
                        <td className="cc-num">
                          <div>{formatUsd(user.todayUsd)} <span className="cc-muted-val">今</span></div>
                          <div className="cc-muted-sub">{formatUsd(user.monthUsd)} 本月</div>
                        </td>
                        <td className="cc-num">
                          <div>{user.rangeCalls.toLocaleString('zh-CN')} 次</div>
                          <div className="cc-muted-sub">
                            {totalTok > 0 ? `${formatTokens(totalTok)} Token` : 'DeepSeek ' + user.rangeDeepseekCalls + ' 次'}
                          </div>
                        </td>
                        <td>
                          <div className="cc-scene-tags">
                            {user.qaRuns > 0 && <span className="cc-tag-soft">对话 {user.qaRuns}</span>}
                            {user.pptRuns > 0 && <span className="cc-tag-soft">PPT {user.pptRuns}</span>}
                            {user.qaRuns === 0 && user.pptRuns === 0 && (
                              <span className="cc-muted-val">
                                {user.models[0] ? formatModelLabel(user.models[0].model) : '—'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="cc-num cc-muted-val">{shortTime(user.lastUsedAt)}</td>
                        <td className="cc-action-cell">
                          <button
                            type="button"
                            className="cc-btn cc-btn-ghost cc-btn-icon"
                            aria-expanded={expanded}
                            aria-label={`${expanded ? '收起' : '展开'} ${user.displayName} 的模型消耗明细`}
                            onClick={() => setExpandedUserId(expanded ? null : user.userId)}
                          >
                            {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
                          </button>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="cc-user-detail-row">
                          <td colSpan={7}>
                            <div className="cc-user-detail-panel">
                              <div className="cc-user-detail-models">
                                <strong>{user.displayName} 的模型使用拆解</strong>
                                {user.models.length > 0 ? (
                                  <div className="cc-chip-list">
                                    {user.models.map(model => (
                                      <div key={`${model.provider}:${model.model}`} className="cc-model-chip">
                                        <span>{formatModelLabel(model.model)}</span>
                                        <strong>{formatUsd(model.usd)}</strong>
                                        <span className="cc-muted-val">
                                          {model.calls} 次
                                          {model.inputTokens + model.outputTokens > 0
                                            ? ` · ${formatTokens(model.inputTokens + model.outputTokens)} Token`
                                            : ''}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <p className="cc-muted">该成员在当前筛选时段内无额外调用明细（仅含本月累计记录）。</p>
                                )}
                              </div>
                              {onInspectUserFeedback && (
                                <button
                                  type="button"
                                  className="cc-btn cc-btn-secondary cc-btn-sm"
                                  onClick={() => onInspectUserFeedback(user.userId)}
                                >
                                  查看该成员问答与差评记录
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="cc-empty-hint">
            {normalizedQuery
              ? '没有找到匹配的成员记录。'
              : data.usageSource === 'fallback'
                ? '等待同步最新数据库迁移后，即可按成员展示额度排行。'
                : '当前统计范围内还没有成员产生 AI 模型消耗。'}
          </p>
        )}
      </article>
    </section>
  );
}
