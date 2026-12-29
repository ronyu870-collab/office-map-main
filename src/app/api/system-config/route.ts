import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { configClient, getSystemConfig, updateSystemConfig } from '@/src/lib/system-config/service';
import { configUpdateSchema } from '@/src/lib/system-config/schema';
import { evaluatePermission } from '@/src/lib/permissions';
import { resolvePermissionContext } from '@/src/lib/permissions/server';
import { hasImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';

const editorPage = z.strictObject({
  editorPage: z.enum(['ppt_studio', 'company_lookup', 'lease_expiry', 'building_photo_previews']),
  enabled: z.boolean(),
});

const reply = (body: unknown, status = 200) => Response.json(body, { status,
  headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization, X-Colliers-Impersonate-User, X-Colliers-Impersonate-Session' } });

async function handle(request: Request, write: boolean) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S{1,16377})$/i)?.[1];
  if (!token) return reply({ error: '请先登录' }, 401);
  const simulated = hasImpersonationHeaders(request.headers);
  if (write && (simulated || !isQuerySameOrigin(request))) return reply({ error: '无权修改配置' }, 403);
  try {
    const client = configClient(token, request.headers);
    const { data, error } = await client.rpc('unified_permission_context').abortSignal(request.signal);
    if (error) return reply({ error: '无法验证登录状态' }, error.code === 'PGRST301' ? 401 : 503);
    if (!data?.active) return reply({ error: '账号不可用' }, 403);
    const context = resolvePermissionContext(data, simulated);
    if (!context.active) return reply({ error: '账号不可用' }, 403);
    if (!write) return reply({ config: { ...await getSystemConfig(client), ...context.config },
      aiPaused: context.aiPaused, budgetExhausted: context.budgetExhausted });
    if (!evaluatePermission(context, 'manage')) return reply({ error: '无权修改配置' }, 403);
    const body = await request.json().catch(() => null);
    const page = editorPage.safeParse(body);
    if (page.success || (body && Object.keys(body).length === 1 && typeof body.editorAi === 'boolean')) {
      const { role_ai_policy: policy, module_flags: flags } = context.config;
      const moduleKey = page.success ? page.data.editorPage : 'ai_entry';
      const capability = page.success ? page.data.editorPage : 'ai_chat';
      const enabled = page.success ? page.data.enabled : body.editorAi;
      if (flags[moduleKey] === 'off') return reply({ error: '请先在系统设置中启用该入口' }, 409);
      if (enabled && flags[moduleKey] === 'admin_only' && policy.viewer[capability]) {
        return reply({ error: '该模块同时影响查看用户，请在系统设置中调整' }, 409);
      }
      const mode = enabled ? 'role_based' : page.success ? flags[moduleKey] : 'admin_only';
      // One PostgREST transaction. The existing trigger audits both rows.
      const updates = [
        { key: 'role_ai_policy', value: { ...policy, editor: { ...policy.editor, [capability]: enabled } } },
        { key: 'module_flags', value: { ...flags, [moduleKey]: mode } },
      ].map(update => ({ ...configUpdateSchema.parse(update), schema_version: 1 }));
      const result = await client.from('site_system_config').upsert(updates, { onConflict: 'key' }).select('key');
      if (result.error || result.data?.length !== 2) return reply({ error: '未确认权限更新，请刷新核对' }, 503);
      return reply({ success: true });
    }
    const input = configUpdateSchema.safeParse(body);
    if (!input.success) return reply({ error: '配置内容无效' }, 400);
    return reply(await updateSystemConfig(client, context, input.data));
  } catch (error) {
    if (error instanceof Error && error.message === 'CONFIG_DENIED') return reply({ error: '无权修改配置' }, 403);
    return reply({ error: '系统配置暂不可用' }, 503);
  }
}
export const GET = (request: Request) => handle(request, false);
export const PATCH = withAuditOutcome('system-config', (request: Request) => handle(request, true));
