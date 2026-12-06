'use client';

import dynamic from 'next/dynamic';
import { useAppSession } from '../SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useEffect, useState } from 'react';
import { readPitchHandoff, type PitchHandoffNavigation } from '../pitch/PitchHandoffLink';
import { pitchRequest } from './client';
import { PitchWorkbench } from './PitchWorkbench';

const Classic = dynamic(() => import('../pitch/PitchWorkspace').then(m => m.PitchWorkspace));

export function PitchEntry() {
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  if (status === 'loading') return <p role="status">正在打开客户提案…</p>;
  if (!session || isImpersonating) return <Classic />;
  return <AuthenticatedEntry key={session.user.id + ':' + session.sessionId + ':' + session.role} />;
}

function AuthenticatedEntry() {
  const [mode, setMode] = useState<'loading' | 'classic' | 'studio'>('loading');
  const [canSwitchToStudio, setCanSwitchToStudio] = useState(false);
  const [handoff, setHandoff] = useState<PitchHandoffNavigation | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const choose = async () => {
      const url = new URL(window.location.href);
      const input = readPitchHandoff(url.hash);
      const forceClassic = Boolean(url.search || (url.hash && (!input || input.caseProject || input.language === 'en' ||
        !(input.source.kind === 'ai-evidence' || (input.source.kind === 'buildings' && !input.source.comparison)))));
      try {
        await pitchRequest('access', undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (forceClassic) {
          setCanSwitchToStudio(true);
          setMode('classic');
          return;
        }
        setHandoff(input);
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
        <a href="/intelligence/pitch" style={{ color: '#193e52', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 4 }}>
          返回新版 Pitch Studio
        </a>
      </div>}
      <Classic />
    </>;
  }
  if (mode === 'loading') return <p role="status">正在打开客户提案…</p>;
  return <PitchWorkbench handoff={handoff} />;
}
