import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { managementClient } from '../managementAccess';

const period = z.object({ year: z.int().min(2000).max(2100), quarter: z.int().min(1).max(4) });
const ids = z.array(z.guid().toLowerCase()).min(1).max(100000).refine(list => new Set(list).size === list.length);
const reason = z.string().trim().min(1).max(500);
const input = z.discriminatedUnion('action', [
  period.extend({ action: z.literal('publish'), expectedIds: ids.optional() }).strict(),
  period.extend({ action: z.literal('rollback'), snapshotId: z.guid(), reason }).strict(),
  period.extend({ action: z.literal('patch_buildings'), buildingIds: ids, expectedIds: ids.optional(), reason: reason.optional() }).strict(),
]);
const status = z.object({
  published: z.boolean(), snapshotId: z.guid().nullable(), publishedAt: z.iso.datetime({ offset: true }).nullable(),
  snapshots: z.array(z.looseObject({ id: z.guid(), snapshot_kind: z.enum(['full_publish','single_patch','rollback']) })),
  history: z.array(z.looseObject({ building_id: z.guid(), snapshot_id: z.guid() })),
  pending: z.array(z.looseObject({ building_id: z.guid(), submission_id: z.guid(), submitted_at: z.string(),
    source: z.enum(['self','admin_override']) })),
}).refine(v => v.published === !!v.snapshotId && v.published === !!v.publishedAt && (v.published || !v.pending.length));
const failure = (error: string, code: number) => Response.json({ error }, { status: code });
const denied = () => failure('请使用管理员本人账号操作', 403);
const unavailable = () => failure('发布状态未确认，请刷新后核对', 503);

export const GET = withAuditOutcome('admin/quarterly-publish', async function (request: Request) {
  try {
    const client = await managementClient(request);
    if (!client) return denied();
    const params = new URL(request.url).searchParams;
    const parsed = period.safeParse({ year: Number(params.get('year')), quarter: Number(params.get('quarter')) });
    if (!parsed.success) return failure('请选择有效季度', 400);
    const { data, error } = await client.rpc('quarterly_publish_status_v1', {
      p_year: parsed.data.year, p_quarter: parsed.data.quarter,
    });
    if (error) return error.code === '42501' ? denied() : unavailable();
    const result = status.safeParse(data);
    return result.success ? Response.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } }) : unavailable();
  } catch { return unavailable(); }
});

export const POST = withAuditOutcome('admin/quarterly-publish', async function (request: Request) {
  try {
    const client = await managementClient(request);
    if (!client) return denied();
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return failure('请核对季度、楼宇和操作原因', 400);
    const body = parsed.data;
    const count = body.action === 'patch_buildings' ? body.buildingIds.length : 1;
    const { data, error } = await client.rpc('apply_quarterly_review_v1', {
      p_action: body.action, p_year: body.year, p_quarter: body.quarter,
      p_snapshot_id: body.action === 'rollback' ? body.snapshotId : null,
      p_reason: body.action === 'publish' ? null : body.reason ?? '发布后修订',
      p_building_ids: body.action === 'patch_buildings' ? body.buildingIds : null,
      p_expected_ids: body.action === 'rollback' ? null : body.expectedIds ?? null,
    });
    if (error) {
      if (error.code === '42501') return denied();
      if (error.code === '40001' || error.message === 'QUARTER_NOT_PUBLISHED') return failure('发布状态或提交记录已变动，请刷新后重新核查', 409);
      if (error.code === '22023' || /^(INVALID_|VACANCY_AREA_MISMATCH|NO_QUARTERLY_SUBMISSIONS)/.test(error.message))
        return failure('存在硬性错误，请核对面积、空置率和租金后重试', 422);
      return unavailable();
    }
    const receipt = ids.safeParse(data?.snapshotIds);
    if (data?.action !== body.action || !receipt.success || receipt.data.length !== count) return unavailable();
    return Response.json({ action: body.action, snapshotIds: receipt.data });
  } catch { return unavailable(); }
});
