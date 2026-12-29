'use client';

import { useEffect, useMemo, useRef } from 'react';
import { trackReportDisplayed, trackReportInteraction, type ReportDocumentDescriptor } from '@/src/lib/research-studio/contract';
import type { Chapter } from './ReaderChrome';

type AuditProps = {
  kind: 'occupier' | 'quarterly' | 'history';
  title: string;
  sections: readonly Chapter[];
  edition: string;
  readerId?: string;
  visible?: boolean;
};

export function useReadingAudit({ kind, title, sections, edition, readerId, visible = true }: AuditProps) {
  const topic = kind === 'occupier';
  const descriptor = useMemo<ReportDocumentDescriptor>(() => ({
    id: topic ? 'occupier-insights-' + edition : edition,
    title, shortTitle: title, edition,
    kind: topic ? 'occupier-editorial' : 'quarterly-market',
    moduleName: topic ? 'occupier-insights' : 'quarterly-research',
    readingEntry: topic ? 'occupier_insights' : 'quarterly_research',
    accessScope: topic ? 'public-gated-links' : 'admin-only',
    scenes: sections.map(item => ({ id: item.id, shortLabel: item.label, fullLabel: item.label })),
    provenance: {
      status: topic ? 'survey_sample' : kind === 'history' ? 'illustrative' : 'reported',
      sourceLabel: title, scopeStatement: title, limitations: [],
    },
  }), [topic, edition, title, sections, kind]);
  const logged = useRef<string | null>(null);
  const variant = kind === 'history' ? 'reading_history' : 'reading';
  useEffect(() => {
    if (!readerId) { logged.current = null; return; }
    if (!visible || logged.current === readerId) return;
    logged.current = readerId;
    trackReportDisplayed(descriptor, true, variant);
  }, [readerId, visible, descriptor, variant]);
  return (id: string, action = 'anchor_jump') => {
    if (visible && readerId) trackReportInteraction(descriptor, true, id, action, variant);
  };
}
