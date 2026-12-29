import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { leaseSteps } from '@/src/lib/stacking-plan/leaseSteps';
import { NextRequest, NextResponse } from 'next/server';
import { withCriticalAudit } from '@/src/lib/serverAudit';
import { createHash } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { hasSimulationHeaders, impersonationBusinessRead } from '@/src/lib/server/impersonationBusinessRead';
import { createAdminSessionGuard } from '@/src/lib/intelligence/adminSession';
import { managementClient } from '@/src/app/api/admin/managementAccess';
import { readRequestedFloors, requestSchema } from '@/src/lib/stacking-plan/initialization';
import { readQuarterlyReference, readStackingSnapshot } from '@/src/lib/stacking-plan/readSnapshot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADERS = { 'Cache-Control': 'private, no-store', Vary: 'Authorization, x-colliers-impersonate-user, x-colliers-impersonate-session' };
const EVIDENCE_BUCKET = 'stacking-plan-evidence';
// Stay below Vercel Functions' 4.5 MB request and response payload cap.
const MAX_EVIDENCE_BYTES = 4 * 1024 * 1024;
const ORIGINAL_MIMES: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};
type RouteContext = { params: Promise<{ buildingId: string }> };
type Authorized = { client: SupabaseClient; actorId: string; readOnly: boolean; guard: () => Promise<void> };
type Failure = { response: NextResponse };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: HEADERS });

async function authorize(request: NextRequest, operation: 'view' | 'manage' = 'manage'): Promise<Authorized | Failure> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return { response: reply({ error: 'Stacking Plan 尚未配置' }, 503) };
  const client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const identity = await resolveEffectiveRequestIdentity(request, client);
  if ('response' in identity) {
    identity.response.headers.set('Cache-Control', 'private, no-store');
    return identity;
  }
  const actor = identity.identity;
  // Viewing a floor plan requires the same target grant as a direct visit.
  // Original files, export receipts, imports and edits always require a real operator.
  if (actor.callerRole !== 'admin' || actor.effectiveRole !== 'admin') {
    return { response: reply({ error: '当前账号无权查看叠楼图' }, 403) };
  }
  if (actor.isImpersonating || hasSimulationHeaders(request)) {
    if (operation !== 'view') return { response: reply({ error: '模拟期间仅可查看叠楼图' }, 403) };
    const allowed = async () => (await impersonationBusinessRead(request, actor, 'stacking_plan'))?.can_read_history === true;
    if (!await allowed()) return { response: reply({ error: '当前账号无权查看叠楼图' }, 403) };
    return { client, actorId: actor.effectiveUserId, readOnly: true, guard: async () => {
      if (!await allowed()) throw new Error('MANAGEMENT_DENIED');
    } };
  }
  try {
    if (!await managementClient(request)) return { response: reply({ error: '管理权限已变更' }, 403) };
    const sessionGuard = await createAdminSessionGuard(request, client);
    const guard = async () => {
      await sessionGuard();
      if (!await managementClient(request)) throw new Error('MANAGEMENT_DENIED');
    };
    return { client, actorId: actor.caller.id, guard, readOnly: false };
  } catch {
    return { response: reply({ error: '管理员身份或会话无法通过校验' }, 403) };
  }
}

/** Transactional audit write: the service-only RPC updates the source draft and
 * appends before/after snapshots in stacking_plan_space_events atomically. */
async function writeAuditStackingSpace(client: SupabaseClient, input: {
  buildingId: string; spaceId: string; actorId: string; revision: number; patch: Record<string, unknown>;
}) {
  return client.rpc('stacking_plan_space_save', {
    p_building_id: input.buildingId, p_space_id: input.spaceId,
    p_actor: input.actorId, p_expected_revision: input.revision, p_patch: input.patch,
  });
}

