import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isResearchEdition, researchEditions, type ResearchEditionId } from '@/src/config/quarterlyResearch';
import {
  buildDynamicQuarterlyPayload, coverBucket, formatDynamicPublication, publicationColumns, publicationRowSchema, publicationTable,
  quarterKeySchema, quarterlyHeaders, reportSourceSchema, toPublicationItem,
} from '@/src/lib/quarterly-research/dynamicPublications';
import { loadQuarterlyEditionSummaries } from '@/src/lib/quarterly-research/flagshipAdapter';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import { reportTextLimits, type QuarterlyReportAdminPayload, type QuarterlyReportPublication } from '@/src/lib/quarterly-research/publicationTypes';
import { configClient, getSystemConfigKey } from '@/src/lib/system-config/service';
import { managementClient } from '../managementAccess';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const draftTable = 'quarterly_research_drafts';
const revision = z.iso.datetime({ offset: true });
const generateInput = z.strictObject({
  action: z.literal('generate_draft'),
  quarterKey: quarterKeySchema,
  updatedAt: revision.optional(),
});
const releaseInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('publish'), quarterKey: quarterKeySchema, updatedAt: revision,
    liveUpdatedAt: revision.nullable(), visibility: z.enum(['admin_only', 'all']) }),
  z.strictObject({ action: z.literal('withdraw'), quarterKey: quarterKeySchema, updatedAt: revision, liveUpdatedAt: revision }),
]);
const previewInput = z.object({ quarterKey: quarterKeySchema, updatedAt: revision });
const previewMetric = z.object({
  rentDisplay: z.string(), rentQoqReported: z.string(), vacancyDisplay: z.string(), vacancyQoqReported: z.string(),
});
const previewPayload = z.object({
  edition: quarterKeySchema,
  citySummary: previewMetric,
  metricGroups: z.array(z.object({ label: z.string(), rows: z.array(previewMetric.extend({ area: z.string() })) })).optional(),
  representativeBuildings: z.array(z.object({ buildingName: z.string() })).optional(),
});
const previewRow = publicationRowSchema.extend({
  snapshot_payload: z.custom<QuarterlyFlagshipPayload<ResearchEditionId>>(value => previewPayload.safeParse(value).success),
});

const coverUrl = z.string().max(2048).refine(raw => {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && !/\s/.test(raw);
  } catch {
    return false;
  }
});

const patchInput = z.strictObject({
  quarterKey: quarterKeySchema,
  updatedAt: z.iso.datetime({ offset: true }),
  title: z.string().trim().min(1).max(reportTextLimits.title).optional(),
  subtitle: z.string().trim().max(reportTextLimits.subtitle).optional(),
  executiveSummary: z.string().trim().max(reportTextLimits.executiveSummary).optional(),
  commentaryMarkdown: z.string().max(reportTextLimits.commentaryMarkdown).optional(),
  coverImageUrl: coverUrl.nullable().optional(),
});

const availableSchema = z.array(z.object({ quarterKey: quarterKeySchema, publishedAt: z.iso.datetime({ offset: true }) }));
const maxCoverBytes = 4 * 1024 * 1024;
const maxTextBytes = 128 * 1024;
const response = (body: unknown, status = 200) => Response.json(body, { status, headers: quarterlyHeaders });
const reject = (error: string, status: number) => response({ error }, status);
const conflict = () => reject('季报已被其他操作更新，请重新读取后核对。', 409);
const outdated = () => reject('本季或对比季度的楼宇数据已变化，请刷新季度数据，重新预览后再发布。', 409);

