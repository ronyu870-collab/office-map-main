'use client';

import { useState, type ReactNode } from 'react';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import type { FormDraft } from '@/src/lib/drafts/registry';
import { Button, Dialog } from '@/src/components/ui';
import { FormDraftPanel } from './FormDraftPanel';

type Props = {
  form: FormDraft;
  title?: string;
  label?: string;
  confirmLabel?: string;
  initialValue?: string;
  organizationId?: string;
  limit?: number;
  children: ReactNode;
  onClose: () => void;
  onConfirm: (reason: string, operationId: string) => Promise<void>;
};

/** Confirming is a separate business action. Reopening never repeats it. */
export function ProtectedReasonDialog({ form, title = '确认作废', label = '作废原因', confirmLabel = '确认作废', initialValue = '', organizationId, limit = 2000, onClose, onConfirm, children }: Props) {
  const [value, setValue] = useState(() => ({ reason: initialValue, operationId: crypto.randomUUID() }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const draft = useFormDraft({ form, organizationId, value, dirty: value.reason !== initialValue, onRecover: setValue });
  const blocked = busy || draft.busy;
  const close = async () => {
    if (blocked) return;
    try { await draft.waitLocal(); onClose(); }
    catch { setError('本机草稿保存失败，请先导出草稿。'); }
  };
  const submit = async () => {
    if (blocked || !value.reason.trim() || draft.offered) return;
    setBusy(true); setError('');
    try {
      const revision = await draft.prepare(value);
      await onConfirm(value.reason.trim(), value.operationId);
      await draft.complete(revision);
      onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : '操作未确认，请重试。'); }
    finally { setBusy(false); }
  };
  return <Dialog open dismissible={!blocked} onOpenChange={open => { if (!open) void close(); }} title={title}
    footer={<>
      <Button variant="secondary" disabled={blocked} onClick={() => void close()}>取消</Button>
      <Button disabled={blocked || draft.offered || !value.reason.trim()} onClick={() => void submit()}>{confirmLabel}</Button>
    </>}>
    {children}
    <FormDraftPanel draft={draft} />
    <label>{label}<span aria-hidden="true" className="text-rose-600"> *</span>
      <textarea required value={value.reason} maxLength={limit} disabled={blocked}
        onChange={event => setValue({ reason: event.target.value, operationId: crypto.randomUUID() })}
        className="mt-2 block min-h-24 w-full rounded-md border border-slate-300 p-2" />
    </label>
    {error && <p role="alert" className="text-red-800">{error}</p>}
  </Dialog>;
}
