import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import { z } from 'zod';
import { IMPERSONATION_REQUEST_HEADER, resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { canAccessAdminConsole } from '@/src/utils/adminAccess';
import { IMAGE_BUCKET, imageInput, imageOrder, planFields, planUpdate, safeImageName, type DevPlan, type PlanImage } from './model';
import { planBaseName, planImagePath, planMarkdown } from './markdown';

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization, ' + IMPERSONATION_REQUEST_HEADER, 'X-Content-Type-Options': 'nosniff' };
const planTable = 'admin_dev_plans';
const imageTable = 'admin_dev_plan_images';
const imageFields = 'id,file_name,caption,mime_type,size_bytes,sort_order';
const planSelect = 'id,plan_code,title,module,roadmap_project_id,status,priority,effort,prompt_body,notes,source_issue_id,sort_order,created_at,updated_at,images:admin_dev_plan_images(' + imageFields + ')';
const planCreate = z.union([
  z.object({ source_issue_id: z.uuid() }).strict(),
  planFields.partial().extend({ id: z.uuid(), title: planFields.shape.title }).strict(),
]);
type Actor = { client: SupabaseClient; userId: string };
type StorageImage = PlanImage & { storage_path: string; uploaded_at: string | null };
type ActionResult = { id: string; created?: boolean; removed_paths?: string[] };

class PlanError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const fail = (status: number, message: string): never => { throw new PlanError(status, message); };

function defaultClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return fail(503, '开发计划暂时不可用');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}

function check(error: { code?: string } | null) {
  if (!error) return;
  switch (error.code) {
    case '42501': return fail(403, '只有真实管理员才能管理开发计划');
    case 'P0002': return fail(404, '找不到这条计划或截图');
    case '40001': return fail(409, '内容已更新，请重新打开后再编辑');
    case '23514': return fail(400, '输入不符合要求，单条计划最多保留 12 张截图');
    default: return fail(503, '开发计划暂时不可用，请稍后重试');
  }
}

async function adminAction<T>(actor: Actor, action: string, id: string | null, input: object = {}): Promise<T> {
  const { data, error } = await actor.client.rpc('admin_dev_plan_action', { p_actor: actor.userId, p_action: action, p_plan: id, p_input: input });
  check(error);
  return data as T;
}

function readPlans(client: SupabaseClient) {
  return client.from(planTable).select(planSelect).not('images.uploaded_at', 'is', null)
    .order('sort_order', { referencedTable: 'images' }).order('id', { referencedTable: 'images' });
}
async function getPlan(client: SupabaseClient, id: string): Promise<DevPlan> {
  const { data, error } = await readPlans(client).eq('id', id).maybeSingle().returns<DevPlan | null>();
  check(error);
  return data ?? fail(404, '找不到这条开发计划');
}

async function getImage(client: SupabaseClient, id: string, imageId: string, pending = false) {
  const query = client.from(imageTable).select(imageFields + ',storage_path,uploaded_at').eq('plan_id', id).eq('id', imageId);
  const { data, error } = await (pending ? query : query.not('uploaded_at', 'is', null)).maybeSingle().returns<StorageImage | null>();
  check(error);
  return data ?? fail(404, '找不到这张截图');
}

function matchesImage(bytes: Uint8Array, mime: PlanImage['mime_type']) {
  const ascii = (offset: number, length: number) => Buffer.from(bytes.subarray(offset, offset + length)).toString('ascii');
  if (bytes.length < 12) return false;
  if (mime === 'image/png') return Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && ascii(12, 4) === 'IHDR';
  if (mime === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === 'image/gif') return ['GIF87a', 'GIF89a'].includes(ascii(0, 6));
  return ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP';
}

async function original(client: SupabaseClient, image: StorageImage) {
  const { data, error } = await client.storage.from(IMAGE_BUCKET).download(image.storage_path);
  if (error || !data || data.size !== image.size_bytes) return fail(409, '无法读取完整截图，请重新上传');
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (!matchesImage(bytes, image.mime_type)) return fail(400, '图片内容与所选格式不符');
  return bytes;
}