async function asAdmin(request: Request, run: (client: SupabaseClient) => Promise<Response>) {
  if (!/^Bearer\s+\S+$/i.test(request.headers.get('authorization') ?? '')) return reject('请先登录平台账号。', 401);
  try {
    const client = await managementClient(request);
    if (!client) return reject('当前账号无权管理季报。', 403);
    return await run(client);
  } catch (error) {
    if (error && typeof error === 'object') {
      if ('message' in error && error.message === 'QUARTERLY_RESEARCH_SOURCE_CHANGED') return outdated();
      if ('code' in error && (error.code === '40001' || error.code === '23505')) return conflict();
      if ('code' in error && (error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST202')) {
        return reject('季报草稿功能尚未就绪，请联系管理员核对数据库更新。', 503);
      }
    }
    const denied = typeof error === 'object' && error !== null && 'code' in error && error.code === '42501';
    return denied ? reject('当前账号无权管理季报。', 403) : reject('暂时无法处理季报，请稍后重试。', 503);
  }
}

export const GET = withAuditOutcome('admin/quarterly-reports', function (request: Request) {
  return asAdmin(request, async client => {
    const query = new URL(request.url).searchParams;
    if (query.has('preview')) {
      const preview = previewInput.safeParse({ quarterKey: query.get('preview'), updatedAt: query.get('updatedAt') });
      if (!preview.success || isResearchEdition(preview.data.quarterKey)) return reject('请选择可预览的季报草稿。', 400);
      const { data, error } = await client.from(draftTable).select(publicationColumns + ',snapshot_payload')
        .eq('quarter_key', preview.data.quarterKey).eq('updated_at', preview.data.updatedAt).maybeSingle();
      if (error) throw error;
      if (!data) return conflict();
      const row = previewRow.parse(data);
      if (row.snapshot_payload.edition !== row.quarter_key || row.visibility !== 'draft') return conflict();
      return response({ payload: await formatDynamicPublication(row, configClient()), updatedAt: row.updated_at });
    }
    const [publications, drafts, available, summaries] = await Promise.all([
      client.from(publicationTable).select(publicationColumns).in('visibility', ['admin_only', 'all']).order('quarter_key', { ascending: false }),
      client.from(draftTable).select(publicationColumns).order('quarter_key', { ascending: false }),
      client.rpc('quarterly_research_available_quarters_v1'),
      loadQuarterlyEditionSummaries(),
    ]);
    if (publications.error) throw publications.error;
    if (drafts.error) throw drafts.error;
    if (available.error) throw available.error;
    const storage = configClient();
    const data: QuarterlyReportAdminPayload & { drafts: QuarterlyReportPublication[] } = {
      drafts: await Promise.all(z.array(publicationRowSchema).parse(drafts.data).map(row => toPublicationItem(row, storage))),
      publications: await Promise.all(z.array(publicationRowSchema).parse(publications.data).map(row => toPublicationItem(row, storage))),
      availableQuarters: availableSchema.parse(available.data).filter(item => !isResearchEdition(item.quarterKey)),
      staticEditions: researchEditions.map(quarterKey => ({
        quarterKey, title: summaries.find(item => item.edition === quarterKey)?.periodLabel || quarterKey.replace('Q', ' Q'),
      })),
    };
    return response(data);
  });
});

async function saveDraft(client: SupabaseClient, input: z.infer<typeof generateInput>) {
  if (isResearchEdition(input.quarterKey)) return reject('这期季报已归档，只可阅读。', 409);
  const [receipt, old, orders] = await Promise.all([
    client.rpc('quarterly_research_source_v1', { p_quarter_key: input.quarterKey }),
    client.from(draftTable).select(publicationColumns + ',previous_intro:snapshot_payload->>intro')
      .eq('quarter_key', input.quarterKey).maybeSingle(),
    getSystemConfigKey('submarket_order', client),
  ]);
  if (receipt.error) throw receipt.error;
  if (old.error) throw old.error;
  if (!receipt.data) return reject('该季度尚无已发布的楼宇数据。', 409);
  const source = reportSourceSchema.parse(receipt.data);
  const current = old.data
    ? publicationRowSchema.extend({ previous_intro: z.string().nullable() }).parse(old.data)
    : null;
  if (current?.updated_at !== input.updatedAt) return conflict();

  const payload = buildDynamicQuarterlyPayload(input.quarterKey, source, orders);
  const refreshed = {
    snapshot_payload: payload,
    source_snapshot_id: source.sourceSnapshotId,
    ...(current && current.executive_summary === current.previous_intro && { executive_summary: payload.intro }),
  };
  // Database triggers check source revisions and audit the draft independently.
  const table = client.from(draftTable);
  const query = current
    ? table.update(refreshed).eq('id', current.id).eq('updated_at', current.updated_at).eq('visibility', 'draft')
    : table.insert({
        ...refreshed, quarter_key: input.quarterKey, title: payload.title,
        subtitle: '租金、空置率与商圈表现', executive_summary: payload.intro,
      });
  const { data, error } = await query.select(publicationColumns).maybeSingle();
  if (error?.code === '23505') return conflict();
  if (error) throw error;
  if (!data) return conflict();
  const draft = await toPublicationItem(publicationRowSchema.parse(data), configClient());
  return response({ draft });
}

async function releaseReport(client: SupabaseClient, input: z.infer<typeof releaseInput>) {
  if (isResearchEdition(input.quarterKey)) return reject('这期季报已归档，只可阅读。', 409);
  const visibility = input.action === 'withdraw' ? 'draft' : input.visibility;
  const { data, error } = await client.rpc('release_quarterly_research_v1', {
    p_quarter_key: input.quarterKey, p_draft_updated_at: input.updatedAt,
    p_live_updated_at: input.liveUpdatedAt, p_visibility: visibility,
  });
  if (error) throw error;
  const row = publicationRowSchema.parse(data);
  if (row.quarter_key !== input.quarterKey || row.visibility !== visibility
    || (row.published_at === null) !== (visibility === 'draft')) {
    return reject('未能确认发布结果，请重新读取季报状态。', 503);
  }
  return response({ publication: visibility === 'draft' ? null : await toPublicationItem(row, configClient()) });
}

export const POST = withAuditOutcome('admin/quarterly-reports', function (request: Request) {
  return asAdmin(request, async client => {
    const body = await readBoundedBody(request, maxTextBytes);
    if (!body) return reject('提交内容过长或无法读取。', 400);
    const raw = await body.json().catch(() => null);
    const input = generateInput.safeParse(raw);
    if (input.success) return saveDraft(client, input.data);
    const release = releaseInput.safeParse(raw);
    if (!release.success) return reject('请核对季度、草稿版本和发布范围。', 400);
    return releaseReport(client, release.data);
  });
});

const coverExtensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const jpegSignature = [255, 216, 255];
const matchesBytes = (bytes: Uint8Array, signature: number[], offset = 0) =>
  signature.every((value, index) => bytes[offset + index] === value);

async function validCover(file: File) {
  if (!Object.hasOwn(coverExtensions, file.type) || file.size === 0 || file.size > maxCoverBytes) return false;
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  switch (file.type) {
    case 'image/jpeg': return matchesBytes(bytes, jpegSignature);
    case 'image/png': return matchesBytes(bytes, pngSignature);
    case 'image/webp': return matchesBytes(bytes, [82, 73, 70, 70]) && matchesBytes(bytes, [87, 69, 66, 80], 8);
    default: return false;
  }
}

async function readBoundedBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit || !request.body) return null;
  // Enforce limits on incoming bytes even when content-length is absent.
  const stream = request.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await stream.cancel();
        return null;
      }
      chunks.push(new Uint8Array(value));
    }
    return new Response(new Blob(chunks), { headers: { 'Content-Type': request.headers.get('content-type') ?? '' } });
  } catch {
    return null;
  } finally {
    stream.releaseLock();
  }
}

