'use client';

import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { draftCoverage } from '@/src/lib/drafts/coverage';
import { DRAFT_MODULES, formDraft } from '@/src/lib/drafts/registry'
import { useDraftTarget } from '@/src/hooks/useDraftTarget';
import { useId, useRef, useState } from 'react';
import { useAdminDirtyGuard } from './AdminEditProtection';
import { formatBeijingTime } from '@/src/lib/time/beijingTime';
import { supabase } from '@/src/services/supabaseClient';
import { getAuditQueueHealth } from '@/src/utils/audit';
import { getLogBadgeStyle } from '@/src/utils/auditTranslator';
import type { AuditHealth } from './useAuditHealth';
import styles from './AuditLogPage.module.css';

const dateTime = (value?: string | null) => value ? formatBeijingTime(value) : '范围内无记录';

function PendingOperations({ health, open }: { health: AuditHealth; open: boolean }) {
  return <details className={styles.raw} open={open || undefined}>
    <summary>超时未确认的关键操作（{health.pending_operations} 条）</summary>
    {health.pending_sample?.length ? <>
      <ul className="grid gap-2">
        {health.pending_sample.map(item => <li key={item.id} className="break-words">
          {getLogBadgeStyle(item.action_type).label} · {dateTime(item.created_at)}
          <details className={styles.raw}><summary>追查编号</summary><pre>{`操作编号 ${item.id}\n对象编号 ${item.target_id || '—'}`}</pre></details>
        </li>)}
      </ul>
      <p>显示最早的 {health.pending_sample.length} 条未确认操作。重试前请核对业务结果。</p>
    </> : <p>当前没有超时未确认的操作。</p>}
  </details>;
}

