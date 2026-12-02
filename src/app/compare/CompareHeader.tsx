'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { brokerReturn } from '@/src/lib/broker/links';
import { MAX_COMPARE_COMPETITORS } from '@/src/lib/compareReadContract';
import { PitchHandoffLink } from '@/src/components/pitch/PitchHandoffLink';

function safeReturn(value?: string | null) {
  if (value && value.length <= 3000 && !/[\\\u0000-\u001f]/.test(value) && /^\/(?:intelligence)?(?:[?#]|$)/.test(value)) return value;
  return brokerReturn(value);
}

export function CompareHeader({ targetName, competitorCount, returnTo, backHref, pitchBuildingIds }: {
  targetName?: string;
  competitorCount?: number;
  returnTo?: string | null;
  backHref?: string | null;
  pitchBuildingIds?: string[];
}) {
  const back = safeReturn(returnTo) ?? safeReturn(backHref) ?? '/map';
  const path = back.split(/[?#]/, 1)[0];
  const backLabel = path === '/search' ? '返回搜索'
    : path === '/intelligence' || path === '/' ? '返回 AI 选址'
      : path === '/lease-submission/history' ? '返回成交记录' : '返回地图';
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-200 bg-white px-4 py-2 shadow-sm lg:px-5 lg:py-3">
      <Link href={back} prefetch={false} className="flex min-h-11 items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-800 lg:min-h-0"><ArrowLeft size={16} />{backLabel}</Link>
      <span className="text-zinc-300">|</span><h1 className="text-sm font-semibold text-zinc-800">楼宇对比</h1>
      {targetName ? <span className="truncate text-xs text-zinc-400">{targetName}</span> : null}
      {competitorCount !== undefined ? <span className="ml-auto text-xs text-zinc-400">已选 {competitorCount} / {MAX_COMPARE_COMPETITORS} 个竞品</span> : null}
      {pitchBuildingIds?.length ? <PitchHandoffLink source={{ kind: 'buildings', buildingIds: pitchBuildingIds }}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-zinc-200 px-2.5 text-sm font-medium text-[#003e7e] hover:bg-blue-50 lg:min-h-8" /> : null}
    </header>
  );
}
