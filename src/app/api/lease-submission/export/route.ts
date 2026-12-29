import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { managementClient } from '@/src/app/api/admin/managementAccess';
import { readActiveFamilies } from '../team-submissions/readTeamTransactions';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { withCriticalAudit } from '@/src/lib/serverAudit';
import { denyImpersonatedMutation, resolveEffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 1000;
const MAX_ROWS = 100000;

export const GET = withAuditOutcome('lease-submission/export', async function (req: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SECRET_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json({ error: '服务器配置异常' }, { status: 500 });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const identityResult = await resolveEffectiveRequestIdentity(req, supabaseAdmin);
    if ('response' in identityResult) return identityResult.response;
    const { identity } = identityResult;
    if (identity.effectiveRole !== 'admin' || !await managementClient(req)) {
      return NextResponse.json({ error: '权限不足，仅管理员可导出成交数据' }, { status: 403 });
    }

    const blocked = denyImpersonatedMutation(identity);
    if (blocked) return blocked;
    return await withCriticalAudit(supabaseAdmin,{user_id:identity.caller.id,action_type:'EXPORT_LEASE_TRANSACTIONS',module:'lease-submission',target_table:'lease_transactions',details:{maximum_rows:MAX_ROWS}},'lease/export',async recordResult=>{
    const records = await readActiveFamilies(supabaseAdmin, { pageSize: PAGE_SIZE, maxRows: MAX_ROWS + 1 });

    if (records.length > MAX_ROWS) {
      return NextResponse.json(
        { error: `成交数据超过 ${MAX_ROWS.toLocaleString('zh-CN')} 条，请联系管理员拆分导出` },
        { status: 413 },
      );
    }

    if (!await managementClient(req)) return NextResponse.json({error:'导出权限已变更'},{status:403});
    recordResult({count:records.length});
    return NextResponse.json(
      { records, count: records.length },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    },true);
  } catch (error) {
    console.error('[lease-export] 异常:', error);
    return NextResponse.json({ error: '导出失败，请稍后重试' }, { status: 500 });
  }
});
