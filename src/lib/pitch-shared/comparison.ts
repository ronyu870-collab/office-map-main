import { z } from 'zod';
import { FIELD_MAP } from '@/src/lib/comparisonFields';
import { MAX_COMPARE_SELECTION } from '@/src/lib/compareReadContract';

export const comparisonSchema = z.strictObject({
  targetId: z.uuid().optional(),
  fields: z.array(z.string().max(64).refine(key => FIELD_MAP.has(key))).max(FIELD_MAP.size)
    .refine(keys => new Set(keys).size === keys.length),
  periods: z.array(z.string().regex(/^\d{4}-Q[1-4]$/).nullable()).min(1).max(MAX_COMPARE_SELECTION),
});
export type ComparisonFocus = z.infer<typeof comparisonSchema>;

export function matchesComparison(ids: string[], focus: ComparisonFocus) {
  return ids.length === focus.periods.length && (!focus.targetId || ids.includes(focus.targetId));
}

export const buildingHandoffSchema = z.strictObject({
  kind: z.literal('buildings'),
  buildingIds: z.array(z.uuid()).min(1).max(20).refine(ids => new Set(ids).size === ids.length),
  comparison: comparisonSchema.optional(),
}).refine(source => !source.comparison || matchesComparison(source.buildingIds, source.comparison));

const quarterlyFields = {
  net_effective_rent: 'netEffectiveRent', vacant_area: 'vacantArea', total_area: 'totalArea',
  building_height: 'height', building_floors: 'floors', parking_total: 'parking',
} as const;
export function comparisonQuarterFields(focus: ComparisonFocus) {
  const requested = new Set(focus.fields);
  if (requested.has('vacancy_rate')) {
    requested.add('total_area');
    requested.add('vacant_area');
  }
  return Object.entries(quarterlyFields).filter(([key]) => requested.has(key)).map(([,field]) => field);
}

const resultFields: Record<string, string> = { ...quarterlyFields,
  name_cn: 'name', submarket: 'submarket', grade: 'grade', vacancy_rate: 'vacancy' };
export const comparisonResultKey = (key: string) => resultFields[key];

export function caseCompareHref(ids: string[], project: string) {
  if (!ids.length) return;
  if (ids.length > MAX_COMPARE_SELECTION) {
    const params = new URLSearchParams({ source: 'intelligence', v: '1', caseProject: project });
    ids.forEach(id => params.append('candidate', id));
    return '/map?' + params;
  }
  const first = ids[0];
  return '/compare?' + new URLSearchParams({ buildingId: first, competitors: ids.filter(id => id !== first).join(','),
    caseProject: project, returnTo: '/intelligence/pitch?project=' + project });
}
