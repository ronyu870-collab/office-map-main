import { normalizeMapSubmarket, submarketDatabaseNames as databaseNames } from '@/src/app/map/model/marketIdentity';

const normalized = (value: string) => value.normalize('NFKC').replace(/[\s·•._,，。()（）\-—/\\]+/g, '').toLowerCase();
export type BuildingIdentity = { id: string; name: string; submarket: string | null; aliases?: string[] };
/** Similarity offers candidates. Callers may opt in to unique suffix-stripped names. */
export function resolveBuildingCandidates(name: string, rows: BuildingIdentity[], exactAliases: { building_id: string }[] = [], projectAliases: { building_id: string }[] = [], allowShortName = false) {
  const target = normalized(name), byId = new Map(rows.map(row => [row.id, row]));
  const projects = [...new Set(projectAliases.map(row => row.building_id))].flatMap(id => byId.has(id) ? [byId.get(id)!] : []);
  if (projects.length) return { unique: null, candidates: projects, reason: 'project' as const };
  const exactIds = new Set(exactAliases.map(row => row.building_id));
  const exact = rows.filter(row => normalized(row.name) === target || row.aliases?.some(alias => normalized(alias) === target) || exactIds.has(row.id));
  if (exact.length === 1) return { unique: exact[0], candidates: exact, reason: 'exact' as const };
  if (exact.length > 1) return { unique: null, candidates: exact, reason: 'ambiguous' as const };
  const candidates = rows.filter(row => normalized(row.name).includes(target) || row.aliases?.some(alias => normalized(alias).includes(target)));
  const shortName = (value: string) => normalized(value).replace(/(?:大厦|写字楼|中心|广场|大楼|办公楼)$/, '');
  if (allowShortName && candidates.length === 1 && target.length >= 2 && shortName(candidates[0].name) === target)
    return { unique: candidates[0], candidates, reason: 'short_name' as const };
  return { unique: null, candidates, reason: 'candidate' as const };
}

export function normalizeSubmarket(value: unknown): string {
  return normalizeMapSubmarket(String(value ?? '').normalize('NFKC'));
}

export function submarketDatabaseNames(name: string): string[] {
  return databaseNames(normalizeSubmarket(name));
}

export type BuildingLookup = Readonly<{
  building_id?: string;
  name?: string;
  submarket?: string;
  allowShortName?: boolean;
}>;

/** The catalog and governed alias hits must already be scoped to the caller. */
export function resolveBuildingEntity(
  lookup: BuildingLookup,
  rows: readonly (BuildingIdentity & { nameEn?: string | null; nameCn?: string | null })[],
  exactAliases: { building_id: string }[] = [],
  projectAliases: { building_id: string }[] = [],
) {
  const market = lookup.submarket && normalizeSubmarket(lookup.submarket);
  const scoped = rows.filter(row => !market || normalizeSubmarket(row.submarket) === market).map(row => ({
    ...row,
    submarket: normalizeSubmarket(row.submarket) || null,
    aliases: [...(row.aliases ?? []), ...[row.nameEn, row.nameCn].filter((name): name is string => Boolean(name?.trim()))],
  }));
  if (lookup.building_id !== undefined) {
    const row = scoped.find(candidate => candidate.id.toLowerCase() === lookup.building_id?.trim().toLowerCase());
    return { unique: row ?? null, candidates: row ? [row] : [], reason: row ? 'id' as const : 'candidate' as const };
  }
  if (!lookup.name || !normalized(lookup.name)) return { unique: null, candidates: [], reason: 'candidate' as const };
  return resolveBuildingCandidates(lookup.name, scoped, exactAliases, projectAliases, lookup.allowShortName);
}
