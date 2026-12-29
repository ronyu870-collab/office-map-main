import type { PublicationVersion } from './publicationVersions';
import type { BrochureMatrix, EvidenceReference, ToolTablePayload } from '@/src/features/colliers-ai/client/types';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';

export type AiReportRichVisual = {
  id: string;
  turnIndex: number;
  toolName: string;
  label: string;
  chart?: ResultChart;
  charts?: ResultChart[];
  matrix?: BrochureMatrix;
  table?: ToolTablePayload;
  exportReference?: EvidenceReference;
  clientExportable?: boolean;
  limitations?: string[];
};

export type AiReportComposition =
  | 'submarket_comparison'
  | 'supply_outlook'
  | 'site_selection'
  | 'asset_comparison';

export type AiReportChartKind = 'comparison_bars' | 'supply_bars' | 'asset_rank';

export type AiReportKeyMetric = {
  label: string;
  value: string;
  subtext: string;
  tone?: 'brand' | 'warm' | 'sage' | 'neutral';
};

export type AiReportChartItem = {
  label: string;
  primaryValue: number | null;
  secondaryValue?: number | null;
  badge?: string;
  buildingId?: string;
};

export type AiReportSection = {
  id: string;
  title: string;
  body: string;
  question?: string;
  evidenceRefs: string[];
};

export type AiReportCitedBuilding = {
  id: string;
  name: string;
  submarket: string;
  grade: string | null;
  rent: number | null;
  vacancyRate: number | null;
  totalAreaSqm: number | null;
  latestPeriod: string | null;
};

export type AiReportSourceRecord = {
  id: string;
  table: string;
  label: string;
  period: string | null;
};

export type AiReportPitchTarget =
  | { kind: 'buildings'; buildingIds: string[] }
  | { kind: 'submarket'; key: string }
  | { kind: 'analysis-result'; id: string; resultId?: string };

export type AiWebReportPayload = {
  id: string;
  sourceKind: 'v2_conversation' | 'live_benchmark';
  composition: AiReportComposition;
  compositionLabel: string;
  question: string;
  headline: string;
  executiveSummary: string;
  generatedAt: string;
  dataVersion: string;
  keyMetrics: AiReportKeyMetric[];
  chart: {
    kind: AiReportChartKind;
    title: string;
    primaryLabel: string;
    primaryUnit: string;
    secondaryLabel?: string;
    secondaryUnit?: string;
    items: AiReportChartItem[];
  };
  richVisuals?: AiReportRichVisual[];
  sections: AiReportSection[];
  table: {
    title: string;
    columns: Array<{ key: string; label: string }>;
    rows: Array<{
      id: string;
      buildingId?: string;
      cells: Record<string, string | number | null>;
    }>;
  };
  citedBuildings: AiReportCitedBuilding[];
  pitchTarget: AiReportPitchTarget | null;
  limitations: string[];
  evidence: {
    version: 'evidence-package/1';
    packageId: string;
    digest: string;
    verified: boolean;
    itemCount: number;
    sources: AiReportSourceRecord[];
  };
};

export type AiReportListItem = {
  id: string;
  sourceKind: 'v2_conversation' | 'live_benchmark';
  composition: AiReportComposition;
  compositionLabel: string;
  title: string;
  question: string;
  updatedAt: string;
  tag: string;
};

export type QuarterlyEditionSummary = {
  publicationSource?: 'dynamic';
  keywords?: string[];
  title?: string;
  coverImageUrl?: string | null;
  edition: string;
  periodLabel: string;
  headline: string;
  summary: string;
  metrics: Array<{ label: string; value: string }>;
};

export type ResearchPublicationCategory = 'quarterly' | 'insights' | 'special' | 'atlas';

export type PublicationLink = { label: string; href: string };
export type PublicationMetric = { label: string; value: string };

export type ResearchPublicationVersion = PublicationLink & {
  id: PublicationVersion;
  /** 有审阅资格也不代表新版正文页已经开放。 */
  reviewOnly?: boolean;
};

export type ResearchPublicationEdition = {
  id: string;
  label: string;
  periodLabel: string;
  title?: string;
  headline: string;
  summary: string;
  keywords?: string[];
  metrics: PublicationMetric[];
  coverImageUrl?: string | null;
  href: string;
  compareHref?: string;
  versions?: ResearchPublicationVersion[];
  defaultVersionId?: PublicationVersion;
  compareOptions?: PublicationLink[];
};

export type ResearchPublicationItem = {
  id: string;
  category: ResearchPublicationCategory;
  categoryLabel: string;
  title: string;
  summary: string;
  href: string;
  periodLabel: string;
  keywords?: string[];
  featured?: boolean;
  heroImage?: string;
  heroImageAlt?: string;
  metrics?: PublicationMetric[];
  defaultEditionId?: string;
  editions?: ResearchPublicationEdition[];
  secondaryLink?: PublicationLink;
  archiveLinks?: PublicationLink[];
};

export type ResearchHubPayload = {
  generatedAt: string;
  userRole: string;
  canAccessQuarterly: boolean;
  publications?: ResearchPublicationItem[];
  quarterlyEditions?: QuarterlyEditionSummary[];
  /** 已锁定、非草稿楼宇指标的最新季度，独立于刊期。 */
  latestOfficialQuarter?: string | null;
  latestDataPeriod?: string | null;
  aiReports: AiReportListItem[];
  quickSubmarkets: string[];
  submarkets?: string[];
};
