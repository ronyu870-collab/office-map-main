'use client';

import { useContext, useEffect, useRef } from 'react';
import { currentMapReturnHref, MapReadingContext } from './workspace/continuity';
import { useRouter } from 'next/navigation';

import { readBuildingPopupContext } from '@/src/services/map/buildingPopup';
import { BROKER_ID } from '@/src/lib/broker/links';
import { MAX_COMPARE_COMPETITORS } from '@/src/lib/compareReadContract';

const REQUEST_EVENT = 'map-building-compare-request';

type CompareRequestDetail = { buildingId: string; buildingName?: string; competitorIds?: string[] };

export function requestMapBuildingComparison(detail: CompareRequestDetail) {
  window.dispatchEvent(new CustomEvent<CompareRequestDetail>(REQUEST_EVENT, { detail }));
}

export function MapBuildingCompareBridge() {
  const router = useRouter();
  const reading = useContext(MapReadingContext);
  const navigatingRef = useRef(false);

  useEffect(() => {
    router.prefetch('/compare');
    let navigationTimer: number | undefined;

    const handleDelegatedClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest<HTMLButtonElement>('button[data-map-action="building-compare"]');
      if (!button) return;

      const context = readBuildingPopupContext(button);
      if (!context) return;
      event.preventDefault();
      event.stopPropagation();
      const { buildingId, buildingName } = context;

      requestMapBuildingComparison({ buildingId, buildingName: buildingName || undefined });
    };

    const handleRequest = (event: Event) => {
      const detail = (event as CustomEvent<CompareRequestDetail>).detail;
      if (!detail?.buildingId || navigatingRef.current) return;

      const params = new URLSearchParams({ buildingId: detail.buildingId, returnTo: currentMapReturnHref() });
      const origin = new URLSearchParams(window.location.search);
      const caseProject = origin.get('caseProject');
      if (caseProject && BROKER_ID.test(caseProject)) {
        params.set('caseProject', caseProject);
        if (origin.getAll('candidate').length > MAX_COMPARE_COMPETITORS + 1) params.set('caseSubset', '1');
      }
      if (detail.buildingName) params.set('name', detail.buildingName);
      const selection = reading?.comparisonIds;
      const checked = Array.isArray(selection) ? selection : [];
      if (detail.competitorIds || checked.length) {
        const ids = detail.competitorIds ?? checked.flatMap(key =>
          typeof key === 'string' && key.startsWith('existing:') ? [key.slice('existing:'.length)] : []);
        const competitors = [...new Set(ids)].filter(id => id && id !== detail.buildingId).slice(0, MAX_COMPARE_COMPETITORS);
        params.set('competitors', competitors.join(','));
      }
      navigatingRef.current = true;
      router.push(`/compare?${params.toString()}`);
      navigationTimer = window.setTimeout(() => { navigatingRef.current = false; navigationTimer = undefined; }, 1000);
    };

    document.addEventListener('click', handleDelegatedClick, true);
    window.addEventListener(REQUEST_EVENT, handleRequest);

    return () => {
      window.clearTimeout(navigationTimer);
      navigatingRef.current = false;
      document.removeEventListener('click', handleDelegatedClick, true);
      window.removeEventListener(REQUEST_EVENT, handleRequest);
    };
  }, [reading, router]);

  return null;
}
