import 'server-only';
import type { z } from 'zod';
import {
  delivery, numericFields, projectResultRows, queryLatestFormalPeriods, queryMarket, queryProject,
  type BusinessQueryContext, type NumericField, type QueryPlan,
} from '@/src/lib/business-core';
import { profileFields } from '@/src/lib/intelligence/business/protocol';
import { businessCapabilities } from '@/src/lib/intelligence/business/research';
import type { ResultCell } from '@/src/lib/intelligence/query/result';
import { resultBarChart } from './barChart';
import { readDigest, requireCatalog } from './project';
import type { toolSchemas } from './schemas';

const coreFields = ['submarket', 'grade', 'completionYear', 'standardFloorArea', 'height', 'floors', 'parking',
  'metro', 'leed', 'propertyManagement', 'hvac', 'delivery'] as const;
const quarterFields: NumericField[] = ['netEffectiveRent', 'totalArea', 'vacantArea'];

export async function compareBuildings(context: BusinessQueryContext, input: z.infer<typeof toolSchemas.compare_buildings>) {
  const buildingIds = input.building_ids.map(id => id.toLowerCase());
  const scope: QueryPlan['scope'] = { inventory: 'tracked', buildingIds };
  const requestedFields = [...new Set(input.fields ?? coreFields)];
  async function readDossiers() {
    let fields = requestedFields;
    if (!input.fields) {
      const { actor } = await requireCatalog(context);
      const grants = await businessCapabilities(context.client, actor, context.request.signal);
      if (!('modules' in grants) || !grants.modules.includes('profile')) throw new Error('QUERY_DENIED');
      fields = requestedFields.filter(field => grants.profileFields.includes(field));
    }
    if (!fields.length) throw new Error('QUERY_DENIED');
    return queryProject(context, { tool: 'query_building_dossier', buildingIds, fields });
  }
  async function readQuarter() {
    const latest = input.period ? undefined : await queryLatestFormalPeriods(context, scope, [quarterFields]);
    if (latest?.availability.truncated) throw new Error('NO_FORMAL_PERIOD');
    const period = input.period ?? latest?.latestFormal ?? null;
    const market = await queryMarket(context, { operation: 'list', scope, period, fields: period ? quarterFields : [] });
    return { period, market };
  }
  const [dossiers, { period, market }] = await Promise.all([readDossiers(), readQuarter()]);
  const columns = [
    { key: 'name', label: '楼宇名称', unit: null },
    { key: 'submarket', label: '子市场', unit: null },
    { key: 'grade', label: '等级', unit: null },
    ...quarterFields.map(key => ({ key, label: numericFields[key].label, unit: numericFields[key].unit })),
    { key: 'vacancy', label: '空置率', unit: 'ratio' },
    ...requestedFields.filter(key => key !== 'submarket' && key !== 'grade').map(key => ({
      key, label: profileFields[key][0], unit: profileFields[key][1],
    })),
  ];
  const dossierById = new Map(dossiers.result.table.rows.map(row => [row.entityId, row.cells]));
  const marketById = new Map(market.result.table.rows.map(row => [row.entityId, row.cells]));
  const missing: ResultCell = { kind: 'unknown', state: 'missing', reason: 'comparison_field_missing', sourceIds: [] };
  const rows = buildingIds.filter(id => dossierById.has(id) || marketById.has(id)).map(entityId => ({
    entityId, cells: Object.fromEntries(columns.map(({ key }) => [
      key, dossierById.get(entityId)?.[key] ?? marketById.get(entityId)?.[key] ?? missing,
    ])),
  }));
  const evidence = [...dossiers.evidence.evidence, ...market.evidence.evidence];
  const policy = { ...evidence[0].accessPolicy, exportAllowedAtRead: evidence.every(item => item.accessPolicy.exportAllowedAtRead) };
  const result = projectResultRows({
    ...dossiers.result, dataVersion: readDigest([dossiers.result.dataVersion, market.result.dataVersion]),
    scopeFingerprint: readDigest([dossiers.result.scopeFingerprint, market.result.scopeFingerprint]),
    parameters: { ...dossiers.result.parameters, businessTool: 'compare_buildings', buildingIds, fields: requestedFields, period },
    table: { id: 'compare_buildings', columns, rows },
    sources: [...new Map([...dossiers.result.sources, ...market.result.sources].map(source => [source.id, source])).values()],
    limitations: [...new Set([...dossiers.result.limitations, ...market.result.limitations,
      ...(!period ? ['所选楼宇暂无共同指标覆盖的正式季度。'] : []),
    ])],
  }, rows);
  const metric = columns.find(({ key, unit }) => unit && rows.filter(row => row.cells[key]?.kind === 'number').length >= 2);
  return {
    ...delivery(result, policy, { sourceType: 'compare_buildings', observedAt: market.evidence.evidence[0].observedAt, period, metric: 'compare_buildings' }),
    additionalEvidence: evidence,
    chart: metric && resultBarChart(result, metric.key, 'horizontal', `楼宇${metric.label}对比`),
  };
}
