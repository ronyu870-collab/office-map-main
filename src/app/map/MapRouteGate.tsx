'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useAppSession } from '@/src/components/SessionProvider';
import type { QueryMapContext } from '@/src/lib/intelligence/query/buildingNavigation';
import type { IntelligenceMapRouteState } from './model/intelligenceMapHandoff';
import { MapLoadingShell } from './components/MapLoadingShell';
import type { MapBuildingSection } from './workspace/continuity';

export type BuildingFocus = { id: string; future: boolean; section?: MapBuildingSection; back?: string };

const MapClient = dynamic(() => import('./MapClient').then(module => module.default), {
  ssr: false,
});

export function MapRouteGate({
  initialIntelligenceHandoff = null,
  buildingFocus,
  resume,
  queryContext = null,
}: {
  buildingFocus?: BuildingFocus | null;
  resume?: string | null;
  queryContext?: QueryMapContext | null;
  initialIntelligenceHandoff?: IntelligenceMapRouteState | null;
}) {
  const router = useRouter();
  const { session, status } = useAppSession();
  const { targetUserId } = useImpersonation();

  React.useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
  }, [router, status]);

  // Preserve the P0 security contract: MapClient, AMap and map data requests are
  // never mounted until the shared root session has resolved as authenticated.
  if (status !== 'authenticated') return <MapLoadingShell />;

  return <MapClient key={JSON.stringify([session?.user.id, session?.role, session?.sessionId, targetUserId, queryContext, initialIntelligenceHandoff])} resume={resume} initialIntelligenceHandoff={initialIntelligenceHandoff} buildingFocus={buildingFocus} queryContext={queryContext} />;
}