async function parsePatch(request: Request) {
  const multipart = /^multipart\/form-data\b/i.test(request.headers.get('content-type') || '');
  const body = await readBoundedBody(request, multipart ? maxCoverBytes + maxTextBytes : maxTextBytes);
  if (!body) return null;
  if (!multipart) return { raw: await body.json().catch(() => null), cover: null };
  const parts = await body.formData().catch(() => null);
  const fields = parts?.getAll('payload') ?? [];
  const files = parts?.getAll('cover') ?? [];
  const [text] = fields;
  const [cover] = files;
  if (fields.length !== 1 || files.length !== 1 || typeof text !== 'string' || typeof cover !== 'object'
    || !cover || !await validCover(cover)) return null;
  try {
    return { raw: JSON.parse(text) as unknown, cover };
  } catch {
    return null;
  }
}

async function editDraft(client: SupabaseClient, input: z.infer<typeof patchInput>, cover: File | null) {
  if (isResearchEdition(input.quarterKey)) return reject('这期季报已归档，只可阅读。', 409);
  const { data, error } = await client.from(draftTable).select(publicationColumns)
    .eq('quarter_key', input.quarterKey).maybeSingle();
  if (error) throw error;
  if (!data) return reject('请先为该季度生成草稿。', 404);
  const current = publicationRowSchema.parse(data);
  if (current.updated_at !== input.updatedAt) return conflict();

  const changes = {
    ...(input.title !== undefined && { title: input.title }),
    ...(input.subtitle !== undefined && { subtitle: input.subtitle }),
    ...(input.executiveSummary !== undefined && { executive_summary: input.executiveSummary }),
    ...(input.commentaryMarkdown !== undefined && { commentary_markdown: input.commentaryMarkdown }),
    ...(input.coverImageUrl !== undefined && { cover_image_url: input.coverImageUrl, cover_storage_path: null as string | null }),
  };
  const storage = configClient();
  const bucket = storage.storage.from(coverBucket);
  let uploadedPath: string | null = null;
  if (cover) {
    uploadedPath = `${input.quarterKey}/${randomUUID()}.${coverExtensions[cover.type]}`;
    const result = await bucket.upload(uploadedPath, cover, { contentType: cover.type, upsert: false, cacheControl: '0' });
    if (result.error) return reject('封面上传失败，请稍后重试。', 503);
    changes.cover_storage_path = uploadedPath;
    changes.cover_image_url = null;
  }
  if (!Object.keys(changes).length) return reject('请填写需要更新的季报内容。', 400);

  const discard = async (path: string) => {
    try {
      await bucket.remove([path]);
    } catch {
      // Storage cleanup does not change the saved report.
    }
  };
  const saved = await client.from(draftTable).update(changes)
    .eq('id', current.id).eq('updated_at', input.updatedAt).select(publicationColumns).maybeSingle();
  if (saved.error) {
    // Delete unused files on a definite database rejection. An interrupted
    // response may have committed, so leave the referenced file intact.
    if (uploadedPath && /^[0-9A-Z]{5}$/.test(saved.error.code ?? '')) await discard(uploadedPath);
    throw saved.error;
  }
  if (!saved.data) {
    if (uploadedPath) await discard(uploadedPath);
    return conflict();
  }

  const row = publicationRowSchema.parse(saved.data);
  // The live edition may still reference an earlier cover. Only clean up a
  // rejected new upload, never a previously shared object.
  return response({ draft: await toPublicationItem(row, storage) });
}

export const PATCH = withAuditOutcome('admin/quarterly-reports', function (request: Request) {
  return asAdmin(request, async client => {
    const parsed = await parsePatch(request);
    if (!parsed) return reject('请选择不超过 4 MB 的 JPG、PNG 或 WebP 图片。', 400);
    const input = patchInput.safeParse(parsed.raw);
    if (!input.success || (parsed.cover && input.data.coverImageUrl !== undefined)) {
      return reject('请核对季报内容，封面链接需以 https:// 开头。', 400);
    }
    return editDraft(client, input.data, parsed.cover);
  });
});
