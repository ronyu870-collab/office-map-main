// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { verifyEvidence } from '@/src/lib/business-core';
import { getColliersAiV2Status, isColliersAiV2EnabledForActor } from './featureFlag';
import { inheritBusinessState } from './memory';
import { createBusinessTools, type ToolReceipt } from './tools';
import { buildingId, dataAuthority, fixture, identity, requestFor, viewerId } from './testFixture';
import type { ToolName } from './tools/schemas';

vi.mock('server-only', () => ({}));

describe('V2 rollout', () => {
  it('defaults closed, grants only exact allowlisted IDs, and accepts both global flags', () => {
    const actor = identity();
    expect(isColliersAiV2EnabledForActor(actor, {})).toBe(false);
    const env = { COLLIERS_AI_V2_ACTOR_IDS: ` , ${viewerId}, ${buildingId} ,` };
    expect(getColliersAiV2Status(actor, env)).toEqual({ enabled: true, rollout: 'actor' });
    expect(isColliersAiV2EnabledForActor({ actorId: buildingId.slice(0, -1) }, env)).toBe(false);
    expect(isColliersAiV2EnabledForActor(actor, { COLLIERS_AI_V2_ENABLED: '1' })).toBe(true);
    expect(isColliersAiV2EnabledForActor(actor, { COLLIERS_AI_V2_ENABLED: 'true' })).toBe(true);
  });
});

function toolsFixture() {
  const db = fixture();
  const receipts: ToolReceipt[] = [];
  const tools = createBusinessTools({ context: { client: db.client, request: requestFor('/tools'), actor: identity() },
    authority: dataAuthority, destination: { provider: 'deepseek', modelId: 'fixture' },
    onResult: async receipt => { receipts.push(receipt); }, maxCalls: 20 });
  const call = async (name: ToolName, input: Record<string, unknown>) => {
    const result = await tools[name].execute!(input, { toolCallId: name, messages: [], context: {} });
    if (Symbol.asyncIterator in result) throw new Error('Unexpected streaming tool fixture');
    return result;
  };
  return { ...db, tools, receipts, call };
}

const q2 = { year: 2026, quarter: 2 };
const q3 = { year: 2026, quarter: 3 };
const lease = { from: '2026-01-01', to: '2026-06-30', category: 'office', sort: 'area', direction: 'desc', limit: 10 };

describe('12 native tools use authoritative reads and sign delivered results', () => {
  it.each([
    ['resolve_entities', { name: 'Synthetic Tower', kind: 'building' }, 'entities'],
    ['search_buildings', { period: q2, minArea: 1000, maxRent: 250, districts: ['西城区'], grade: 'a' }, 'buildings'],
    ['get_building_profile', { building_id: buildingId }, 'query_building_dossier'],
    ['rank_buildings', { period: q2, field: 'netEffectiveRent' }, 'ranking'],
    ['query_market_metrics', { period: q2, submarkets: ['CBD', 'Financial Street'] }, 'grouped_quarters'],
    ['query_market_trend', { start: q2, end: q3 }, 'quarter_trend'],
    ['check_period_coverage', { period: q3 }, null],
    ['query_transaction_summary', { ...lease, groupBy: 'industry' }, 'lease-research'],
    ['query_transaction_records', lease, 'lease-research'],
    ['query_inventory', { building_id: buildingId }, 'query_stacking_plan'],
    ['query_floor_info', { building_id: buildingId }, 'query_stacking_plan'],
    ['get_building_assets', { building_id: buildingId }, 'building-assets'],
  ] as const)('%s produces verifiable evidence', async (name, input, table) => {
    const { call, receipts } = toolsFixture();
    const output = await call(name, input);
    expect(output).toMatchObject({ status: 'ok' });
    expect(receipts).toHaveLength(1);
    expect(receipts[0].evidence.every(evidence => verifyEvidence(evidence))).toBe(true);
    expect(output).toMatchObject({ evidence: [expect.objectContaining({ digest: receipts[0].evidence[0].digest }),
      ...('evidence' in output && output.evidence && output.evidence.length > 1 ? [expect.anything()] : [])] });
    if (table) expect(receipts[0].result?.table.id).toBe(table);
  });

  it('filters by period and office category before ranking H1 deals, and retains the authorized private fields', async () => {
    const { call, receipts, tools } = toolsFixture();
    const output = await call('query_transaction_records', lease);
    const result = receipts[0].result!;
    expect(result.table.rows).toHaveLength(10);
    expect(result.table.rows[0].cells).toMatchObject({ tenant: { value: '合成租户2' }, building: { value: '合成金融大厦' },
      area: { value: { numeric: 1200 } }, period: { value: '2026-06-12' }, leaseType: { value: '新租' } });
    expect(result.table.rows.at(-1)?.cells.area).toMatchObject({ value: { numeric: 750 } });
    expect(await tools.query_transaction_records.toModelOutput!({ output, input: lease, toolCallId: 'lease' }))
      .toEqual({ type: 'text', value: expect.not.stringContaining('合成租户') });
  });

  it('keeps sample coverage and gap-aware chart data explicit', async () => {
    const { call } = toolsFixture();
    await expect(call('check_period_coverage', { period: q3 })).resolves.toMatchObject({
      coverage: { formalStatus: 'insufficient_coverage', formalBuildings: 2, comparability: 'unverified' },
    });
    await expect(call('query_market_trend', { start: q2, end: q3 })).resolves.toMatchObject({
      chart: { kind: 'line', connectNulls: false },
    });
  });

  it('inherits untouched business state and lets an explicit market or grade override it', async () => {
    const { call, receipts } = toolsFixture();
    await call('query_market_metrics', { period: q2, metric: 'vacancy', submarkets: ['CBD'] });
    await call('query_market_metrics', { inherit: true, submarkets: ['金融街'], grade: 'a' });
    expect(receipts[1].input).toEqual({ period: q2, metric: 'vacancy', submarkets: ['金融街'], grade: 'a' });
    expect(inheritBusinessState('query_market_trend', { inherit: true, start: q2, end: q3 }, {
      tool: 'query_market_metrics', input: receipts[1].input,
    })).toEqual({ start: q2, end: q3, metric: 'vacancy', submarkets: ['金融街'], grade: 'a' });
  });

  it('returns structured permission failures and does not query names under a summary-only grant', async () => {
    const { call, settings, client, receipts } = toolsFixture();
    settings.detail = false;
    await expect(call('query_transaction_records', lease)).resolves.toMatchObject({ status: 'error', code: 'FORBIDDEN', evidence: [expect.anything()] });
    expect(client.from).not.toHaveBeenCalled();
    expect(receipts).toHaveLength(0);
  });
});
