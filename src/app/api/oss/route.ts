import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { sanitizeAuditText } from '@/src/utils/auditSanitizer';
import { readingEntry } from '@/src/utils/readingAuditContext';
import { NextResponse } from 'next/server';
import OSS from 'ali-oss';
import crypto from 'crypto';
import { z } from 'zod';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { scheduleAuditBestEffort, withCriticalAudit } from '@/src/lib/serverAudit';
import { canReadBusiness } from '@/src/lib/permissions/businessRead';
import { resolveEffectiveRequestIdentity, type EffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { prepareUploadManifest, lookupUploadManifest, confirmUploadManifest, recordUploadPermits } from './uploadReceipts';
import { createIsolatedRequestTiming } from '@/src/lib/server/isolatedRequestTiming';

export const dynamic = 'force-dynamic';

type VerifiedUser = {
  user: { id: string; email?: string };
  role: string;
  admin: SupabaseClient;
  isImpersonating: boolean;
  effectiveUserId?: string;
  identity: EffectiveRequestIdentity;
};

type DeleteStats = { total: number; success: number; failed: number };
type MoveStats = { total: number; copied: number; deleted: number; failed: number };
type MoveStage = 'complete' | 'copy' | 'delete-source';
type MoveResult = { success: boolean; message: string; stats: MoveStats; stage: MoveStage; conflict?: boolean };
type OSSListObject = { name: string; size: number; lastModified?: string | Date };
type OssAuditOutcome = 'success' | 'partial' | 'failed';
type OssRequestMode = 'single' | 'batch';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getOSSClient() {
  const accessKeyId = process.env.NEW_OSS_AK?.trim();
  const accessKeySecret = process.env.NEW_OSS_SK?.trim();
  if (!accessKeyId || !accessKeySecret) throw new Error('OSS 服务配置不完整');

  return new OSS({
    region: process.env.NEW_OSS_REGION || 'oss-cn-hongkong',
    accessKeyId,
    accessKeySecret,
    bucket: process.env.NEW_OSS_BUCKET || 'colliers-reports-data',
    timeout: 7000,
    secure: true,
  });
}

type OSSClient = ReturnType<typeof getOSSClient>;

type OssAuthorization =
  | { verified: VerifiedUser; response: null }
  | { verified: null; response: NextResponse };

function authError(message: string, status: number): Extract<OssAuthorization, {verified: null}> {
  return { verified: null, response: NextResponse.json({ status: 'error', message }, {
    status, headers: { 'Cache-Control': 'private, no-store' },
  }) };
}

const readDenied = () => NextResponse.json({ status: 'error', message: '当前账号无权读取业务资料' }, {
  status: 403, headers: { 'Cache-Control': 'private, no-store' },
});

async function verifyUser(request: Request, purpose: 'identity' | 'business-read'): Promise<OssAuthorization> {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SECRET_KEY;
    if (!supabaseUrl || !serviceRoleKey) return authError('资料服务配置不完整', 503);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const identityResult = await resolveEffectiveRequestIdentity(request, admin, purpose);
    if ('response' in identityResult) {
      const { error } = await identityResult.response.json();
      return authError(error, identityResult.response.status);
    }
    const { identity } = identityResult;
    return {
      response: null,
      verified: {
        user: { id: identity.caller.id, email: identity.caller.email },
        role: identity.effectiveRole,
        admin,
        isImpersonating: identity.isImpersonating,
        effectiveUserId: identity.effectiveUserId,
        identity,
      },
    };
  } catch {
    return authError('暂时无法验证资料访问权限', 503);
  }
}

function canManage(role: string): boolean {
  return role === 'admin';
}

function requireUser(request: Request) {
  return verifyUser(request, 'business-read');
}

async function requireManager(request: Request) {
  const auth = await verifyUser(request, 'identity');
  if (auth.response) return auth;
  if (auth.verified.isImpersonating) {
    return authError('用户模拟为只读模式，不能管理云盘', 403);
  }
  if (!canManage(auth.verified.role)) {
    return authError('权限不足：只有管理员可以执行此操作', 403);
  }
  return auth;
}

async function writeOssAudit(
  verified: VerifiedUser,
  actionType: 'OSS_FILE_ACCESS',
  details: Record<string, unknown> & { outcome: OssAuditOutcome },
  context: string,
  targetName?: string,
) {
  scheduleAuditBestEffort(verified.admin, {
    user_id: verified.user.id,
    action_type: actionType,
    details: {
      ...details,
      authority: 'server',
    },
    request_source: 'server',
    module: 'oss',
    page_url: '/oss',
    target_name: targetName,
  }, context);
}

function validObjectKey(key: string) {
  const parts = key.replace(/\/$/, '').split('/');
  return Buffer.byteLength(key) <= 1023 && parts.every(part =>
    part.trim() !== '' && part !== '.' && part !== '..' && !part.includes('\\')
    && !Array.from(part).some(char => char.charCodeAt(0) < 32));
}

function isOssConflict(error: unknown) {
  const failure = error as { status?: number; code?: string } | null;
  return failure?.status === 409 || failure?.status === 412 || failure?.code === 'FileAlreadyExists';
}

// On a versioned bucket OSS may ignore x-oss-forbid-overwrite. Claim the
// exact paths (including directory trees) synchronously in this process.
const activePaths = new Set<string>();
const RESERVATION_MS = 15 * 60_000;
const UPLOAD_GRACE_MS = 2 * 60_000;
const UPLOAD_LEASE_MS = 12 * 60_000;

// Stop issuing writes before a pending receipt can age out. Leave a minute
// for the last OSS request (seven-second SDK timeout) and clock skew.
function checkWriteDeadline(writeUntil: number) {
  if (Date.now() >= writeUntil) throw new MoveConflict('目录操作超时，已停止后续写入，请刷新目录核对。');
}
function overlaps(a: string, b: string) {
  return a === b || a.endsWith('/') && b.startsWith(a) || b.endsWith('/') && a.startsWith(b);
}

