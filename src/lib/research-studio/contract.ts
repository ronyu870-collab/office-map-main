import { observeBusinessReading } from '@/src/utils/businessReadingAudit';
import type { ReadingEntry } from '@/src/utils/readingAuditContext';

export type ReportKind =
  | 'quarterly-market'
  | 'occupier-editorial'
  | 'submarket-atlas'
  | 'building-dossier'
  | 'ai-research';

export type ReportAccessScope = 'admin-only' | 'authenticated' | 'public-gated-links';

export type ReportDataStatus = 'reported' | 'survey_sample' | 'illustrative' | 'forecast_total';

export type ReportSceneMeta = Readonly<{
  id: string;
  shortLabel: string;
  fullLabel: string;
  question?: string;
}>;

export type ReportDataProvenance = Readonly<{
  status: ReportDataStatus;
  scopeStatement: string;
  sampleBoundary?: string;
  sourceLabel: string;
  limitations: readonly string[];
}>;

export type ReportDocumentDescriptor = Readonly<{
  id: string;
  edition: string;
  kind: ReportKind;
  moduleName: 'quarterly-research' | 'occupier-insights' | 'map' | 'intelligence';
  readingEntry: ReadingEntry;
  title: string;
  shortTitle: string;
  accessScope: ReportAccessScope;
  scenes: readonly ReportSceneMeta[];
  provenance: ReportDataProvenance;
  evidenceDigest?: string;
}>;

/**
 * Shared explicit-intent reading tracker for Research Studio reports.
 * Never logs hover/scroll noise; respects caller-supplied authentication guard.
 */
export function trackReportDisplayed(
  descriptor: ReportDocumentDescriptor,
  enabled: boolean,
  variant = 'v2_studio',
): void {
  if (!enabled) return;
  observeBusinessReading(
    'VIEW_RESEARCH_REPORT',
    descriptor.moduleName,
    {
      target_table: 'research_reports',
      target_id: descriptor.id,
      edition: descriptor.edition,
      report_kind: descriptor.kind,
      variant,
      observation: 'report_displayed',
    },
    descriptor.readingEntry,
  );
}

export function trackReportInteraction(
  descriptor: ReportDocumentDescriptor,
  enabled: boolean,
  section: string,
  control: string,
  variant = 'v2_studio',
): void {
  if (!enabled) return;
  const safeSection = section.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'overview';
  const safeControl = control.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'action';
  observeBusinessReading(
    'VIEW_RESEARCH_SECTION',
    descriptor.moduleName,
    {
      target_table: 'research_reports',
      target_id: descriptor.id,
      edition: descriptor.edition,
      report_kind: descriptor.kind,
      section: safeSection,
      control: safeControl,
      variant,
      observation: 'chapter_requested',
    },
    descriptor.readingEntry,
  );
}
