'use client';

import dynamic from 'next/dynamic';
import { useAppSession } from '../SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useEffect, useState } from 'react';
import { classicPitchHref, pitchEntryInput } from '@/src/lib/pitch-v2/handoff';
import { checkClassicPitchAccess, pitchAccessIssue, pitchRequest, type PitchAccessIssue } from './client';
import { PitchAccessNotice } from './PitchAccessNotice';
import { PitchWorkbench } from './PitchWorkbench';

const Classic = dynamic(() => import('../pitch/PitchWorkspace').then(m => m.PitchWorkspace));

export function PitchEntry({ studioEnabled = true, classicEnabled = true }: { studioEnabled?: boolean; classicEnabled?: boolean } = {}) {
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  if (status === 'loading') return <p role="status">正在打开 PPT Studio…</p>;
  if (isImpersonating) return <PitchAccessNotice issue="impersonation" />;
  if (!session) return <PitchAccessNotice issue="session" />;
  return <AuthenticatedEntry key={session.user.id + ':' + session.sessionId + ':' + session.role} userId={session.user.id} role={session.role} studioEnabled={studioEnabled} classicEnabled={classicEnabled} />;
}

function AuthenticatedEntry({ userId, role, studioEnabled, classicEnabled }: { userId: string; role: string; studioEnabled: boolean; classicEnabled: boolean }) {
  const [mode, setMode] = useState<'loading' | 'classic' | 'studio'>('loading');
  const [issue, setIssue] = useState<PitchAccessIssue>();
  const [attempt, setAttempt] = useState(0);
  const [canSwitchToStudio, setCanSwitchToStudio] = useState(false);
  const [entry, setEntry] = useState<ReturnType<typeof pitchEntryInput>>();
  useEffect(() => {
    const controller = new AbortController();
    const choose = async () => {
      const input = pitchEntryInput(new URL(window.location.href));
      setEntry(input);
      try {
        if (input.classic) {
          if (!classicEnabled) { setIssue('disabled'); return; }
          await checkClassicPitchAccess(controller.signal);
          if (controller.signal.aborted) return;
          setMode('classic');
          if (studioEnabled) void pitchRequest('access', undefined, controller.signal).then(() => {
            if (!controller.signal.aborted) setCanSwitchToStudio(true);
          }).catch(() => { /* The legacy catalog has already authorized this visit. */ });
          return;
        }
        if (role !== 'admin') { setIssue('denied'); return; }
        if (!studioEnabled) { setIssue('disabled'); return; }
        await pitchRequest('access', undefined, controller.signal);
        if (!controller.signal.aborted) setMode('studio');
      } catch (error) {
        if (!controller.signal.aborted) setIssue(pitchAccessIssue(error));
      }
    };
    void choose();
    return () => controller.abort();
  }, [attempt, role, studioEnabled, classicEnabled]);
  if (issue) return <PitchAccessNotice issue={issue}
    classicHref={issue === 'disabled' && classicEnabled ? classicPitchHref(entry?.projectId, entry?.handoff) : undefined} retry={() => { setIssue(undefined); setAttempt(value => value + 1); }} />;
  if (mode === 'classic') {
    return <>
      {canSwitchToStudio && <div style={{
        display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12,
        padding: '8px 20px', background: '#f6f4ef', borderBottom: '1px solid #d7d5cc', fontSize: 14,
      }}>
        <a href={entry?.projectId ? `/intelligence/pitch?fromProject=${encodeURIComponent(entry.projectId)}` : '/intelligence/pitch'} style={{ color: '#193e52', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 4 }}>
          {entry?.projectId ? '用此项目在 PPT Studio 新建' : '进入 PPT Studio'}
        </a>
      </div>}
      <Classic />
    </>;
  }
  if (mode === 'loading') return <p role="status">正在打开 PPT Studio…</p>;
  return <PitchWorkbench key={userId} userId={userId} handoff={entry?.handoff} projectId={entry?.projectId} initialLanguage={entry?.language} />;
}
