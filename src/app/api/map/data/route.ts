import { loadMapInventory, loadTrackedBuildings } from '@/src/lib/server/mapInventoryRead';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { canReadBusiness } from '@/src/lib/permissions/businessRead';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { createIsolatedRequestTiming } from '@/src/lib/server/isolatedRequestTiming';
import { parseUserRole, type UserRole } from '@/src/types/auth';
import { resolveBuildingId } from '@/src/services/buildingIdentity';
import { isEnteredFutureSupply, isPendingFutureSupply } from '@/src/lib/future-supply-status';
import { readBuildingPhotoCatalog } from '@/src/lib/building-photos/catalog';
import { latestFormalMetric, MARKET_CONTRACT_VERSION } from '@/src/app/map/model/quarterlyFacts';
import { MAX_COMPARE_SELECTION } from '@/src/lib/compareReadContract';

import { parseAssetResearchRequest, readMarketAssetResearch } from '@/src/lib/server/mapMarketAssetRead';
import { resolveLeaseReadAccess } from '@/src/app/api/lease-transactions/read/access';

export const dynamic = 'force-dynamic';

const MAP_BUILDING_SELECT = `
  id,
  name,
  former_names,
  submarket,
  grade,
  city,
  district,
  location_lng,
  location_lat,
  completion_year,
  leed_certification,
  owner,
  property_management,
  contact_phone,
  building_metrics (
    id,
    building_id,
    total_area,
    asking_rent,
    management_fee,
    face_rent,
    rent_free_period,
    net_effective_rent,
    vacancy_rate,
    vacant_area,
    record_year,
    record_quarter,
    is_locked,
    is_draft,
    updated_at,
    created_at,
    data_source
  )
`;

const COMPARE_BUILDING_SELECT = `
  id,
  name,
  grade,
  submarket,
  district,
  building_metrics (
    id,
    building_id,
    record_year,
    record_quarter,
    created_at,
    updated_at,
    is_locked,
    is_draft,
    data_source,
    total_area,
    asking_rent,
    management_fee,
    face_rent,
    rent_free_period,
    net_effective_rent,
    vacancy_rate,
    vacant_area
  )
`;
const COMPARE_CATALOG_SELECT = 'id,name,grade,submarket,district';
const COMPARE_PAGE_SIZE = 1000;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

type Row = Record<string, any>;

function createAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function rowVisibleForRole(_row: Row, role: UserRole): boolean {
  // All canonical application roles share the same read scope. The caller has
  // already been normalized through parseUserRole, so unknown roles fail closed.
  return role === 'viewer' || role === 'editor' || role === 'admin';
}

function filterRowsForRole(rows: Row[] | null | undefined, role: UserRole): Row[] {
  return (rows ?? []).filter(row => rowVisibleForRole(row, role));
}

function noStoreJson(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  return response;
}

