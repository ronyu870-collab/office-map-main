import { permissionFixture } from '@/src/lib/permissions/testing';
import { createHash } from 'node:crypto';
import type { KnowledgePassage } from '@/src/lib/shared-intelligence/knowledge';
import { vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DataAuthority, VerifiedQueryIdentity } from '@/src/lib/business-core';
import { syntheticQ3 } from '@/src/lib/business-core/semantics/coverage.fixture';

const uuid = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
export const buildingId = uuid(1);
export const cbdBuildingId = uuid(9);
export const viewerId = uuid(2);
export const sessionId = uuid(3);
const documentId = uuid(4);
export const revision = 'a'.repeat(64);
const date = '2026-11-20T00:00:00Z';
const q2 = { year: 2026, quarter: 2 };
const q3 = { year: 2026, quarter: 3 };
type MarketValues = { netEffectiveRent?: string | null; totalArea?: string | null; vacantArea?: string | null };
type StackingUnit = {
  buildingId: string; unit: string; area: string | null; floor?: string; tower?: string; towerCode?: string;
  use?: string; status?: string; verification?: string; review?: string; sourceDate?: string | null;
  floorReview?: string; floorSourceDate?: string | null;
};
const buildings = [{ id: buildingId, name: '合成金融大厦', submarket: '金融街' },
  { id: cbdBuildingId, name: '合成 CBD 楼宇', submarket: 'CBD' }];

export function identity(id = buildingId): VerifiedQueryIdentity {
  return { actorId: id, effectiveUserId: id, sessionId, expiresAt: Date.now() + 300000 };
}

export function requestFor(path: string, value?: unknown, options: { actor?: string; method?: string; signal?: AbortSignal; signed?: boolean } = {}) {
  const actor = identity(options.actor);
  const payload = Buffer.from(JSON.stringify({ sub: actor.actorId, exp: Math.floor(actor.expiresAt / 1000), session_id: actor.sessionId })).toString('base64url');
  return new Request('https://example.test' + path, {
    method: options.method ?? (value === undefined ? 'GET' : 'POST'), body: value === undefined ? undefined : JSON.stringify(value),
    headers: options.signed === false ? {} : { Authorization: 'Bearer e30.' + payload + '.fixture', 'Content-Type': 'application/json' },
    signal: options.signal,
  });
}

export const dataAuthority: DataAuthority = {
  ...identity(), permissions: { ...permissionFixture(), isImpersonating: false }, policyVersion: 'v2-test-policy', permissionRevision: revision,
  sessionActive: true, grants: ['query:catalog', 'query:quarter', 'query:brochure', 'export:internal'],
  fields: ['height', 'totalArea', 'netEffectiveRent', 'vacantArea'], allBuildings: true, allSubmarkets: true, buildingIds: [], submarkets: [],
};

const leaseRecords = Array.from({ length: 13 }, (_, index) => ({
  id: 'live:' + uuid(index + 20), source: 'live', fingerprint: revision,
  buildingId, building: '合成金融大厦', alias: '合成金融大厦', match: 'exact', submarket: '金融街', industry: '金融',
  start: index === 1 ? '2026-08-01' : '2026-06-12', end: index === 1 ? '2026-08-01' : '2026-06-12',
  precision: 'date', area: String(1300 - index * 50), quality: 'OPERATIONAL', financials: {},
}));
const leaseMetadata = leaseRecords.map((row, index) => ({
  source_record_id: row.id.slice(5), record_source: row.source, building_grade: index === 0 ? 'BP' : 'A',
  district: '西城区', company: '合成租户' + index, demand_type: '新租',
}));

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const originalBytes = '%PDF-1.7 synthetic material';
function makeKnowledgeFixture() {
  const passage: KnowledgePassage = {
    documentId, chunkId: uuid(101), title: '合成私有原件', buildingId, buildingName: '合成金融大厦', submarket: '金融街',
    sourceVersion: hash('synthetic version'), sourceSha256: hash(originalBytes), chunkSha256: hash('私有技术摘录'),
    parserVersion: 'local-text/1', classification: 'internal', documentType: 'application/pdf',
    pageNumber: 3, sectionLabel: '技术说明', lineStart: 4, lineEnd: 7, locator: '第 3 页 · 技术说明 · 第 4–7 行', excerpt: '私有技术摘录',
  };
  return { unindexedAuthorizedCount: 0, passages: [passage], revision, allowed: true, online: true, confirmed: true, originalBytes,
    storagePath: buildingId + '/' + documentId + '/original.pdf', afterDownload: undefined as (() => void) | undefined };
}

