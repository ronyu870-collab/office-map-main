import type { ReportDataProvenance } from './contract';

export type PeriodKind =
  | 'quarter'
  | 'year_to_date'
  | 'point_in_time'
  | 'reported_year'
  | 'remaining_year'
  | 'full_year'
  | 'series'
  | 'unconfirmed';

/** 数据性质沿用 status。核对结果只描述这条数据的使用边界。 */
export type DataProvenance = ReportDataProvenance & Readonly<{
  edition: string;
  observationPeriod: string | null;
  comparisonPeriod: string | null;
  periodKind: PeriodKind;
  unit: string;
  review: 'accepted' | 'pending' | 'not_comparable';
  sourceRefs: readonly string[];
}>;

type PitchEligible = DataProvenance & Readonly<{
  status: Exclude<DataProvenance['status'], 'illustrative'>;
  review: 'accepted';
}>;

type Restricted = DataProvenance & (
  | { readonly status: 'illustrative' }
  | { readonly review: Exclude<DataProvenance['review'], 'accepted'> }
);

export type ResearchUnit<T> = Readonly<{
  id: string;
  title: string;
  data: T;
}> & (
  | Readonly<{ provenance: PitchEligible; outputs: readonly ('reading' | 'print' | 'pitch')[] }>
  | Readonly<{ provenance: Restricted; outputs: readonly ('reading' | 'print')[] }>
);