export async function GET(request: NextRequest) {
  const timing = createIsolatedRequestTiming(request);
  try {
    const admin = createAdminClient();
    if (!admin) return noStoreJson({ error: 'Server misconfiguration' }, { status: 500 });

    const identityResult = await timing.measure('auth', () => resolveEffectiveRequestIdentity(request, admin, 'business-read'));
    if ('response' in identityResult) return identityResult.response;

    const { identity } = identityResult;
    const success = async (body: unknown) => {
      if (!await canReadBusiness(request, identity, admin)) {
        return noStoreJson({ error: '当前账号无权读取地图数据' }, { status: 403 });
      }
      return timing.response(() => noStoreJson(body));
    };

    const role = parseUserRole(identity.effectiveRole);
    if (!role) return noStoreJson({ error: '当前账号角色无效' }, { status: 403 });

    const params = request.nextUrl.searchParams;
    const mode = params.get('mode') || 'map';

    if (mode === 'research-assets') {
      const input = parseAssetResearchRequest(params);
      if (!input) return noStoreJson({ error: '无效的市场或季度' }, { status: 400 });
      const canReadLive = resolveLeaseReadAccess(role, 'live').authorized;
      const payload = await timing.measure('database', () => readMarketAssetResearch(admin, input, request.signal, canReadLive));
      return await success(payload);
    }

    if (mode === 'map') {
      const latestMetricsOnly = params.get('metrics') !== 'all';
      const [buildingsResult, overridesResult, photos] = await Promise.all([
        timing.measure('database', () => loadMapInventory(admin, MAP_BUILDING_SELECT, latestMetricsOnly)),
        timing.measure('overrides', () => admin
          .from('building_display_overrides')
          .select('building_id, field_name, display_label, display_value')),
        timing.measure('photos', () => readBuildingPhotoCatalog(admin)),
      ]);

      if (buildingsResult.error) {
        console.error('[api/map/data] buildings query failed:', buildingsResult.error);
        return noStoreJson({ error: '楼宇数据读取失败' }, { status: 500 });
      }
      if (overridesResult.error) {
        console.error('[api/map/data] display overrides query failed:', overridesResult.error);
        return noStoreJson({ error: '楼宇显示规则读取失败' }, { status: 500 });
      }

      const buildings = filterRowsForRole(buildingsResult.data as Row[] | null, role)
        .map<Row>(row => ({ ...row, photos: photos.get(String(row.id)) ?? [] }));
      const allowedIds = new Set(buildings.map(row => String(row.id)));
      const displayOverrides = (overridesResult.data ?? [])
        .filter(row => allowedIds.has(String(row.building_id)));

      return await success({ buildings, display_overrides: displayOverrides, marketContract: { version: MARKET_CONTRACT_VERSION, scope: 'authorized_market', method: 'latest_formal_per_building', membershipTime: 'current_catalog', source: 'building_metrics', publication: 'locked_non_draft' } });
    }

    if (mode === 'future') {
      const { data, error } = await timing.measure('database', () => admin.from('future_supplies').select('*').limit(1000));
      if (error) {
        console.error('[api/map/data] future supplies query failed:', error);
        return noStoreJson({ error: '未来供应读取失败' }, { status: 500 });
      }
      const authorized = filterRowsForRole(data as Row[] | null, role)
        // Entered projects remain here for history but the stock list now owns them,
        // so showing them again would draw a second marker on the same building.
        .filter(supply => !isEnteredFutureSupply(supply));
      // Older open maps classify every unknown grade as office in the calendar.
      const visibleSupplies = params.get('include_pending') === '1'
        ? authorized
        : authorized.filter(supply => !isPendingFutureSupply(supply));
      // Only read photo summaries for returned supplies, not the entire stock catalog.
      const photoIds = [...new Set(visibleSupplies
        .map(row => row.building_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0))];
      const photos = await timing.measure('photos', () => readBuildingPhotoCatalog(admin, photoIds));
      return await success({ future_supplies: visibleSupplies
        .map(row => ({ ...row, photos: photos.get(String(row.building_id)) ?? [] })) });
    }

    if (mode === 'compare') {
      const scope = params.get('scope');
      if (scope === 'catalog') {
        const databaseStarted = timing.start();
        const buildings: Row[] = [];
        for (let offset = 0; ; offset += COMPARE_PAGE_SIZE) {
          const page = await loadTrackedBuildings(admin, COMPARE_CATALOG_SELECT, false)
            .order('id').range(offset, offset + COMPARE_PAGE_SIZE - 1);
          if (page.error) return noStoreJson({ error: '候选楼宇读取失败' }, { status: 500 });
          buildings.push(...filterRowsForRole(page.data as Row[] | null, role));
          if ((page.data?.length ?? 0) < COMPARE_PAGE_SIZE) break;
        }
        timing.finish('database', databaseStarted);
        return await success({ buildings, brochures: [] });
      }
      if (scope === 'selected') {
        const selection = params.getAll('id');
        if (!selection.length || selection.length > MAX_COMPARE_SELECTION || selection.some(id => !UUID.test(id))) {
          return noStoreJson({ error: '所选项目无效' }, { status: 400 });
        }
        const ids = [...new Set(selection.map(id => id.toLowerCase()))];
        const buildingsResult = await timing.measure('database', () => loadTrackedBuildings(admin, COMPARE_BUILDING_SELECT, true).in('id', ids));
        if (buildingsResult.error) return noStoreJson({ error: '所选楼宇读取失败' }, { status: 500 });
        const buildings = filterRowsForRole(buildingsResult.data as Row[] | null, role);
        const allowedIds = buildings.map(row => String(row.id));
        if (!allowedIds.length) return await success({ buildings, brochures: [] });
        const [brochureResult, photos] = await Promise.all([
          timing.measure('brochures', () => admin.from('building_brochure_data').select('*')
            .in('building_id', allowedIds).order('created_at', { ascending: false }).limit(3000)),
          Promise.resolve(timing.measure('photos', () => readBuildingPhotoCatalog(admin, allowedIds))).catch(() => undefined),
        ]);
        if (brochureResult.error) return noStoreJson({ error: '所选楼宇的楼书参数读取失败' }, { status: 500 });
        return await success({
          buildings: photos ? buildings.map(row => ({ ...row, photos: photos.get(String(row.id)) ?? [] })) : buildings,
          brochures: brochureResult.data ?? [],
        });
      }
      if (scope !== null) return noStoreJson({ error: '不支持的对比数据范围' }, { status: 400 });
      const [buildingsResult, brochureResult] = await Promise.all([
        timing.measure('database', () => loadTrackedBuildings(admin, COMPARE_BUILDING_SELECT, true)),
        timing.measure('brochures', () => admin
          .from('building_brochure_data')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(3000)),
      ]);

      if (buildingsResult.error) {
        console.error('[api/map/data] compare buildings query failed:', buildingsResult.error);
        return noStoreJson({ error: '楼宇对比数据读取失败' }, { status: 500 });
      }
      if (brochureResult.error) {
        console.error('[api/map/data] compare brochure query failed:', brochureResult.error);
        return noStoreJson({ error: '楼书参数读取失败' }, { status: 500 });
      }

      const buildings = filterRowsForRole(buildingsResult.data as Row[] | null, role);
      const allowedIds = new Set(buildings.map(row => String(row.id)));
      const brochures = (brochureResult.data ?? [])
        .filter(row => allowedIds.has(String(row.building_id)));

      return await success({ buildings, brochures });
    }

    if (mode === 'trend') {
      const requestedId = params.get('building_id')?.trim() || '';
      if (!requestedId) return noStoreJson({ error: '缺少 building_id' }, { status: 400 });
      const databaseStarted = timing.start();
      const buildingId = await resolveBuildingId(admin, requestedId);

      const { data: building, error: buildingError } = await admin
        .from('buildings')
        .select('id, grade, is_active, tracking_scope, project_type')
        .eq('id', buildingId)
        .eq('is_active', true)
        .eq('tracking_scope', 'tracked')
        .or('project_type.neq.future,project_type.is.null')
        .maybeSingle();

      if (buildingError) {
        console.error('[api/map/data] trend building scope query failed:', buildingError);
        return noStoreJson({ error: '楼宇权限校验失败' }, { status: 500 });
      }
      if (!building || !rowVisibleForRole(building as Row, role)) {
        return noStoreJson({ error: '楼宇不存在或无权查看' }, { status: 404 });
      }

      const { data: metrics, error: metricError } = await admin
        .from('building_metrics')
        .select('id,building_id,record_year,record_quarter,total_area,net_effective_rent,vacant_area,vacancy_rate,is_locked,is_draft,updated_at,created_at,data_source')
        .eq('is_locked', true)
        .or('is_draft.is.null,is_draft.eq.false')
        .eq('building_id', buildingId)
        .order('record_year', { ascending: false })
        .order('record_quarter', { ascending: false });

      if (metricError) {
        console.error('[api/map/data] trend metrics query failed:', metricError);
        return noStoreJson({ error: '历史趋势读取失败' }, { status: 500 });
      }

      timing.finish('database', databaseStarted);
      const byPeriod = new Map<string, Row>();
      for (const metric of metrics ?? []) {
        const key = `${metric.record_year}Q${metric.record_quarter}`;
        const selected = latestFormalMetric([...(byPeriod.has(key) ? [byPeriod.get(key)!] : []), metric]);
        if (selected) byPeriod.set(key, selected);
      }
      return await success({ building_id: buildingId, metrics: [...byPeriod.values()] });
    }

    return noStoreJson({ error: 'Unsupported map data mode' }, { status: 400 });
  } catch (error) {
    console.error('[api/map/data] unexpected error:', error);
    return noStoreJson({ error: '服务器内部错误' }, { status: 500 });
  }
}
