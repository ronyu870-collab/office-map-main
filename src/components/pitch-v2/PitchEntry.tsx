'use client';

import dynamic from 'next/dynamic';
import { useAppSession } from '../SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useEffect, useState } from 'react';
import { pitchEntryInput } from '@/src/lib/pitch-v2/handoff';
import { pitchRequest } from './client';
import { PitchWorkbench } from './PitchWorkbench';

const Classic = dynamic(() => import('../pitch/PitchWorkspace').then(m => m.PitchWorkspace));

export function PitchEntry() {
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  if (status === 'loading') return <p role="status">正在打开 PPT Studio…</p>;
  if (!session || isImpersonating) return <Classic />;
  return <AuthenticatedEntry key={session.user.id + ':' + session.sessionId + ':' + session.role} userId={session.user.id} />;
}

function AuthenticatedEntry({ userId }: { userId: string }) {
  const [mode, setMode] = useState<'loading' | 'classic' | 'studio'>('loading');
  const [canSwitchToStudio, setCanSwitchToStudio] = useState(false);
  const [entry, setEntry] = useState<ReturnType<typeof pitchEntryInput>>();
  useEffect(() => {
    const controller = new AbortController();
    const choose = async () => {
      const input = pitchEntryInput(new URL(window.location.href));
      setEntry(input);
      try {
        await pitchRequest('access', undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (input.classic) {
          setCanSwitchToStudio(true);
          setMode('classic');
          return;
        }
        setMode('studio');
      } catch {
        if (!controller.signal.aborted) setMode('classic');
      }
    };
    void choose();
    return () => controller.abort();
  }, []);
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
  return <PitchWorkbench userId={userId} handoff={entry?.handoff} projectId={entry?.projectId} initialLanguage={entry?.language} />;
}
