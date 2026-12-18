import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authorizeScopedPlan, loadDataAuthority, readQuerySnapshots } from '../authority';
import { normalizeSubmarket, resolveBuildingEntity } from '../entities';
import { officeGrade } from '../semantics';
import { profileFieldNames } from '../../intelligence/business/protocol';

import { knowledgeAccess } from '../../intelligence/knowledge/research';
import { documentSchema } from '../../intelligence/knowledge/protocol';
import { BUILDING_PHOTO_TABLE, photoSummaries } from '../../building-photos/model';
import { accessPolicy, businessIdentity, delivery, queryProject, type BusinessQueryContext, type QueryPlan, type QueryResult } from './index';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const profileFieldSchema = z.enum(profileFieldNames);

const text = (value: string) => ({ kind: 'text' as const, value, sourceIds: [] });

// Only a single, authenticated SDK step may share a catalog snapshot. Each read
// still checks current grants before reuse and again before releasing evidence.
type CatalogBatch = {
  snapshots: Map<string, ReturnType<typeof readQuerySnapshots>>;
  aliases: Map<string, Promise<Map<string, string[]>>>;
};
const catalogBatches = new WeakMap<object, CatalogBatch>();
function catalogBatch(context: BusinessQueryContext): CatalogBatch | undefined {
  if (!context.catalogBatch) return;
  let batch = catalogBatches.get(context.catalogBatch);
  if (!batch) {
    batch = { snapshots: new Map(), aliases: new Map() };
    catalogBatches.set(context.catalogBatch, batch);
  }
  return batch;
}

async function loadCatalog(context: BusinessQueryContext, scope: QueryPlan['scope']) {
  const { client, request: { signal } } = context;
  const actor = await businessIdentity(context);
  const authority = await loadDataAuthority(client, actor, signal);
  const plan = { operation: 'list', fields: [], period: null, scope } as const satisfies QueryPlan;
  authorizeScopedPlan(plan, authority);
  const batch = catalogBatch(context);
  const key = hash([actor.actorId, actor.effectiveUserId, actor.sessionId, authority.permissionRevision, authority.policyVersion, scope]);
  const pending = batch?.snapshots.get(key) ?? readQuerySnapshots(client, actor, authority, plan, signal);
  batch?.snapshots.set(key, pending);
  const [snapshot] = await pending;
  return { actor, authority, rows: snapshot.rows, version: snapshot.dataVersion, key };
}

const submarketAliases: Readonly<Record<string, string>> = {
  'financial street': '金融街', 'beijing financial street': '金融街', 'central business district': 'CBD',
  'zhongguancun': '中关村', 'wangjing-jiuxianqiao': '望京-酒仙桥', 'wangjing jiuxianqiao': '望京-酒仙桥',
  'lufthansa': '燕莎', 'dongzhimen': '东城商务区', 'east second ring': '东城商务区', 'yizhuang': '亦庄',
  'olympic area': '亚奥', 'lishuiqiao': '立水桥', 'lize': '丽泽', 'tongzhou': '通州',
  望京: '望京-酒仙桥', 酒仙桥: '望京-酒仙桥', 望京酒仙桥: '望京-酒仙桥', 望酒: '望京-酒仙桥', wangjing: '望京-酒仙桥', jiuxianqiao: '望京-酒仙桥',
  国贸: 'CBD', cbd: 'CBD', 中关村: '中关村', 金融街: '金融街', 燕莎: '燕莎', 东二环: '东城商务区', 东直门: '东城商务区',
  亚奥: '亚奥', 奥运村: '亚奥', 丽泽: '丽泽', 丽泽金融: '丽泽', 丽泽金融商务区: '丽泽', 上地: '上地',
  亦庄: '亦庄', 北京经开区: '亦庄', 北清路: '北清路', 东城: '东城商务区', 东城商务区: '东城商务区',
  通州: '通州', 运河商务区: '通州', 运河: '通州', 丰台科技园: '丰台科技园', 丰科: '丰台科技园', 玉渊潭: '玉渊潭',
};
export function canonicalBusinessSubmarket(name: string) {
  const normalized = name.normalize('NFKC').trim().replace(/\s+/g, ' ');
  const base = normalized.replace(/(?:商圈|商务区|片区|板块|区域)$/, '').trim();
  const key = base.toLowerCase();
  return normalizeSubmarket(Object.hasOwn(submarketAliases, key) ? submarketAliases[key] : base);
}

