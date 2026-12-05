import { getToolName, isToolUIPart, type UIMessage } from 'ai';
import type { EvidenceAccessPolicy } from '@/src/lib/business-core';
import type { DisclosureMode } from './disclosurePolicy';
import type { ToolInput, ToolName } from './tools/schemas';

export type BusinessState = { tool: ToolName; input: ToolInput; mapBound?: true };
export type EvidenceReference = {
  evidenceId: string; digest: string; permissionRevision: string; accessPolicy: EvidenceAccessPolicy;
};

const families: Partial<Record<ToolName, string>> = {
  query_market_metrics: 'market', check_period_coverage: 'market', query_market_trend: 'market',
  query_transaction_summary: 'lease', query_transaction_records: 'lease',
  search_buildings: 'buildings', rank_buildings: 'buildings',
};
const sharedScope = ['submarkets', 'districts', 'buildingIds', 'grade', 'period'];
const sharedKeys: Record<string, string[]> = {
  market: [...sharedScope, 'metric', 'metrics'], buildings: sharedScope,
  lease: ['source', 'from', 'to', 'submarkets', 'districts', 'buildingIds', 'category', 'industries', 'direction', 'limit'],
};

export function inheritBusinessState(tool: ToolName, input: ToolInput, prior?: BusinessState): ToolInput {
  const { inherit, reset, ...explicit } = input;
  if (!inherit || !prior || !families[tool] || families[tool] !== families[prior.tool]) return explicit;
  const keys = tool === prior.tool ? Object.keys(prior.input) : sharedKeys[families[tool]];
  const removed = Array.isArray(reset) ? reset : [];
  const inherited = Object.fromEntries(keys.filter(key => Object.hasOwn(prior.input, key) && !removed.includes(key))
    .map(key => [key, prior.input[key]]));
  if ('metric' in explicit || 'metrics' in explicit || removed.some(key => key === 'metric' || key === 'metrics')) {
    delete inherited.metric;
    delete inherited.metrics;
  }
  if (tool === 'query_market_trend') {
    delete inherited.period;
    if (Array.isArray(inherited.metrics)) {
      const metrics = [...new Set(inherited.metrics)];
      if (metrics.length > 1) {
        inherited.metrics = metrics;
        delete inherited.metric;
      } else {
        inherited.metric = metrics[0] ?? inherited.metric;
        delete inherited.metrics;
      }
    }
  }
  if (tool === 'query_market_metrics' || tool === 'check_period_coverage') {
    delete inherited.start; delete inherited.end; delete inherited.mode;
  }
  if (Object.hasOwn(explicit, 'submarkets') && !Object.hasOwn(explicit, 'buildingIds')) delete inherited.buildingIds;
  if (Object.hasOwn(explicit, 'districts') && !Object.hasOwn(explicit, 'buildingIds')) delete inherited.buildingIds;
  return { ...inherited, ...explicit };
}

/** History text is retained for conversational continuity. Past tool parts are
 * reconstructed from trusted results for the UI and never copied to provider prompts. */
export function conversationMemory(messages: UIMessage[], disclosure: DisclosureMode = 'open') {
  return messages.slice(-16).flatMap(message => {
    // Strict mode approvals bind a passage to its original destination.
    if (disclosure === 'strict' && message.role === 'assistant' && message.parts.some(part => isToolUIPart(part)
      && ['search_knowledge_base', 'read_knowledge_passage'].includes(getToolName(part)))) return [];
    const parts = message.parts.filter(part => part.type === 'text');
    return parts.length ? [{ id: message.id, role: message.role, parts }] : [];
  });
}
