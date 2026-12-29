'use client';

import { useRef, useState } from 'react';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import type { FormDraft } from '@/src/lib/drafts/registry';
import type { ControlAction } from './common';

// Recovery only updates fields. A control-plane command needs a new user action.
export function useControlDraft<T extends object>(form: FormDraft, enabled: boolean, value: T,
  recover: (value: T) => void, act: ControlAction, dirty: boolean) {
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState('');
  const flight = useRef(false);
  const draft = useFormDraft({ form, enabled, value, dirty, onRecover: recover });
  const execute: ControlAction = async input => {
    if (flight.current || !enabled) throw Error('操作暂不可用。');
    flight.current = true;
    setSaving(true);
    setIssue('');
    try {
      // Never depend on a working draft service to stop paid calls.
      const urgent = input.action === 'emergency' || input.action === 'global';
      const preparing = draft.cloud.identity ? draft.prepare(value).catch(error => {
        if (urgent) return null;
        setIssue('请先核对草稿并重试。');
        throw error;
      }) : Promise.resolve(null);
      const revision = urgent ? null : await preparing;
      const result = await act(input);
      // An emergency never waits for cloud I/O. Prepare before dispatch so
      // that the field reset after success cannot select a newer revision.
      if (urgent) {
        void preparing.then(saved => saved && draft.completeIfCurrent(saved))
          .catch(() => setIssue('操作已执行，草稿尚未归档。'));
      } else if (revision && !await draft.completeIfCurrent(revision)) {
        setIssue('操作已完成，较新的输入仍保留在草稿中。');
      }
      return result;
    } finally {
      setSaving(false);
      flight.current = false;
    }
  };
  return { ...draft, issue: draft.issue || issue, saving, execute };
}
