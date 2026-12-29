'use client';

import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { useDraftTarget, useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry'
import * as React from 'react';
import { feedbackReasons, type FeedbackReason } from '@/src/features/colliers-ai/feedback';
import { errorTags, reviewLabels, reviewStatuses, type Review, type ReviewStatus,
  type TraceBoard, type TraceJob, type TraceRun } from '@/src/lib/intelligence/aiTraceView';
import { ManagementError, requestTraceReview, type ManagementScope } from '@/src/services/aiManagementClient';
import styles from './AiTraceAndFeedbackPanel.module.css';

const kinds = { qa: '问答', ppt_generate: '生成 PPT', ppt_refine: '精修 PPT' };
const states = { ok: '完成', partial: '部分完成', failed: '失败' };
const reasons: Record<string, string> = {
  timeout: '生成超时', json_parse: '返回内容无法解析', schema_invalid: '内容格式不符',
  fact_guard_rejected: '数字或表述未通过核对', model_unavailable: '模型服务不可用',
  batch_stopped: '批量改稿已停止', layout_overflow: '文字超出版面容量',
  page_failed: '本页未生成', manual: '手动重新生成', request_failed: '请求未完成',
};
const date = (value: string) => new Date(value).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
const duration = (ms: number | null) => ms === null ? '—' : ms < 1000 ? ms + ' 毫秒' : (ms / 1000).toFixed(1) + ' 秒';
const rate = (n: number | null) => n === null ? '—' : n.toLocaleString('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const labels = reviewStatuses.map(status => <option key={status} value={status}>{reviewLabels[status]}</option>);

function TraceRow({ run }: { run: TraceRun }) {
  const tier = run.route_tier === 'fast' ? '快速' : run.route_tier === 'deep' ? '深度' : null;
  return <details className={styles.call}>
    <summary>
      <span className={styles.line}><strong>{kinds[run.request_kind]} · {run.actor_name || '姓名未留存'}</strong>
        <span className={run.status === 'ok' ? styles.good : styles.issue}>{states[run.status]} · {duration(run.latency_ms)}</span></span>
      <span className={styles.line}><span>{run.selected_model ?? '未调用模型'}</span><time>{date(run.created_at)}</time></span>
      {run.slide_count > 0 && <span>{run.slide_count} 页　重试 {run.retry_count} 次　失败 {run.failed_slide_count} 页</span>}
    </summary>
    <div className={styles.events}>
      {run.retry_reasons.map((event, index) => <p key={index}>
        <strong>{event.page_number ? '第 ' + event.page_number + ' 页' : event.page_id}</strong>
        {' · '}{event.event === 'retry' ? '重试' : event.event === 'not_executed' ? '未执行' : '失败'}　{reasons[event.reason] ?? '原因未记录'}</p>)}
      {(run.provider || tier || run.estimated_usd != null) && <p>{[run.provider, tier,
        run.estimated_usd != null && '预估 ' + run.estimated_usd.toFixed(6) + ' 美元'].filter(Boolean).join(' · ')}</p>}
      <p>追踪编号　{run.id}</p>
    </div>
  </details>;
}

function JobRow({ job }: { job: TraceJob }) {
  return <article className={styles.job}>
    <div className={styles.line}>
      <strong>{job.actor_name || '姓名未留存'}</strong>
      <span className={job.status === 'ok' ? styles.good : styles.issue}>{states[job.status]} · {duration(job.latency_ms)}</span>
    </div>
    <div className={styles.line}>
      <span>{job.successful_pages} 页成功 · {job.failed_pages} 页失败{job.remaining_pages > 0 && ` · ${job.remaining_pages} 页待完成`}</span>
      <span>单页重试率 {rate(job.retry_rate)}</span>
    </div>
    <time className={styles.meta}>{date(job.finished_at)}</time>
  </article>;
}

function ReviewEntry({ entry, busy, save }: { entry: Review; busy: boolean; save: (value: object) => Promise<boolean | undefined> }) {
  const [tags, setTags] = React.useState(entry.error_tags);
  const [notes, setNotes] = React.useState(entry.review_notes ?? '');
  const [status, setStatus] = React.useState<ReviewStatus>(entry.review_status);
  const [open, setOpen] = React.useState(false);
  useDraftEntry('aiTrace', target => {
    if (target.draft_id !== formDraft('aiTrace', entry.id).draftId) return false;
    setOpen(true);
    return true;
  });
  const [pending, setPending] = React.useState(false);
  const [issue, setIssue] = React.useState('');
  const value = { status, notes, tags, reviewedAt: entry.reviewed_at };
  const dirty = status !== entry.review_status || notes !== (entry.review_notes ?? '') ||
    JSON.stringify(tags) !== JSON.stringify(entry.error_tags);
  const draft = useFormDraft({
    form: formDraft('aiTrace', entry.id), enabled: open || dirty, value, dirty,
    onRecover: item => {
      if (item.reviewedAt !== entry.reviewed_at || !reviewStatuses.includes(item.status)
        || !Array.isArray(item.tags) || !item.tags.every(tag => errorTags.some(value => value === tag))) throw Error('请核对复盘版本。');
      setTags(item.tags); setStatus(item.status); setNotes(item.notes);
    },
  });
  async function submit() {
    if (busy || pending) return;
    setPending(true);
    setIssue('');
    try {
      const revision = draft.cloud.identity ? await draft.prepare(value) : null;
      const saved = await save({ id: entry.id, review_status: status, error_tags: tags, review_notes: notes, reviewed_at: entry.reviewed_at });
      if (saved) await draft.complete(revision);
    } catch { setIssue('请核对复盘及草稿状态后重试。'); }
    finally { setPending(false); }
  }
  return <article className={styles.entry}>
    <div className={styles.line}><span className={styles.issue}>{feedbackReasons[entry.reason_tag as FeedbackReason] ?? '其他'}</span>
      <strong>{reviewLabels[entry.review_status]}</strong></div>
    <h3>{entry.question || '原问题未留存'}</h3>
    <p className={styles.meta}>{[entry.actor_name, date(entry.created_at), entry.selected_model,
      entry.latency_ms !== null && duration(entry.latency_ms)].filter(Boolean).join(' · ')}</p>
    <p className={styles.answer}>回答摘要　{entry.answer_summary || '—'}</p>
    {entry.note && <p>用户反馈　{entry.note}</p>}
    {entry.reviewed_at && <p className={styles.meta}>{entry.reviewed_by_name || '管理员'} · {date(entry.reviewed_at)} 复盘</p>}
    <details open={open} className={styles.edit} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{entry.reviewed_at ? '修改复盘' : '填写复盘'}</summary>
      <FormDraftPanel draft={draft} />
      {issue && <p role="alert">{issue}</p>}
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <fieldset disabled={busy || pending}><legend>错因标签</legend>
          <div className={styles.tags}>{errorTags.map(tag => <button type="button" key={tag} aria-pressed={tags.includes(tag)}
            onClick={() => setTags(tags.includes(tag) ? tags.filter(value => value !== tag) : [...tags, tag])}>{tag}</button>)}</div>
          <label>复盘备注<textarea rows={3} maxLength={2000} value={notes} onChange={event => setNotes(event.target.value)} /></label>
          <div className={styles.line}>
            <select aria-label="复盘状态" value={status} onChange={event => setStatus(event.target.value as ReviewStatus)}>{labels}</select>
            <button className={styles.save} type="submit">保存复盘</button>
          </div>
        </fieldset>
      </form>
    </details>
    {entry.error_tags.length > 0 && <p>错因　{entry.error_tags.join('、')}</p>}
    {entry.review_notes && <p>复盘备注　{entry.review_notes}</p>}
  </article>;
}

function Pager({ page, size, total, move }: { page: number; size: number; total: number; move: (n: number) => void }) {
  if (!page && total <= size) return null;
  return <div className={styles.line}>
    <button disabled={!page} onClick={() => move(page - 1)}>上一页</button>
    <span>第 {page+1} 页</span>
    <button disabled={(page+1)*size >= total} onClick={() => move(page + 1)}>下一页</button>
  </div>;
}

export function AiTraceAndFeedbackPanel({ scope, revision, actor }: { scope: ManagementScope; revision?: number; actor?: string }) {
  const [board, setBoard] = React.useState<TraceBoard>();
  const target = useDraftTarget();
  const [followDraft, setFollowDraft] = React.useState(true);
  const feedbackId = followDraft && target?.form === 'aiTrace' && /^[a-f\d-]{36}$/i.test(target.parts[0])
    ? target.parts[0] : undefined;
  const [filters, setFilters] = React.useState({ days: '7', status: '', tag: '', run_page: 0, job_page: 0, feedback_page: 0 });
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');
  const active = React.useRef<AbortController | null>(null);
  const load = React.useCallback(async (update?: object) => {
    active.current?.abort();
    const controller = active.current = new AbortController();
    const { signal } = controller;
    setBusy(true);
    setMessage('');
    setError('');
    let saved = false;
    try {
      if (update) {
        await requestTraceReview(scope, signal, '', update);
        saved = true;
        setMessage('复盘已保存。');
      }
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries({ ...filters, actor, feedback_id: feedbackId })) if (value) query.set(key, String(value));
      const result = await requestTraceReview(scope, signal, '?' + query, undefined);
      if (!signal.aborted) {
        setBoard(result);
        if (filters.feedback_page && !result.feedback.length || filters.job_page && !result.jobs.length) {
          setFilters(old => ({ ...old, ...(!result.feedback.length && { feedback_page: 0 }),
            ...(!result.jobs.length && { job_page: 0 }) }));
        }
      }
    } catch (cause) {
      if (signal.aborted) return saved;
      const denied = cause instanceof ManagementError && cause.reason === 'denied';
      if (!update || saved || denied) setBoard(undefined);
      setError(denied ? '请使用管理员本人账号。' : saved ? '复盘已保存，清单刷新失败。'
        : cause instanceof ManagementError && cause.reason === 'conflict' ? '反馈已变更或撤回，请核对后再复盘。'
          : update ? '未能确认保存结果，请刷新核对。' : '读取失败，请稍后刷新。');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
    return saved;
  }, [scope, filters, actor, feedbackId]);
  React.useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'hidden') {
        active.current?.abort();
        setBoard(undefined);
      } else void load();
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => { active.current?.abort(); document.removeEventListener('visibilitychange', refresh); };
  }, [load, revision]);

  const summary = board?.summary;
  return <div className={styles.board} aria-busy={busy}>
    <div className={styles.line}>
      <h2>AI 全链路追踪</h2>
      <div className={styles.tools}>
        <select aria-label="追踪时段" disabled={busy} value={filters.days}
          onChange={event => setFilters({ ...filters, days: event.target.value, run_page: 0, job_page: 0 })}>
          <option value="7">近 7 天</option><option value="30">近 30 天</option>
        </select>
        <button disabled={busy} onClick={() => void load()}>刷新看板</button>
      </div>
    </div>
    {error ? <p role="alert">{error}</p> : (busy || message) && <p role="status">{busy ? '正在更新…' : message}</p>}
    {summary && board && <>
      <div className={styles.overview}>
        <dl>{[['总调用', summary.total + ' 次'], ['问答平均耗时', duration(summary.qa_ms)], ['PPT 单次平均耗时', duration(summary.ppt_ms)],
          ['失败率', rate(summary.failure_rate)], ['单页重试率', rate(summary.retry_rate)]].map(([key, value]) =>
          <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        <div className={styles.line}>
          <span>{summary.models.map(item => (item.selected_model || '未调用模型') + ' ' + item.calls + ' 次').join('　')}</span>
          <span>Langfuse 密钥{board.langfuse_configured ? '已配置' : '未配置'}</span>
        </div>
      </div>
      <div className={styles.columns}>
        <div>
          <section aria-label="整稿任务" className={styles.jobs}>
            <h2>整稿任务 · {board.job_total} 项</h2>
            {board.jobs.map(job => <JobRow key={job.actor_id + job.job_id} job={job} />)}
            {!board.jobs.length && <p>所选时段没有整稿任务。</p>}
            <Pager page={filters.job_page} total={board.job_total} size={6} move={job_page => setFilters({ ...filters, job_page })} />
          </section>
          <h2>逐次调用</h2>
          {board.runs.map(run => <TraceRow key={run.id} run={run} />)}
          {!board.runs.length && <p>所选时段没有调用记录。</p>}
          <Pager page={filters.run_page} total={summary.total} size={6} move={run_page => setFilters({ ...filters, run_page })} />
        </div>
        <div>
          <h2>AI 回答差评复盘清单 · {board.feedback_total} 条</h2>
          <div className={styles.tools}>
            <select aria-label="按状态筛选" disabled={busy} value={filters.status}
              onChange={event => { setFollowDraft(false); setFilters({ ...filters, status: event.target.value, feedback_page: 0 }); }}>
              <option value="">全部状态</option>{labels}</select>
            <select aria-label="按错因筛选" disabled={busy} value={filters.tag}
              onChange={event => { setFollowDraft(false); setFilters({ ...filters, tag: event.target.value, feedback_page: 0 }); }}>
              <option value="">全部错因</option>{errorTags.map(tag => <option key={tag}>{tag}</option>)}</select>
          </div>
          {board.feedback.map(entry => <ReviewEntry key={entry.id + entry.reviewed_at} entry={entry} busy={busy} save={load} />)}
          {!board.feedback.length && <p>没有符合条件的差评。</p>}
          <Pager page={board.feedback_page ?? filters.feedback_page} total={board.feedback_total} size={5}
            move={feedback_page => { setFollowDraft(false); setFilters({ ...filters, feedback_page }); }} />
        </div>
      </div>
    </>}
  </div>;
}
