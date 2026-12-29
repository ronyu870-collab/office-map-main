'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { ArrowDown, ArrowUpRight, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useAppSession } from '@/src/components/SessionProvider';
import { Dialog } from '@/src/components/ui/Dialog';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { pitchSharePath } from '@/src/lib/pitch-shared/workspace/shareLink';
import { isUuid } from '@/src/utils/authSession';
import {
  bookingReceipt, followUpStatus, revokeReceipt, shareManagementSnapshot,
  type ManagedBooking, type ManagedShare, type ShareManagementMutation, type ShareManagementSnapshot,
} from '@/src/lib/pitch-v2/share-management';
import { pitchRequest, PitchRequestError, usePitchRequestLifetime } from './client';
import styles from './ShareAndBookingManager.module.css';

const linkLabels = { active: '生效中', expired: '已过期', revoked: '已撤销' };
const followUpLabels = { pending: '待联系', contacted: '已联系', scheduled: '已约看', closed: '已闭环' };
const slotLabels: Record<string, string> = {
  'weekday-morning': '工作日上午', 'weekday-afternoon': '工作日下午', flexible: '时间灵活',
};
const day = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const number = new Intl.NumberFormat('zh-CN');

type Feedback = { id: string; text: string; error?: boolean };

function message(error: unknown) {
  return error instanceof PitchRequestError ? error.message : '暂时无法同步分享与预约，请重试。';
}

function ShareRow({ share, disabled, onRevoke }: { share: ManagedShare; disabled: boolean; onRevoke: () => void }) {
  const href = share.status === 'active' && share.edition === 'client' ? pitchSharePath(share.id) : undefined;
  return <li className={styles.share}>
    <div className={styles.shareTitle}>
      <h3>{href ? <a href={href} target="_blank" rel="noreferrer">{share.title}<ArrowUpRight size={15} aria-hidden="true" /></a> : share.title}</h3>
      <p>{[share.edition === 'client' ? '对客版' : '内部版', share.creatorName, share.createdAt && day.format(new Date(share.createdAt))].filter(Boolean).join(' · ')}</p>
    </div>
    <span className={styles.status} data-status={share.status}>{linkLabels[share.status]}</span>
    <dl className={styles.shareFacts}>
      <div><dt>到期时间</dt><dd><time dateTime={share.expiresAt}>{clock.format(new Date(share.expiresAt))}</time></dd></div>
      <div><dt>浏览</dt><dd>{number.format(share.viewCount)}</dd></div>
      <div><dt>预约</dt><dd>{number.format(share.bookingCount)}</dd></div>
    </dl>
    {share.status === 'active' && <button className={styles.revoke} type="button" disabled={disabled}
      aria-label={`撤销链接 · ${share.title}`} onClick={onRevoke}>撤销链接</button>}
  </li>;
}