function reservePaths(keys: string[]) {
  for (const active of activePaths) if (keys.some(key => overlaps(key, active))) return null;
  keys.forEach(key => activePaths.add(key));
  return () => keys.forEach(key => activePaths.delete(key));
}

function busyPath() {
  return NextResponse.json({ status: 'error', message: '同名文件或目录正在处理中，请稍后刷新目录。' }, { status: 409 });
}

type UploadReceipt = {
  id: string; actor_id: string; target_id: string;
  details: { upload_expires_at?: number; upload_lease_until?: number; upload_renewed_in_flight?: boolean };
};

function uploadDeadline(receipt: UploadReceipt) {
  return receipt.details.upload_lease_until ?? (receipt.details.upload_expires_at ?? 0) + UPLOAD_GRACE_MS;
}

function reservationUnavailable() {
  return NextResponse.json({ status:'error', message:'暂时无法核对目录中的其他操作，请刷新后重试。' }, {status:503});
}

// Only a missing business table during a rolling upgrade can use legacy
// receipt claims. A failed or timed-out storage reservation cannot be ignored.
const claimTable = (legacy: boolean) => legacy ? 'audit_operation_receipts' : 'oss_operation_claims';

async function closeClaims(admin: SupabaseClient, ids: string[], state: 'success' | 'failed') {
  try {
    await withRequestTimeout(3000, null, async signal => {
      const update = admin.from('oss_operation_claims').update({state}).in('id',ids).eq('state','pending');
      const {error} = await update.abortSignal(signal);
      if (error) throw error;
    });
  } catch {
    // An already-applied storage effect cannot be retried just to finish a
    // lease. Other workers will check the object again when the claim expires.
    console.warn('[oss] reservation release deferred');
  }
}

// Changing the lease must never extend the signed OSS policy or change the
// original audit timestamp. Zero releases only the path, not the evidence.
// A delayed queue cancellation or expiry check cannot undo a renewal.
async function setUploadLease(admin: SupabaseClient, receipt: UploadReceipt, until: number, unused = false, legacy = false) {
  const previous = receipt.details.upload_lease_until;
  const evidence = until > 0 && !unused ? { upload_renewed_in_flight:true } : {};
  let query = admin.from(claimTable(legacy))
    .update({ details:{ ...receipt.details, ...evidence, upload_lease_until:until } })
    .eq('id',receipt.id).eq('actor_id',receipt.actor_id).eq('action_type','OSS_UPLOAD').eq('state','pending');
  // Cancellation can supersede a racing pre-send renewal but never a
  // heartbeat from an active transfer. Expiry cleanup must match the lease.
  if (unused && until === 0) query = query.is('details->>upload_renewed_in_flight',null);
  else query = previous == null
    ? query.is('details->>upload_lease_until',null)
    : query.eq('details->>upload_lease_until',String(previous));
  const { data, error } = await query.select('id').maybeSingle();
  if (error) return reservationUnavailable();
  if (!data) return busyPath();
}

async function checkExpiredUpload(admin: SupabaseClient, client: OSSClient, receipt: UploadReceipt, legacy: boolean) {
  // Transfers stop UPLOAD_GRACE_MS before this check. Even an aborted
  // browser request can finish in storage during that settling period.
  // Do not let a stale directory view move or remove that new object.
  const exists = await objectExists(client, receipt.target_id).catch(() => null);
  if (exists === null) return reservationUnavailable();
  const changed = await setUploadLease(admin, receipt, 0, false, legacy);
  if (changed) return changed;
  if (exists) return NextResponse.json({
    status:'error', message:'上传位置已有文件或版本已更新，请刷新目录核对。',
  }, {status:409});
}

// Every worker commits its claim before checking for other writers and
// before HEAD. In-flight uploads can outlive both the signed policy and the
// 15-minute window used for ordinary operations. Include old uploads until
// confirmation, cancellation or an explicit HEAD check releases the claim.
async function verifyReservation(admin: SupabaseClient, client: OSSClient, keys: string[], reservation: string, legacy: boolean) {
  const since = new Date(Date.now() - RESERVATION_MS).toISOString();
  const requested = keys.map(key => sanitizeAuditText(key)!);
  const expired: UploadReceipt[] = [];
  let ownClaim = false;
  let cursor: string | undefined;
  // Pending uploads may span multiple PostgREST pages. A keyset cursor
  // does not skip rows if another worker finishes an earlier receipt.
  for (;;) {
    const page = admin.from(claimTable(legacy))
      .select('id,actor_id,action_type,target_id,details', {count:'exact'}).eq('target_table','oss_objects').eq('state','pending')
      .or(`created_at.gte.${since},details->>upload_lease_until.gt.0,and(details->>upload_lease_until.is.null,details->>upload_expires_at.gt.0)`)
      .order('id').limit(250);
    if (cursor) page.gt('id',cursor);
    const {data,error,count} = await page;
    if (error || !data || count == null) return reservationUnavailable();
    for (const row of data) {
      const { target_id, details } = row;
      if (details?.reservation === reservation) { ownClaim = true; continue; }
      const occupied = [sanitizeAuditText(target_id), details?.targetPath];
      if (!occupied.some(path => typeof path === 'string' && requested.some(key => overlaps(key, path)))) continue;
      if (row.action_type !== 'OSS_UPLOAD' || typeof details?.upload_expires_at !== 'number') return busyPath();
      const until = uploadDeadline(row);
      if (until === 0) continue;
      if (until > Date.now()) return busyPath();
      expired.push(row);
    }
    if (data.length === count) break;
    const last = data.at(-1)?.id;
    if (!last || (cursor && last <= cursor)) return reservationUnavailable();
    cursor = last;
  }
  if (!ownClaim) return reservationUnavailable();
  for (const row of expired) {
    const blocked = await checkExpiredUpload(admin, client, row, legacy);
    if (blocked) return blocked;
  }
}

