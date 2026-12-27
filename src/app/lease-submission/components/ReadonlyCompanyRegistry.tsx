'use client';

import * as React from 'react';
import { searchRegistry } from '@/src/lib/company-registry/client';
import { cleanCompanyName, COMPANY_QUERY_LIMIT, validCompanyName, type CompanyCandidate } from '@/src/lib/company-registry/names';
import { evaluatePermission } from '@/src/lib/permissions';
import { usePermissionContext } from '@/src/lib/system-config/client';
import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';

/** Keep the lookup separate from the transaction editor, its local drafts and paid actions. */
export function ReadonlyCompanyRegistry({ userId, role }: { userId: string; role: string }) {
  const permissions = usePermissionContext(role);
  if (!userId || userId !== getImpersonationTargetUserId() || permissions.configLoading
    || permissions.role !== role || !evaluatePermission(permissions, 'business_read')) return null;
  return <RegistrySearch key={userId + ':' + role} />;
}

function RegistrySearch() {
  const [draft, setDraft] = React.useState('');
  const [composing, setComposing] = React.useState(false);
  const [result, setResult] = React.useState<{ query: string; rows: CompanyCandidate[] | null } | null>(null);
  const query = cleanCompanyName(draft);
  const valid = validCompanyName(query);
  const current = result?.query === query ? result : null;
  React.useEffect(() => {
    if (!valid || composing) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { candidates } = await searchRegistry(query, controller.signal);
        if (!controller.signal.aborted) setResult({ query, rows: candidates });
      } catch {
        if (!controller.signal.aborted) setResult({ query, rows: null });
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, valid, composing]);

  return <details className="rounded-lg border border-slate-200 bg-white px-4 text-sm sm:px-5">
    <summary className="cursor-pointer py-3 font-medium text-slate-800 focus-visible:outline-[var(--cd-color-brand)]">查询企业库与已有核验结果</summary>
    <div className="space-y-2 pb-4">
      <p className="text-xs text-slate-600">模拟期间仅查询内部记录，不发起外部核验，不保存更改。</p>
      <input type="search" aria-label="搜索企业库" placeholder="输入企业名称或简称" value={draft} maxLength={COMPANY_QUERY_LIMIT}
        className="min-h-10 w-full rounded-md border border-slate-300 px-3 text-sm focus:outline-[var(--cd-color-brand)] sm:max-w-md"
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        onChange={event => { setDraft(event.target.value); setResult(null); }} />
      <p role="status" className="text-xs text-slate-600 empty:hidden">{!query || composing ? ''
        : !valid ? '请填写至少两个字的企业名称或简称。' : !current ? '查询中…'
          : !current.rows ? '暂时无法查询企业库，请稍后重试。'
            : !current.rows.length ? '未找到可见的企业记录。' : '找到 ' + current.rows.length + ' 条记录'}</p>
      {current?.rows?.length ? <ul className="divide-y divide-slate-100">
        {current.rows.map(company => <li key={company.canonicalName} className="flex items-baseline justify-between gap-4 py-2">
          <span className="break-all">{company.canonicalName}</span>
          {company.verified && <span className="shrink-0 text-xs text-emerald-800">已核验</span>}
        </li>)}
      </ul> : null}
    </div>
  </details>;
}
