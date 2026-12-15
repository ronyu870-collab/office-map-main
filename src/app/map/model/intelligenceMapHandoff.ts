import { BROKER_ID } from '@/src/lib/broker/links';
import type { SidebarFilterState } from '@/src/components/SidebarFilter';
import {
  MAP_DISTRICTS,
  MAP_LEEDS,
  MAP_SUBMARKETS,
  MAP_SUBMARKETS_SECONDARY,
} from './mapDomain';

const DEFAULT_PROJECT_TYPES = ['甲级写字楼', '乙级写字楼', '产业园区'] as const;
const HANDOFF_VERSION = '1';
type MapCapability = 'location' | 'rent' | 'grade';
const ALLOWED_CAPABILITY_KEYS = new Set<MapCapability>(['location', 'rent', 'grade']);

export type IntelligenceMapRouteState = {
  source: 'intelligence';
  candidateIds?: string[];
  caseProject?: string;
  filterState: SidebarFilterState;
  appliedCapabilities: MapCapability[];
};

type SearchParamReader = Pick<URLSearchParams, 'get' | 'getAll'>;

type ParsedOptionalNumber = {
  valid: boolean;
  value: number | null;
};

function unique(values: string[]) {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))];
}

function defaultFilterState(): SidebarFilterState {
  return {
    districts: [...MAP_DISTRICTS],
    submarkets: [...MAP_SUBMARKETS, ...MAP_SUBMARKETS_SECONDARY],
    leeds: [...MAP_LEEDS],
    projectTypes: [...DEFAULT_PROJECT_TYPES],
    showBoundaries: false,
    subwayLine: null,
    subwayStation: null,
    subwayDistance: 1000,
    numericFilters: [],
    showFutureSupply: false,
    futureSupplyGrades: ['A', 'B', 'BP'],
    futureSupplyYears: ['2026', '2027', '2028', '2029AndAfter', 'noDate'],
  };
}

function parseOptionalNumber(value: string | null): ParsedOptionalNumber {
  if (value === null) return { valid: true, value: null };
  if (!value.trim()) return { valid: false, value: null };
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 5000) return { valid: false, value: null };
  return { valid: true, value: parsed };
}

function parseRepeatedValues(reader: SearchParamReader, key: string, allowed: readonly string[]): string[] | null {
  const raw = unique(reader.getAll(key));
  const allowedSet = new Set(allowed);
  if (raw.some(value => !allowedSet.has(value))) return null;
  return raw;
}

export function parseIntelligenceMapHandoff(reader: SearchParamReader): IntelligenceMapRouteState | null {
  if (reader.get('source') !== 'intelligence' || reader.get('v') !== HANDOFF_VERSION) return null;

  const candidateIds = unique(reader.getAll('candidate'));
  if (candidateIds.length > 20 || candidateIds.some(id => !BROKER_ID.test(id))) return null;
  const districts = parseRepeatedValues(reader, 'district', MAP_DISTRICTS);
  const submarkets = parseRepeatedValues(reader, 'submarket', [...MAP_SUBMARKETS, ...MAP_SUBMARKETS_SECONDARY]);
  const projectTypes = parseRepeatedValues(reader, 'projectType', DEFAULT_PROJECT_TYPES);
  if (!districts || !submarkets || !projectTypes) return null;
  if (districts.length > 0 && submarkets.length > 0) return null;

  const rentMinResult = parseOptionalNumber(reader.get('rentMinMonthly'));
  const rentMaxResult = parseOptionalNumber(reader.get('rentMaxMonthly'));
  if (!rentMinResult.valid || !rentMaxResult.valid) return null;
  const rentMin = rentMinResult.value;
  const rentMax = rentMaxResult.value;
  if (rentMin !== null && rentMax !== null && rentMin > rentMax) return null;

  const filterState = defaultFilterState();
  if (districts.length > 0) filterState.districts = districts;
  if (submarkets.length > 0) filterState.submarkets = submarkets;
  if (projectTypes.length > 0) filterState.projectTypes = projectTypes;
  if (rentMin !== null) {
    filterState.numericFilters.push({ id: 'intelligence-rent-min', field: 'net_effective_rent', operator: '>=', value: rentMin });
  }
  if (rentMax !== null) {
    filterState.numericFilters.push({ id: 'intelligence-rent-max', field: 'net_effective_rent', operator: '<=', value: rentMax });
  }

  const appliedCapabilities = unique(reader.getAll('cap'))
    .filter((key): key is MapCapability => ALLOWED_CAPABILITY_KEYS.has(key as MapCapability));

  const hasRealFilter = districts.length > 0 || submarkets.length > 0 || projectTypes.length > 0 || rentMin !== null || rentMax !== null;
  if (!candidateIds.length && !hasRealFilter && !BROKER_ID.test(reader.get('building') ?? '')) return null;

  return {
    source: 'intelligence',
    ...(candidateIds.length ? { candidateIds } : {}),
    ...(candidateIds.length && BROKER_ID.test(reader.get('caseProject') ?? '') ? { caseProject: reader.get('caseProject')! } : {}),
    filterState,
    appliedCapabilities,
  };
}