const submarketMatchKey = (name: string) => name.replace(/[\s·\-]+/g, '').toLowerCase();

export async function queryEntityResolution(context: BusinessQueryContext, input: {
  name: string; kind: 'building' | 'submarket'; submarket?: string;
}) {
  const { client, request: { signal } } = context;
  const queryScope = { inventory: 'tracked', ...(input.submarket && { submarkets: [canonicalBusinessSubmarket(input.submarket)] }) } as const;
  const { actor, authority, rows, version, key } = await loadCatalog(context, { ...queryScope });
  const name = input.name.normalize('NFKC').trim();
  const buildings = rows.map(row => ({ id: row.id, name: row.name, submarket: row.dimensions?.submarket?.value ?? null }));
  let candidates: { id: string; name: string; submarket: string | null }[] = [];
  let reason: string;
  if (input.kind === 'submarket') {
    const market = canonicalBusinessSubmarket(name);
    const markets = new Set(buildings.map(row => canonicalBusinessSubmarket(row.submarket ?? '')).filter(Boolean));
    const target = submarketMatchKey(market);
    const matches = markets.has(market) ? [market]
      : target ? [...markets].filter(candidate => submarketMatchKey(candidate).includes(target)).sort() : [];
    candidates = matches.map(match => ({ id: match, name: match, submarket: match }));
    reason = matches.length === 1 ? 'exact' : matches.length ? 'candidate' : 'missing';
  } else {
    const aliasPairs = await Promise.all([
      client.from('lease_building_name_map').select('building_id').eq('market_code', 'BJ').eq('alias_name', name)
        .in('verification_status', ['AUTO_VERIFIED', 'MANUAL_VERIFIED']).limit(100).abortSignal(signal),
      client.from('lease_building_project_map').select('building_id').eq('market_code', 'BJ').eq('alias_name', name)
        .in('verification_status', ['AUTO_VERIFIED_PROJECT', 'MANUAL_VERIFIED_PROJECT']).limit(100).abortSignal(signal),
    ]);
    if (aliasPairs.some(pair => pair.error || (pair.data?.length ?? 0) >= 100)) throw new Error('QUERY_READ_UNAVAILABLE');
    const batch = catalogBatch(context);
    let aliasesPromise = batch?.aliases.get(key);
    if (!aliasesPromise) {
      aliasesPromise = (async () => {
        const map = new Map<string, string[]>();
        for (let offset = 0; offset < buildings.length; offset += 300) {
          const ids = buildings.slice(offset, offset + 300).map(row => row.id);
          const [catalog, brochures] = await Promise.all([
            client.from('buildings').select('id,former_names').in('id', ids).abortSignal(signal),
            authority.grants.includes('query:brochure')
              ? client.from('building_brochure_data').select('building_id,name_cn,name_en').in('building_id', ids).limit(1000).abortSignal(signal)
              : null,
          ]);
          if (catalog.error || brochures?.error || (brochures?.data?.length ?? 0) >= 1000) throw new Error('QUERY_READ_UNAVAILABLE');
          for (const row of catalog.data ?? []) map.set(row.id, row.former_names ?? []);
          for (const row of brochures?.data ?? []) {
            const names = [row.name_cn, row.name_en].filter((value): value is string => typeof value === 'string');
            map.set(row.building_id, [...(map.get(row.building_id) ?? []), ...names]);
          }
        }
        return map;
      })();
      batch?.aliases.set(key, aliasesPromise);
    }
    const aliases = await aliasesPromise;
    const resolved = resolveBuildingEntity({ name, allowShortName: true }, buildings.map(row => ({ ...row, aliases: aliases.get(row.id) })),
      aliasPairs[0].data ?? [], aliasPairs[1].data ?? []);
    candidates = resolved.candidates.slice(0, 30).map(row => ({ id: row.id, name: row.name, submarket: row.submarket }));
    reason = candidates.length ? resolved.reason : 'missing';
  }
  const current = await loadDataAuthority(client, actor, signal);
  if (current.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
  const dataVersion = hash([version, candidates, reason]);
  const result: QueryResult = {
    resultId: randomUUID(), createdAt: new Date().toISOString(), dataVersion, snapshotId: version, scopeFingerprint: hash(input),
    registryVersion: 'business-entity/1', operation: 'list', parameters: { ...input, resolution: reason }, analysis: null, sources: [],
    table: { id: 'entities', columns: [{ key: 'name', label: '名称', unit: null }, { key: 'submarket', label: '子市场', unit: null }],
      rows: candidates.map(row => ({ entityId: row.id, cells: { name: text(row.name), submarket: row.submarket ? text(row.submarket)
        : { kind: 'unknown', state: 'missing', reason: 'submarket_missing', sourceIds: [] } } })) },
    limitations: reason === 'exact' || reason === 'short_name' ? [] : ['候选仅用于消歧，无唯一匹配时请确认名称。'],
  };
  return delivery(result, accessPolicy(actor, { ...authority, classification: 'internal', exportAllowedAtRead: false }),
    { sourceType: 'authorized-entity-catalog', observedAt: null, period: null, metric: 'entity_resolution' });
}

export async function narrowCatalogScope(context: BusinessQueryContext, scope: QueryPlan['scope'], options: {
  grade?: 'a' | 'b' | 'park'; districts?: string[]; metro?: string; certification?: string;
}): Promise<QueryPlan['scope'] | null> {
  if (!options.grade && !options.districts?.length && !options.metro && !options.certification) return scope;
  const { rows, authority, actor } = await loadCatalog(context, scope);
  let ids = rows.filter(row => !options.grade || officeGrade(row.dimensions?.grade?.value) === options.grade).map(row => row.id);
  if (options.districts?.length) {
    const eligible: string[] = [];
    for (let start = 0; start < ids.length; start += 300) {
      const { data, error } = await context.client.from('buildings').select('id,district').in('id', ids.slice(start, start + 300))
        .abortSignal(context.request.signal);
      if (error) throw new Error('QUERY_READ_UNAVAILABLE');
      eligible.push(...(data ?? []).filter(row => options.districts?.includes(row.district)).map(row => row.id));
    }
    ids = eligible;
  }
  if (options.metro || options.certification) {
    const eligible: string[] = [];
    const normalize = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    for (let start = 0; start < ids.length; start += 20) {
      const { result } = await queryProject(context, { tool: 'query_building_dossier', buildingIds: ids.slice(start, start + 20),
        fields: ['metro', 'leed', 'well', 'greenStandard'] });
      for (const { entityId, cells } of result.table.rows) {
        const value = (field: string) => cells[field]?.kind === 'text' ? normalize(cells[field].value) : '';
        if (options.metro && !value('metro').includes(normalize(options.metro))) continue;
        const cert = options.certification && normalize(options.certification);
        if (cert && !['leed', 'well', 'greenStandard'].some(key => {
          const certificate = value(key);
          return certificate && !/^(无|否|未|no$|none$|n\/a$)/.test(certificate)
            && (certificate.includes(cert) || (key + certificate).includes(cert));
        })) continue;
        eligible.push(entityId);
      }
    }
    ids = eligible;
  }
  const after = await loadDataAuthority(context.client, actor, context.request.signal);
  if (after.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
  if (ids.length > 500) throw new Error('BUSINESS_SCOPE_TOO_LARGE');
  return ids.length ? { ...scope, buildingIds: ids } : null;
}

export async function queryBuildingProfile(context: BusinessQueryContext, buildingId: string, fields?: Extract<import('./index').BusinessPlan,
  { tool: 'query_building_dossier' }>['fields']) {
  const actor = await businessIdentity(context);
  const { data, error } = await context.client.rpc('ai_business_research_snapshot', {
    p_actor: actor.actorId, p_effective: actor.effectiveUserId, p_session: actor.sessionId, p_plan: { tool: 'capabilities' },
  }).abortSignal(context.request.signal);
  if (error) throw new Error('QUERY_READ_UNAVAILABLE');
  if (data?.allowed !== true || !data.modules?.includes('profile')) throw new Error('QUERY_DENIED');
  const permitted = z.array(profileFieldSchema).parse(data.profileFields);
  if (!(fields ?? permitted).length) throw new Error('QUERY_DENIED');
  return queryProject(context, { tool: 'query_building_dossier', buildingIds: [buildingId], fields: fields ?? permitted });
}

export async function queryBuildingAssets(context: BusinessQueryContext, buildingId: string) {
  const { client, request: { signal } } = context;
  const { actor, authority, rows } = await loadCatalog(context, { inventory: 'tracked', buildingIds: [buildingId] });
  if (rows.length !== 1) throw new Error('QUERY_DENIED');
  const [catalog, photos] = await Promise.all([
    knowledgeAccess(client, actor, signal, { action: 'catalog', buildingIds: [buildingId] }),
    client.from(BUILDING_PHOTO_TABLE).select('id,caption,created_at').eq('building_id', buildingId).eq('status', 'ready')
      .eq('photo_kind', 'exterior').order('is_cover', { ascending: false }).order('sort_order').order('id').limit(101).abortSignal(signal),
  ]);
  if (photos.error) throw new Error('QUERY_READ_UNAVAILABLE');
  if ((photos.data?.length ?? 0) > 100) throw new Error('BUSINESS_SCOPE_TOO_LARGE');
  const documents = z.array(documentSchema).parse(catalog.documents).filter(doc => doc.buildingId === buildingId);
  const current = await loadDataAuthority(client, actor, signal);
  if (current.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
  const metadata = [
    ...documents.map(doc => ({ id: doc.id, label: doc.title, type: doc.mime, version: doc.version })),
    ...photoSummaries(photos.data).map(photo => ({ id: photo.id, label: photo.caption, type: 'image', version: hash(photos.data?.find(row => row.id === photo.id)) })),
  ];
  const dataVersion = hash(metadata);
  const columns = [{ key: 'name', label: '真实资料名称', unit: null }, { key: 'kind', label: '资料类别', unit: null }];
  const result: QueryResult = { resultId: randomUUID(), createdAt: new Date().toISOString(), dataVersion,
    snapshotId: dataVersion, scopeFingerprint: hash(buildingId), registryVersion: 'asset-metadata/1',
    operation: 'list', parameters: { buildingId }, analysis: null, limitations: ['仅交付现有资料及照片目录元数据。'],
    table: { id: 'building-assets', columns, rows: metadata.map(row => ({ entityId: row.id, cells: { name: text(row.label), kind: text(row.type) } })) },
    sources: metadata.map(row => ({ id: 'asset:' + row.id + ':' + row.version, table: row.type === 'image' ? BUILDING_PHOTO_TABLE : 'building_sales_materials',
      recordId: row.id, entityId: buildingId, field: 'metadata', recordVersion: row.version, rawValue: { title: row.label, type: row.type },
      unit: 'text', period: null, recordedAt: null, businessAsOf: null, verification: 'database_only', original: null })) };
  return delivery(result, accessPolicy(actor, { policyVersion: 'asset-metadata/1',
    permissionRevision: hash([authority.permissionRevision, catalog.revision]), classification: 'restricted', exportAllowedAtRead: false }),
  { sourceType: 'authorized-building-assets', observedAt: null, period: null, metric: 'building_assets' });
}
