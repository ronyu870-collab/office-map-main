import { describe, expect, it } from "vitest";
import { proposalRequestSchema, readProposalBrief } from "./proposal-brief";
import { readProposalRequirements } from "./proposal-requirements";

describe("proposal requirements", () => {
  it("keeps original text and normalizes a preferred area with an acceptable range", () => {
    const value = readProposalRequirements("计租面积约１，０００㎡，可接受900–1100㎡，报价预算15-18万/月（不含物业费、不含税）");
    expect(value.area).toMatchObject({ min: 900, target: 1000, max: 1100, basis: "leasable", hardMin: false, hardMax: false });
    expect(value.budget).toMatchObject({ min: 150_000, max: 180_000, period: "month", unit: "total", basis: "asking",
      tax: "excluded", managementFee: "excluded" });
    expect(value.original).toContainEqual({ kind: "area", text: "计租面积约１，０００㎡" });
    expect(value.ambiguities).toEqual([]);
  });

  it("handles explicit ceilings and bounds without relaxing hard conditions", () => {
    const value = readProposalRequirements("办公面积至少800平方米，净有效租金预算不高于120元/㎡/月");
    expect(value.area).toMatchObject({ min: 800, hardMin: true, basis: "office" });
    expect(value.budget).toMatchObject({ max: 120, hardMax: true, unit: "sqm", basis: "net-effective", period: "month" });
    expect(readProposalRequirements("area between 900 and 1,100 sq m, monthly asking rent budget under CNY 30000"))
      .toMatchObject({ area: { min: 900, max: 1_100 }, budget: { max: 30_000, exclusiveMax: true } });
  });

  it.each([
    ["预算15万元", "budget-period"], ["预算每月15万元", "budget-basis"],
    ["面积需求-100㎡", "area-conflict"], ["面积需求800", "area-conflict"],
    ["预算每月150000", "budget-conflict"], ["月租预算15万元/年", "budget-conflict"],
    ["报价预算100元/㎡/季", "budget-conflict"], ["面积需求1,00㎡", "area-conflict"],
    ["办公面积至少1000㎡，办公面积最多900㎡", "area-conflict"],
    ["全包预算100万元/月（不含税）", "budget-conflict"],
    ["月租预算20万元/月，出场条件另行核实，物业费另计", "budget-conflict"],
  ])("retains ambiguity for %s", (question, code) => {
    const value = readProposalRequirements(question);
    expect(value.ambiguities).toContain(code);
    expect(value.original.length).toBeGreaterThan(0);
  });

  it.each(["，必须含税和物业费", "（含税及物业费）"])("inherits specific expense conditions %s", suffix => {
    const value = readProposalRequirements(`月租预算不超过20万元/月${suffix}`);
    expect(value.ambiguities).toEqual([]);
    expect(value.budget).toMatchObject({ basis: "all-in", tax: "included", managementFee: "included", max: 200_000 });
    expect(value.original).toEqual([{ kind: "budget", text: `月租预算不超过20万元/月${suffix}` }]);
  });

  it("keeps vague priorities out of selection and separates the list from subsequent conditions", () => {
    const question = "比较合成一号、合成二号写字楼，面积至少900㎡，重点关注交通";
    const value = readProposalBrief(proposalRequestSchema.parse({ question }));
    expect(value.buildingQueries).toEqual(["合成一号", "合成二号写字楼"]);
    expect(value.selectionRequirements.area).toMatchObject({ min: 900, hardMin: true });
    expect(readProposalRequirements("重点核对预算与面积")).toMatchObject({ area: null, budget: null, ambiguities: [] });
  });
});
