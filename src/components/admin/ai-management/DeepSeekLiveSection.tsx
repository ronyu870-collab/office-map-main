'use client';

import * as React from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { DeepSeekUsageResponse, UserQuotaUsage } from '@/src/lib/intelligence/control/deepseekUsageView';
import { AiSpendTrendChart } from './AiUsageTrendChart';
import {
  formatApproxCny,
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
  missing_key: '未配置 DeepSeek API Key，配置后自动同步余额',
  invalid_config: 'DeepSeek 接口地址配置异常',
  unauthorized: 'DeepSeek 密钥校验未通过',
  rate_limited: '查询频控中，请稍后刷新',
  timeout: '连接 DeepSeek 超时，请重试',
  provider_unavailable: '暂无法连接 DeepSeek 接口',
  invalid_response: '余额接口返回格式异常',
};

function budgetTone(percent: number, warningThresholds: number[]) {
  const warn = warningThresholds.length ? Math.min(...warningThresholds) : 85;
  if (percent >= 95) return 'danger';
  if (percent >= warn) return 'warning';
  return 'accent';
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

function estimateDaysLeft(data: DeepSeekUsageResponse): number | null {
  const { balance, summary } = data;
  if (balance.status !== 'connected' || !balance.balances.length) return null;
  const dailyUsd = summary.last7dUsd > 0 ? summary.last7dUsd / 7 : summary.last30dUsd > 0 ? summary.last30dUsd / 30 : 0;
  if (dailyUsd <= 0) return null;
  const usdWallet = balance.balances.find(item => item.currency === 'USD');
  if (usdWallet && usdWallet.totalBalance > 0) return Math.floor(usdWallet.totalBalance / dailyUsd);
  const cnyWallet = balance.balances.find(item => item.currency === 'CNY');
  if (cnyWallet && cnyWallet.totalBalance > 0) return Math.floor(cnyWallet.totalBalance / (dailyUsd * 7.2));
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
        <div className="cc-panel cc-summary-strip cc-skeleton-strip" />
      </section>
    );
  }

  if (!data) {
    return (
      <section className="cc-panel cc-panel-pad" aria-label="DeepSeek 实时余额与成员额度">
        <div className="cc-panel-head">
          <h2>DeepSeek 实时余额与成员额度</h2>
          <button type="button" className="cc-btn cc-btn-secondary cc-btn-sm" disabled={busy} onClick={onRefresh}>
            <RefreshCw size={14} aria-hidden="true" />
            重试连接
          </button>
        </div>
        <p className="cc-muted">暂时未能读取 DeepSeek 实时余额与成员额度数据，请刷新重试。</p>
      </section>
    );
  }

  const { balance, summary, budget, users, models, trend } = data;
  const primaryWallet = balance.balances.find(b => b.currency === 'CNY') ?? balance.balances[0] ?? null;
  const secondaryWallets = balance.balances.filter(b => b !== primaryWallet);
  const runwayDays = estimateDaysLeft(data);

  const dailyCap = budget.dailyUsd;
  const monthlyCap = budget.monthlyUsd;
  const dailyUsed = budget.todayGlobalUsd || summary.todayUsd;
  const monthlyUsed = budget.monthGlobalUsd || summary.monthUsd;
  const monthlyPct = monthlyCap && monthlyCap > 0 ? Math.min(100, (monthlyUsed / monthlyCap) * 100) : 0;
  const totalRangeTokens = summary.rangeInputTokens + summary.rangeOutputTokens;
  const approxRangeCny = formatApproxCny(summary.rangeUsd);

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
  const topUsers = filteredUsers.slice(0, 5);
  const maxUserSpend = Math.max(0.000001, ...users.map(u => u.rangeUsd));
  const totalModelUsd = models.reduce((acc, m) => acc + m.estimatedUsd, 0);

  const balanceStateText = balance.status === 'connected'
    ? (balance.isAvailable ? '已实时直连 · 账户可用' : '已连接 · 余额不足')
    : balance.status === 'not_configured'
      ? '未配置密钥'
      : balance.status === 'unauthorized'
        ? '密钥无效'
        : '暂不可达';
  const balanceDotTone = balance.status === 'connected'
    ? (balance.isAvailable ? 'ok' : 'danger')
    : balance.status === 'not_configured'
      ? 'muted'
      : 'warn';

  return (
    <section className="cc-live-shell" aria-label="DeepSeek 实时余额与成员额度">
      {/* Unified 4-column executive ledger strip (single crisp surface, hairline dividers) */}
      <div className="cc-panel cc-summary-strip">
        <div className="cc-summary-cell cc-summary-primary">
          <div className="cc-cell-head">
            <span className="cc-cell-label">DeepSeek 账户实时余额</span>
            <button
              type="button"
              className="cc-link-btn"
              disabled={busy}
              onClick={onRefresh}
              aria-label="刷新 DeepSeek 实时余额"
            >
              <RefreshCw size={13} className={busy ? 'cc-spin' : undefined} aria-hidden="true" />
              刷新
            </button>
          </div>
          {balance.status === 'connected' && primaryWallet ? (
            <>
              <div className="cc-hero-figure cc-num">
                <strong>{formatCurrency(primaryWallet.totalBalance, primaryWallet.currency)}</strong>
                {secondaryWallets.map(w => (
                  <span key={w.currency} className="cc-hero-alt">{formatCurrency(w.totalBalance, w.currency)}</span>
                ))}
              </div>
              <div className="cc-cell-meta-line">
                <span className="cc-status-inline">
                  <span className={`cc-dot cc-dot-${balanceDotTone}`} aria-hidden="true" />
                  {balanceStateText}
                </span>
                {balance.latencyMs !== null && <span>{balance.latencyMs}ms</span>}
                <span>{shortTime(balance.fetchedAt)}</span>
              </div>
              <div className="cc-cell-sub-row">
                <span>充值 {formatCurrency(primaryWallet.toppedUpBalance, primaryWallet.currency)}</span>
                <span>赠送 {formatCurrency(primaryWallet.grantedBalance, primaryWallet.currency)}</span>
                {runwayDays !== null && <span>预计可用约 {runwayDays} 天</span>}
              </div>
            </>
          ) : (
            <>
              <div className="cc-status-inline cc-status-block">
                <span className={`cc-dot cc-dot-${balanceDotTone}`} aria-hidden="true" />
                <strong>{balanceStateText}</strong>
              </div>
              <p className="cc-cell-sub">{BALANCE_ERROR_COPY[balance.errorCode ?? 'provider_unavailable']}</p>
            </>
          )}
        </div>

        <div className="cc-summary-cell">
          <div className="cc-cell-head">
            <span className="cc-cell-label">本月预算进度</span>
            <span className="cc-quiet-label">{BUDGET_MODE_LABELS[budget.kind]}</span>
          </div>
          <div className="cc-stat-figure cc-num">
            <strong>{formatUsd(monthlyUsed)}</strong>
            {monthlyCap ? <span className="cc-stat-unit">/ {formatUsd(monthlyCap)}</span> : null}
          </div>
          <div className="cc-bar-track" aria-hidden="true">
            <div
              className={`cc-bar-fill cc-bar-${budgetTone(monthlyPct, budget.warningPercent)}`}
              style={{ width: `${monthlyCap ? Math.max(monthlyUsed > 0 ? 2 : 0, monthlyPct) : 0}%` }}
            />
          </div>
          <div className="cc-cell-sub">
            今日 {formatUsd(dailyUsed)}{dailyCap ? ` / ${formatUsd(dailyCap)}` : ''} · {summary.todayCalls} 次调用
          </div>
        </div>

        <div className="cc-summary-cell">
          <div className="cc-cell-head">
            <span className="cc-cell-label">{periodLabel}估算消耗</span>
            {approxRangeCny && <span className="cc-quiet-label">{approxRangeCny}</span>}
          </div>
          <div className="cc-stat-figure cc-num">
            <strong>{formatUsd(summary.rangeUsd)}</strong>
          </div>
          <div className="cc-cell-sub">
            DeepSeek {summary.rangeDeepseekCalls.toLocaleString('zh-CN')} 次 · {formatTokens(totalRangeTokens)} Token
          </div>
          {summary.rangeCachedTokens > 0 && (
            <div className="cc-cell-sub">缓存命中 {formatTokens(summary.rangeCachedTokens)}</div>
          )}
        </div>

        <div className="cc-summary-cell">
          <div className="cc-cell-head">
            <span className="cc-cell-label">{periodLabel}活跃成员</span>
            {summary.unsettledAttempts > 0 && (
              <span className="cc-warn-text">{summary.unsettledAttempts} 笔待结算</span>
            )}
          </div>
          <div className="cc-stat-figure cc-num">
            <strong>{summary.activeUsers}</strong>
            <span className="cc-stat-unit">人</span>
          </div>
          <div className="cc-cell-sub">总调用 {summary.rangeCalls.toLocaleString('zh-CN')} 次</div>
          <div className="cc-cell-sub">本月累计 {summary.monthCalls.toLocaleString('zh-CN')} 次</div>
        </div>
      </div>

      {/* Compact Overview Stage: Spend Trend (Left) + Clean Ranked Top 5 Members (Right) */}
      {mode === 'compact' && (
        <div className="cc-stage-grid">
          <article className="cc-panel cc-panel-pad">
            <div className="cc-panel-head">
              <h2>消耗与调用趋势</h2>
              <span className="cc-quiet-label">
                {periodLabel} · 按{data.bucket === 'hour' ? '小时' : '日'}
              </span>
            </div>
            <AiSpendTrendChart data={trend} bucket={data.bucket} height={248} />
          </article>

          <article className="cc-panel cc-panel-pad">
            <div className="cc-panel-head">
              <h2>成员额度排行</h2>
              {onOpenFullUsage && (
                <button type="button" className="cc-link-btn" onClick={onOpenFullUsage}>
                  查看全部成员与趋势
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>

            {topUsers.length > 0 ? (
              <ol className="cc-rank-list">
                {topUsers.map((user, index) => {
                  const share = summary.rangeUsd > 0 ? (user.rangeUsd / summary.rangeUsd) * 100 : 0;
                  const barPct = Math.max(user.rangeUsd > 0 ? 4 : 0, (user.rangeUsd / maxUserSpend) * 100);
                  return (
                    <li key={user.userId} className="cc-rank-item">
                      <span className="cc-rank-no cc-num">{index + 1}</span>
                      <div className="cc-rank-body">
                        <div className="cc-rank-top">
                          <span className="cc-rank-name">
                            <strong>{user.displayName}</strong>
                            <span className="cc-quiet-label">{roleLabel(user.role)}</span>
                          </span>
                          <span className="cc-rank-val cc-num">
                            <strong>{formatUsd(user.rangeUsd)}</strong>
                            <span className="cc-quiet-label">{share.toFixed(0)}%</span>
                          </span>
                        </div>
                        <div className="cc-bar-track cc-bar-thin" aria-hidden="true">
                          <div className="cc-bar-fill cc-bar-accent" style={{ width: `${barPct}%` }} />
                        </div>
                        <div className="cc-rank-sub">
                          <span>今日 {formatUsd(user.todayUsd)} · 本月 {formatUsd(user.monthUsd)}</span>
                          <span>{user.rangeCalls} 次 · {formatTokens(user.rangeInputTokens + user.rangeOutputTokens)} Token</span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="cc-empty-hint">
                {data.usageSource === 'fallback'
                  ? '升级数据库汇总函数后自动展示按成员拆分的额度排行。'
                  : '当前时段内暂无成员模型消耗。'}
              </p>
            )}
          </article>
        </div>
      )}

      {/* Full Usage Workbench: Member Quota Table + Trend & Model Split */}
      {mode === 'full' && (
        <>
          <article className="cc-panel cc-panel-pad">
            <div className="cc-panel-head cc-users-head">
              <div>
                <h2>成员额度消耗明细</h2>
                <p className="cc-panel-sub">
                  {data.usageSource === 'fallback'
                    ? '数据库汇总函数待升级，当前已实时连接 DeepSeek 余额。'
                    : `覆盖 Colliers AI 对话与 PPT Studio 全部调用 · 共 ${users.length} 位成员`}
                </p>
              </div>
              <div className="cc-users-controls">
                <label className="cc-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="按成员姓名或邮箱筛选"
                    placeholder="搜索成员姓名或邮箱"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
                <label className="cc-sort-box">
                  <span className="cc-sr-only">成员消耗排序</span>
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
              </div>
            </div>

            {filteredUsers.length > 0 ? (
              <div className="cc-table">
                <table className="cc-user-table">
                  <thead>
                    <tr>
                      <th>成员</th>
                      <th>{periodLabel}消耗</th>
                      <th>今日 / 本月</th>
                      <th>调用与 Token</th>
                      <th>最近使用</th>
                      <th aria-label="展开明细" />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map(user => {
                      const shareOfTotal = summary.rangeUsd > 0 ? (user.rangeUsd / summary.rangeUsd) * 100 : 0;
                      const barPct = Math.max(user.rangeUsd > 0 ? 4 : 0, (user.rangeUsd / maxUserSpend) * 100);
                      const totalTok = user.rangeInputTokens + user.rangeOutputTokens;
                      const cnyHint = formatApproxCny(user.rangeUsd);
                      const expanded = expandedUserId === user.userId;
                      const scenes = [
                        user.qaRuns > 0 ? `对话 ${user.qaRuns}` : null,
                        user.pptRuns > 0 ? `PPT ${user.pptRuns}` : null,
                      ].filter(Boolean).join(' · ');

                      return (
                        <React.Fragment key={user.userId}>
                          <tr className={expanded ? 'cc-row-expanded' : undefined}>
                            <td>
                              <div className="cc-user-meta">
                                <div className="cc-user-name-line">
                                  <strong>{user.displayName}</strong>
                                  <span className="cc-quiet-label">{roleLabel(user.role)}</span>
                                  {user.isOffboarded && <span className="cc-warn-text">已离职</span>}
                                </div>
                                {user.email && <span className="cc-user-email">{user.email}</span>}
                              </div>
                            </td>
                            <td>
                              <div className="cc-spend-cell">
                                <div className="cc-spend-cell-top">
                                  <strong className="cc-num">{formatUsd(user.rangeUsd)}</strong>
                                  <span className="cc-quiet-label">
                                    {cnyHint ? `${cnyHint} · ` : ''}{shareOfTotal.toFixed(1)}%
                                  </span>
                                </div>
                                <div className="cc-bar-track cc-bar-thin" aria-hidden="true">
                                  <div className="cc-bar-fill cc-bar-accent" style={{ width: `${barPct}%` }} />
                                </div>
                              </div>
                            </td>
                            <td className="cc-num">
                              <div>今日 {formatUsd(user.todayUsd)}</div>
                              <div className="cc-muted-sub">本月 {formatUsd(user.monthUsd)}</div>
                            </td>
                            <td className="cc-num">
                              <div>{user.rangeCalls.toLocaleString('zh-CN')} 次 · {formatTokens(totalTok)} Token</div>
                              {scenes && <div className="cc-muted-sub">{scenes}</div>}
                            </td>
                            <td className="cc-num cc-muted-val">{shortTime(user.lastUsedAt)}</td>
                            <td className="cc-action-cell">
                              <button
                                type="button"
                                className="cc-link-btn"
                                aria-expanded={expanded}
                                aria-label={`${expanded ? '收起' : '展开'} ${user.displayName} 的模型消耗明细`}
                                onClick={() => setExpandedUserId(expanded ? null : user.userId)}
                              >
                                {expanded ? '收起' : '明细'}
                                {expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                              </button>
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="cc-user-detail-row">
                              <td colSpan={6}>
                                <div className="cc-user-detail-panel">
                                  <div className="cc-user-detail-models">
                                    <strong>{user.displayName} 的模型使用拆解</strong>
                                    {user.models.length > 0 ? (
                                      <div className="cc-model-inline-list">
                                        {user.models.map(model => (
                                          <span key={`${model.provider}:${model.model}`} className="cc-model-inline-item">
                                            <strong>{formatModelLabel(model.model)}</strong>
                                            <span className="cc-num">{formatUsd(model.usd)}</span>
                                            <span className="cc-quiet-label">
                                              {model.calls} 次
                                              {model.inputTokens + model.outputTokens > 0
                                                ? ` · ${formatTokens(model.inputTokens + model.outputTokens)} Token`
                                                : ''}
                                            </span>
                                          </span>
                                        ))}
                                      </div>
                                    ) : (
                                      <p className="cc-muted">该成员当前筛选时段内无额外调用明细。</p>
                                    )}
                                  </div>
                                  {onInspectUserFeedback && (
                                    <button
                                      type="button"
                                      className="cc-link-btn"
                                      onClick={() => onInspectUserFeedback(user.userId)}
                                    >
                                      查看该成员问答与差评记录
                                      <ArrowRight size={14} aria-hidden="true" />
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

          <div className="cc-stage-grid">
            <article className="cc-panel cc-panel-pad">
              <div className="cc-panel-head">
                <h2>消耗与调用趋势</h2>
                <span className="cc-quiet-label">
                  {periodLabel} · 北京时间 · 按{data.bucket === 'hour' ? '小时' : '日'}
                </span>
              </div>
              <AiSpendTrendChart data={trend} bucket={data.bucket} height={240} />
            </article>

            <article className="cc-panel cc-panel-pad">
              <div className="cc-panel-head">
                <h2>模型费用拆解</h2>
                <span className="cc-quiet-label">{models.length} 个模型</span>
              </div>
              {models.length ? (
                <ul className="cc-model-bars">
                  {models.map(item => {
                    const share = totalModelUsd > 0 ? (item.estimatedUsd / totalModelUsd) * 100 : 0;
                    return (
                      <li key={`${item.provider}:${item.model}`}>
                        <div className="cc-model-bar-head">
                          <strong>{formatModelLabel(item.model)}</strong>
                          <span className="cc-num">
                            <strong>{formatUsd(item.estimatedUsd)}</strong>
                            <span className="cc-quiet-label"> · {share.toFixed(1)}%</span>
                          </span>
                        </div>
                        <div className="cc-bar-track cc-bar-thin" aria-hidden="true">
                          <div className="cc-bar-fill cc-bar-accent" style={{ width: `${Math.max(4, share)}%` }} />
                        </div>
                        <div className="cc-model-bar-meta">
                          <span>{item.calls.toLocaleString('zh-CN')} 次调用</span>
                          <span>{formatTokens(item.inputTokens + item.outputTokens)} Token</span>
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
        </>
      )}
    </section>
  );
}