export function fixture() {
  const settings: { role?: 'admin' | 'editor'; leaseOff?: boolean; revoke: boolean; revision: string; detail: boolean; export: boolean; catalog: boolean; height: string;
    statusRevision?: string; failAuditKind?: string; indexUpsert: boolean; failIndexWrite: boolean;
    failTitleWrite?: boolean; missingCbdRent?: boolean;
    beforeTurnUpload?: () => Promise<void>; singleMetricPeriod?: boolean; missingMetricPeriod?: typeof q2; submarketProfileMarkets?: string[];
    deniedFields?: string[]; authorizedBuildings?: string[]; pitchExternalAi?: boolean;
    marketValues?: (id: string, period: typeof q2) => MarketValues;
    formalRentPeriods?: (ids: string[] | null) => (typeof q2)[];
    noFormalPeriods?: boolean; truncatedPeriods?: boolean; stackingDenied?: boolean; stackingMaxBuildings?: number;
    stackingAuthorizedBuildings?: string[];
    stackingPolicy?: (ids: string[]) => { revision?: string; export?: boolean };
    expiryItems?: Record<string, unknown>[]; includeHistoricalDeals?: boolean; historicalDealsOverLimit?: boolean;
    coverageCounts?: { rent: number; vacancy: number; combined: number } } =
    { revoke: false, revision, detail: true, export: true, catalog: true, height: '210', indexUpsert: true, failIndexWrite: false };
  const knowledge = makeKnowledgeFixture();
  const catalogBuildings = [...buildings];
  const stackingUnits: StackingUnit[] = [{ buildingId, unit: '1201', area: '100' }];
  const submarketProfiles: Record<string, unknown>[] = [];
  const supplyRecords: { id: string; name: string; submarket: string; launchYear?: string; launchQuarter?: string; catalogArea?: string }[] = [];
  const files = new Map<string, Uint8Array>();
  const storageReads: { action: 'download' | 'list'; path: string }[] = [];
  const auditStates = new Map<string, string>();
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const feedback = new Map<string, Record<string, unknown>>();
  const control = { allowed: true, version: null, revision: uuid(5), paused: false,
    disabledProviders: [], disabledModels: [], config: null, models: null };
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    const response = (data: unknown) => ({ abortSignal: async () => ({ data, error: null }) });
    if (name === 'record_ai_trace_v1') return response(null);
    if (name === 'save_ai_turn_feedback') {
      const key = JSON.stringify([args.p_actor, args.p_message]);
      const previous = feedback.get(key);
      if (previous && previous.p_conversation !== args.p_conversation) return response(false);
      feedback.set(key, args);
      return response(true);
    }
    if (name === 'pitch_v2_team_has_access') return response(true);
    if (name === 'ai_query_authority' || name === 'pitch_query_authority') {
      const permission_context = permissionFixture(settings.role, true);
      if (settings.leaseOff) permission_context.config.module_flags.lease_expiry = 'off';
      return response(settings.revoke ? { allowed: false } : { allowed: true, access_policy: 'unified-role/1', permission_context,
        actor_id: args.p_actor, effective_user_id: args.p_effective, session_id: args.p_session,
        policy_version: dataAuthority.policyVersion, permission_revision: settings.revision, capabilities: dataAuthority.grants.filter(grant =>
          (settings.export || grant !== 'export:internal') && (settings.catalog || grant !== 'query:catalog')),
        fields: dataAuthority.fields.filter(field => !settings.deniedFields?.includes(field)), all_submarkets: true, submarkets: [],
        all_buildings: !settings.authorizedBuildings, building_ids: settings.authorizedBuildings ?? [] });
    }
    if (name === 'ai_query_snapshot_read' || name === 'pitch_query_snapshot_read') {
      const fields = args.p_fields as string[];
      const periods = args.p_periods as { year: number; quarter: number }[];
      const submarkets = args.p_submarkets as string[] | null;
      const ids = args.p_building_ids as string[] | null;
      const project = (keys: string[], id: string, period?: typeof q2) => {
        const values = { height: settings.height, netEffectiveRent: settings.missingCbdRent && id === cbdBuildingId ? null : '230',
          totalArea: '10000', vacantArea: '1200', ...(period && settings.marketValues?.(id, period)) };
        return Object.fromEntries(keys.map(key => [key, values[key as keyof typeof values]]));
      };
      const rows = catalogBuildings.filter(row => (!submarkets || submarkets.includes(row.submarket)) && (!ids || ids.includes(row.id))
        && (!settings.authorizedBuildings || settings.authorizedBuildings.includes(row.id)))
        .map(row => ({ ...row, grade: 'A', is_active: true, tracking_scope: 'tracked', version: revision,
          metrics: fields.some(field => field !== 'height') ? periods.filter(period =>
            (period.year !== settings.missingMetricPeriod?.year || period.quarter !== settings.missingMetricPeriod.quarter)
            && (!settings.singleMetricPeriod || period.year === q2.year && period.quarter === q2.quarter)).map(period => ({ id: row.id + '-' + period.year + '-q' + period.quarter,
            year: period.year, quarter: period.quarter, version: revision, recorded_at: null, values: project(fields.filter(field => field !== 'height'), row.id, period) })) : [],
          brochures: fields.includes('height') ? [{ id: row.id + '-brochure', version: revision, recorded_at: null, values: project(['height'], row.id) }] : [],
        }));
      return response({ snapshot_id: uuid(6), database_snapshot: '1:2:', read_at: date, expected_count: rows.length,
        complete: true, periods, fields, inventory_time: 'current_catalog', brochure_selection: 'all_unresolved_record_candidates', rows });
    }
    if (name === 'ai_query_quarterly_coverage') {
      const fields = args.p_fields as string[];
      const key = fields.includes('vacantArea') ? (fields.includes('netEffectiveRent') ? 'combined' : 'vacancy') : 'rent';
      return response({ ...syntheticQ3, permission_revision: settings.revision, fields, year: args.p_year, quarter: args.p_quarter,
        formal: { ...syntheticQ3.formal, valid_buildings: settings.coverageCounts?.[key] ?? syntheticQ3.formal.valid_buildings } });
    }
    if (name === 'ai_query_available_periods' || name === 'pitch_query_available_periods') {
      const fields = args.p_fields as string[];
      const rentPeriods = fields.includes('netEffectiveRent') ? settings.formalRentPeriods?.(args.p_building_ids as string[] | null) : undefined;
      return response({ version: 'authorized-periods/1', permission_revision: settings.revision,
        read_at: date, inventory_time: 'current_catalog', fields, truncated: settings.truncatedPeriods ?? false,
        periods: settings.noFormalPeriods ? [] : rentPeriods ?? (settings.singleMetricPeriod && !fields.includes('vacantArea') ? [q2, q3] : [q2]) });
    }
    if (name === 'ai_lease_research_snapshot') {
      const source = args.p_source;
      if (source !== 'live' && source !== 'history' && source !== 'combined') return response({ allowed: false });
      if (source !== 'live' && settings.role === 'editor') return response({ allowed: false });
      if (source !== 'live' && settings.historicalDealsOverLimit) return response({ allowed: true, over_limit: true });
      const live = source === 'history' ? [] : leaseRecords;
      const history = source !== 'live' && settings.includeHistoricalDeals
        ? [{ ...leaseRecords[0], id: 'history:' + uuid(300), source: 'history', area: '1700' }] : [];
      return response({ allowed: true, version: 'lease-research/1', permission_revision: settings.revision,
        sources: source === 'combined' ? ['live', 'history'] : [source],
        details: settings.role !== 'editor' && settings.detail, financials: false,
        export: settings.export, minGroupSize: 3, rows: [...live, ...history], links: [] });
    }
    if (name === 'ai_lease_expiry_leads') return response(settings.detail
      ? { allowed: true, leaseRevision: settings.revision, windowEnd: '2027-01-31', items: settings.expiryItems ?? [] }
      : { allowed: false });
    if (name === 'ai_business_research_snapshot') {
      const { tool, buildingIds, submarkets, fields, source, period } = args.p_plan as {
        tool: string; buildingIds?: string[]; submarkets?: string[]; fields?: string[]; source?: string; period?: typeof q2;
      };
      if (tool === 'query_submarket_profile' && settings.submarketProfileMarkets
        && submarkets?.some(market => !settings.submarketProfileMarkets?.includes(market))) return response({ allowed: false });
      if (tool === 'capabilities') return response({ allowed: true, modules: settings.stackingDenied ? ['profile'] : ['profile', 'stacking'],
        profileFields: ['submarket', 'height'], submissions: true, export: settings.export });
      const stack = tool === 'query_stacking_plan';
      if (stack && (settings.stackingDenied || settings.revoke
        || buildingIds?.some(id => settings.stackingAuthorizedBuildings && !settings.stackingAuthorizedBuildings.includes(id)))) {
        return response({ allowed: false });
      }
      if (stack && (buildingIds?.length ?? 0) > (settings.stackingMaxBuildings ?? 20)) return response({ allowed: true, over_limit: true });
      const stackPolicy = stack && buildingIds ? settings.stackingPolicy?.(buildingIds) : undefined;
      const record = (table: string, values: Record<string, string | null>, id = buildingId, quarter: typeof q2 | null = null) => ({
        table, id, version: revision, recordedAt: date, asOf: date, period: quarter, values,
      });
      const dossier = buildings.filter(row => buildingIds?.includes(row.id)).map(row => ({
        id: row.id, buildingId: row.id, name: row.name,
        data: [record('buildings', { name: row.name, submarket: row.submarket, grade: 'A' }, row.id),
          ...(fields?.includes('metro') ? [record('building_brochure_data', { metro: '地铁2号线', leed: '金级', delivery: '精装' }, row.id)] : []),
          ...(fields?.includes('height') ? [record('building_brochure_data', { height: '210' }, row.id)] : [])],
      }));
      const profiles = submarketProfiles.filter(row => submarkets?.includes(String(row.submarket))).map(row => ({
        id: row.submarket, name: row.submarket, buildingId: null, data: [],
      }));
      const supply = supplyRecords.filter(row => submarkets?.includes(row.submarket)).map(row => ({
        id: row.id, name: row.name, buildingId: null,
        data: [record('future_supplies', {
          name: row.name, submarket: row.submarket, catalogArea: row.catalogArea ?? '4000', status: 'future',
          ...(row.launchYear ? { launchYear: row.launchYear } : {}),
          ...(row.launchQuarter ? { launchQuarter: row.launchQuarter } : {}),
        }, row.id),
          ...(source !== 'catalog' ? [record('future_supply_submissions', { submittedArea: '5000', submissionPeriod: '2026Q2' }, row.id, period ?? q2)] : [])],
      }));
      const stacking = stack ? stackingUnits.flatMap((unit, index) => {
        const building = catalogBuildings.find(row => row.id === unit.buildingId);
        if (!building || !buildingIds?.includes(building.id)) return [];
        const id = uuid(1000 + index);
        return [{ id, name: building.name, buildingId: building.id, data: [
          record('buildings', { building: building.name }, building.id),
          record('stacking_plan_towers', { tower: unit.tower ?? 'A 座', towerCode: unit.towerCode ?? 'A' }, id),
          record('stacking_plan_floors', { floor: unit.floor ?? '12', floorArea: '600', use: unit.use ?? 'office' }, id),
          record('stacking_plan_spaces', { status: unit.status ?? 'vacant', verification: unit.verification ?? 'verified', unit: unit.unit, unitArea: unit.area }, id),
          record('stacking_plan_sources', {
            sourceDate: unit.sourceDate === undefined ? '2026-11-20' : unit.sourceDate, review: unit.review ?? 'verified',
          }, id),
          record('stacking_plan_sources', {
            floorSourceDate: unit.floorSourceDate === undefined ? '2026-11-20' : unit.floorSourceDate, floorReview: unit.floorReview ?? 'verified',
          }, id),
        ] }];
      }) : [];
      return response({ allowed: true, version: 'business-research/1',
        permission_revision: stackPolicy?.revision ?? (stack ? hash(JSON.stringify([settings.revision, settings.stackingAuthorizedBuildings])) : settings.revision),
        export: stackPolicy?.export ?? settings.export,
        records: tool === 'query_submarket_profile' ? profiles : tool === 'query_future_supply' ? supply : stack ? stacking : dossier,
      });
    }
    if (name === 'ai_knowledge_access_check') return response({ allowed: knowledge.allowed && args.p_actor === buildingId
      && args.p_effective === buildingId && args.p_session === sessionId });
    if (['ai_knowledge_reference', 'ai_knowledge_hybrid_search', 'ai_knowledge_read_passage'].includes(name)) {
      if (args.p_actor !== buildingId || args.p_effective !== buildingId || args.p_session !== sessionId
        || !knowledge.allowed || !knowledge.online || !knowledge.confirmed) return response({ allowed: false });
      const allowed = { allowed: true, version: 'knowledge-hybrid/1', permission_revision: knowledge.revision };
      if (name === 'ai_knowledge_hybrid_search') {
        const filters = args.p_filters as Record<string, string[]>;
        const candidates = knowledge.passages.filter(p => (!filters.documentTypes || filters.documentTypes.includes(p.documentType))
          && (!filters.buildingIds || filters.buildingIds.includes(p.buildingId)) && (!filters.submarkets || filters.submarkets.includes(p.submarket ?? '')))
          .slice(0, Number(args.p_limit)).map(p => ({ ...p, keywordScore: 1, vectorScore: 0.85, rrfScore: 0.03 }));
        return response({ ...allowed, unindexedAuthorizedCount: knowledge.unindexedAuthorizedCount, candidates });
      }
      const passage = knowledge.passages.find(p => p.documentId === args.p_document_id && (!args.p_chunk_id || p.chunkId === args.p_chunk_id));
      if (!passage || (args.p_expected_source_sha256 && args.p_expected_source_sha256 !== passage.sourceSha256)) return response({ allowed: false });
      if (name === 'ai_knowledge_reference') return response({ allowed: true, reference: { documentId: passage.documentId, chunkId: passage.chunkId,
        expectedSourceSha256: passage.sourceSha256, expectedSourceVersion: passage.sourceVersion, expectedChunkSha256: passage.chunkSha256,
        expectedPermissionRevision: knowledge.revision } });
      return response({ ...allowed, passage, original: { storagePath: passage.buildingId + '/' + passage.documentId + '/original.pdf', originalName: '合成原件.pdf',
        mimeType: passage.documentType, fileSize: Buffer.byteLength(knowledge.originalBytes) } });
    }
    if (name === 'ai_knowledge_access') return response({ allowed: true, revision: settings.revision,
      documents: [{ id: documentId, buildingId, title: '合成楼书', version: revision, sha256: revision, mime: 'application/pdf',
        size: 512, date: null, updatedAt: date, online: true, indexed: false }] });
    if (name === 'ai_control_runtime') return response({ ...control, permission_context: { ...permissionFixture(), aiPaused: control.paused } });
    if (name === 'pitch_model_budget') return response({
      allowed: args.p_action !== 'reserve' || settings.pitchExternalAi !== false,
    });
    if (name === 'ai_model_budget') return response({ allowed: true });
    if (name === 'ai_query_result_read') {
      const state = auditStates.get(String(args.p_request_id));
      return response(state ? { allowed: true, permission_revision: settings.statusRevision ?? settings.revision, state, head_sequence: 2, head_hash: revision, events: [] }
        : { allowed: false });
    }
    if (name.startsWith('ai_query_audit_')) {
      const requestId = String(args.p_request_id);
      if (args.p_kind && args.p_kind === settings.failAuditKind) return { abortSignal: async () => ({ data: null, error: { code: 'XX000', message: 'audit unavailable' } }) };
      const replayed = name.includes('receive') && auditStates.has(requestId);
      if (name.includes('receive') && !replayed) auditStates.set(requestId, 'received');
      if (['running', 'failed', 'cancelled', 'succeeded'].includes(String(args.p_kind))) auditStates.set(requestId, String(args.p_kind));
      return response({ event_id: args.p_event_id, sequence: 1, event_hash: revision, replayed });
    }
    throw new Error(name);
  });
  const coreAudit: Record<string, unknown>[] = [];
  let coreAuditUnavailable = false;
  function from(table: string) {
    const where: Record<string, unknown> = {};
    const chain = {
      insert: async (row: Record<string, unknown>) => {
        if (table !== 'audit_logs') throw new Error('Unexpected insert into ' + table);
        if (coreAuditUnavailable) return { error: { code: 'XX000' } };
        coreAudit.push(row);
        return { error: null };
      },
      select: (columns: string) => { where.columns = columns; return chain; }, order: () => chain, limit: () => chain,
      eq: (key: string, value: string) => { where[key] = value; return chain; },
      in: (key: string, values: string[]) => { where[key] = values; return chain; },
      maybeSingle: async () => ({ data: { role: 'admin', session_id: sessionId, is_offboarded: false }, error: null }),
      abortSignal: async () => ({ error: null, data: table === 'lease_transactions_read_v1'
        ? leaseMetadata.filter(row => row.record_source === where.record_source && (where.source_record_id as string[]).includes(row.source_record_id))
          .map(row => Object.fromEntries(Object.entries(row).filter(([name]) => String(where.columns).split(',').includes(name))))
        : table === 'map_submarket_profiles' ? submarketProfiles.filter(row => (where.submarket as string[]).includes(String(row.submarket)))
          .sort((a, b) => String(a.submarket).localeCompare(String(b.submarket)))
        : table === 'building_photos' ? [{ id: uuid(7), caption: '合成照片', created_at: date }]
          : table === 'buildings' ? [{ id: buildingId, former_names: ['合成旧名'], district: '西城区' }]
            : table === 'building_brochure_data' ? [{ building_id: buildingId, name_en: 'Synthetic Tower' }] : [] }),
    };
    return chain;
  }
  const client = { rpc, from: vi.fn(from), auth: { getUser: async (token: string) => ({
    data: { user: { id: JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub } }, error: null,
  }) }, storage: { from: (bucket: string) => ({
    upload: async (path: string, value: Uint8Array, options?: { upsert?: boolean }) => {
      if (/\/turn-\d+\.json$/.test(path)) await settings.beforeTurnUpload?.();
      if (path.endsWith('/index.json') && settings.failIndexWrite) return { error: { statusCode: '503' } };
      if (files.has(path) && !(settings.indexUpsert && options?.upsert)) return { error: { statusCode: '409' } };
      if (/\/title(?:-[^/]+)?\.json$/.test(path) && settings.failTitleWrite) return { error: { statusCode: '503' } };
      files.set(path, value); return { error: null };
    },
    download: async (path: string) => {
      storageReads.push({ action: 'download', path });
      if (bucket === 'building-sales-materials' && path === knowledge.storagePath) {
        knowledge.afterDownload?.();
        return { error: null, data: new Blob([knowledge.originalBytes]) };
      }
      return { error: files.has(path) ? null : { status: 404 }, data: new Blob([Buffer.from(files.get(path) ?? [])]) };
    },
    list: async (path: string, opts: { offset: number; limit: number; search?: string }) => {
      storageReads.push({ action: 'list', path });
      return { error: null,
        data: [...new Set([...files.keys()].filter(key => key.startsWith(path + '/')).map(key => key.slice(path.length + 1).split('/')[0]))]
          .filter(name => !opts.search || name.includes(opts.search)).sort().slice(opts.offset, opts.offset + opts.limit).map(name => ({ name })) };
    },
    remove: async (paths: string[]) => { paths.forEach(path => files.delete(path)); return { error: null }; },
  }) } } as unknown as SupabaseClient;
  return { client, settings, files, coreAudit, disableCoreAudit: () => { coreAuditUnavailable = true; }, storageReads, auditStates, calls, control, knowledge, catalogBuildings, stackingUnits, submarketProfiles, supplyRecords, feedback };
}