async function cleanup(actor: Actor, justRemoved: string[] = []) {
  try {
    const due = await adminAction<{ storage_path: string }[]>(actor, 'cleanup', null);
    const paths = [...new Set([...justRemoved, ...due.map(item => item.storage_path)])];
    if (!paths.length) return;
    const { error } = await actor.client.storage.from(IMAGE_BUCKET).remove(paths);
    if (error) return;
    if (due.length) await actor.client.from('admin_dev_plan_image_cleanup').delete().in('storage_path', due.map(item => item.storage_path));
  } catch {
    // Persistent receipts are retried by later authenticated writes.
  }
}

function fileResponse(bytes: Uint8Array, mime: string, name?: string) {
  const h = new Headers(headers);
  h.set('Content-Type', mime);
  if (name) h.set('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name));
  let offset = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset === bytes.length) return controller.close();
      const end = Math.min(offset + 512 * 1024, bytes.length);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  }), { headers: h });
}

async function exportPlan(actor: Actor, id: string) {
  const plan = await getPlan(actor.client, id);
  const base = planBaseName(plan);
  if (plan.images.length === 0) {
    const bytes = new TextEncoder().encode(planMarkdown(plan, false));
    await adminAction(actor, 'export', id, { updated_at: plan.updated_at });
    return fileResponse(bytes, 'text/markdown; charset=utf-8', base + '.md');
  }
  const zip = new JSZip();
  zip.file(base + '.md', planMarkdown(plan, true));
  // Load sequentially so multiple concurrent object reads do not multiply memory.
  for (const [index, image] of plan.images.entries()) {
    zip.file(planImagePath(image, index), await original(actor.client, await getImage(actor.client, id, image.id)));
  }
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  await adminAction(actor, 'export', id, { updated_at: plan.updated_at });
  return fileResponse(bytes, 'application/zip', base + '.zip');
}

function withRequestHeaders(response: Response) {
  for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
  return response;
}

async function readJson(request: Request) {
  try { return await request.json() as unknown; } catch { return fail(400, '提交内容无法读取'); }
}

async function versionedAction(actor: Actor, request: Request, id: string,
  action: 'complete' | 'delete_image' | 'delete', imageId?: string) {
  // Older tabs sent an empty body. Still guard against changes between the
  // server read and the write. Updated clients send the editor's actual base.
  // A zero-byte POST can arrive as an empty stream. Only an empty request
  // uses the legacy path. Malformed JSON still must not trigger an action.
  const text = await request.text().catch(() => fail(400, '提交内容无法读取'));
  let updated_at: string;
  if (text === '') {
    updated_at = (await getPlan(actor.client, id)).updated_at;
  } else {
    let input: unknown;
    try { input = JSON.parse(text); } catch { return fail(400, '提交内容无法读取'); }
    updated_at = planUpdate.pick({ updated_at: true }).parse(input).updated_at;
  }
  const { data, error } = await actor.client.rpc('admin_dev_plan_versioned_action', {
    p_actor: actor.userId, p_action: action, p_plan: id, p_input: { image_id: imageId }, p_expected_updated_at: updated_at,
  });
  check(error);
  return data as ActionResult;
}

