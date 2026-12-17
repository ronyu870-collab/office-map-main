'use client';

import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { getUserRoleLabel } from '@/src/types/auth';

export function ImpersonationBanner() {
  const { isImpersonating, targetEmail, targetDisplayName, targetRole, isStopping, stopImpersonation } = useImpersonation();

  if (!isImpersonating) return null;

  const roleLabel = getUserRoleLabel(targetRole);
  const identity = `正在模拟 ${targetDisplayName} (${targetEmail})`;
  return (
    <div
      role="status"
      className="sticky top-0 z-[9999] flex min-h-11 w-full shrink-0 items-center justify-between gap-3 bg-[#b91c1c] px-4 py-1.5 text-white shadow-sm sm:justify-center sm:gap-5"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm leading-tight">
        <span className="truncate font-medium" title={identity}>{identity}</span>
        <span className="inline-flex shrink-0 items-center rounded bg-white/15 px-2 py-0.5 text-xs font-medium text-white">
          {roleLabel} · 只读模拟
        </span>
      </div>
      <button
        type="button"
        onClick={stopImpersonation}
        disabled={isStopping}
        className="min-h-8 shrink-0 whitespace-nowrap rounded-md border border-white/30 bg-white/10 px-3 py-1 text-sm font-medium text-white transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
      >
        {isStopping ? '正在退出…' : '退出模拟'}
      </button>
    </div>
  );
}
