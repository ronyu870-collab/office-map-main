'use client';

import * as React from 'react';
import { responseNarrative, responsePresentationSchema, withoutLegacyFailure } from '@/src/lib/intelligence/query/responsePresentation';
import type { AnswerSelection } from '@/src/lib/intelligence/query/answerSelection';
import { Button } from '@/src/components/ui/Button';
import styles from './HomeQueryResultExperience.module.css';
import type { QueryResultView } from '@/src/lib/intelligence/query/presentation';
import { buildingMetricGap } from '@/src/lib/intelligence/query/resultAvailability';
import type { QueryClientScope } from '@/src/services/trustedQueryClient';
import { HomeQueryBoundary, type QueryRecoveryActions } from './HomeQueryBoundary';
import { HomeQueryResult } from './HomeQueryResult';
import { responseBlockRenderers } from './HomeQueryResponseBlocks';

type Props = QueryRecoveryActions & { message?: string; result?: QueryResultView; executionStatus?: 'completed' | 'partial' | 'limited';
  requestId?: string; scope: QueryClientScope; delivery?: object; internalExport: boolean;
  presentation: 'compact' | 'expanded'; onExpand: () => void; collapsed?: boolean; onReveal?: () => void; answerSelection?: AnswerSelection; responseActions?: React.ReactNode; question?: string };
/** Shared entry point for live and restored messages. Narrative is optional;
 * formal results always use the versioned adapter and verified result renderer. */
export const HomeQueryResponse = React.memo(function HomeQueryResponse(props: Props) {
  return <HomeQueryBoundary surface="turn" requestId={props.requestId} resetKey={props.delivery ?? props.result}
    busy={props.busy} onRetry={props.onRetry} onRecover={props.onRecover}>
    <ResponseContent {...props} />
  </HomeQueryBoundary>;
});

function ResponseContent({ message, result, executionStatus, collapsed = false, answerSelection, onReveal, ...props }: Props) {
  const primary = answerSelection?.results.find(item => item.result.resultId === answerSelection.primaryResultId);
  const main = primary?.result ?? result;
  const deliveryNotice = answerSelection?.deliveryNotice;
  const lead = deliveryNotice && message?.endsWith(deliveryNotice) ? message.slice(0, -deliveryNotice.length).trimEnd() : message;
  const text = responseNarrative(main ? withoutLegacyFailure(lead) : lead, main, deliveryNotice ? undefined : executionStatus);
  const notice = withoutLegacyFailure(answerSelection?.notice) || buildingMetricGap(main);
  const grounded = responsePresentationSchema.safeParse(main?.parameters.responsePresentation).data?.narrativeRole === 'grounded';
  const companions = answerSelection?.results.filter(item => item.result.resultId !== answerSelection.primaryResultId) ?? [];
  return <>
    {text && text !== notice && (grounded
      ? <div className={styles.groundedResponse} data-grounded-response>{text.split('\n\n').map((paragraph, index) => <p className={styles.groundedParagraph} key={index}>{paragraph}</p>)}</div>
      : <responseBlockRenderers.text text={text} navigation />)}
    {main && <>
      {collapsed && <Button variant="ghost" onClick={onReveal ?? props.onExpand}>展开本次结果</Button>}
      <div hidden={collapsed}>
        {primary?.role === 'alternative' && <p className={styles.resultRole}>替代信息 · 成交汇总</p>}
        <HomeQueryResult key={main.resultId} result={main} {...props} answerTask={answerSelection?.task} visible={!collapsed} />
        {companions.map(item => <CompanionResult key={item.result.resultId} item={item} {...props} collapsed={collapsed} />)}
      </div>
    </>}
    {notice && (text === notice || !text.endsWith(`\n\n${notice}`)) && <p className={styles.answerNotice} role="status">{notice}</p>}
    {deliveryNotice && <p className={styles.answerNotice} role="status">{deliveryNotice}</p>}
  </>;
}

function CompanionResult({ item, collapsed, ...props }: Omit<Props, 'message' | 'result' | 'answerSelection'> & { item: AnswerSelection['results'][number] }) {
  const [open, setOpen] = React.useState(false);
  if (item.role === 'supporting' && item.result.parameters.businessTool === 'query_building_dossier')
    return <HomeQueryResult result={item.result} {...props} answerTask="profile_evidence" responseActions={undefined} visible={!collapsed} />;
  if (item.role === 'supporting') return <details className={styles.details} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>查看辅助依据</summary><div hidden={!open}><HomeQueryResult result={item.result} {...props} responseActions={undefined} visible={!collapsed && open} /></div>
  </details>;
  return <section className={styles.comparisonResult} aria-label="共同参与比较的结果"><HomeQueryResult result={item.result} {...props} responseActions={undefined} visible={!collapsed} /></section>;
}