async function run(actor: Actor, request: Request, path: string[]) {
  const [id, section, imageId] = path;
  if (path.length > 3 || (id && !z.uuid().safeParse(id).success)
    || (imageId && !z.uuid().safeParse(imageId).success)
    || (section && section !== 'images' && section !== 'export')
    || (section === 'export' && imageId)) return fail(404, '找不到此操作');
  const client = actor.client;

  if (request.method === 'GET') {
    if (!id) {
      const plans: DevPlan[] = [];
      for (let start = 0; ; start += 100) {
        const { data, error } = await readPlans(client).order('sort_order', { ascending: false })
          .order('updated_at', { ascending: false }).order('id').range(start, start + 99).returns<DevPlan[]>();
        check(error);
        plans.push(...(data ?? []));
        if ((data?.length ?? 0) < 100) break;
      }
      return json(plans);
    }
    if (!section) return json(await getPlan(client, id));
    if (section === 'images' && imageId) {
      const image = await getImage(client, id, imageId);
      return fileResponse(await original(client, image), image.mime_type);
    }
  }

  if (request.method === 'POST') {
    if (!id) {
      const input = planCreate.parse(await readJson(request));
      const result = 'source_issue_id' in input
        ? await adminAction<ActionResult>(actor, 'convert', null, input)
        : await adminAction<ActionResult>(actor, 'create', input.id, input);
      await cleanup(actor);
      return json(await getPlan(client, result.id), result.created ? 201 : 200);
    }
    if (section === 'export') return exportPlan(actor, id);
    if (section === 'images' && !imageId) {
      const { slot, ...input } = imageInput.extend({ slot: z.uuid().optional() }).parse(await readJson(request));
      await cleanup(actor);
      const fileName = safeImageName(input.file_name, input.mime_type);
      const previous = slot ? await getImage(client, id, slot, true).catch(error => {
        if (error instanceof PlanError && error.status === 404) return null;
        throw error;
      }) : null;
      if (previous && (previous.file_name !== fileName || previous.size_bytes !== input.size_bytes || previous.mime_type !== input.mime_type))
        return fail(409, '截图信息已变化，请重新核对');
      if (previous?.uploaded_at) return json({ id: previous.id, plan: await getPlan(client, id) });
      const image = previous ?? await adminAction<StorageImage>(actor, 'reserve', id, {
        ...input, id: slot ?? crypto.randomUUID(), file_name: fileName,
      });
      const { data, error } = await client.storage.from(IMAGE_BUCKET).createSignedUploadUrl(image.storage_path);
      if (error || !data) {
        if (slot) return fail(503, '暂时无法上传截图，请重试');
        const deleted = await adminAction<ActionResult>(actor, 'delete_image', id, { image_id: image.id });
        await cleanup(actor, deleted.removed_paths);
        return fail(503, '暂时无法上传截图，请重试');
      }
      return json({ id: image.id, bucket: IMAGE_BUCKET, path: data.path, token: data.token }, 201);
    }
    if (section === 'images' && imageId) {
      const image = await getImage(client, id, imageId, true);
      if (!image.uploaded_at) {
        await original(client, image);
        await versionedAction(actor, request, id, 'complete', imageId);
      }
      return json(await getPlan(client, id));
    }
  }

  if (id && request.method === 'PATCH') {
    const input = await readJson(request);
    if (section === 'images' && !imageId) await adminAction(actor, 'order', id, imageOrder.parse(input));
    else if (!section) await adminAction(actor, 'patch', id, planUpdate.parse(input));
    else return fail(404, '找不到此操作');
    return json(await getPlan(client, id));
  }
  if (id && request.method === 'DELETE' && (!section || (section === 'images' && imageId))) {
    const result = await versionedAction(actor, request, id, section ? 'delete_image' : 'delete', imageId);
    await cleanup(actor, result.removed_paths);
    return section ? json(await getPlan(client, id)) : new Response(null, { status: 204, headers });
  }
  return fail(405, '此操作不可用');
}

export async function handleDevPlanRequest(request: Request, path: string[], createClientForRequest = defaultClient) {
  if (!/^Bearer\s+\S+$/i.test(request.headers.get('authorization') ?? '')) return json({ error: '请先登录管理员账号' }, 401);
  if (request.headers.has(IMPERSONATION_REQUEST_HEADER)) return json({ error: '请退出用户模拟后再打开开发计划' }, 403);
  try {
    const client = createClientForRequest();
    const result = await resolveEffectiveRequestIdentity(request, client);
    if ('response' in result) return withRequestHeaders(result.response);
    const { identity } = result;
    if (!canAccessAdminConsole({ role: identity.callerRole, impersonationActive: identity.isImpersonating }) || identity.caller.app_metadata?.must_change_password) {
      return json({ error: '只有真实管理员才能管理开发计划' }, 403);
    }
    return await run({ client, userId: identity.caller.id }, request, path);
  } catch (error) {
    if (error instanceof PlanError) return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError) return json({ error: '请检查标题、文件或其他输入后再提交' }, 400);
    return json({ error: '开发计划暂时不可用，请稍后重试' }, 503);
  }
}
