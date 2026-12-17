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
import { PitchWorkbench } from './PitchWorkbench';

export function PitchEntry({ studioEnabled = true }: { studioEnabled?: boolean } = {}) {
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  const context = usePermissionContext(session?.role);
  if (status === 'loading') return <PitchLoadingScreen />;
  if (isImpersonating) {
    if (!studioEnabled) return <PitchAccessNotice issue="disabled" />;
    const check = explainPermission(context, 'ppt_studio');
    const roleLabel = getUserRoleLabel(session?.role);
    return check.allowed
      ? <PitchAccessNotice issue="impersonation" detail={`当前模拟角色（${roleLabel}）已开通 PPT Studio；为保护个人草稿与模型额度，模拟期间仅作只读权限核验，请退出模拟身份后再进入操作。`} />
      : <PitchAccessNotice issue="denied" detail={`当前模拟角色（${roleLabel}）暂未开通 PPT Studio（${check.reason}）。`} />;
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