function RetentionForm({ health, refresh }: { health: AuditHealth; refresh: () => void }) {
  const [original, setOriginal] = useState(health.retention.ordinary_days);
  const [input, setInput] = useState(String(original));
  const days = Number(input);
  const valid = Number.isInteger(days) && days >= 30 && days <= 3650;
  const dirty = days !== original;
  const inFlight = useRef(false);
  const errorId = useId();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  const target = useDraftTarget();
  const draft = useFormDraft({
    form: formDraft('auditRetention'), enabled: editing || dirty || target?.form === 'auditRetention',
    value: { days }, dirty, onRecover: item => {
      if (!Number.isInteger(item.days)) throw Error('请核对保留天数。');
      setInput(String(item.days));
      setEditing(true);
      setNotice('已找回建议天数。请核对后保存，清理设置保持不变。');
    },
  });
  useAdminDirtyGuard(dirty, '保留天数还没保存，确定放弃修改吗？', saving);
  async function save() {
    if (!dirty || !valid || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try {
      const revision = await draft.prepare({ days });
      const result = await supabase.rpc('admin_set_audit_retention', { p_days: days });
      if (result.error) throw result.error;
      setOriginal(days);
      await draft.complete(revision);
      setEditing(false);
      refresh();
      setNotice('保留策略已保存。');
    } catch {
      setNotice('保留策略未保存，请检查权限后重试。');
    } finally { inFlight.current = false; setSaving(false); }
  }
  return <section className="mt-4 border-t border-zinc-200 py-4">
    <h3>保留策略</h3>
    <FormDraftPanel draft={draft} />
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1">普通事件建议保留天数<input type="number" inputMode="numeric" min={30} max={3650} step={1}
        disabled={saving} value={input} onFocus={() => setEditing(true)} onChange={event => { setInput(event.target.value); setNotice(''); }}
        aria-invalid={!valid} aria-describedby={valid ? undefined : errorId} /></label>
      <button type="button" className={styles.control} disabled={saving || !dirty || !valid} onClick={() => void save()}>{saving ? '保存中…' : '保存策略'}</button>
    </div>
    {!valid && <p id={errorId} role="alert" className={styles.error}>请输入 30 至 3650 之间的整数。</p>}
    <p className="mt-2">策略用于归档规划，自动清理{health.retention.automatic_cleanup ? '开启' : '关闭'}。</p>
    {notice && <p className="mt-2" role="status">{notice}</p>}
  </section>;
}

function rate(success?: number, attempts?: number) {
  if (!attempts || success == null) return '—';
  return Number((success * 100 / attempts).toFixed(1)) + '%（' + success + '/' + attempts + '）';
}

export function DraftSafety({ data }: { data?: AuditHealth['drafts'] }) {
  const coverage = draftCoverage();
  const total = coverage.reduce((sum, row) => sum + row.total, 0);
  const connected = coverage.reduce((sum, row) => sum + row.connected, 0);
  const issues = [
    ['超过 1 小时未同步', data?.stale_sync], ['待处理冲突', data?.open_conflicts],
    ['附件失败', data?.failed_files], ['超过 1 小时未完成的附件', data?.pending_files],
    ['提交结果待确认', data?.pending_submissions],
  ] as const;
  const stats = [
    ['上云成功率', rate(data?.save_successes, data?.save_attempts)],
    ['上云平均耗时（服务端）', data?.save_mean_ms == null ? '—' : data.save_mean_ms + ' 毫秒'],
    ['版本恢复成功率', rate(data?.restore_successes, data?.restore_attempts)],
    ['权限拒绝事件', data?.denied_24h ?? '—'], ['保存失败事件', data?.failures_24h ?? '—'],
    ['管理员恢复', data?.admin_restores_24h ?? '—'],
  ];
  return <section className={styles.draftSafety} aria-label="草稿安全监控">
    <h3>草稿安全监控</h3>
    <dl className={styles.draftIssues} aria-label="当前待处理">
      {issues.map(([name, value]) => <div key={name} data-attention={!!value || undefined}>
        <dt>{name}</dt><dd>{value ?? '—'}</dd>
      </div>)}
    </dl>
    <p>仅统计服务端收到的请求。完全离线或仅在本机的草稿不可见，未同步指已知保存失败后仍未补传。收到失败回执的附件不再计入未完成数。</p>
    <h4>近 24 小时</h4>
    <dl className={styles.detailFields}>{stats.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <p>成功率按成功次数和尝试次数计算。无样本或指标暂不可用时显示“—”。</p>
    <details className={styles.raw}>
      <summary>模块草稿接入覆盖率　{rate(connected, total)}</summary>
      <p>按本版本启用的业务表单统计。搜索筛选、认证和确认操作、匿名访客本地暂存与停用入口不计入。</p>
      <dl className={styles.detailFields}>{coverage.map(row => <div key={row.module}>
        <dt>{DRAFT_MODULES[row.module]}</dt><dd>{rate(row.connected, row.total)}</dd>
      </div>)}</dl>
    </details>
  </section>;
}

export function AuditHealthPanel({ health, error, refresh, pendingOnly = false, onShowComplete }: {
  health: AuditHealth | null;
  error: string;
  refresh: () => void;
  pendingOnly?: boolean;
  onShowComplete: () => void;
}) {
  if (error) return <div role="alert" className={styles.error}>{error}
    <button type="button" className={styles.control} onClick={refresh}>重试读取</button>
  </div>;
  if (!health) return <p role="status" className={styles.empty}>正在读取系统健康…</p>;
  if (pendingOnly) return <section className={styles.healthPanel} aria-label="未确认关键操作">
    <PendingOperations health={health} open />
    <button type="button" className={styles.control} onClick={onShowComplete}>查看完整系统健康</button>
  </section>;

  const stats = [
    ['最近写入', dateTime(health.summary.last_write)], ['扫描记录', health.summary.inspected],
    ['失败或部分完成', health.summary.failures], ['权限拒绝', health.summary.denied],
    ['身份待核验', health.summary.unknown_actors], ['未确认关键操作', health.pending_operations],
    ['写入延迟（第 95 百分位）', health.summary.lag_p95_ms == null ? '—' : `${Math.round(health.summary.lag_p95_ms)} 毫秒`],
    ['审计记录估算行数', health.estimated_rows],
    ['审计记录占用（含索引）', (health.storage_bytes / 1048576).toFixed(1) + ' MiB'],
    ['发件箱占用（含索引）', health.outbox_storage_bytes == null ? '—' : (health.outbox_storage_bytes / 1048576).toFixed(1) + ' MiB'],
  ];
  const first = health.storage_history?.[0], last = health.storage_history?.at(-1);
  return <section className={styles.healthPanel} aria-label="系统健康">
    <h3>近 24 小时记录概况</h3>
    <dl className={[styles.detailFields, styles.healthStats].join(' ')}>{stats.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    {health.outbox && <section className={styles.draftSafety} aria-label="审计发件箱">
      <h3>审计发件箱</h3>
      <dl className={[styles.draftIssues, styles.outboxIssues].join(' ')}>
        <div><dt>待写入</dt><dd>{health.outbox.pending} 条</dd></div>
        <div><dt>其中正在重试</dt><dd>{health.outbox.retrying} 条</dd></div>
        <div><dt>最长等待时间</dt><dd>{health.outbox.oldest_pending_age_seconds == null ? '—'
          : health.outbox.oldest_pending_age_seconds.toLocaleString('zh-CN') + ' 秒'}</dd></div>
        <div data-attention={!!health.outbox.dead_letter_count || undefined}>
          <dt>重试耗尽，待人工处理</dt><dd>{health.outbox.dead_letter_count == null ? '—' : health.outbox.dead_letter_count + ' 条'}</dd>
        </div>
      </dl>
      {health.outbox.oldest && <p>最早待写入事件发生于 {dateTime(health.outbox.oldest)}。</p>}
    </section>}
    <DraftSafety data={health.drafts} />
    {first && last && first.day !== last.day && <p className="my-3">{first.day} 至 {last.day}，审计记录存储变化 {((last.bytes - first.bytes) / 1048576).toFixed(2)} MiB。</p>}
    {!!health.repeated_operations && <p role="status">有 {health.repeated_operations} 组关联记录重复，请复核业务结果。</p>}
    <PendingOperations health={health} open={false} />
    <details className={styles.raw}><summary>本浏览器的审计队列</summary><pre>{JSON.stringify(getAuditQueueHealth(), null, 2)}</pre></details>
    <RetentionForm health={health} refresh={refresh} />
  </section>;
}
