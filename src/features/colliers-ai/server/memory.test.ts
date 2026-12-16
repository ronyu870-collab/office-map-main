// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createBusinessReaders, type ToolReceipt } from './tools';
import { conversationMemory, inheritBusinessState, structuredWorkingState, type BusinessState } from './memory';
import { buildColliersAiSystemPrompt } from './prompt';
import { dataAuthority, fixture, identity, requestFor } from './testFixture';

vi.mock('server-only', () => ({}));

it('keeps synthesis based on a brochure comparison out of strict-mode follow-up prompts', () => {
  const messages = [{ id: 'reply', role: 'assistant' as const, parts: [
    { type: 'text' as const, text: '未经新一轮核验的楼书条款' },
    { type: 'dynamic-tool' as const, toolName: 'compare_brochure_clauses', toolCallId: 'matrix', state: 'output-available' as const, input: {}, output: {} },
  ] }];
  expect(conversationMemory(messages)).toEqual([]);
});

it('keeps archived unit details out of follow-up prompts', () => {
  const messages = [{
    id: 'ask', role: 'user' as const, parts: [{ type: 'text' as const, text: '请核查空置房源' }],
  }, { id: 'reply', role: 'assistant' as const, parts: [
    { type: 'text' as const, text: '受限房源 PRIVATE-01，321.75 ㎡，2026-10-02' },
    { type: 'dynamic-tool' as const, toolName: 'search_vacant_units', toolCallId: 'vacancy', state: 'output-available' as const, input: {}, output: {} },
  ] }];
  expect(conversationMemory(messages)).toEqual([messages[0]]);
});

it('inherits transaction dates without implicitly keeping a historical calculation scope', () => {
  const from = '2026-01-01', to = '2026-12-01';
  const prior = { tool: 'query_transaction_summary', input: { source: 'combined', from, to } } as const;
  expect(inheritBusinessState('query_transaction_summary', { inherit: true }, prior)).toEqual({ from, to });
  expect(inheritBusinessState('query_transaction_records', { inherit: true, source: 'history' }, prior)).toEqual({ from, to, source: 'history' });
});

it('remembers effective tool scope, period, checked buildings and source names without result values', async () => {
  const receipts: ToolReceipt[] = [];
  let active: BusinessState | undefined;
  const { client } = fixture();
  const request = requestFor('/api/v2/ai/chat');
  const tools = createBusinessReaders({
    context: { client, request, actor: identity() },
    authority: dataAuthority, destination: { provider: 'deepseek', modelId: 'deepseek-flash' },
    onResult(receipt, state) { receipts.push(receipt); active = state; },
  });
  const period = { year: 2026, quarter: 3 };
  await tools.search_buildings.execute!({ submarkets: ['金融街'], grade: 'a', period },
    { toolCallId: 'local-test', messages: [], context: {}, abortSignal: request.signal });
  const turns = [{ user: { id: 'q', role: 'user' as const, parts: [] },
    assistant: { id: 'a', role: 'assistant' as const, parts: [] }, businessState: active, evidence: receipts }];
  const summary = structuredWorkingState(turns, active, 'open', dataAuthority.permissionRevision);
  expect(summary).toMatchObject({
    scope: { tool: 'search_buildings', filters: { submarkets: ['金融街'], grade: 'a', period } },
    buildings: [{ name: '合成金融大厦' }], periods: [period], sources: ['楼宇目录与季度指标'],
  });
  expect(JSON.stringify(summary)).not.toContain('sourceVersion');
  expect(inheritBusinessState('search_buildings', { inherit: true, reset: ['grade'], submarkets: ['CBD'] }, active))
    .toEqual({ period, submarkets: ['CBD'] });
  expect(structuredWorkingState(turns, active, 'strict', dataAuthority.permissionRevision)).toEqual({ scope: summary?.scope });
  expect(structuredWorkingState(turns, active, 'open', dataAuthority.permissionRevision, true))
    .toMatchObject({ sources: ['Building Directory and Quarterly Metrics'] });
  expect(structuredWorkingState(turns, undefined, 'open', 'revoked')).toBeUndefined();
});

it('projects the same English source label for the provider and delivery checks', async () => {
  const { client } = fixture();
  const onModelEvidence = vi.fn();
  const tools = createBusinessReaders({
    context: { client, request: requestFor('/api/v2/ai/chat'), actor: identity() },
    authority: dataAuthority, destination: { provider: 'deepseek', modelId: 'deepseek-flash' },
    english: true, onModelEvidence, onResult() {},
  });
  const input = { areaSqm: 1200, termMonths: 36, options: [{ label: 'Beijing Yintai Centre', monthlyRentPerSqm: 245 }] };
  const reader = tools.calculate_lease_economics;
  const output = await reader.execute!(input, { toolCallId: 'estimate', messages: [], context: {} });
  if (Symbol.asyncIterator in output) throw new Error('Unexpected streaming tool fixture');
  expect(await reader.toModelOutput!({ input, output, toolCallId: 'estimate' }))
    .toMatchObject({ type: 'json', value: { sourceName: 'Lease Cost Estimate' } });
  expect(onModelEvidence).toHaveBeenCalledWith(expect.objectContaining({ sources: ['Lease Cost Estimate'] }));
  expect(buildColliersAiSystemPrompt('Draft the email in English.', true))
    .toContain('keep all source references outside the sendable draft');
});

it('offers an English brochure label while retaining the verified title and locator', async () => {
  const { client, knowledge } = fixture();
  const [{ locator, excerpt }] = knowledge.passages;
  const title = '北京银泰中心 · 模拟楼书';
  Object.assign(knowledge.passages[0], { title, buildingName: '北京银泰中心', classification: 'public' });
  const onModelEvidence = vi.fn();
  const reader = createBusinessReaders({
    context: { client, request: requestFor('/api/v2/ai/chat'), actor: identity() },
    authority: dataAuthority, destination: { provider: 'deepseek', modelId: 'deepseek-flash' },
    english: true, onModelEvidence, onResult() {},
  }).search_knowledge_base;
  const input = { query: 'lease terms' };
  const toolCallId = 'lookup';
  const output = await reader.execute!(input, { toolCallId, messages: [], context: {} });
  if (Symbol.asyncIterator in output) throw new Error('Unexpected streaming tool fixture');
  const sourceName = 'Beijing Yintai Centre · Illustrative brochure';
  expect(await reader.toModelOutput!({ input, output, toolCallId }))
    .toMatchObject({ type: 'json', value: { citations: [{ title, sourceName, locator, excerpt }] } });
  expect(onModelEvidence).toHaveBeenCalledWith({ sources: [sourceName] });
});
