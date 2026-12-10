// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { computeLeaseCostModel } from '../cost-model';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { generateDeckFromOutline } from '../generator';
import { planPitchOutline } from '../planner';
import type { PitchBuilding, PitchDataPort } from '../server-data';

const buildings: PitchBuilding[] = [
  { id: 'east', name: '华宁大厦', submarket: 'CBD', rentPerSqmDay: 6, managementFee: 30 },
  { id: 'west', name: '启明大厦', submarket: 'CBD', rentPerSqmDay: 8, managementFee: 30 },
];

function fixture(): PitchDataPort {
  return {
    searchBuildings: async ({ buildingIds }) => buildings.filter(({ id }) => !buildingIds || buildingIds.includes(id)),
    getMarketTrends: async () => undefined,
    searchBrochureHighlights: async () => [],
    readTopic: vi.fn(),
    readAiReference: vi.fn(),
  };
}

describe('verified cost assumptions', () => {
  it.each([
    [{ areaSqm: 2000, termMonths: 12, fitOutPerSqm: 0 }, 146],
    [{ areaSqm: 1000, termMonths: 24, fitOutPerSqm: 750 }, 146],
  ])('uses the confirmed area, term and fit-out on both the ledger and cost page', async (edits, spreadWan) => {
    const ports = fixture();
    const draft = await planPitchOutline({
      scenario: 'site-selection', authoring: 'guided', prompt: '为客户比较 CBD 办公选址\n全租期成本差额为 73 万元',
      pinnedBuildingIds: buildings.map(({ id }) => id),
      briefMaterial: { markets: ['CBD'], areaSqm: 1000, termMonths: 12, quotes: [] },
    }, ports);
    const costDraft = { id: 'cost', kind: 'cost-model', variant: 'executive-ledger',
      title: '全租期成本差额为 73 万元', purpose: '采用已确认条件测算', copySource: 'ai',
    } as const;
    const plan = { ...draft, engineMode: 'ai' as const, assumptions: { ...draft.assumptions, ...edits }, slides: [costDraft] };
    const deck = await generateDeckFromOutline(plan, ports);
    const cost = deck.slides.find(slide => slide.id === 'cost');
    expect(cost?.kind).toBe('cost-model');
    if (cost?.kind !== 'cost-model') throw new Error('Expected a confirmed cost page');
    expect(cost.title).not.toContain('73 万元');
    const result = computeLeaseCostModel(cost.assumptions, cost.candidates);
    expect(result.summary.spreadWan).toBe(spreadWan);
    const facts = buildVerifiedFactLedger({ plan, buildings }).facts;
    expect(facts.filter(fact => /全租期成本差额/.test(fact.label)).map(fact => fact.value))
      .toEqual([`${spreadWan * 10000} 元`, `${spreadWan} 万元`]);
    for (const row of result.rows) {
      expect(facts).toContainEqual(expect.objectContaining({
        label: expect.stringMatching(/^全租期成本 ·/), subject: row.buildingName, value: `${row.totalCost} 元`,
      }));
    }
    const title = `全租期成本差额为 ${spreadWan} 万元`;
    const refreshed = await generateDeckFromOutline({ ...plan, slides: [{ ...costDraft, title }] }, ports);
    expect(refreshed.slides[0]).toMatchObject({ kind: 'cost-model', title });
  });

  it('excludes guided placeholders and refuses to verify an estimated quote', async () => {
    const draft = await planPitchOutline({ scenario: 'site-selection', authoring: 'guided', prompt: '为客户比较 CBD 办公选址' }, fixture());
    const prices = (plan: typeof draft, catalog = buildings) => buildVerifiedFactLedger({ plan, buildings: catalog }).facts
      .filter(fact => /全租期成本/.test(fact.label));
    expect(prices(draft)).toEqual([]);
    const confirmed = { ...draft, assumptions: { ...draft.assumptions, areaSqm: 2000, termMonths: 24 } };
    expect(prices(confirmed).some(fact => /差额/.test(fact.label))).toBe(true);
    expect(prices(confirmed, [buildings[0], { ...buildings[1], managementFee: undefined }]))
      .toEqual([expect.objectContaining({ subject: buildings[0].name, label: expect.stringMatching(/^全租期成本 ·/) })]);
  });
});