async function findBuilding(client: SupabaseClient, id: string) {
  return client.from('buildings').select('id,name').eq('id', id).maybeSingle();
}
async function getId(context: RouteContext) {
  const { buildingId } = await context.params;
  return UUID.test(buildingId) ? buildingId : null;
}
function databaseUnavailable(error: unknown) {
  console.error('[stacking-plan] database operation failed', error);
  if (error instanceof Error && error.message === 'MANAGEMENT_DENIED') return reply({ error: '管理权限已变更' }, 403);
  return reply({ error: '楼宇堆叠图读取或保存失败，请稍后重试' }, 503);
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const id = await getId(context);
    if (!id) return reply({ error: '无效的楼宇 ID' }, 400);
    const params = new URL(request.url).searchParams;
    const auth = await authorize(request, params.has('original') || params.has('export_history') ? 'manage' : 'view');
    if ('response' in auth) return auth.response;
    const { client, guard, actorId } = auth;
    // Original bytes are never exposed by a public or signed Storage URL.
    const originalSourceId = params.get('original');
    if(params.get('export_history')==='1'){
      const actors = params.getAll('actor_id');
      if (actors.some(value => !UUID.test(value))) return reply({ error: '导出人标识无效' }, 400);
      const cursor=params.get('before');
      if(cursor && !/^\d{1,20}$/.test(cursor))return reply({error:'分页标识无效'},400);
      let query=client.from('stacking_plan_export_events').select('id,building_id,actor_id,export_format,recorded_at').eq('building_id',id).order('id',{ascending:false}).limit(51);
      if (actors.length) query = query.in('actor_id', actors);
      if(cursor)query=query.lt('id',cursor);
      const {data,error}=await query.abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(10000)]));if(error)return databaseUnavailable(error);
      await guard();
      return reply({records:(data ?? []).slice(0,50),has_next:(data ?? []).length>50});
    }
    if (originalSourceId !== null) {
      if (!/^[a-zA-Z0-9_-]{2,100}$/.test(originalSourceId)) return reply({ error: '原件来源标识无效' }, 400);
      const { data: source, error: sourceError } = await client.from('stacking_plan_sources')
        .select('id,evidence_storage_path,evidence_filename,evidence_mime,evidence_sha256,evidence_uploaded_at')
        .eq('building_id', id).eq('id', originalSourceId).maybeSingle();
      if (sourceError) return databaseUnavailable(sourceError);
      if (!source?.evidence_storage_path) return reply({ error: '尚未归档原始文件' }, 404);
      await guard();
      const { data: file, error: fileError } = await client.storage.from(EVIDENCE_BUCKET)
        .download(source.evidence_storage_path);
      if (fileError || !file) return databaseUnavailable(fileError ?? new Error('Missing original'));
      await guard();
      const extension = ORIGINAL_MIMES[source.evidence_mime as string] ?? 'bin';
      return withCriticalAudit(client,{user_id:actorId,action_type:'STACKING_PLAN_ORIGINAL_DOWNLOAD',module:'stacking-plan',target_table:'stacking_plan_sources',target_id:source.id,details:{entry:'stacking_plan',building_id:id,source_id:source.id,source_sha256:source.evidence_sha256,version_recorded_at:source.evidence_uploaded_at,phase:'download_requested'}},'stacking-plan/original',async record=>{ const bytes = await file.arrayBuffer(); await guard();record({phase:'download_response_prepared',byte_count:file.size}); return new NextResponse(bytes, { headers: {
        ...HEADERS, 'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="stacking-original.' + extension + '"',
        'X-Content-Type-Options': 'nosniff',
      } }); },true);
    }
    const { data: building, error: buildingError } = await findBuilding(client, id);
    if (buildingError) return databaseUnavailable(buildingError);
    if (!building) return reply({ error: '楼宇不存在' }, 404);

    const [snapshot, quarterly] = await Promise.all([
      readStackingSnapshot(client, id, request.signal),
      readQuarterlyReference(client, id, request.signal),
    ]);
    await guard();
    if (auth.readOnly) {
      const sources = snapshot.sources.map(source => ({
        id: source.id, building_id: source.building_id, title: source.title,
        source_as_of: source.source_as_of, as_of_kind: source.as_of_kind,
        review_state: source.review_state, source_note: source.source_note,
      }));
      return reply({ building, ...snapshot, ...quarterly, sources, read_only: true });
    }
    return reply({ building, ...snapshot, ...quarterly });
  } catch (error) {
    return databaseUnavailable(error);
  }
}

