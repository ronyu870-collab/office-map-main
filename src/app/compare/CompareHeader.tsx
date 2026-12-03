'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { brokerReturn } from '@/src/lib/broker/links';
import { MAX_COMPARE_COMPETITORS } from '@/src/lib/compareReadContract';
import { BROKER_ID } from '@/src/lib/broker/links';
import type { PitchHandoffNavigation } from '@/src/components/pitch/PitchHandoffLink';
import { PitchHandoffLink } from '@/src/components/pitch/PitchHandoffLink';

function safeReturn(value?: string | null) {
  if (value?.startsWith('/intelligence/pitch?project=') && BROKER_ID.test(value.slice('/intelligence/pitch?project='.length))) return value;
  if (value && value.length <= 3000 && !/[\\\u0000-\u001f]/.test(value) && /^\/(?:intelligence)?(?:[?#]|$)/.test(value)) return value;
  return brokerReturn(value);
}

export function CompareHeader({ targetName, competitorCount, returnTo, backHref, pitchSource, pitchPeriod, pitchProject, caseSubset }: {
  targetName?: string;
  competitorCount?: number;
  returnTo?: string | null;
  backHref?: string | null;
  pitchSource?: Extract<PitchHandoffNavigation['source'], { kind: 'buildings' }>;
  pitchPeriod?: string;
  pitchProject?: string;
  caseSubset?: true;
}) {
  const back = safeReturn(returnTo) ?? safeReturn(backHref) ?? '/map';
  const path = back.split(/[?#]/, 1)[0];
  const backLabel = path === '/intelligence/pitch' ? '返回客户提案' : path === '/search' ? '返回搜索'
    : path === '/intelligence' || path === '/' ? '返回 AI 选址'
      : path === '/lease-submission/history' ? '返回成交记录' : '返回地图';
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-4 py-2 shadow-sm lg:px-5 lg:py-3">
      <Link href={back} prefetch={false} className="flex min-h-11 items-center gap-1.5 text-sm text-[var(--cd-color-text-secondary)] hover:text-zinc-800 lg:min-h-0"><ArrowLeft size={16} />{backLabel}</Link>
      <h1 className="border-l border-[var(--cd-color-border)] pl-3 text-base font-semibold text-zinc-800">楼宇对比</h1>
      {targetName ? <span className="truncate text-sm text-[var(--cd-color-text-secondary)]">{targetName}</span> : null}
      {competitorCount !== undefined ? <span className="ml-auto text-sm text-[var(--cd-color-text-secondary)]">已选 {competitorCount} / {MAX_COMPARE_COMPETITORS} 个竞品</span> : null}
      {pitchSource ? <PitchHandoffLink source={pitchSource} period={pitchPeriod} caseProject={pitchProject} caseSubset={caseSubset}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--cd-color-border)] px-2.5 text-sm font-medium text-[var(--cd-color-brand)] hover:bg-[var(--cd-color-brand-soft)] lg:min-h-8" /> : null}
    </header>
  );
}
