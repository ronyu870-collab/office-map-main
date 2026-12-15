import type { ResearchEdition, ResearchEditionId } from '@/src/config/quarterlyResearch';

export type ResearchDataStatus = 'reported' | 'illustrative' | 'forecast_total';

export type SubmarketMetricRow = {
  area: string;
  isCitywide: boolean;
  isCoreSubmarket: boolean;
  period: string;
  source: string;
  stock10kSqm: number | null;
  stockDisplay: string;
  rent: number | null;
  rentDisplay: string;
  rentQoqReported: string;
  rentYoyReported: string;
  vacancy: number | null;
  vacancyDisplay: string;
  vacancyQoqReported: string;
  vacancyYoyReported: string;
  vacancyQoqOriginal: number | null;
  priorRent: number | null;
  priorVacancy: number | null;
  priorStock10kSqm: number | null;
  /** Difference computed across disclosed periods; strictly separate from report-stated QoQ. */
  disclosedRentDiff: number | null;
  /** Percentage-point difference across disclosed periods; strictly separate from report-stated QoQ. */
  disclosedVacancyDiffPct: number | null;
  valueStatus: {
    rent: ResearchDataStatus;
    vacancy: ResearchDataStatus;
  };
};

export type HistoryPoint = {
  period: string;
  area: string;
  rent: number | null;
  vacancy: number | null;
  stock: number | null;
  supply: number | null;
  absorption: number | null;
  status: 'illustrative' | 'reported';
};

export type MapPathShape = {
  area: string;
  d: string;
  transform?: string;
  shape?: string;
};

export type LinkedBuildingPhoto = {
  id: string;
  caption: string;
  accessUrl: string;
};

export type LinkedBuildingMaterial = {
  id: string;
  title: string;
  kind: string;
  updatedAt: string | null;
};

export type LinkedBuildingAsset = {
  buildingId: string;
  buildingName: string;
  submarket: string | null;
  district: string | null;
  grade: string | null;
  address: string | null;
  totalAreaSqm: number | null;
  matchReason: 'exact' | 'id';
  dossierAvailable: boolean;
  photos: LinkedBuildingPhoto[];
  materials: LinkedBuildingMaterial[];
  mapHref: string | null;
};

export type FocusProjectItem = {
  id: string;
  zone: 'cbd' | 'lize' | 'canal';
  code: string | null;
  name: string;
  deliveryYear: string | null;
  linkedBuilding: LinkedBuildingAsset | null;
};

export type FlagshipEvidenceSummary = {
  version: 'evidence-package/1';
  packageId: string;
  digest: string;
  verified: boolean;
  classification: 'public' | 'internal' | 'confidential' | 'restricted';
  itemCount: number;
  reportedCount: number;
  illustrativeCount: number;
  forecastTotalCount: number;
  permissionRevision: string;
};

export type QuarterlyFlagshipPayload<Edition extends ResearchEditionId = ResearchEdition> = {
  edition: Edition;
  sectionTitles: { history: string; spatial: string };
  title: string;
  shortTitle: string;
  previousId: string;
  previousShortTitle: string;
  scope: string;
  sourceVersion: string;
  sourceLabel: string;
  sourceSha256: string;
  reportFile: string;
  headline: string;
  intro: string;
  editorialSource: string;
  coreAreas: string[];
  defaultRegions: [string, string];
  citySummary: {
    absorption: number | null;
    absorptionPrevious: number | null;
    absorptionYtd: number | null;
    supply: number | null;
    source: string;
    rent: number | null;
    rentDisplay: string;
    rentQoqReported: string;
    rentYoyReported: string;
    vacancy: number | null;
    vacancyDisplay: string;
    vacancyQoqReported: string;
    vacancyYoyReported: string;
    stock10kSqm: number | null;
    stockDisplay: string;
    priorRent: number | null;
    priorVacancy: number | null;
    priorStock10kSqm: number | null;
    priorRentDisplay: string | null;
    priorVacancyDisplay: string | null;
  };
  stock: {
    total: number | null;
    gradeA: number | null;
    premium: number | null;
    regular: number | null;
    gradeB: number | null;
    unit: string;
    source: string;
    note: string;
    shares: Array<{ area: string; sharePct: number }>;
  };
  metrics: SubmarketMetricRow[];
  priorDisclosed: SubmarketMetricRow[];
  history: {
    periods: string[];
    historyEnd: string;
    reportedStartPeriod: string;
    citySeries: HistoryPoint[];
    submarketSeries: Record<string, HistoryPoint[]>;
    provenanceNote: string;
  };
  mapGeometry: {
    source: string;
    note: string;
    viewBox: string;
    paths: MapPathShape[];
  };
  gradeB: {
    headers: string[];
    rows: string[][];
    source: string;
    note: string;
  };
  industry: {
    period: string;
    basis: string;
    source: string;
    scopeNote: string;
    items: Array<{ name: string; value: number; status: ResearchDataStatus }>;
  };
  forecast: {
    unit: string;
    years: string[];
    seriesA: number[];
    seriesAB: number[];
    sharesA: Array<{ area: string; pct: number }>;
    sharesAB: Array<{ area: string; pct: number }>;
    source: string;
    note: string;
  };
  projects: {
    cbd: {
      source: string;
      note: string;
      items: FocusProjectItem[];
    };
    lize: {
      source: string;
      note: string;
      items: FocusProjectItem[];
    };
    canal: {
      source: string;
      note: string;
      observationPeriod: string;
      stock: number | null;
      rentDaily: number | null;
      vacancy: number | null;
      items: FocusProjectItem[];
    };
  };
  conclusions: {
    headline: string;
    analysis: string;
    threePoints: Array<{ label: string; text: string }>;
  };
  macro: {
    source: string;
    period: string;
    items: Array<{ indicator: string; value: string; change: string; period: string }>;
  };
  unitNotes: Record<string, string>;
  limitations: string[];
  disclaimer: string;
  availability: Record<string, boolean>;
  evidence: FlagshipEvidenceSummary;
  publication?: {
    subtitle: string;
    executiveSummary: string;
    commentaryMarkdown: string;
    coverImageUrl: string | null;
  };
  metricGroups?: Array<{ label: string; rows: SubmarketMetricRow[] }>;
  representativeBuildings?: LinkedBuildingAsset[];
  assetLinkStatus: 'linked' | 'unavailable';
};
