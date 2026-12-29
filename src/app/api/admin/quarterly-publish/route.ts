import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { isResearchEdition } from '@/src/config/quarterlyResearch';
import { quarterlyHeaders } from '@/src/lib/quarterly-research/dynamicPublications';
import { managementClient } from '../managementAccess';

const period = z.object({ year: z.int().min(2000).max(2100), quarter: z.int().min(1).max(4) });
const ids = z.array(z.guid().toLowerCase()).min(1).max(100000).refine(list => new Set(list).size === list.length);
const reason = z.string().trim().min(1).max(500);
const metricsFingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const input = z.discriminatedUnion('action', [
  period.extend({ action: z.literal('publish'), expectedIds: ids, expectedEventId: z.guid().nullable(), expectedMetricsFingerprint: metricsFingerprint }).strict(),
  period.extend({ action: z.literal('rollback'), snapshotId: z.guid(), expectedEventId: z.guid(), expectedMetricsFingerprint: metricsFingerprint, reason }).strict(),
  period.extend({
    action: z.literal('patch_buildings'), buildingIds: ids, expectedIds: ids, snapshotId: z.guid(),
    expectedRevisions: z.array(z.string().regex(/^\d{1,10}:(?:\d{1,10}|-)$/)).min(1).max(100000),
    reason: reason.optional(),
  }).strict(),
]).refine(body => body.action !== 'patch_buildings' || (body.expectedIds.length === body.buildingIds.length
  && body.expectedRevisions.length === body.buildingIds.length));

const timestamp = z.iso.datetime({ offset: true });
const snapshotKind = z.enum(['full_publish', 'single_patch', 'rollback']);
const version = z.object({
  updatedAt: timestamp, sourceSnapshotId: z.guid().nullable(), sourceSnapshotAt: timestamp.nullable(),
  sourceKind: snapshotKind.nullable(), sourceChanged: z.boolean(),
});
const summary = z.object({
  quarterKey: z.string().regex(/^\d{4}Q[1-4]$/),
  lockedCount: z.int().nonnegative(), fullSnapshotId: z.guid().nullable(), fullPublishedAt: timestamp.nullable(),
  rolledBack: z.boolean(), lastPatchAt: timestamp.nullable(), releaseUpdatedAt: timestamp.nullable(),
  live: version.extend({ visibility: z.enum(['all', 'admin_only']) }).nullable(),
  draft: version.extend({ visibility: z.literal('draft') }).nullable(),
}).refine(v => !!v.fullSnapshotId === !!v.fullPublishedAt && !(v.rolledBack && v.fullSnapshotId)
  && (!v.live || v.live.updatedAt === v.releaseUpdatedAt))
  .transform(v => ({ ...v, archived: isResearchEdition(v.quarterKey) }));
const change = z.object({
  field: z.enum(['total_area', 'vacant_area', 'vacancy_rate', 'asking_rent', 'management_fee',
    'face_rent', 'rent_free_period', 'net_effective_rent']),
  before: z.number().nullable(), after: z.number().nullable(),
});
const status = z.object({
  summary, metricsFingerprint,
  published: z.boolean(), snapshotId: z.guid().nullable(), publishedAt: z.iso.datetime({ offset: true }).nullable(),
  snapshots: z.array(z.looseObject({ id: z.guid(), snapshot_kind: snapshotKind, published_at: timestamp,
    building_count: z.int().nonnegative() })),
  history: z.array(z.looseObject({ building_id: z.guid(), snapshot_id: z.guid(), changed_at: timestamp,
    name: z.string().nullable(), old_rent: z.number().nullable(), new_rent: z.number().nullable(),
    old_vacancy: z.number().nullable(), new_vacancy: z.number().nullable() })),
  pending: z.array(z.looseObject({ building_id: z.guid(), submission_id: z.guid(), submitted_at: timestamp,
    name: z.string().nullable(), operator_name: z.string().nullable(),
    source: z.enum(['self','admin_override']), revision: z.string().regex(/^\d{1,10}:(?:\d{1,10}|-)$/),
    changes: z.array(change).max(8) })),
}).refine(v => v.published === !!v.snapshotId && v.published === !!v.publishedAt && (v.published || !v.pending.length)
  && (!v.published || (v.snapshots.length > 0 && v.snapshots[0].snapshot_kind !== 'rollback'))
  && v.snapshotId === v.summary.fullSnapshotId && v.publishedAt === v.summary.fullPublishedAt);
export type QuarterlySummary = z.output<typeof summary>;
export type MetricChange = z.output<typeof change>;

const failure = (error: string, code: number) => Response.json({ error }, { status: code, headers: quarterlyHeaders });
const denied = () => failure('请使用管理员本人账号操作', 403);
const unavailable = () => failure('发布状态未确认，请刷新后核对', 503);

export const GET = withAuditOutcome('admin/quarterly-publish', async function (request: Request) {
  try {
    const client = await managementClient(request);
    if (!client) return denied();
    const params = new URL(request.url).searchParams;
    const parsed = period.safeParse({ year: Number(params.get('year')), quarter: Number(params.get('quarter')) });
    if (!parsed.success) return failure('请选择有效季度', 400);
    const compact = params.get('summary') === '1';
    const { data, error } = await client.rpc(compact ? 'quarterly_status_summary_v1' : 'quarterly_publish_status_v2', {
      p_year: parsed.data.year, p_quarter: parsed.data.quarter,
    });
    if (error) return error.code === '42501' ? denied() : error.code === '40001' ? failure('发布状态已变动，请刷新后重新核查', 409) : unavailable();
    const result = (compact ? summary : status).safeParse(data);
    if (!result.success) return unavailable();
    const selected = 'summary' in result.data ? result.data.summary : result.data;
    if (selected.quarterKey !== `${parsed.data.year}Q${parsed.data.quarter}`) return unavailable();
    return Response.json(result.data, { headers: quarterlyHeaders });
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
      p_snapshot_id: body.action === 'publish' ? null : body.snapshotId,
      p_reason: body.action === 'publish' ? null : body.reason ?? '发布后修订',
      p_building_ids: body.action === 'patch_buildings' ? body.buildingIds : null,
      p_expected_ids: body.action === 'rollback' ? null : body.expectedIds,
      p_expected_event_id: body.action === 'patch_buildings' ? null : body.expectedEventId,
      p_expected_metrics_fingerprint: body.action === 'patch_buildings' ? null : body.expectedMetricsFingerprint,
      p_expected_revisions: body.action === 'patch_buildings' ? body.expectedRevisions : null,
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
    return Response.json({ action: body.action, snapshotIds: receipt.data }, { headers: quarterlyHeaders });
  } catch { return unavailable(); }
});
