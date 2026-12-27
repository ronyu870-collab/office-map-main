'use client';

import { useEffect, useState } from 'react';
import { useAppSession } from '../SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { evaluatePermission, explainPermission } from '@/src/lib/permissions';
import { getUserRoleLabel } from '@/src/types/auth';
import { usePermissionContext } from '@/src/lib/system-config/client';
import { pitchEntryInput } from '@/src/lib/pitch-v2/handoff';
import { pitchAccessIssue, pitchRequest, type PitchAccessIssue } from './client';
import { PitchAccessNotice } from './PitchAccessNotice';
import { PitchLoadingScreen } from './PitchLoadingScreen';
import { getImpersonationSessionId } from '@/src/services/impersonationHeaders';
import { PitchHistoryReader } from './PitchHistoryReader';
import { PitchWorkbench } from './PitchWorkbench';

export function PitchEntry({ studioEnabled = true }: { studioEnabled?: boolean } = {}) {
  const { session, status } = useAppSession();
  const { isImpersonating, isStopping, targetUserId } = useImpersonation();
  const context = usePermissionContext(session?.role);
  if (status === 'loading' || isStopping) return <PitchLoadingScreen />;
  if (isImpersonating) {
    if (!studioEnabled) return <PitchAccessNotice issue="disabled" />;
    const check = explainPermission(context, 'ppt_studio');
    const roleLabel = getUserRoleLabel(session?.role);
    if (!check.allowed) return <PitchAccessNotice issue="denied"
      detail={roleLabel + '暂未开通 PPT Studio（' + check.reason + '）。'} />;
    const sessionId = getImpersonationSessionId();
    if (!sessionId || !targetUserId || status !== 'authenticated' || session?.user.id !== targetUserId) {
      return <PitchAccessNotice issue="impersonation" detail="无法核对当前模拟身份，请退出模拟身份后重试。" />;
    }
    return <PitchHistoryReader key={targetUserId + sessionId + session.role} owner={targetUserId} sessionId={sessionId} />;
  }
  if (!session) return <PitchAccessNotice issue="session" />;
  if (!evaluatePermission(context, 'ppt_studio')) return <PitchAccessNotice issue="denied" />;
  if (!studioEnabled) return <PitchAccessNotice issue="disabled" />;
  const canManage = evaluatePermission(context, 'manage');
  return <AuthenticatedEntry key={`${session.user.id}:${session.sessionId}:${session.role}:${canManage}`}
    userId={session.user.id} canManage={canManage} />;
}

function AuthenticatedEntry({ userId, canManage }: { userId: string; canManage: boolean }) {
  const [issue, setIssue] = useState<PitchAccessIssue>();
  const [attempt, setAttempt] = useState(0);
  const [entry, setEntry] = useState<ReturnType<typeof pitchEntryInput> & { canManage: boolean }>();
  useEffect(() => {
    const controller = new AbortController();
    const input = pitchEntryInput(new URL(window.location.href));
    void pitchRequest<{ canManage?: boolean }>('access', undefined, controller.signal).then(access => {
      if (!controller.signal.aborted) setEntry({ ...input, canManage: canManage && access.canManage === true });
    }).catch(error => {
      if (!controller.signal.aborted) setIssue(pitchAccessIssue(error));
    });
    return () => controller.abort();
  }, [attempt, canManage]);
  if (issue) return <PitchAccessNotice issue={issue} retry={() => { setIssue(undefined); setAttempt(value => value + 1); }} />;
  if (!entry) return <PitchLoadingScreen />;
  return <PitchWorkbench userId={userId} canManage={entry.canManage} handoff={entry.handoff} projectId={entry.projectId} initialLanguage={entry.language} />;
}
