'use client';

import { evaluatePermission } from '@/src/lib/permissions';
import { usePermissionContext } from '@/src/lib/system-config/client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAppSession } from '@/src/components/SessionProvider';
import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';
import { fetchAiStatus } from '@/src/features/colliers-ai/client/http';
import { buildingAnalysisHref } from '@/src/lib/business-core/entities/buildingNavigation';
import { readBuildingPopupContext } from '@/src/services/map/buildingPopup';

export function MapQuerySelection() {
  const { session } = useAppSession(), router = useRouter();
  const actor = session?.session?.user?.id, effective = session?.user?.id;
  const permissions = usePermissionContext(session?.role);
  const identity = actor && actor === effective && session?.sessionId && evaluatePermission(permissions, 'ai_chat') && !getImpersonationTargetUserId()
    ? JSON.stringify([actor, session.sessionId]) : null;
  const [access, setAccess] = useState({ identity, verified: false });
  if (access.identity !== identity) setAccess({ identity, verified: false });
  const enabled = !!identity && access.identity === identity && access.verified;

  useEffect(() => {
    if (!identity) return;
    let request: AbortController | undefined;
    const refresh = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const status = await fetchAiStatus(controller.signal);
        if (!controller.signal.aborted) setAccess({ identity, verified: status.enabled === true });
      } catch {
        if (!controller.signal.aborted) setAccess({ identity, verified: false });
      }
    };
    void refresh();
    const focus = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', focus);
    const timer = window.setInterval(focus, 30_000);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', focus);
    };
  }, [identity]);

  useEffect(() => {
    const update = () => document.querySelectorAll<HTMLButtonElement>('button[data-map-action="building-ai"]').forEach(button => { button.hidden = !enabled; });
    update(); const observer = new MutationObserver(update); observer.observe(document.body, { childList: true, subtree: true });
    const click = (event: MouseEvent) => {
      const button = (event.target instanceof Element ? event.target : null)?.closest<HTMLButtonElement>('button[data-map-action="building-ai"]');
      if (!button || !enabled || getImpersonationTargetUserId()) return;
      const building = readBuildingPopupContext(button);
      if (!building) return;
      event.preventDefault(); event.stopPropagation();
      try { window.dispatchEvent(new Event('map-workspace-save-return')); router.push(buildingAnalysisHref([building.buildingId])); } catch { /* Invalid DOM identity is never a query. */ }
    };
    document.addEventListener('click', click, true);
    return () => { observer.disconnect(); document.removeEventListener('click', click, true); };
  }, [enabled, router]);
  return null;
}