// A directory can exist with no marker object. Check its prefix, including
// descendants, before copying anything. An unavailable check must fail closed.
async function destinationExists(client: OSSClient, key: string) {
  if (key.endsWith('/')) {
    const result = await client.list({ prefix: key, 'max-keys': 1 }, {});
    return Boolean(result.objects?.length || result.prefixes?.length);
  }
  return objectExists(client, key);
}

async function objectExists(client: OSSClient, key: string) {
  try {
    await client.head(key);
    return true;
  } catch (error) {
    if (isMissingObject(error)) return false;
    throw error;
  }
}

// Use a fresh options object for each call. ali-oss mutates request headers.
// Keep the service's no-overwrite check in addition to the destination preflight.
function forbidOverwrite() {
  return { headers: { 'x-oss-forbid-overwrite': 'true' } };
}

// A versioned source always uses GetObjectVersion / DeleteObjectVersion.
// Older objects can have a mutable "null" version even after versioning was
// enabled. Recheck those by ETag AND size while the paths are reserved.
class MoveConflict extends Error {
  constructor(message: string, readonly copied = false) { super(message); }
}
type MoveSource = { key: string; versionId: string } | { key: string; versionId?: undefined; etag: string; size: number };
type CopiedObject = { source: MoveSource; destination: MoveSource; writeUntil: number };