export const PATCH = withAuditOutcome('stacking-plan/item', async function (request: NextRequest, context: RouteContext) {
  try {
    const id = await getId(context);
    if (!id) return reply({ error: '无效的楼宇 ID' }, 400);
    const auth = await authorize(request);
    if ('response' in auth) return auth.response;
    const input: unknown = await request.json().catch(() => null);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reply({ error: '保存内容不正确' }, 400);
    const body = input as Record<string, unknown>;
    if (typeof body.space_id !== 'string' || !UUID.test(body.space_id)
        || !Number.isSafeInteger(body.expected_revision) || Number(body.expected_revision) < 1
        || !body.patch || typeof body.patch !== 'object' || Array.isArray(body.patch)) {
      return reply({ error: '请选择正确的单元和版本' }, 400);
    }
    const patch = body.patch as Record<string, unknown>;
    const allowed = ['tenant_name','occupancy_status','area_sqm','notes','lease_steps'];
    if (!Object.keys(patch).length || Object.keys(patch).some(k => !allowed.includes(k))) {
      return reply({ error: '包含不允许修改的字段' }, 400);
    }
    if ('lease_steps' in patch && !leaseSteps.safeParse(patch.lease_steps).success) {
      return reply({ error: '请核对租金阶段的起止日期、金额和面积' }, 400);
    }
    if ('tenant_name' in patch && patch.tenant_name !== null &&
        (typeof patch.tenant_name !== 'string' || patch.tenant_name.length > 200)) return reply({ error: '租户名称过长' }, 400);
    if ('occupancy_status' in patch && !['occupied','vacant','other','unknown'].includes(String(patch.occupancy_status))) {
      return reply({ error: '无效的租赁状态' }, 400);
    }
    if ('notes' in patch && (typeof patch.notes !== 'string' || patch.notes.length > 4000)) {
      return reply({ error: '备注内容过长' }, 400);
    }
    if ('area_sqm' in patch && patch.area_sqm !== null &&
      (typeof patch.area_sqm !== 'number' || !Number.isFinite(patch.area_sqm) || patch.area_sqm <= 0 || patch.area_sqm > 1000000)) {
      return reply({ error: '无效的单元面积' }, 400);
    }
    const { client, actorId, guard } = auth;
    await guard();
    const { data, error } = await writeAuditStackingSpace(client, {
      buildingId: id, spaceId: body.space_id, actorId,
      revision: Number(body.expected_revision), patch,
    });
    if (error) {
      if (error.code === '40001') return reply({ error: '已有其他修改，请刷新后重试' }, 409);
      if (error.code === 'P0002') return reply({ error: '单元已不存在' }, 404);
      if (error.code === '22023' || error.code === '23514') return reply({ error: '提交的数据不符合要求' }, 400);
      if (error.code === '42501') return reply({ error: '管理员权限已失效' }, 403);
      return databaseUnavailable(error);
    }
    await guard();
    return reply({ space: data });
  } catch (error) {
    return databaseUnavailable(error);
  }
});

