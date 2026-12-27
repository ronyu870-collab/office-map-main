import type { ResearchEdition } from '@/src/config/quarterlyResearch';
import type { DataProvenance, ResearchUnit } from '@/src/lib/research-studio/researchUnit';
import type { FocusProjectItem } from '../flagshipTypes';

export type OfficialMetric = Readonly<{
  area: string;
  period: string;
  isCitywide: boolean;
  isCoreSubmarket: boolean;
  source: string;
  rent: number | null;
  rentQoqPct: number | null;
  rentYoyPct: number | null;
  stock10kSqm: number | null;
  vacancy: number | null;
  vacancyQoqPp: number | null;
  vacancyYoyPp: number | null;
}>;

export type SubmarketLevel = Pick<OfficialMetric, 'area' | 'period' | 'vacancy' | 'source'> & {
  vacancyDisplay: string;
  rank: number | null;
};

export type CityObservation = Pick<OfficialMetric, 'period' | 'rent' | 'vacancy' | 'stock10kSqm'> & {
  absorption: number | null;
  supply: number | null;
  newProjects: number | null;
  supplyDisplay: string;
  sourceRefs: readonly string[];
};

export type VacancyReview = Readonly<{
  area: string;
  reportedText: string | null;
  reportedPp: number | null;
  priorVacancy: number | null;
  currentVacancy: number | null;
  disclosedDifferencePp: number | null;
  gapPp: number | null;
  approvedPp: number | null;
  status: 'pending' | 'accepted';
  sourceRefs: readonly string[];
}>;

export type ForecastPeriod = Extract<DataProvenance['periodKind'],
  'remaining_year' | 'full_year' | 'unconfirmed' | 'reported_year'>;
export type ForecastScope = 'gradeA' | 'combined';
export type EditionReview = Readonly<{
  edition: ResearchEdition;
  status: 'pending' | 'accepted';
  vacancyRanking: 'paused' | 'available';
  vacancyChanges: readonly VacancyReview[];
  currentYear: Readonly<Record<ForecastScope, ForecastPeriod>>;
}>;

type OfficialUnit<T, S extends 'reported' | 'forecast_total' = 'reported'> = ResearchUnit<T> & {
  provenance: DataProvenance & { status: S };
};

type ForecastBase = OfficialUnit<number | null, 'forecast_total'> & {
  scope: ForecastScope;
  year: string;
};

export type ChartForecast = ForecastBase & {
  period: Exclude<ForecastPeriod, 'unconfirmed'>;
  provenance: { review: 'accepted' };
};

export type AppendixForecast = ForecastBase & {
  period: 'unconfirmed';
  outputs: readonly [];
  provenance: { review: 'pending'; observationPeriod: null };
};

type ProjectGroup = { source: string; items: readonly FocusProjectItem[] };

export type OfficialReport = Readonly<{
  edition: ResearchEdition;
  title: string;
  scope: string;
  sourceLabel: string;
  coreAreas: readonly string[];
  defaultRegions: readonly string[];
  rentDefinition: string;
  metrics: readonly OfficialMetric[];
  submarketLevels: readonly SubmarketLevel[];
  regionalAbsorption: {
    period: ResearchEdition;
    unit: '千㎡';
    rows: readonly { area: string; value: number | null }[];
  };
  review: EditionReview;
  cityComparison: {
    current: CityObservation;
    previous: CityObservation;
    absorptionYtd: number | null;
  };
  stock: {
    source: string;
    unit: '万㎡';
    total: number | null;
    gradeA: number | null;
    premium: number | null;
    regular: number | null;
    gradeB: number | null;
    gradeAIncludesPremium: true;
    note: string;
  };
  gradeB: OfficialUnit<{
    columns: readonly string[];
    rows: readonly {
      area: string;
      stock10kSqm: number | null;
      rent: number | null;
      reportedRentQoqPct: number | null;
      reportedRentYoyPct: number | null;
      vacancy: number | null;
      reportedVacancyQoqPp: number | null;
      reportedVacancyYoyPp: number | null;
    }[];
  }>;
  industry: OfficialUnit<{
    items: readonly { name: string; value: number | null }[];
    selected: readonly { name: string; value: number | null }[];
    selectedTotal: number | null;
  }>;
  forecast: { chart: readonly ChartForecast[]; appendix: readonly AppendixForecast[] };
  projects: {
    assetLinkStatus: 'linked' | 'unavailable';
    cbd: ProjectGroup & { note: string };
    lize: ProjectGroup & { note: string };
    canal: ProjectGroup & {
      observationPeriod: string | null;
      deliveredLeasableOfficeArea10kSqm: number | null;
      averageTransactionPricePerSqmDay: number | null;
      vacancy: number | null;
      summary: string;
    };
  };
  macro: { source: string; items: readonly {
    indicator: string; value: string; change: string; observationPeriod: string;
  }[] };
}>;

export type HistoryPoint<S extends 'illustrative' | 'reported'> = Readonly<{
  period: string;
  area: string;
  status: S;
  rent: number | null;
  vacancy: number | null;
  stock: number | null;
  absorption: number | null;
  supply: number | null;
}>;

type HistorySegment<S extends 'illustrative' | 'reported'> = Readonly<{
  periods: readonly string[];
  citySeries: readonly HistoryPoint<S>[];
  submarketSeries: Readonly<Record<string, readonly HistoryPoint<S>[]>>;
}>;

/** 两段独立交付，不能把图中的示意点当作正式披露或补入对照。 */
export type IllustrativeHistory = Readonly<{
  edition: ResearchEdition;
  illustrative: HistorySegment<'illustrative'>;
  reported: HistorySegment<'reported'>;
  illustrativeEnd: string;
  reportedStart: string;
  historyEnd: ResearchEdition;
  note: string;
  outputs: readonly ['reading'];
}>;
