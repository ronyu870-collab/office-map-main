import { describe, expect, it } from "vitest";
import { proposalCandidateReviewSchema, rankProposalCandidates, type ProposalMatchingUnit } from "./proposal-matching";
import { composeProposalMatchingPage, proposalInventorySnapshots } from "./proposal-matching-page";
import type { ProposalInventoryProof } from "./proposal-inventory";
import { readProposalRequirements } from "./proposal-requirements";

const date = "2026-12-01";
const quote = { value: 100, unit: "sqm", period: "month", basis: "asking", areaBasis: "leasable" } as const;
const unit = (overrides: Partial<ProposalMatchingUnit> = {}): ProposalMatchingUnit => ({
  label: "合成单元", areaSqm: 1_000, areaBasis: "leasable", quote, availability: "available",
  asOf: "2026-11-26", validThrough: date, sourceLabel: "合成销控资料", sourceVersion: "v1", sourceRow: "fixture/1",
  ...overrides,
});
const candidate = (id: string, ...units: ProposalMatchingUnit[]) => ({ id, name: id, units });

describe("proposal building matching", () => {
  it("preserves 套内面积 and never compares gross measurements as usable area", () => {
    const requested = "套内面积１，０００㎡";
    const requirements = readProposalRequirements(requested);
    expect(requirements.area).toMatchObject({ raw: requested, basis: "usable", target: 1000 });
    expect(requirements.original).toContainEqual({ kind: "area", text: requested });
    const result = rankProposalCandidates(requirements, [
      candidate("gross", unit({ areaBasis: "gross" })),
      candidate("usable", unit({ areaBasis: "usable" })),
    ], date);
    expect(result.map(({ id, status }) => [id, status])).toEqual([["usable", "exact"], ["gross", "unverified"]]);
  });

  it("ranks exact, one-axis and two-axis 5% tiers before 10%, then breaks ties by ID", () => {
    const result = rankProposalCandidates(readProposalRequirements("计租面积约1000㎡，报价预算约100元/㎡/月"), [
      candidate("B", unit({ areaSqm: 950 })),
      candidate("D", unit({ areaSqm: 950, quote: { ...quote, value: 105 } })),
      candidate("C", unit({ quote: { ...quote, value: 110 } })),
      candidate("Z", unit()),
      candidate("A", unit({ areaSqm: 1_050 })),
    ], date);
    expect(result.map(item => [item.id, item.status, item.tier])).toEqual([
      ["Z", "exact", 0], ["A", "relaxed", 5], ["B", "relaxed", 5], ["D", "relaxed", 5], ["C", "relaxed", 10],
    ]);
    expect(result[3].reason).toContain("预算超出边界 5元/㎡/月");
    expect(result.every(item => proposalCandidateReviewSchema.safeParse(item).success)).toBe(true);
  });

  it("keeps a hard cap, including a converted fractional decimal", () => {
    const result = rankProposalCandidates(readProposalRequirements("计租面积至少0.2㎡，报价预算最多0.02元/月"), [
      candidate("over", unit({ areaSqm: 0.20001, quote: { ...quote, value: 0.1 } })),
      candidate("same", unit({ areaSqm: 0.2, quote: { ...quote, value: 0.1 } })),
    ], date);
    expect(result.map(item => [item.id, item.status, item.unit?.budget])).toEqual([["same", "exact", 0.02], ["over", "outside", 0.020001]]);
  });

  it("keeps a hard minimum behind a narrower preferred range", () => {
    const result = rankProposalCandidates(readProposalRequirements("计租面积至少1000㎡，可接受1050–1200㎡"), [
      candidate("below", unit({ areaSqm: 999 })),
      candidate("equal", unit()),
    ], date);
    expect(result.map(item => [item.id, item.status])).toEqual([["equal", "relaxed"], ["below", "outside"]]);
  });

  it("uses one verified unit and blocks missing fees, undocumented conversions, dates and status", () => {
    const budget = { ...quote, value: 3, period: "day", tax: "excluded", managementFee: "excluded" } as const;
    const requirement = readProposalRequirements("计租面积900–1100㎡，报价预算不超过10万元/月（不含税、不含物业费）");
    const result = rankProposalCandidates(requirement, [
      candidate("two", unit({ areaSqm: 950, quote: { ...budget, value: 9, billingDaysPerMonth: 30 } }),
        unit({ areaSqm: 700, quote: { ...budget, billingDaysPerMonth: 30 } })),
      candidate("period", unit({ quote: budget })),
      candidate("fees", unit({ quote: { ...budget, billingDaysPerMonth: 30, tax: undefined } })),
      candidate("stale", unit({ validThrough: "2026-11-30", quote: { ...budget, billingDaysPerMonth: 30 } })),
      candidate("good", unit({ quote: { ...budget, billingDaysPerMonth: 30 } })),
      candidate("unavailable", unit({ availability: "unavailable", quote: { ...budget, billingDaysPerMonth: 30 } })),
    ], date);
    expect(result.map(item => [item.id, item.status])).toEqual([
      ["good", "exact"], ["fees", "unverified"], ["period", "unverified"], ["stale", "unverified"], ["unavailable", "unverified"], ["two", "outside"],
    ]);
    expect(result[0].unit?.budget).toBe(90_000);
    expect(result[0].reason).toContain("不含物业费");
  });

  it("requires a same-row quote for area-only and leaves quarterly alternatives unranked by numeric tier", () => {
    const quarter = { period: "2026-Q3", sourceLabel: "正式季度指标", vacantArea: 1_000, netEffectiveRent: 100 };
    const result = rankProposalCandidates(readProposalRequirements("面积约1000㎡"), [
      { ...candidate("ref", unit({ quote: null })), quarter },
      candidate("exact", unit()),
      { ...candidate("unknown", unit({ asOf: null })), explicit: true },
    ], date);
    expect(result.map(item => [item.id, item.status, item.tier])).toEqual([["exact", "exact", 0], ["ref", "reference", null], ["unknown", "unverified", null]]);
    expect(result[0].unit?.quoteLabel).toContain("报价租金 100元/㎡/月");
    expect(result[1].reason).toContain("2026-Q3");
    expect(result[2].explicit).toBe(true);
  });

  it("assesses the owner-listed combined option and never treats its components as standalone units", () => {
    const component = { kind: "component", groupKey: "组合-A" } as const;
    const combined = { kind: "combined_option", groupKey: "组合-A" } as const;
    const result = rankProposalCandidates(readProposalRequirements("计租面积约1000㎡，报价预算约100元/㎡/月"), [
      candidate("component-only", unit({ inventoryRelation: component })),
      candidate("unlisted-whole", unit({ inventoryRelation: component, areaSqm: 550 }),
        unit({ inventoryRelation: component, areaSqm: 450, sourceRow: "fixture/2" })),
      candidate("whole-and-components", unit({ inventoryRelation: component }),
        unit({ label: "连层", inventoryRelation: combined, sourceRow: "fixture/3", deliveryCondition: "带装修交付" })),
      candidate("bad-metadata", unit({ inventoryRelation: { kind: "unverified" } })),
      candidate("standalone", unit({ areaSqm: 950, sourceRow: "fixture/4" }), unit({ inventoryRelation: component })),
    ], date);
    expect(result.map(({ id, status, tier, unit: selected }) => [id, status, tier, selected?.sourceRow])).toEqual([
      ["whole-and-components", "exact", 0, "fixture/3"], ["standalone", "relaxed", 5, "fixture/4"],
      ["bad-metadata", "unverified", null, undefined], ["component-only", "unverified", null, undefined],
      ["unlisted-whole", "unverified", null, undefined],
    ]);
    expect(result[0].unit).toMatchObject({ inventoryRelation: combined, deliveryCondition: "带装修交付" });
    expect(result[0].reason).toContain("业主列明的组合出租方案，按整组核算");
    expect(result[0].reason).toContain("交付条件 带装修交付");
    expect(result[3].reason).toContain("须核实能否单独出租");
    expect(result.every(item => proposalCandidateReviewSchema.safeParse(item).success)).toBe(true);
  });

  it("uses the stated area and quote of a combined option without substituting a component quote", () => {
    const result = rankProposalCandidates(readProposalRequirements("计租面积约1000㎡，报价预算最多100元/㎡/月"), [
      candidate("mixed", unit({ inventoryRelation: { kind: "component", groupKey: "Group A" } }),
        unit({ inventoryRelation: { kind: "combined_option", groupKey: "Group A" }, quote: null })),
      candidate("whole-over-cap", unit({ inventoryRelation: { kind: "combined_option", groupKey: "Group B" },
        quote: { ...quote, value: 101 } })),
    ], date, "en");
    expect(result.map(({ status }) => status)).toEqual(["unverified", "outside"]);
    expect(result[0].unit).toBeUndefined();
    expect(result[1].reason).toContain("Owner-listed combined option, evaluated as a whole");
  });

  it("keeps rent quotes without fees and tax outside an all-in budget comparison", () => {
    const requirements = readProposalRequirements("月租预算不超过20万元/月，必须含税和物业费");
    const result = rankProposalCandidates(requirements, [
      candidate("rent-only", unit({ quote: { ...quote, tax: "excluded", managementFee: "excluded" } })),
      candidate("all-in", unit({ quote: { ...quote, basis: "all-in", tax: "included", managementFee: "included" } })),
    ], date);
    expect(result.map(item => [item.id, item.status])).toEqual([["all-in", "exact"], ["rent-only", "unverified"]]);
  });

  it("binds each shown unit reason to its pinned record and leaves quarterly figures out of the page", () => {
    const requirements = readProposalRequirements("面积约1000㎡");
    const candidates = rankProposalCandidates(requirements, [
      candidate("fixture", unit({ inventoryRelation: { kind: "combined_option", groupKey: "组A" }, deliveryCondition: "带装修交付" })),
      { ...candidate("ref", unit({ inventoryRelation: { kind: "component", groupKey: "组B" } })),
        quarter: { period: "2026-Q3", sourceLabel: "正式季度记录", netEffectiveRent: 591, vacantArea: 299 } },
    ], date);
    const proof: ProposalInventoryProof = {
      source: { id: "068153b5-c75d-4604-a2fc-3c8fecd4b8c9", kind: "record", label: "合成销控资料", version: "v1",
        locator: "fixture/1", dataAsOf: "2026-11-26" },
      snapshot: { id: "proposal-inventory", entityId: "fixture", dataVersion: "v1", dataAsOf: "2026-11-26", results: [],
        binding: { domain: "business", policyVersion: "pitch-inventory/1", permissionRevision: "demo", dataVersion: "v1",
          dataAsOf: "2026-11-26", disclosure: "internal" },
        inventory: { scope: { organizationId: "demo", region: "中国", city: "北京", businessLine: "office" },
          materialId: "demo", rowIndex: 1, version: "v1", dataAsOf: "2026-11-26", validThrough: date } },
    };
    const review = { requirements, candidates, proofs: [proof] };
    const page = composeProposalMatchingPage(review, "zh", "2026-Q3")!;
    expect(page.content).toMatchObject({ disclosure: "internal" });
    expect(page.content.blocks[0].sourceIds).toContain(proof.source.id);
    expect(page.content.blocks[0]).toMatchObject({ text: expect.stringContaining("业主列明的组合出租方案，按整组核算") });
    expect(page.content.blocks[0]).toMatchObject({ text: expect.stringContaining("交付条件 带装修交付") });
    expect(page.content.blocks[1]).toMatchObject({ text: expect.stringContaining("组合明细须核实能否单独出租") });
    expect(JSON.stringify(page.content.blocks[1])).not.toMatch(/591|299/);
    expect(proposalInventorySnapshots(review, [page])).toEqual([proof.snapshot]);
    expect(proposalInventorySnapshots(review, [])).toEqual([]);
    expect(() => composeProposalMatchingPage({ ...review, proofs: [] }, "zh", "2026-Q3")).toThrow("PITCH_PROPOSAL_RECIPE_BINDING_MISMATCH");
  });
});
