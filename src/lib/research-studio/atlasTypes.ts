import type { ResearchMarketType } from '@/src/app/map/model/submarketResearchPresentation';

export type AtlasEvidenceSummary = {
  version: 'evidence-package/1';
  packageId: string;
  digest: string;
  verified: boolean;
  itemCount: number;
  permissionRevision: string;
};

export type AtlasBuildingRow = {
  id: string;
  name: string;
  submarket: string;
  district: string | null;
  grade: string | null;
  productType: 'office' | 'park' | 'other';
  address: string | null;
  completionYear: string | null;
  totalAreaSqm: number | null;
  latestPeriod: string | null;
  rent: number | null;
  vacancyRate: number | null;
  leed: string | null;
  photoCount: number;
};

export type SubmarketAtlasEntry = {
  submarket: string;
  marketType: ResearchMarketType;
  tier: 'core' | 'emerging_park';
  buildingCount: number;
  officeCount: number;
  parkCount: number;
  totalStockSqm: number | null;
  latestPeriod: string | null;
  avgRent: number | null;
  rentSampleCount: number;
  avgVacancyRate: number | null;
  vacancySampleCount: number;
  sampleStatus: 'sufficient' | 'sparse' | 'empty';
  futureSupplyCount: number;
  futureSupplySqm: number | null;
  profilePublished: boolean;
  positioning: string;
  headline: string;
  overview: string;
  industries: string;
  transport: string;
  policies: Array<{ title: string; issuer: string; summary: string; asOf: string }>;
  insights: Array<{ title: string; body: string; author: string; asOf: string }>;
  buildings: AtlasBuildingRow[];
};

export type BeijingSubmarketAtlasPayload = {
  generatedAt: string;
  totalSubmarkets: number;
  totalBuildings: number;
  officeBenchmark: {
    avgRent: number | null;
    avgVacancyRate: number | null;
    sampleBuildings: number;
  };
  parkBenchmark: {
    avgRent: number | null;
    avgVacancyRate: number | null;
    sampleBuildings: number;
  };
  submarkets: SubmarketAtlasEntry[];
  evidence: AtlasEvidenceSummary;
};

export type BuildingMetricHistoryPoint = {
  period: string;
  recordYear: number;
  recordQuarter: number;
  rent: number | null;
  vacancyRate: number | null;
  vacantAreaSqm: number | null;
  totalAreaSqm: number | null;
  dataSource: string | null;
};

export type BuildingDossierPhoto = {
  id: string;
  caption: string;
  accessUrl: string;
};

export type BuildingDossierMaterial = {
  id: string;
  title: string;
  kind: string;
  createdAt: string | null;
};

export type BuildingPeerComparison = {
  submarket: string;
  productLabel: string;
  peerCount: number;
  submarketAvgRent: number | null;
  submarketAvgVacancyRate: number | null;
  rentDiffVsSubmarket: number | null;
  vacancyDiffVsSubmarketPct: number | null;
};

export type BuildingAssetDossierPayload = {
  generatedAt: string;
  building: {
    id: string;
    name: string;
    nameEn: string | null;
    submarket: string;
    district: string | null;
    grade: string | null;
    productType: 'office' | 'park' | 'other';
    address: string | null;
    completionYear: string | null;
    totalAreaSqm: number | null;
    leasableAreaSqm: number | null;
    leed: string | null;
    formerNames: string[];
  };
  latestOperating: {
    period: string | null;
    rent: number | null;
    vacancyRate: number | null;
    vacantAreaSqm: number | null;
    totalAreaSqm: number | null;
  };
  peerComparison: BuildingPeerComparison;
  history: BuildingMetricHistoryPoint[];
  brochureSpecs: {
    available: boolean;
    address: string | null;
    completionDate: string | null;
    gfaTotalSqm: number | null;
    gfaOfficeSqm: number | null;
    standardFloorAreaSqm: number | null;
    heightMeters: number | null;
    floorsAbove: number | null;
    floorsBelow: number | null;
    parkingSpaces: number | null;
    elevators: number | null;
    metro: string | null;
    propertyManagement: string | null;
    deliveryStandard: string | null;
    hvac: string | null;
    telecom: string | null;
    leed: string | null;
    well: string | null;
    greenStandard: string | null;
  };
  photos: BuildingDossierPhoto[];
  materials: BuildingDossierMaterial[];
  evidence: AtlasEvidenceSummary;
};
