'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { BROKER_ID, brokerReturn } from '@/src/lib/broker/links';
import { MAX_COMPARE_COMPETITORS } from '@/src/lib/compareReadContract';
import { AI_CONVERSATION_PREFIX, aiConversationId } from '@/src/features/colliers-ai/conversation-link';
import type { PitchHandoffNavigation } from '@/src/components/pitch-shared/PitchHandoffLink';
import { PitchHandoffLink } from '@/src/components/pitch-shared/PitchHandoffLink';

function safeReturn(value?: string | null) {
  if (value === '/ai' || (value?.startsWith(AI_CONVERSATION_PREFIX) && aiConversationId(value.slice(AI_CONVERSATION_PREFIX.length)))) return value;
  if (value?.startsWith('/intelligence/pitch?project=') && BROKER_ID.test(value.slice('/intelligence/pitch?project='.length))) return value;
  if (value && value.length <= 3000 && !/[\\\u0000-\u001f]/.test(value) && /^\/(?:intelligence)?(?:[?#]|$)/.test(value)) {
    return value.startsWith('/intelligence') ? '/ai' : value;
  }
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
    : path === '/ai' ? '返回 Colliers AI' : path === '/' ? '返回首页'
      : path === '/lease-submission/history' ? '返回成交记录' : '返回地图';
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-4 py-1 lg:px-6 lg:py-3">
      <Link href={back} prefetch={false} className="flex min-h-11 items-center gap-1.5 text-sm text-[var(--cd-color-text-secondary)] hover:text-[var(--cd-color-brand)] lg:min-h-8"><ArrowLeft size={16} aria-hidden="true" />{backLabel}</Link>
      <div className="flex min-w-[4rem] flex-1 items-baseline gap-3">
        <h1 className="shrink-0 text-base font-semibold text-[var(--cd-color-text-primary)]">楼宇对比</h1>
        {targetName ? <span className="hidden truncate text-sm text-[var(--cd-color-text-secondary)] sm:block">{targetName}</span> : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2 lg:gap-4">
        {competitorCount !== undefined ? (
          <span aria-live="polite" className="text-sm tabular-nums text-[var(--cd-color-text-secondary)]">
            <span className="sr-only">已选竞品 </span>{`${competitorCount}/${MAX_COMPARE_COMPETITORS}`}
          </span>
        ) : null}
        {pitchSource ? <PitchHandoffLink source={pitchSource} period={pitchPeriod} caseProject={pitchProject} caseSubset={caseSubset}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-[var(--cd-color-brand)] hover:bg-[var(--cd-color-brand-soft)] lg:min-h-8" /> : null}
      </div>
    </header>
  );
}
