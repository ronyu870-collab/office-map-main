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
  if (session.role !== 'admin') return <PitchAccessNotice issue="denied" />;
  if (!studioEnabled) return <PitchAccessNotice issue="disabled" />;
  return <AuthenticatedEntry key={`${session.user.id}:${session.sessionId}`} userId={session.user.id} />;
}

function AuthenticatedEntry({ userId }: { userId: string }) {
  const [issue, setIssue] = useState<PitchAccessIssue>();
  const [attempt, setAttempt] = useState(0);
  const [entry, setEntry] = useState<ReturnType<typeof pitchEntryInput>>();
  useEffect(() => {
    const controller = new AbortController();
    const input = pitchEntryInput(new URL(window.location.href));
    void pitchRequest('access', undefined, controller.signal).then(() => {
      if (!controller.signal.aborted) setEntry(input);
    }).catch(error => {
      if (!controller.signal.aborted) setIssue(pitchAccessIssue(error));
    });
    return () => controller.abort();
  }, [attempt]);
  if (issue) return <PitchAccessNotice issue={issue} retry={() => { setIssue(undefined); setAttempt(value => value + 1); }} />;
  if (!entry) return <p role="status">正在打开 PPT Studio…</p>;
  return <PitchWorkbench userId={userId} handoff={entry.handoff} projectId={entry.projectId} initialLanguage={entry.language} />;
}