function objectVersion(id: unknown, copied = false): string | undefined {
  if (id == null || id === '' || typeof id === 'string' && id.toLowerCase() === 'null') return undefined;
  if (typeof id !== 'string' || /[\s?#&]/.test(id)) throw new MoveConflict('无法核实文件版本，原件已保留，请刷新目录。', copied);
  return id;
}

function objectEtag(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const tag = value.trim().replace(/^"([^"]+)"$/, '$1');
  return tag && /^[\x21\x23-\x7e]+$/.test(tag) ? tag : undefined;
}

async function moveSource(client: OSSClient, key: string): Promise<MoveSource> {
  const { res } = await client.head(key);
  const headers = res.headers as Record<string, unknown>;
  const versionId = objectVersion(headers['x-oss-version-id']);
  if (versionId) return { key, versionId };
  const etag = objectEtag(headers.etag);
  const length = headers['content-length'];
  const size = Number(length);
  if (!etag || !/^\d+$/.test(String(length)) || !Number.isSafeInteger(size)) {
    throw new MoveConflict('无法核实文件标识或大小，原件已保留，请刷新目录。');
  }
  return { key, etag, size };
}

async function copyVersion(client: OSSClient, source: MoveSource, newKey: string, writeUntil: number): Promise<CopiedObject> {
  checkWriteDeadline(writeUntil);
  const options = source.versionId !== undefined
    ? { ...forbidOverwrite(), versionId: source.versionId }
    : { headers: { ...forbidOverwrite().headers, 'x-oss-copy-source-if-match': `"${source.etag}"` } };
  const { res, data } = await client.copy(newKey, source.key, options);
  if (res?.status !== 200) throw new MoveConflict('复制结果未确认，原件已保留，请刷新目录。');
  const headers = (res.headers ?? {}) as Record<string, unknown>;
  const copiedVersion = headers['x-oss-copy-source-version-id'];
  if (copiedVersion !== undefined && objectVersion(copiedVersion, true) !== source.versionId) {
    throw new MoveConflict('已复制，但原文件版本与预期不符。已保留原件，请刷新目录。', true);
  }
  const versionId = objectVersion(headers['x-oss-version-id'], true);
  if (versionId) return { source, writeUntil, destination: { key: newKey, versionId } };
  if (source.versionId !== undefined) throw new MoveConflict('已复制，但无法核实目标版本，原件已保留，请刷新目录。', true);
  // Multipart objects may get a different ETag on copy. In that case only
  // the copy receipt can identify the new object, not a later HEAD alone.
  const etag = objectEtag(data?.etag ?? headers.etag ?? source.etag);
  if (!etag) throw new MoveConflict('已复制，但无法核实目标文件标识，原件已保留，请刷新目录。', true);
  return { source, writeUntil, destination: { key: newKey, etag, size: source.size } };
}

async function deleteCopiedVersion(client: OSSClient, { source, destination, writeUntil }: CopiedObject) {
  // Verify the destination first, then the source immediately before DELETE.
  for (const expected of [destination, source]) {
    const actual = await moveSource(client, expected.key);
    if (actual.versionId !== expected.versionId || (actual.versionId === undefined && expected.versionId === undefined
        && (expected.etag !== actual.etag || expected.size !== actual.size))) {
      throw new MoveConflict('复制后文件已更新，原件已保留，请刷新目录核对。');
    }
  }
  checkWriteDeadline(writeUntil);
  if (source.versionId || destination.versionId) {
    // An immutable destination in this same bucket proves versioning is on.
    // Address a legacy null version explicitly so a later write stays visible.
    const options = { versionId: source.versionId ?? 'null', headers: {} };
    await client.delete(source.key, options);
  } else {
    await client.delete(source.key);
  }
  try {
    await client.head(source.key);
  } catch (error) {
    if (isMissingObject(error)) return;
    throw error;
  }
  throw new MoveConflict('已复制，原位置还有其他版本，请刷新目录核对。');
}

function isMissingObject(error: unknown) {
  const failure = error as { status?: number; code?: string } | null;
  return failure?.code === 'NoSuchKey' || (failure?.status === 404 && !failure.code);
}

async function listAllObjects(client: OSSClient, prefix: string): Promise<string[]> {
  const allObjects: string[] = [];
  let marker: string | undefined;

  do {
    const result = await client.list({ prefix, marker, 'max-keys': 1000 }, {});
    const objects = (result.objects ?? []) as OSSListObject[];
    allObjects.push(...objects.map((object) => object.name).filter((name: string) => name !== prefix));
    if (result.isTruncated && (!result.nextMarker || result.nextMarker === marker)) {
      throw new Error('未能完整读取文件夹，操作已停止，请刷新后重试。');
    }
    marker = result.nextMarker;
  } while (marker);

  return allObjects;
}

async function batchDeleteObjects(client: OSSClient, keys: string[], writeUntil: number) {
  const batchSize = 100;
  let success = 0;
  let failed = 0;

  for (let index = 0; index < keys.length; index += batchSize) {
    const batch = keys.slice(index, index + batchSize);
    try {
      checkWriteDeadline(writeUntil);
      const result = await client.deleteMulti(batch, { quiet: false });
      const deleted = new Set((result.deleted ?? []).map((entry: { Key: string }) => entry.Key));
      const confirmed = batch.filter(key => deleted.has(key)).length;
      success += confirmed;
      failed += batch.length - confirmed;
    } catch {
      failed += batch.length;
    }
  }

  return { success, failed };
}

async function deleteFolderRecursive(client: OSSClient, folderKey: string, writeUntil: number): Promise<{ success: boolean; message: string; stats: DeleteStats }> {
  if (!folderKey.endsWith('/')) {
    return { success: false, message: '文件夹路径必须以 / 结尾', stats: { total: 0, success: 0, failed: 0 } };
  }

  const objects = await listAllObjects(client, folderKey);
  const deleted = await batchDeleteObjects(client, objects, writeUntil);
  // Keep the parent marker when some children could not be removed, so the
  // user can find the remaining items on refresh.
  if (!deleted.failed) {
    try {
      checkWriteDeadline(writeUntil);
      await client.delete(folderKey);
    } catch {
      return {
        success: false,
        message: '文件夹本身未能删除，请刷新后重试。',
        stats: { total: objects.length + 1, success: deleted.success, failed: 1 },
      };
    }
  }

  const stats = { total: objects.length, success: deleted.success, failed: deleted.failed };
  return deleted.failed
    ? { success: false, message: `已删除 ${deleted.success} 项，另有 ${deleted.failed} 项未能确认删除。`, stats }
    : { success: true, message: objects.length ? `已删除文件夹及 ${objects.length} 个子对象` : '空文件夹已删除', stats };
}

async function renameFolderRecursive(client: OSSClient, oldPrefix: string, newPrefix: string, writeUntil: number): Promise<MoveResult> {
  if (!oldPrefix.endsWith('/') || !newPrefix.endsWith('/')) {
    return {
      success: false,
      message: '文件夹路径必须以 / 结尾',
      stats: { total: 0, copied: 0, deleted: 0, failed: 0 },
      stage: 'copy',
    };
  }

  const objects = await listAllObjects(client, oldPrefix);
  const sources: MoveSource[] = [];
  try {
    // Prefixes need no marker. A marker that appears *after* this snapshot
    // belongs to another writer and is never included in this operation.
    try { sources.push(await moveSource(client, oldPrefix)); }
    catch (error) { if (!isMissingObject(error)) throw error; }
    for (const key of objects) sources.push(await moveSource(client, key));
    if (!sources.length) throw new MoveConflict('原目录已变化，请刷新后重试。');
  } catch (error) {
    return {
      success: false, stage: 'copy', conflict: error instanceof MoveConflict,
      stats: { total: Math.max(1, objects.length), copied: 0, deleted: 0, failed: 1 },
      message: error instanceof MoveConflict ? error.message : '无法核实原目录全部版本，尚未复制，请刷新后重试。',
    };
  }
  let copied = 0;
  let deleted = 0;
  let failed = 0;
  let conflict = false;
  const copiedPairs: CopiedObject[] = [];
  for (const source of sources) {
    const newKey = newPrefix + source.key.slice(oldPrefix.length);
    try {
      if (await objectExists(client, newKey)) throw new MoveConflict('目标目录已有同名文件。');
      copiedPairs.push(await copyVersion(client, source, newKey, writeUntil));
      copied += 1;
    } catch (error) {
      if (error instanceof MoveConflict && error.copied) copied++;
      conflict ||= error instanceof MoveConflict || isOssConflict(error);
      failed += 1;
    }
  }

  if (failed > 0) {
    // 复制阶段不完整时不删除源对象，避免把“重命名”变成数据丢失。
    return {
      success: false,
      message: `已确认复制 ${copied} 个对象，另有操作未完成。原目录已保留，请刷新目录核对。`,
      stats: { total: sources.length, copied, deleted, failed },
      stage: 'copy', conflict,
    };
  }

  for (const pair of copiedPairs.reverse()) {
    try {
      await deleteCopiedVersion(client, pair);
      deleted += 1;
    } catch (error) {
      conflict ||= error instanceof MoveConflict;
      failed += 1;
    }
  }

  if (!failed) {
    // An object added after enumeration was not part of this move. Report it
    // without ever appending a new key to the set approved for deletion.
    try {
      conflict = await destinationExists(client, oldPrefix);
    } catch {
      conflict = true;
    }
    if (conflict) return {
      success: false,
      conflict: true,
      message: '已移动所选文件，但无法确认原目录已清空，请刷新核对新增内容。',
      stats: { total: sources.length, copied, deleted, failed },
      stage: 'delete-source',
    };
  }
  return failed
    ? {
        success: false,
        conflict,
        message: `新目录已创建，原位置有 ${failed} 个对象需核对，请刷新后查看。`,
        stats: { total: sources.length, copied, deleted, failed },
        stage: 'delete-source',
      }
    : {
        success: true,
        message: `已重命名文件夹及 ${objects.length} 个子对象`,
        stats: { total: sources.length, copied, deleted, failed },
        stage: 'complete',
      };
}

export const GET = withAuditOutcome('oss', async function (request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action');

  try {
    if (action === 'get-signature') {
      return NextResponse.json({status:'error',message:'上传入口已更新，请刷新页面后重试。'},{status:410});
    }

    if (action === 'get-list') {
      const timing = createIsolatedRequestTiming(request);
      // 列表只返回对象元数据；实际预览/下载 URL 由 access 接口按次签发并完成服务端审计。
      const auth = await timing.measure('auth', () => requireUser(request));
      const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0' };
      if (auth.response) {
        auth.response.headers.set('Cache-Control', privateHeaders['Cache-Control']);
        return auth.response;
      }

      const prefix = searchParams.get('prefix') || '';
      const marker = searchParams.get('marker') || undefined;
      if (marker && !marker.startsWith(prefix)) {
        return NextResponse.json({ status: 'error', message: '目录分页游标无效' }, { status: 400, headers: privateHeaders });
      }
      const client = getOSSClient();
      const listStarted = timing.start();
      const result = await client.list({ prefix, marker, delimiter: '/', 'max-keys': 1000 }, {});
      timing.finish('object-list', listStarted);

      const folders = (result.prefixes ?? []).map((folder: string) => ({
        name: folder,
        shortName: folder.replace(prefix, '').replace(/\/$/, ''),
        type: 'folder' as const,
      }));
      const objects = (result.objects ?? []) as OSSListObject[];
      const files = objects
        .filter((object: OSSListObject) => object.name !== prefix && !object.name.endsWith('/') && !object.name.endsWith('.keep'))
        .map((object: OSSListObject) => ({
          name: object.name,
          shortName: object.name.replace(prefix, ''),
          size: `${(object.size / 1024 / 1024).toFixed(2)} MB`,
          sizeBytes: object.size,
          lastModified: object.lastModified,
          type: 'file' as const,
        }));

      if (!await canReadBusiness(request, auth.verified.identity, auth.verified.admin)) return readDenied();
      return timing.response(() => NextResponse.json({
        status: 'success',
        currentPath: prefix,
        truncated: Boolean(result.isTruncated),
        nextMarker: result.isTruncated ? result.nextMarker ?? null : null,
        data: [...folders, ...files],
      }, { headers: privateHeaders }));
    }

    return NextResponse.json({ status: 'error', message: '无法识别资料操作。' }, { status: 400 });
  } catch {
    return NextResponse.json({ status: 'error', message: '资料目录暂时无法读取，请稍后重试。' }, { status: 500 });
  }
});

export const POST = withAuditOutcome('oss', async function (request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action');
  const requestMode: OssRequestMode = searchParams.get('batch') === '1' ? 'batch' : 'single';

  if (action === 'access') {
    const timing = createIsolatedRequestTiming(request);
    const auth = await timing.measure('auth', () => requireUser(request));
    if (auth.response) return auth.response;
    const verified = auth.verified;
    const canStillRead = () => canReadBusiness(request, verified.identity, verified.admin);

    try {
      const body = await request.json().catch(() => ({})) as Record<string, unknown>;
      const fileKey = typeof body.file_name === 'string' ? body.file_name.trim() : '';
      if (!fileKey || fileKey.endsWith('/')) {
        return NextResponse.json({ status: 'error', message: '缺少有效文件路径' }, { status: 400 });
      }

      const accessMethod = body.access_method === 'download' ? 'download' : 'preview';
      const source = typeof body.source === 'string' ? body.source.slice(0, 80) : 'library';
      const displayName = typeof body.display_name === 'string' && body.display_name.trim()
        ? body.display_name.trim().slice(0, 500)
        : fileKey.split('/').filter(Boolean).pop() || fileKey;
      const folder = fileKey.includes('/') ? fileKey.slice(0, fileKey.lastIndexOf('/') + 1) : '/';
      const client = getOSSClient();
      const urlOptions: { expires: number; response?: Record<string, string> } = { expires: 300 };
      if (accessMethod === 'download') {
        urlOptions.response = {
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(displayName)}`,
        };
      }
      const signStarted = timing.start();
      const url = client.signatureUrl(fileKey, urlOptions);
      timing.finish('sign', signStarted);

      const reading={entry:readingEntry(request.headers.get('x-reading-entry') || 'library'),correlation_id:/^[0-9a-f-]{36}$/i.test(request.headers.get('x-reading-id') || '')?request.headers.get('x-reading-id'):undefined,is_impersonating:verified.isImpersonating,effective_user_id:verified.effectiveUserId};
      const details = {...reading,phase:'download_requested',file_name:fileKey,display_name:displayName,folder,access_method:accessMethod,source,outcome:'success'};
      if (accessMethod === 'download') {
        const response = await withCriticalAudit(verified.admin, { user_id: verified.user.id, action_type: 'OSS_FILE_DOWNLOAD',
          module: 'oss', target_table: 'oss_objects', target_id: fileKey, details }, 'oss/download', async record => {
          if (!await canStillRead()) return readDenied();
          record({ phase: 'download_link_issued', target_name: displayName });
          return timing.response(() => NextResponse.json({ status: 'success', url }));
        }, true);
        return response.ok && !await canStillRead() ? readDenied() : response;
      }
      if (!await canStillRead()) return readDenied();
      const auditStarted = timing.start();
      await writeOssAudit(verified, 'OSS_FILE_ACCESS', {...reading,phase:'resource_access_issued',
        file_name: fileKey,
        display_name: displayName,
        folder,
        file_type: typeof body.file_type === 'string' ? body.file_type : undefined,
        file_size_bytes: typeof body.file_size_bytes === 'number' ? body.file_size_bytes : undefined,
        access_method: accessMethod,
        source,
        outcome: 'success',
      }, 'oss/file-access', displayName);
      timing.finish('audit', auditStarted);

      return timing.response(() => NextResponse.json({ status: 'success', url }));
    } catch {
      return NextResponse.json({ status: 'error', message: '暂时无法访问文件，请重试。' }, { status: 500 });
    }
  }

  const auth = await requireManager(request);
  if (auth.response) return auth.response;
  const verified = auth.verified;
  if (!verified) return NextResponse.json({ status: 'error', message: '未授权：请先登录' }, { status: 401 });

  let release: (() => void) | null = null;
  try {
    const client = getOSSClient();
    const reservation = crypto.randomUUID();
    const writeUntil = Date.now() + RESERVATION_MS - 60_000;
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;

    if (action === 'prepare-upload') {
      // Some older clients omit the flag. It never lowers the requirements on a new upload.
      const parsed = z.object({
        version_evidence: z.literal(1).default(1),
        files: z.array(z.object({
          file_name: z.string().min(1).max(1024),
          size: z.number().int().min(1).max(100 * 1024 * 1024),
        })).min(1).max(100),
      }).safeParse(body);
      if (!parsed.success) return NextResponse.json({ status: 'error', message: '每次最多上传 100 个文件，单个文件不能为空或超过 100 MB。' }, { status: 400 });
      if (new Set(parsed.data.files.map(file => file.file_name.trim().toLowerCase())).size !== parsed.data.files.length
        || parsed.data.files.some(file => !validObjectKey(file.file_name) || file.file_name.endsWith('/'))) {
        return NextResponse.json({ status: 'error', message: '请选择名称不重复、路径有效的文件。' }, { status: 400 });
      }
      const keys = parsed.data.files.map(file => file.file_name);
      release = reservePaths(keys);
      if (!release) return busyPath();
      const expiration = new Date(Date.now() + 10 * 60_000);
      const receipts = parsed.data.files.map(file => ({
        id: crypto.randomUUID(), actor_id: verified.user.id, action_type: 'OSS_UPLOAD',
        target_table: 'oss_objects', target_id: file.file_name, module: 'oss',
        details: { expected_bytes: file.size, evidence: 'upload_authorized', version_evidence: 1,
          reservation, upload_expires_at: expiration.getTime() },
      }));
      const prepared = await prepareUploadManifest(verified.admin, verified.user.id, receipts, request.signal);
      if (prepared === 'forbidden') return authError('上传权限已变化', 403).response;
      if (prepared === 'unavailable') return reservationUnavailable();
      const legacy = prepared === 'legacy';
      let signed = false;
      try {
        const blocked = await verifyReservation(verified.admin, client, keys, reservation, legacy);
        if (blocked) return blocked;
        for (let i = 0; i < keys.length; i += 8) {
          const exists = await Promise.all(keys.slice(i, i + 8).map(key => objectExists(client, key))).catch(() => null);
          if (!exists) return NextResponse.json({
            status: 'error', message: '暂时无法核对目标目录，请刷新后重试。',
          }, { status: 503 });
          if (exists.some(Boolean)) return NextResponse.json({
            status: 'error', message: '目标目录已有同名文件，请刷新目录后更换名称。',
          }, { status: 409 });
        }
        const files=parsed.data.files.map((file,index)=>{
          const conditions = [
            ['content-length-range', 1, file.size],
            ['eq', '$key', file.file_name],
            ['eq', '$x-oss-forbid-overwrite', 'true'],
            ['eq', '$x-oss-meta-operation-id', receipts[index].id],
          ];
          const policy=Buffer.from(JSON.stringify({expiration:expiration.toISOString(),conditions})).toString('base64');
          const signature=crypto.createHmac('sha1',process.env.NEW_OSS_SK!.trim()).update(policy).digest('base64');
          return {file_name:file.file_name,operation_id:receipts[index].id,policy,signature};
        });
        const response = NextResponse.json({status:'success',expires_at:expiration.getTime(),server_now:Date.now(),host:`https://${client.options.bucket}.${client.options.region}.aliyuncs.com`,accessid:process.env.NEW_OSS_AK!.trim(),files},{headers:{'Cache-Control':'private, no-store'}});
        if (!legacy) recordUploadPermits(verified.admin, receipts);
        signed = true;
        return response;
      } finally {
        if (!signed && !legacy) await closeClaims(verified.admin, receipts.map(row => row.id), 'failed');
        if (!signed && legacy) await Promise.allSettled(receipts.map(row => verified.admin.rpc('audit_complete_operation', {
          p_id: row.id, p_state: 'failed', p_details: { stage: 'check', evidence: 'no_upload_authorized' },
        })));
      }
    }
    if (action === 'confirm-upload' || action === 'renew-upload' || action === 'release-upload') {
      const parsed=z.object({operation_id:z.uuid(),unused:z.boolean().optional()}).safeParse(body);
      if(!parsed.success)return NextResponse.json({status:'error',message:'上传凭据无效'},{status:400});
      const pending = () => NextResponse.json({status:'error',code:'CONFIRMATION_PENDING',message:'上传版本尚未确认，请稍后重试确认。'},{status:409});
      const found = await lookupUploadManifest(verified.admin, verified.user.id, parsed.data.operation_id, request.signal);
      if (found === 'forbidden') return authError('上传权限已变化', 403).response;
      if (found === 'pending') return pending();
      if (found === 'missing') return NextResponse.json({status:'error',message:'上传凭据不存在'},{status:404});
      const {receipt, legacy} = found;
      if (action !== 'confirm-upload') {
        const cancel = action === 'release-upload';
        if (receipt.state !== 'pending' || receipt.details.upload_lease_until === 0) {
          return cancel ? NextResponse.json({status:'success'}) : busyPath();
        }
        if (typeof receipt.details.upload_expires_at !== 'number' || !receipt.details.reservation) return busyPath();
        const now = Date.now();
        if (uploadDeadline(receipt) <= now) {
          const blocked = await checkExpiredUpload(verified.admin, client, receipt, legacy);
          if (blocked) return blocked;
          return cancel ? NextResponse.json({status:'success'}) : busyPath();
        }
        // Only a never-sent queue slot is safe to release immediately.
        // Legacy cancels and in-flight uploads must wait for the expiry HEAD.
        if (cancel) {
          if (!parsed.data.unused || receipt.details.upload_renewed_in_flight) {
            return NextResponse.json({status:'success',released:false});
          }
          const blocked = await setUploadLease(verified.admin, receipt, 0, true, legacy);
          return blocked ?? NextResponse.json({status:'success',released:true});
        }
        const until = Math.max(uploadDeadline(receipt), now + UPLOAD_LEASE_MS);
        const changed = await setUploadLease(verified.admin, receipt, until, parsed.data.unused, legacy);
        return changed ?? NextResponse.json({
          status:'success', server_now:Date.now(), transfer_until:until - UPLOAD_GRACE_MS,
        });
      }
      if(receipt.state==='success')return NextResponse.json({status:'success'});
      if(receipt.state!=='pending')return NextResponse.json({status:'error',message:'上传凭据已关闭'},{status:409});
      const head=await client.head(receipt.target_id).catch((error: { status?: number; code?: string }) => {
        if (error.status === 404 || error.code === 'NoSuchKey') return null;
        throw error;
      });
      if (!head) return NextResponse.json({status:'error',code:'OBJECT_ABSENT',message:'文件尚未传至云端'},{status:404});
      const headers=head.res.headers;
      const size=Number(headers['content-length']);const modified=Date.parse(String(headers['last-modified']));
      // Only receipts issued before version evidence was introduced can omit this metadata.
      if(receipt.details.version_evidence === 1 && headers['x-oss-meta-operation-id'] !== receipt.id) return NextResponse.json({status:'error',code:'OTHER_VERSION',message:'目录已有其他版本，请核对文件名。'},{status:409});
      if(size!==receipt.details.expected_bytes||!Number.isFinite(modified)||modified<Date.parse(receipt.created_at)-2000)return NextResponse.json({status:'error',message:'对象版本尚未确认，请刷新目录后核查'},{status:409});
      const confirmed = await confirmUploadManifest(verified.admin, receipt, legacy, request.signal, {
        verified_bytes:size, etag:String(headers.etag||'').slice(0,200), last_modified:new Date(modified).toISOString(),
      });
      if (confirmed === 'forbidden') return authError('上传权限已变化', 403).response;
      if (confirmed !== 'confirmed') return pending();
      // Confirmed by the business manifest or the verified legacy HEAD.
      // A deferred audit must never ask a browser to re-upload the bytes.
      return NextResponse.json({status:'success',audit_pending:true});
    }
    const mutationAction = action === 'create-folder' ? 'OSS_CREATE_FOLDER' : action === 'delete' ? 'OSS_DELETE' : action === 'move' ? 'OSS_MOVE' : null;
    if (!mutationAction) return NextResponse.json({status:'error',message:'无法识别资料操作。'},{status:400});
    const rawFolder = typeof body.folder === 'string' ? body.folder.trim() : '';
    const folder = rawFolder.endsWith('/') ? rawFolder : `${rawFolder}/`;
    const target = action === 'delete' ? searchParams.get('file') : action === 'move' ? body.oldKey : folder;
    const targetPath = action === 'move' && typeof body.newKey === 'string' ? body.newKey : undefined;
    const keys = [target, targetPath].filter((key): key is string => typeof key === 'string' && validObjectKey(key));
    release = reservePaths(keys);
    if (!release) return busyPath();
    if (typeof target !== 'string' || !validObjectKey(target) ||
        (action === 'move' && (!targetPath || !validObjectKey(targetPath)))) {
      return NextResponse.json({status:'error',message:'请填写有效的资料路径。'},{status:400});
    }
    const claim = await withRequestTimeout(3000, request.signal, async signal => {
      const write = verified.admin.from('oss_operation_claims').insert({
        id:reservation, actor_id:verified.user.id, action_type:mutationAction, target_id:target,
        details:{reservation,targetPath},
      });
      return await write.abortSignal(signal);
    }).catch(() => null);
    const legacy = claim?.error?.code === 'PGRST205' || claim?.error?.code === '42P01';
    if (!claim || claim.error && !legacy) return reservationUnavailable();
    let succeeded = false;
    try {
    const result = await withCriticalAudit(verified.admin, {user_id:verified.user.id,action_type:mutationAction,module:'oss',target_table:'oss_objects',
      target_id:target,
      details:{request_mode:requestMode, ...(legacy && {reservation}), targetPath}}, 'oss/'+action, async recordResult => {
    const blocked = await verifyReservation(verified.admin, client, keys, reservation, legacy);
    if (blocked) return blocked;
    if (action === 'create-folder') {
      if (!validObjectKey(folder)) return NextResponse.json({ status: 'error', message: '请填写有效的文件夹名称。' }, { status: 400 });
      if (await destinationExists(client, folder)) return NextResponse.json({ status: 'error', message: '已有同名文件夹，请换一个名称。' }, { status: 409 });
      checkWriteDeadline(writeUntil);
      await client.put(folder, Buffer.from(''), forbidOverwrite());
      recordResult({ ...{
        folderName: folder,
        outcome: 'success',
      }, target_name: folder });
      return NextResponse.json({ status: 'success' });
    }

    if (action === 'delete') {
      const fileKey = searchParams.get('file');
      if (!fileKey || !validObjectKey(fileKey)) return NextResponse.json({ status: 'error', message: '无法识别要删除的项目，请刷新目录。' }, { status: 400 });
      if (fileKey.endsWith('/')) {
        const result = await deleteFolderRecursive(client, fileKey, writeUntil);
        recordResult({ ...{
          fileName: fileKey,
          type: 'folder',
          request_mode: requestMode,
          outcome: result.success ? 'success' : 'partial',
          stats: result.stats,
          message: result.message,
        }, target_name: fileKey });
        return NextResponse.json(
          { status: result.success ? 'success' : 'error', message: result.message, stats: result.stats },
          { status: result.success ? 200 : 500 },
        );
      }

      checkWriteDeadline(writeUntil);
      await client.delete(fileKey);
      recordResult({ ...{
        fileName: fileKey,
        type: 'file',
        request_mode: requestMode,
        outcome: 'success',
      }, target_name: fileKey });
      return NextResponse.json({ status: 'success', message: '文件已删除' });
    }

    if (action === 'move') {
      const oldKey = typeof body.oldKey === 'string' ? body.oldKey : '';
      const newKey = typeof body.newKey === 'string' ? body.newKey : '';
      if (!validObjectKey(oldKey) || !validObjectKey(newKey) || oldKey === newKey) {
        return NextResponse.json({ status: 'error', message: '请更换名称或选择其他目录。' }, { status: 400 });
      }

      const oldIsFolder = oldKey.endsWith('/');
      const newIsFolder = newKey.endsWith('/');
      if (oldIsFolder !== newIsFolder) {
        return NextResponse.json({ status: 'error', message: '文件和文件夹类型不匹配（文件夹路径必须以 / 结尾）' }, { status: 400 });
      }

      if (oldIsFolder && (newKey.startsWith(oldKey) || oldKey.startsWith(newKey))) {
        return NextResponse.json({ status: 'error', message: '原目录和目标目录不能互相包含。' }, { status: 400 });
      }
      try {
        if (await destinationExists(client, newKey)) {
          const message = '目标目录已有同名项目，请更换名称或选择其他目录。';
          recordResult({ fileName: oldKey, targetPath: newKey, outcome: 'failed', stage: 'check', message });
          return NextResponse.json({ status: 'error', message }, { status: 409 });
        }
      } catch {
        const message = '暂时无法核对目标目录，原项目已保留，请稍后重试。';
        recordResult({ fileName: oldKey, targetPath: newKey, outcome: 'failed', stage: 'check', message });
        return NextResponse.json({ status: 'error', message }, { status: 503 });
      }

      if (oldIsFolder) {
        const result = await renameFolderRecursive(client, oldKey, newKey, writeUntil);
        recordResult({ ...{
          fileName: oldKey,
          targetPath: newKey,
          type: 'folder',
          outcome: result.success ? 'success' : 'partial',
          stage: result.stage,
          stats: result.stats,
          message: result.message,
        }, target_name: oldKey });
        return NextResponse.json(
          { status: result.success ? 'success' : 'error', message: result.message, stats: result.stats },
          { status: result.success ? 200 : result.conflict ? 409 : 500 },
        );
      }

      let pair: CopiedObject;
      try {
        pair = await copyVersion(client, await moveSource(client, oldKey), newKey, writeUntil);
      } catch (error) {
        const copied = error instanceof MoveConflict && error.copied ? 1 : 0;
        const stats: MoveStats = { total: 1, copied, deleted: 0, failed: 1 };
        recordResult({ ...{
          fileName: oldKey,
          targetPath: newKey,
          type: 'file',
          outcome: copied ? 'partial' : 'failed',
          stage: 'copy',
          stats,
          error_message: errorMessage(error),
        }, target_name: oldKey });
        const conflict = error instanceof MoveConflict || isOssConflict(error);
        const message = error instanceof MoveConflict ? error.message
          : conflict ? '原文件已更新或目标目录已有同名文件，原件已保留，请刷新目录。'
          : '复制结果未确认，原件已保留，请刷新目录核对。';
        return NextResponse.json({ status: 'error', message, stats }, { status: conflict ? 409 : 500 });
      }

      try {
        await deleteCopiedVersion(client, pair);
      } catch (error) {
        const stats: MoveStats = { total: 1, copied: 1, deleted: 0, failed: 1 };
        const message = error instanceof MoveConflict ? error.message : '新文件已创建，但原位置状态未确认，请刷新核对。';
        recordResult({ ...{
          fileName: oldKey,
          targetPath: newKey,
          type: 'file',
          outcome: 'partial',
          stage: 'delete-source',
          stats,
          message,
          error_message: errorMessage(error),
        }, target_name: oldKey });
        return NextResponse.json({ status: 'error', message, stats }, { status: error instanceof MoveConflict ? 409 : 500 });
      }

      const stats: MoveStats = { total: 1, copied: 1, deleted: 1, failed: 0 };
      recordResult({ ...{
        fileName: oldKey,
        targetPath: newKey,
        type: 'file',
        outcome: 'success',
        stage: 'complete',
        stats,
      }, target_name: oldKey });
      const moved = newKey.slice(0, newKey.lastIndexOf('/') + 1) !== oldKey.slice(0, oldKey.lastIndexOf('/') + 1);
      return NextResponse.json({ status: 'success', message: moved ? '文件已移动。' : '文件已重命名。', stats });
    }

    return NextResponse.json({ status: 'error', message: '无法识别资料操作。' }, { status: 400 });
    }, legacy ? false : 'after-response');
    succeeded = result.ok;
    return result;
    } finally {
      if (!legacy) await closeClaims(verified.admin, [reservation], succeeded ? 'success' : 'failed');
    }
  } catch (error) {
    if (isOssConflict(error)) return NextResponse.json({ status: 'error', message: '已有同名项目，请更换名称。' }, { status: 409 });
    return NextResponse.json({ status: 'error', message: '资料服务暂时不可用，请刷新目录后重试。' }, { status: 500 });
  } finally {
    release?.();
  }
});
