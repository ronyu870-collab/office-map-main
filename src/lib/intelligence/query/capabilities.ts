import { isColliersAiV2EnabledForActor } from '@/src/features/colliers-ai/server/featureFlag';
import { modelRoleSummary, readModelControl } from '@/src/features/colliers-ai/server/modelControl';
import { randomUUID } from 'node:crypto';
import { bindRuntimeControl } from '../control/runtimeControl';
import { availableQueryModes, type ModelMode } from '@/src/lib/intelligence/agent/modelRuntime';
import { authorizePlan } from './admission';
import { readAvailablePeriods } from './availablePeriods';
import { queryHttpDependencies } from './http';
import { QUESTION_GRAMMAR_VERSION, QUESTION_SUBMARKETS, resolveBusinessQuestion } from './question';
import { loadDataAuthority, verifyQueryIdentity, type DataAuthority, type VerifiedQueryIdentity } from './serverAuthority';
import { describePlanRead } from './snapshotReader';
import { queryCapabilityManifest } from './capabilityManifest';

export type QueryCapabilities = { enabled: boolean; newSessionV2?: boolean; v2ModelAvailable?: boolean; examples: string[]; grammarVersion?: string; permissionRevision?: string; internalExport?: boolean; modelModes?: readonly ModelMode[]; agentEnabled?: boolean; agentStreamEnabled?: boolean; authority?: ReturnType<typeof queryCapabilityManifest> };

function examplePlan(question: string, authority: DataAuthority) {
  const result = resolveBusinessQuestion(question, new Date());
  if (result.kind !== 'plan') return undefined;
  try { authorizePlan(result.plan, authority); return result.plan; } catch { return undefined; }
}

async function quarterlyExamples(client: ReturnType<typeof queryHttpDependencies>['client'], identity: VerifiedQueryIdentity,
  authority: DataAuthority, requestSignal: AbortSignal) {
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(2500)]);
  const readings = await Promise.allSettled(['净有效租金', '空置率'].map(async metric => {
    const scope = '全部获权楼宇';
    const plan = examplePlan(`上季度${scope}${metric}`, authority);
    if (!plan) return [];
    const { periods } = await readAvailablePeriods(client, identity, authority, plan.scope, describePlanRead(plan).fields, signal);
    const latest = periods.at(-1);
    if (!latest) return [];
    const period = `${latest.year}Q${latest.quarter}`;
    const previous = periods.at(-2);
    const trend = metric === '净有效租金' && previous && latest.year * 4 + latest.quarter === previous.year * 4 + previous.quarter + 1
      ? [`${scope}${metric}${previous.year}Q${previous.quarter}至${period}趋势各期样本`] : [];
    return [`${period}${scope}${metric}`, ...trend];
  }));
  requestSignal.throwIfAborted();
  for (const reading of readings) {
    if (reading.status === 'rejected' && reading.reason instanceof Error
      && ['QUERY_DENIED', 'QUERY_UNAUTHENTICATED'].includes(reading.reason.message)) throw reading.reason;
  }
  return readings.every(reading => reading.status === 'fulfilled') ? readings.flatMap(reading => reading.value) : [];
}

export async function handleQueryCapabilities(request: Request, dependencies: ReturnType<typeof queryHttpDependencies>): Promise<Response> {
  const json = (body: QueryCapabilities, status = 200) => Response.json(body, { status, headers: {
    'Cache-Control': 'private, no-store', Vary: 'Authorization, X-Colliers-Impersonate-User', 'X-Content-Type-Options': 'nosniff',
  } });
  if (!dependencies.enabled) return json({ enabled: false, examples: [] });
  try {
    const identity = await verifyQueryIdentity(request, dependencies.client);
    const authority = await loadDataAuthority(dependencies.client, identity, AbortSignal.any([request.signal, AbortSignal.timeout(10000)]));
    if (!authority.grants.includes('query:catalog')) return json({ enabled: false, examples: [] });
    const market = QUESTION_SUBMARKETS.find(name => authority.allSubmarkets || authority.submarkets.includes(name)) ?? '全部获权楼宇';
    const newSessionV2 = isColliersAiV2EnabledForActor(identity);
    const controlSignal = AbortSignal.any([request.signal, AbortSignal.timeout(4000)]);
    const [binding, periodExamples, v2ModelAvailable] = await Promise.all([
      bindRuntimeControl(dependencies.client, identity, controlSignal, randomUUID()),
      quarterlyExamples(dependencies.client, identity, authority, request.signal),
      newSessionV2 && readModelControl(dependencies.client, identity, controlSignal)
        .then(control => modelRoleSummary(control, identity.actorId).available)
        .catch(() => false),
    ]);
    const examples = [`${market}有哪些楼`, ...periodExamples, `${market}最高的楼是什么`]
      .filter(question => examplePlan(question, authority));
    const modelModes = availableQueryModes(identity.actorId, binding), available = modelModes.length > 0;
    return json({ enabled: true, newSessionV2, v2ModelAvailable, examples, internalExport: authority.grants.includes('export:internal'), agentEnabled: available,
      modelModes, agentStreamEnabled: available && process.env.AI_AGENT_STREAM_ENABLED !== 'false', grammarVersion: QUESTION_GRAMMAR_VERSION, permissionRevision: authority.permissionRevision, authority: queryCapabilityManifest(authority) });
  } catch (error) {
    const denied = error instanceof Error && ['QUERY_DENIED', 'QUERY_UNAUTHENTICATED'].includes(error.message);
    return json({ enabled: false, examples: [] }, denied ? 403 : 503);
  }
}
