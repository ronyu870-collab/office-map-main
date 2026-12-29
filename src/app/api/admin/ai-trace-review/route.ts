import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { managementClient } from '../managementAccess';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { reviewStatuses, errorTags } from '@/src/lib/intelligence/aiTraceView';

const page = z.coerce.number().int().min(0).max(1_000_000).default(0);
const query = z.strictObject({
  days: z.enum(['7', '30']).default('7'), status: z.enum(reviewStatuses).optional(),
  feedback_id: z.uuid().optional(), tag: z.enum(errorTags).optional(), run_page: page, job_page: page, feedback_page: page, actor: z.uuid().optional(),
});
const update = z.strictObject({
  id: z.uuid(), review_status: z.enum(reviewStatuses), error_tags: z.array(z.enum(errorTags)).max(errorTags.length),
  review_notes: z.string().trim().max(2000).nullable(), reviewed_at: z.iso.datetime({ offset: true }).nullable().optional(),
});

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
function failure(code?: string) {
  if (code === '42501') return reply({ error: '请使用管理员本人账号。' }, 403);
  if (code === 'P0002') return reply({ error: '这条反馈已撤回。' }, 404);
  if (code === '40001') return reply({ error: '这条反馈已有更新，请刷新后再复盘。' }, 409);
  if (code === '22023') return reply({ error: '请核对筛选条件或复盘内容。' }, 400);
  return reply({ error: '暂时无法确认结果，请刷新核对。' }, 503);
}
async function handle(request: Request, write: boolean) {
  try {
    const client = await managementClient(request);
    if (!client || !isQuerySameOrigin(request)) return failure('42501');
    if (write) {
      const parsed = update.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return failure('22023');
      const entry = parsed.data;
      const { data, error } = await client.rpc('admin_update_ai_feedback_v1', {
        p_id: entry.id, p_status: entry.review_status, p_tags: [...new Set(entry.error_tags)], p_notes: entry.review_notes,
        p_expected_at: entry.reviewed_at ?? null, p_check_version: entry.reviewed_at !== undefined,
      });
      if (error) return failure(error.code);
      if (data?.id !== entry.id || data.review_status !== entry.review_status || !data.reviewed_at) return failure();
      return reply(data);
    }
    const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return failure('22023');
    const input = parsed.data;
    if (input.feedback_id && (input.status || input.tag || input.feedback_page)) return failure('22023');
    const { data, error } = input.feedback_id ? await client.rpc('admin_ai_trace_draft_v1', {
      p_feedback_id: input.feedback_id, p_actor: input.actor ?? null, p_days: Number(input.days),
      p_run_page: input.run_page, p_job_page: input.job_page,
    }) : await client.rpc('admin_ai_trace_review_v1', {
      p_days: Number(input.days), p_status: input.status ?? null, p_tag: input.tag ?? null,
      p_run_page: input.run_page, p_feedback_page: input.feedback_page, p_actor: input.actor ?? null,
      ...(input.job_page > 0 && { p_job_page: input.job_page }),
    });
    if (error) return failure(error.code);
    if (!data?.summary || !Array.isArray(data.feedback) || !Array.isArray(data.runs)) return failure();
    return reply({ ...data, jobs: Array.isArray(data.jobs) ? data.jobs : [], job_total: data.job_total ?? 0,
      langfuse_configured: Boolean(process.env.LANGFUSE_PUBLIC_KEY?.trim() && process.env.LANGFUSE_SECRET_KEY?.trim()) });
  } catch {
    return failure();
  }
}
export const GET = withAuditOutcome('admin/ai-trace-review', (request: Request) => handle(request, false));
export const PATCH = withAuditOutcome('admin/ai-trace-review', (request: Request) => handle(request, true));
