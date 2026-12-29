import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { feedbackReasons, type FeedbackRating, type FeedbackReason } from '../feedback';
import { saveTurnFeedback } from './api';
import styles from './workspace.module.css';

export function TurnFeedback({ conversationId, messageId }: { conversationId: string; messageId: string }) {
  const reasonInput = useRef<HTMLSelectElement>(null);
  const [open, setOpen] = useState(false);
  const [reasonTag, setReasonTag] = useState<FeedbackReason | ''>('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState<FeedbackRating['rating']>();
  const [saved, setSaved] = useState<FeedbackRating['rating']>();
  const [failed, setFailed] = useState(false);
  useDraftEntry('aiFeedback', target => {
    if (target.draft_id !== formDraft('aiFeedback', conversationId, messageId).draftId || saved || pending) return false;
    setOpen(true);
    return true;
  });
  const protection = useFormDraft({
    form: formDraft('aiFeedback', conversationId, messageId), enabled: open && !saved,
    value: { reasonTag, note }, dirty: !!(reasonTag || note),
    onRecover: value => { setReasonTag(value.reasonTag); setNote(value.note); setFailed(false); },
  });
  useEffect(() => {
    if (open) reasonInput.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    setReasonTag('');
    setNote('');
    setFailed(false);
  }

  async function submit(feedback: FeedbackRating) {
    if (pending || protection.offered || protection.busy) return;
    setFailed(false);
    setPending(feedback.rating);
    try {
      const revision = open && protection.cloud.identity ? await protection.prepare({ reasonTag, note }) : null;
      await saveTurnFeedback(conversationId, messageId, feedback);
      await protection.complete(revision);
      setSaved(feedback.rating);
    } catch {
      setFailed(true);
    } finally {
      setPending(undefined);
    }
  }

  if (saved || pending === 'helpful') {
    return <span className={styles.feedbackStatus} role="status">
      {saved === 'needs_fix' ? '已收到反馈' : '已标记有用'}
    </span>;
  }
  return <div className={styles.feedback} role="group" aria-label="回答反馈">
    <FormDraftPanel draft={protection} />
    {open ? <form className={styles.feedbackForm} onSubmit={event => {
      event.preventDefault();
      if (reasonTag) void submit({ rating: 'needs_fix', reasonTag, note: note.trim() || undefined });
    }}>
      <select ref={reasonInput} aria-label="有误原因" value={reasonTag} disabled={!!pending}
        onChange={event => setReasonTag(event.target.value as FeedbackReason | '')}>
        <option value="" disabled>选择原因</option>
        {Object.entries(feedbackReasons).map(([tag, label]) => <option key={tag} value={tag}>{label}</option>)}
      </select>
      <input aria-label="补充说明（选填）" placeholder="补充一句（选填）" maxLength={280} value={note}
        disabled={!!pending} onChange={event => setNote(event.target.value)} />
      <div className={styles.feedbackChoices}>
        <button type="submit" className={styles.feedbackSubmit} disabled={!reasonTag || !!pending || protection.offered || protection.busy}>{pending ? '提交中' : '提交'}</button>
        <button type="button" disabled={!!pending} onClick={close}>取消</button>
      </div>
    </form> : <div className={styles.feedbackChoices}>
      <button type="button" className={styles.quickIconBtn} aria-label="有用" title="有帮助"
        onClick={() => void submit({ rating: 'helpful' })}>
        <ThumbsUp aria-hidden />
      </button>
      <button type="button" className={styles.quickIconBtn} aria-label="有误" title="需要改进"
        onClick={() => { setFailed(false); setOpen(true); }}>
        <ThumbsDown aria-hidden />
      </button>
    </div>}
    {failed && <span className={styles.feedbackError} role="alert">反馈未提交，请重试。</span>}
  </div>;
}