function BookingRow({ booking, advisors, canAssign, selected, pending, feedback, save }: {
  booking: ManagedBooking;
  advisors: ShareManagementSnapshot['advisors'];
  canAssign: boolean;
  selected: boolean;
  pending: boolean;
  feedback?: Feedback;
  save: (input: ShareManagementMutation, successText: string) => Promise<boolean>;
}) {
  const summary = useRef<HTMLElement>(null);
  const noteEditor = useRef<HTMLDetailsElement>(null);
  const [note, setNote] = useState(booking.followUpNote ?? '');
  const [editing, setEditing] = useState(false);
  useDraftEntry('pitchFollowUp', target => {
    if (!selected || !noteEditor.current || target.parts[0] !== booking.id) return false;
    noteEditor.current.open = true;
    setEditing(true);
    return true;
  });
  const [noteError, setNoteError] = useState('');
  const draft = useFormDraft({
    form: formDraft('pitchFollowUp', booking.id), enabled: editing, value: { note },
    dirty: note !== (booking.followUpNote ?? ''), paused: pending, onRecover: data => setNote(data.note),
  });
  const titleId = useId();
  const name = booking.name ?? '客户预约';
  const update = (patch: Partial<Pick<Extract<ShareManagementMutation, { action: 'update_booking' }>,
    'followUpStatus' | 'assignedTo' | 'followUpNote'>>, successText: string) =>
    save({ action: 'update_booking', requestId: booking.id, followUpStatus: booking.followUpStatus, ...patch }, successText);

  return <li id={'tour-request-' + booking.id} className={styles.booking} aria-labelledby={titleId}
    tabIndex={-1} data-selected={selected || undefined}>
    <div className={styles.bookingMain}>
      <div className={styles.customer}>
        <h3 id={titleId}>{name}</h3>
        {booking.company && <p>{booking.company}</p>}
        {booking.contact && <p className={styles.contact}>{booking.contact}</p>}
      </div>
      <dl className={styles.intent}>
        {booking.buildings.length > 0 && <div><dt>意向楼宇</dt><dd>{booking.buildings.join('、')}</dd></div>}
        {booking.slot && <div><dt>意向时段</dt><dd>{slotLabels[booking.slot] ?? booking.slot}</dd></div>}
        <div><dt>提交时间</dt><dd><time dateTime={booking.createdAt}>{clock.format(new Date(booking.createdAt))}</time></dd></div>
        {booking.shareTitle && <div><dt>来自分享</dt><dd>{booking.shareTitle}</dd></div>}
      </dl>
      <div className={styles.bookingControls}>
        <label className={styles.field}>
          <span>跟进状态</span>
          <select aria-label={`跟进状态 · ${name}`} value={booking.followUpStatus} disabled={pending} onChange={event => {
            const status = followUpStatus.parse(event.currentTarget.value);
            void update({ followUpStatus: status }, '跟进状态已更新');
          }}>
            {followUpStatus.options.map(status => <option value={status} key={status}>{followUpLabels[status]}</option>)}
          </select>
        </label>
        {canAssign ? <label className={styles.field}>
          <span>负责顾问</span>
          <select aria-label={`负责顾问 · ${name}`} value={booking.assignedTo ?? ''} disabled={pending}
            onChange={event => void update({ assignedTo: event.currentTarget.value }, '负责顾问已更新')}>
            <option value="" disabled>{booking.assignedTo ? '选择顾问' : '未分派'}</option>
            {booking.assignedTo && !advisors.some(advisor => advisor.id === booking.assignedTo) &&
              <option value={booking.assignedTo} disabled>{booking.assigneeName ?? '原负责顾问'}</option>}
            {advisors.map(advisor => <option key={advisor.id} value={advisor.id}>{advisor.name}</option>)}
          </select>
        </label> : <dl className={styles.assignee}><div><dt>负责顾问</dt><dd>{booking.assigneeName ?? '未分派'}</dd></div></dl>}
      </div>
    </div>
    <details className={styles.note} ref={noteEditor} onToggle={e => { if (e.currentTarget.open) setEditing(true); }}>
      <summary ref={summary}><ChevronDown size={16} aria-hidden="true" />跟进备注</summary>
      <FormDraftPanel draft={draft} />
      {noteError && <p role="alert">{noteError}</p>}
      <form onSubmit={async event => {
        event.preventDefault();
        if (draft.offered || draft.busy || pending) return;
        setNoteError('');
        try {
          const revision = await draft.prepare({ note });
          if (await update({ followUpNote: note }, '跟进备注已保存')) {
            await draft.complete(revision);
            if (noteEditor.current) noteEditor.current.open = false;
            summary.current?.focus();
          }
        } catch { setNoteError('未能确认跟进备注，请核对草稿后重试。'); }
      }}>
        <textarea aria-label={`跟进备注 · ${name}`} rows={3} maxLength={2000} value={note}
          disabled={pending} onChange={event => { setEditing(true); setNote(event.currentTarget.value); }} />
        <button className={styles.confirm} disabled={pending || draft.offered || draft.busy || note.trim() === (booking.followUpNote ?? '')} type="submit">保存备注</button>
      </form>
    </details>
    {booking.followUpNote && <p className={styles.notePreview}>{booking.followUpNote}</p>}
    {feedback && <p className={styles.feedback} data-error={feedback.error} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </li>;
}

export function ShareAndBookingManager({ requestId }: { requestId?: string | null }) {
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();
  if (status === 'loading') return <div className={styles.workspace}><p role="status">正在读取分享与预约…</p></div>;
  if (!session || isImpersonating || targetUserId || !['editor', 'admin'].includes(session.role)) {
    return <div className={styles.workspace}><p role="status">{!session ? '请登录后查看分享与预约。' :
      isImpersonating || targetUserId ? '请切回本人账号管理分享与预约。' : '当前账号没有查看权限。'}</p></div>;
  }
  return <Manager key={`${session.user.id}:${session.sessionId}:${session.role}`}
    requestId={isUuid(requestId) ? requestId.toLowerCase() : undefined} />;
}

function Manager({ requestId }: { requestId?: string }) {
  const [snapshot, setSnapshot] = useState<ShareManagementSnapshot>();
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [revoke, setRevoke] = useState<ManagedShare>();
  const [reason, setReason] = useState('');
  const [revokeError, setRevokeError] = useState('');
  const locking = useRef(false);
  const located = useRef<string | undefined>(undefined);
  const lifetime = usePitchRequestLifetime();
  const sharesHeading = useId();
  const bookingsHeading = useId();
  const revokeForm = useId();
  const revokeDraft = useFormDraft({
    form: formDraft('pitchRevoke', revoke?.id ?? 'none'), enabled: !!revoke, value: { reason },
    dirty: !!reason, paused: pending, onRecover: data => setReason(data.reason),
  });

  useEffect(() => {
    const controller = new AbortController();
    void pitchRequest<unknown>('shares', undefined, controller.signal).then(value => {
      if (!controller.signal.aborted) setSnapshot(shareManagementSnapshot.parse(value));
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(message(error));
    });
    return () => controller.abort();
  }, [attempt]);

  useDraftEntry('pitchRevoke', target => {
    const share = snapshot?.shares.find(row => row.status === 'active' && row.id === target.parts[0]);
    if (!share || pending) return false;
    setRevoke(share);
    setReason('');
    return true;
  });
  const hasTarget = !!requestId && !!snapshot?.bookings.some(item => item.id === requestId);
  useEffect(() => {
    if (!requestId) {
      located.current = undefined;
      return;
    }
    if (!hasTarget || located.current === requestId) return;
    const target = document.getElementById('tour-request-' + requestId);
    if (!target) return;
    located.current = requestId;
    target.scrollIntoView?.({ block: 'nearest' });
    target.focus({ preventScroll: true });
  }, [hasTarget, requestId]);

  async function save(input: ShareManagementMutation, successText: string) {
    if (locking.current) return false;
    locking.current = true;
    setPending(true);
    setFeedback(undefined);
    setRevokeError('');
    const id = input.action === 'revoke' ? input.shareId : input.requestId;
    try {
      const result = await pitchRequest<unknown>('shares', input, lifetime.current.signal);
      if (input.action === 'revoke') {
        const receipt = revokeReceipt.parse(result);
        if (receipt.id !== id) throw new Error('Unexpected share receipt');
        setSnapshot(current => current && ({
          ...current, shares: current.shares.map(share => share.id === id ? { ...share, status: 'revoked' } : share),
        }));
        setRevoke(undefined);
      } else {
        const receipt = bookingReceipt.parse(result);
        if (receipt.id !== id) throw new Error('Unexpected booking receipt');
        setSnapshot(current => current && ({
          ...current, bookings: current.bookings.map(booking => booking.id === id ? { ...booking, ...receipt } : booking),
        }));
      }
      setFeedback({ id, text: successText });
      return true;
    } catch (error) {
      if (lifetime.current.signal.aborted) return false;
      if (input.action === 'revoke') setRevokeError(message(error));
      else setFeedback({ id, text: message(error), error: true });
      return false;
    } finally {
      locking.current = false;
      setPending(false);
    }
  }

  return <div className={styles.workspace} aria-busy={!snapshot && !loadError}>
    {loadError ? <div className={styles.loadError}>
      <p role="alert">{loadError}</p>
      <button className={styles.confirm} type="button" onClick={() => { setLoadError(''); setAttempt(value => value + 1); }}>重新加载</button>
    </div> : !snapshot ? <p role="status">正在读取分享与预约…</p> : <>
      <section aria-labelledby={sharesHeading}>
        <div className={styles.sectionHeading}>
          <div><h2 id={sharesHeading}>对外分享链接</h2><span>{number.format(snapshot.shares.length)} 条</span></div>
          <a href="#tour-requests">查看预约<ArrowDown size={15} aria-hidden="true" /></a>
        </div>
        {snapshot.shares.length > 0 ? <ul className={styles.list}>
          {snapshot.shares.map(share => <ShareRow key={share.id} share={share} disabled={pending}
            onRevoke={() => { setRevoke(share); setReason(''); setRevokeError(''); }} />)}
        </ul> : <p className={styles.empty}>还没有分享链接</p>}
        {feedback && snapshot.shares.some(share => share.id === feedback.id) &&
          <p className={styles.feedback} role="status">{feedback.text}</p>}
      </section>
      <section id="tour-requests" aria-labelledby={bookingsHeading}>
        <div className={styles.sectionHeading}>
          <div><h2 id={bookingsHeading}>客户看房预约</h2><span>{number.format(snapshot.bookings.length)} 条</span></div>
          <span>{number.format(snapshot.bookings.filter(booking => booking.followUpStatus === 'pending').length)} 条待联系</span>
        </div>
        {requestId && !hasTarget && <p className={styles.empty} role="status">这条预约已不在你的接单列表。</p>}
        {snapshot.bookings.length > 0 ? <ul className={styles.list}>
          {snapshot.bookings.map(booking => <BookingRow key={booking.id} booking={booking} advisors={snapshot.advisors}
            canAssign={snapshot.canAssign} selected={booking.id === requestId} pending={pending}
            feedback={feedback?.id === booking.id ? feedback : undefined} save={save} />)}
        </ul> : !requestId && <p className={styles.empty}>还没有看房预约</p>}
      </section>
    </>}
    <Dialog open={!!revoke} onOpenChange={open => { if (!open && !pending) setRevoke(undefined); }} dismissible={!pending}
      size="sm" title="撤销分享链接" description="撤销后，客户将无法通过原链接打开演示。"
      footer={<>
        <button className={styles.secondary} type="button" disabled={pending} onClick={() => setRevoke(undefined)}>取消</button>
        <button className={styles.danger} type="submit" form={revokeForm} disabled={pending || revokeDraft.offered || revokeDraft.busy}>{pending ? '正在撤销…' : '确认撤销'}</button>
      </>}>
      <FormDraftPanel draft={revokeDraft} />
      <form id={revokeForm} className={styles.revokeForm} onSubmit={async event => {
        event.preventDefault();
        if (!revoke || pending || revokeDraft.offered || revokeDraft.busy) return;
        try {
          const revision = reason || revokeDraft.cloud.cloud ? await revokeDraft.prepare({ reason }) : null;
          if (await save({ action: 'revoke', shareId: revoke.id, reason }, '分享链接已撤销')) {
            await revokeDraft.complete(revision);
          }
        } catch { setRevokeError('未能确认撤销原因，请核对草稿后重试。'); }
      }}>
        <p>{revoke?.title}</p>
        <label className={styles.field}><span>撤销原因（选填）</span>
          <textarea rows={3} maxLength={500} value={reason} disabled={pending} onChange={event => setReason(event.currentTarget.value)} />
        </label>
        {revokeError && <p className={styles.feedback} data-error="true" role="alert">{revokeError}</p>}
      </form>
    </Dialog>
  </div>;
}
