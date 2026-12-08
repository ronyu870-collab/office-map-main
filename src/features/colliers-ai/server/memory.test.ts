// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createBusinessTools, type ToolReceipt } from './tools';
import { conversationMemory, inheritBusinessState, structuredWorkingState, type BusinessState } from './memory';
import { dataAuthority, fixture, identity, requestFor } from './testFixture';

vi.mock('server-only', () => ({}));

it('keeps synthesis based on a brochure comparison out of strict-mode follow-up prompts', () => {
  const messages = [{ id: 'reply', role: 'assistant' as const, parts: [
    { type: 'text' as const, text: '未经新一轮核验的楼书条款' },
    { type: 'dynamic-tool' as const, toolName: 'compare_brochure_clauses', toolCallId: 'matrix', state: 'output-available' as const, input: {}, output: {} },
  ] }];
  expect(conversationMemory(messages, 'strict')).toEqual([]);
});

it.each(['open', 'strict'] as const)('keeps archived unit details out of %s follow-up prompts', mode => {
  const messages = [{
    id: 'ask', role: 'user' as const, parts: [{ type: 'text' as const, text: '请核查空置房源' }],
  }, { id: 'reply', role: 'assistant' as const, parts: [
    { type: 'text' as const, text: '受限房源 PRIVATE-01，321.75 ㎡，2026-10-02' },
    { type: 'dynamic-tool' as const, toolName: 'search_vacant_units', toolCallId: 'vacancy', state: 'output-available' as const, input: {}, output: {} },
  ] }];
  expect(conversationMemory(messages, mode)).toEqual([messages[0]]);
});

it('remembers effective tool scope, period, checked buildings and source names without result values', async () => {
  const receipts: ToolReceipt[] = [];
  let active: BusinessState | undefined;
  const { client } = fixture();
  const request = requestFor('/api/v2/ai/chat');
  const tools = createBusinessTools({
    context: { client, request, actor: identity() },
    authority: dataAuthority, destination: { provider: 'deepseek', modelId: 'deepseek-flash' },
    onResult(receipt, state) { receipts.push(receipt); active = state; },
  });
  const period = { year: 2026, quarter: 3 };
  await tools.search_buildings.execute!({ submarkets: ['金融街'], grade: 'a', period },
    { toolCallId: 'local-test', messages: [], context: {}, abortSignal: request.signal });
  const turns = [{ user: { id: 'q', role: 'user' as const, parts: [] },
    assistant: { id: 'a', role: 'assistant' as const, parts: [] }, businessState: active, evidence: receipts }];
  const summary = structuredWorkingState(turns, [], active, 'open', dataAuthority.permissionRevision);
  expect(summary).toMatchObject({
    scope: { tool: 'search_buildings', filters: { submarkets: ['金融街'], grade: 'a', period } },
    buildings: [{ name: '合成金融大厦' }], periods: [period], sources: ['楼宇目录与季度指标'],
  });
  expect(JSON.stringify(summary)).not.toContain('sourceVersion');
  expect(inheritBusinessState('search_buildings', { inherit: true, reset: ['grade'], submarkets: ['CBD'] }, active))
    .toEqual({ period, submarkets: ['CBD'] });
  expect(structuredWorkingState(turns, [], active, 'strict', dataAuthority.permissionRevision)).toEqual({ scope: summary?.scope });
  expect(structuredWorkingState(turns, [], undefined, 'open', 'revoked')).toBeUndefined();
});
