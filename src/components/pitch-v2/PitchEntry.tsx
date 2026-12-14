'use client';

import { useEffect, useState } from 'react';
import { useAppSession } from '../SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { pitchEntryInput } from '@/src/lib/pitch-v2/handoff';
import { pitchAccessIssue, pitchRequest, type PitchAccessIssue } from './client';
import { PitchAccessNotice } from './PitchAccessNotice';
import { PitchWorkbench } from './PitchWorkbench';

export function PitchEntry({ studioEnabled = true }: { studioEnabled?: boolean } = {}) {
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  if (status === 'loading') return <p role="status">正在打开 PPT Studio…</p>;
  if (isImpersonating) return <PitchAccessNotice issue="impersonation" />;
  if (!session) return <PitchAccessNotice issue="session" />;
  const personal = session.role === 'editor';
  if (session.role !== 'admin' && !(personal && studioEnabled)) return <PitchAccessNotice issue="denied" />;
  if (!studioEnabled) return <PitchAccessNotice issue="disabled" />;
  return <AuthenticatedEntry personal={personal} key={`${session.user.id}:${session.sessionId}:${session.role}`} userId={session.user.id} />;
}

function AuthenticatedEntry({ userId, personal }: { userId: string; personal: boolean }) {
  const [issue, setIssue] = useState<PitchAccessIssue>();
  const [attempt, setAttempt] = useState(0);
  const [entry, setEntry] = useState<ReturnType<typeof pitchEntryInput> & { organization?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const input = pitchEntryInput(new URL(window.location.href));
    if (personal && (input.projectId || input.handoff)) {
      queueMicrotask(() => { if (!controller.signal.aborted) setIssue('denied'); });
      return () => controller.abort();
    }
    void pitchRequest<{ organization?: string }>(personal ? 'personal' : 'access', undefined, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (personal && !result.organization) setIssue('denied');
      else setEntry({ ...input, organization: personal ? result.organization : undefined });
    }).catch(error => {
      if (!controller.signal.aborted) setIssue(pitchAccessIssue(error));
    });
    return () => controller.abort();
  }, [attempt, personal]);
  if (issue) return <PitchAccessNotice issue={issue} retry={() => { setIssue(undefined); setAttempt(value => value + 1); }} />;
  if (!entry) return <p role="status">正在打开 PPT Studio…</p>;
  return <PitchWorkbench personalOrg={entry.organization} userId={userId} handoff={entry.handoff} projectId={entry.projectId} initialLanguage={entry.language} />;
}