export const POST = withAuditOutcome('stacking-plan/item', async function (request: NextRequest, context: RouteContext) {
  try {
    const id = await getId(context);
    if (!id) return reply({ error: '无效的楼宇 ID' }, 400);
    const auth = await authorize(request);
    if ('response' in auth) return auth.response;
    const { client, actorId, guard } = auth;
    if ((request.headers.get('content-type') ?? '').toLowerCase().includes('multipart/form-data')) {
      const claimedLength = Number(request.headers.get('content-length') ?? 0);
      if (claimedLength > MAX_EVIDENCE_BYTES + 16384) return reply({ error: '原件不得超过 4 MB' }, 413);
      const form = await request.formData();
      const original = form.get('file');
      const sourceId = form.get('source_id');
      // Node/undici and jsdom expose different File constructors. Validate the
      // standard web File contract rather than comparing one global constructor.
      const fileLike = original !== null && typeof original !== 'string'
        && typeof original.name === 'string' && typeof original.type === 'string'
        && typeof original.size === 'number' && typeof original.arrayBuffer === 'function';
      if (typeof sourceId !== 'string' || !/^[a-zA-Z0-9_-]{2,100}$/.test(sourceId)
          || !fileLike) return reply({ error: '请选择有效来源与原始文件' }, 400);
      const ext = ORIGINAL_MIMES[original.type];
      if (!ext || original.size < 1 || original.size > MAX_EVIDENCE_BYTES)
        return reply({ error: '仅允许 4 MB 内的 PNG、JPG、WebP、PDF 或 XLSX 原件' }, 400);
      const buffer = Buffer.from(await original.arrayBuffer());
      // Detect the actual file signature; do not trust a caller-provided MIME.
      const signature = buffer.subarray(0, 8);
      const validMagic = original.type === 'image/png'
        ? signature.equals(Buffer.from([137,80,78,71,13,10,26,10]))
        : original.type === 'image/jpeg'
          ? signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff
          : original.type === 'image/webp'
            ? buffer.toString('ascii',0,4) === 'RIFF' && buffer.toString('ascii',8,12) === 'WEBP'
            : original.type === 'application/pdf'
              ? buffer.toString('ascii',0,5) === '%PDF-'
              : signature[0] === 0x50 && signature[1] === 0x4b && signature[2] === 3 && signature[3] === 4;
      if (!validMagic) return reply({ error: '文件内容与声明格式不符' }, 400);
      const filename = original.name.split(/[\\/]/).pop()?.replace(/[\x00-\x1f\x7f]/g,'').slice(0,200) || 'original.' + ext;
      const sha256 = createHash('sha256').update(buffer).digest('hex');
      const path = id + '/' + sourceId + '/' + sha256 + '.' + ext;
      const { data: source, error: sourceError } = await client.from('stacking_plan_sources')
        .select('id,evidence_sha256,evidence_storage_path')
        .eq('building_id', id).eq('id', sourceId).maybeSingle();
      if (sourceError) return databaseUnavailable(sourceError);
      if (!source) return reply({ error: '来源不存在' }, 404);
      await guard();
      if (source.evidence_sha256 === sha256 && source.evidence_storage_path === path) {
        return reply({ ok: true, duplicate: true, sha256 });
      }

      const existingBucket = await client.storage.getBucket(EVIDENCE_BUCKET);
      if (!existingBucket.data) {
        const created = await client.storage.createBucket(EVIDENCE_BUCKET, {
          public: false, fileSizeLimit: MAX_EVIDENCE_BYTES, allowedMimeTypes: Object.keys(ORIGINAL_MIMES),
        });
        if (created.error) {
          // A concurrent admin may have created it; verify again without loosening access.
          const raced = await client.storage.getBucket(EVIDENCE_BUCKET);
          if (!raced.data) return databaseUnavailable(created.error);
        }
      }
      const bucket = await client.storage.getBucket(EVIDENCE_BUCKET);
      if (bucket.error || !bucket.data || bucket.data.public) {
        return reply({ error: '原件私有存储未配置或权限不安全' }, 503);
      }
      const uploaded = await client.storage.from(EVIDENCE_BUCKET)
        .upload(path, buffer, { contentType: original.type, cacheControl: '0', upsert: false });
      if (uploaded.error) {
        // A prior request may have uploaded the immutable object then lost its
        // metadata RPC response. Only resume if downloaded bytes match exactly.
        const existing = await client.storage.from(EVIDENCE_BUCKET).download(path);
        if (existing.error || !existing.data) return databaseUnavailable(uploaded.error);
        const previousBytes = Buffer.from(await existing.data.arrayBuffer());
        if (previousBytes.length !== buffer.length
            || createHash('sha256').update(previousBytes).digest('hex') !== sha256) {
          return reply({ error: '原件存储中存在不一致的同路径文件，请联系管理员' }, 409);
        }
      }
      await guard();
      const { data, error } = await client.rpc('stacking_plan_source_attach', {
        p_building_id: id, p_source_id: sourceId, p_actor: actorId,
        p_path: path, p_name: filename, p_mime: original.type,
        p_size: original.size, p_sha256: sha256,
      });
      if (error) {
        // Never delete an existing source file. This new content-addressed object
        // remains private for administrative recovery if metadata persistence fails.
        return databaseUnavailable(error);
      }
      await guard();
      return reply({ ok: true, source: data, sha256 });
    }
    const input: unknown = await request.json().catch(() => null);
    const body = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
    if (body.action === 'create_tower' || body.action === 'import_units') {
      const parsed = requestSchema.safeParse(body);
      if (!parsed.success) return reply({ error: '请核对楼座、楼层与单元信息' }, 422);
      const operation = parsed.data;
      if (operation.action === 'create_tower' &&
          !readRequestedFloors(operation.start, operation.end, operation.skip).length) {
        return reply({ error: '起止楼层与跳过楼层无法生成有效楼层' }, 422);
      }
      const operator = await managementClient(request);
      if (!operator) return reply({ error: '管理员权限已失效' }, 403);
      await guard();
      // The database checks the operator's role and records the audit in the same transaction.
      const { data, error } = await operator.rpc('stacking_plan_initialize_v1', {
        p_building_id: id, p_request: operation,
      });
      if (error?.code === '42501') return reply({ error: '管理员权限已失效' }, 403);
      if (error?.code === 'P0002') return reply({ error: '楼宇不存在' }, 404);
      if (error?.code === '23505' || error?.code === '40001') {
        return reply({ error: '楼座、楼层面积或单元与现有记录冲突，请刷新后核对' }, 409);
      }
      if (error?.code === '22023' || error?.code === '23514') {
        return reply({ error: '请核对楼座、楼层与单元信息' }, 422);
      }
      if (error) return databaseUnavailable(error);
      await guard();
      return reply({ result: data }, 201);
    }
    if (body.action !== 'export' || !['xlsx','png','svg'].includes(String(body.format))) {
      return reply({ error: '无效的导出类型' }, 400);
    }
    const { data: building, error: buildingError } = await findBuilding(client, id);
    if (buildingError || !building) return reply({ error: '楼宇不存在或不可读取' }, 404);
    await guard();
    return withCriticalAudit(client,{user_id:actorId,action_type:'STACKING_PLAN_EXPORT',module:'stacking-plan',target_table:'buildings',target_id:id,
      details:{entry:'stacking_plan',building_id:id,format:String(body.format),phase:'export_requested'}},'stacking-plan/export',async record=>{await guard();record({phase:'export_authorized',target_name:building.name});return reply({ok:true});},true);
  } catch (error) {
    return databaseUnavailable(error);
  }
});
