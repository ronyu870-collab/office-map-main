import { z } from "zod";
import { readQuerySnapshots } from "@/src/lib/intelligence/query/snapshotReader";
import { loadDataAuthority } from "@/src/lib/intelligence/query/serverAuthority";
import type { NumericFact, Quarter } from "@/src/lib/intelligence/query/contracts";
import { shanghaiToday } from "@/src/lib/sales-materials/model";
import { pitchRpc, type PitchContext } from "../../pitch-shared/data/store";
import type { PitchScope, SourceReference } from "../contracts/content";
import { stableId } from "../library/extract";
import { proposalInventoryRelationSchema, type ProposalMatchingCandidate, type ProposalMatchingUnit } from "./proposal-matching";
import type { ProposalBuildingCandidate } from "./proposal-scope";

const inventoryRowSchema = z.strictObject({
  buildingId: z.uuid(), materialId: z.uuid(), rowIndex: z.number().int().positive(),
  version: z.string().regex(/^[a-f0-9]{64}$/), dataAsOf: z.iso.date(), validThrough: z.iso.date(),
  sourceLabel: z.string().min(1).max(300), areaSqm: z.number().positive().nullable(),
  areaBasis: z.string().nullable(), rentBasis: z.enum(["month", "day", "unspecified"]).nullable(),
  rentUnit: z.enum(["sqm", "workstation", "unspecified"]).nullable(), askingRent: z.number().nonnegative().nullable(),
  managementFee: z.number().nonnegative().nullable(), availabilityStatus: z.string().nullable(),
  floorUnit: z.string().min(1), priceNote: z.string().nullable(),
  inventoryRelation: proposalInventoryRelationSchema.nullable(), deliveryCondition: z.string().min(1).max(100).nullable(),
});
const inventorySchema = z.strictObject({ permissionRevision: z.string().min(1).nullable(), observedOn: z.iso.date(),
  rows: z.array(inventoryRowSchema) });
type InventoryRow = z.infer<typeof inventoryRowSchema>;

export type ProposalInventoryProof = {
  source: SourceReference;
  snapshot: {
    id: "proposal-inventory";
    entityId: string;
    binding: { domain: "business"; policyVersion: "pitch-inventory/1"; permissionRevision: string;
      dataVersion: string; dataAsOf: string; disclosure: "internal" };
    dataVersion: string;
    dataAsOf: string;
    results: [];
    inventory: { scope: PitchScope; materialId: string; rowIndex: number; version: string; dataAsOf: string; validThrough: string };
  };
};

export type ProposalMatchingRead = {
  candidates: ProposalMatchingCandidate[];
  observedOn: string;
  proofs: ProposalInventoryProof[];
};

export type ProposalMatchingReadInput = {
  buildings: readonly ProposalBuildingCandidate[];
  scope: PitchScope;
  period: string;
  submarkets: string[];
  language: "zh" | "en";
  projectId?: string;
};

function areaBasis(value: string | null): ProposalMatchingUnit["areaBasis"] {
  const basis = value?.normalize("NFKC").trim().toLowerCase();
  if (/^(?:建筑面积|建筑|建面|gross|gross area)$/.test(basis ?? "")) return "gross";
  if (/^(?:套内面积|使用面积|套内使用面积|usable|usable area)$/.test(basis ?? "")) return "usable";
  if (/^(?:办公面积|office|office area)$/.test(basis ?? "")) return "office";
  if (/^(?:计租面积|leasable|leasable area)$/.test(basis ?? "")) return "leasable";
  return null;
}

function quote(row: InventoryRow, basis: ProposalMatchingUnit["areaBasis"]): ProposalMatchingUnit["quote"] {
  if (!basis || row.rentUnit !== "sqm" || (row.rentBasis !== "month" && row.rentBasis !== "day") || row.askingRent === null) return null;
  const note = row.priceNote?.normalize("NFKC").trim().toLowerCase() ?? "";
  const tax = /(?:未含|不含|另计)税|tax excluded|excludes tax/.test(note) ? "excluded"
    : /含税|tax included|includes tax/.test(note) ? "included" : undefined;
  const managementFee = /(?:未含|不含)物业费|物业费另计|management fee excluded|excludes management fee/.test(note) ? "excluded"
    : /含物业费|management fee included|includes management fee/.test(note) ? "included" : undefined;
  const chargeBasis = basis === "leasable" || (basis === "gross" && /按建筑面积计(?:租|费)|charged by gross area/.test(note))
    || (basis === "usable" && /按(?:套内)?使用面积计(?:租|费)|charged by usable area/.test(note))
    || (basis === "office" && /按办公面积计(?:租|费)|charged by office area/.test(note));
  const days = /(?:按|以)\s*(28|29|30|31)\s*天\s*(?:\/\s*月|每月|计(?:费|租|价|算))|(?:28|29|30|31)\s+days per month/i.exec(note);
  const priceBasis = managementFee === "included" && tax === "included" && /全包|综合(?:费用|成本)|all.in/.test(note) ? "all-in" : "asking";
  return { value: row.askingRent, unit: "sqm", period: row.rentBasis, basis: priceBasis, areaBasis: chargeBasis ? basis : undefined, tax, managementFee,
    ...(days ? { billingDaysPerMonth: Number(days[1] ?? /^\d+/.exec(days[0])?.[0]) } : {}) };
}

function inventoryUnit(row: InventoryRow, locator: string): ProposalMatchingUnit {
  const basis = areaBasis(row.areaBasis);
  const state = row.availabilityStatus?.normalize("NFKC").trim().toLowerCase() ?? "";
  const availability = /^(?:空置|可租|可出租|现可租|待租|available|vacant)$/.test(state) ? "available"
    : /^(?:已租|已出租|已签约|不可租|暂不可租|leased|occupied|unavailable)$/.test(state) ? "unavailable" : "unknown";
  return { label: row.floorUnit, areaSqm: row.areaSqm, areaBasis: basis, quote: quote(row, basis), availability,
    asOf: row.dataAsOf, validThrough: row.validThrough, sourceLabel: row.sourceLabel, sourceVersion: row.version, sourceRow: locator,
    ...(row.inventoryRelation && { inventoryRelation: row.inventoryRelation }),
    ...(row.deliveryCondition && { deliveryCondition: row.deliveryCondition }) };
}

function inventoryProof(row: InventoryRow, scope: PitchScope, permissionRevision: string): ProposalInventoryProof {
  const locator = `building_sales_materials/${row.materialId}/${row.rowIndex}`;
  const binding = { domain: "business", policyVersion: "pitch-inventory/1", permissionRevision, dataVersion: row.version,
    dataAsOf: row.dataAsOf, disclosure: "internal" } as const;
  return {
    source: { id: stableId(`${locator}:${row.version}`), kind: "record", label: row.sourceLabel, recordId: row.materialId,
      locator, version: row.version, dataAsOf: row.dataAsOf },
    snapshot: { id: "proposal-inventory", entityId: row.buildingId, binding, results: [],
      dataVersion: row.version, dataAsOf: row.dataAsOf,
      inventory: { scope, materialId: row.materialId, rowIndex: row.rowIndex, version: row.version,
        dataAsOf: row.dataAsOf, validThrough: row.validThrough } },
  };
}

const numeric = (fact?: NumericFact) => fact?.state === "valid" ? fact.value.toNumber() : null;

export async function readProposalMatchingInputs(ctx: PitchContext,
  { buildings, scope, period, submarkets, language, projectId }: ProposalMatchingReadInput): Promise<ProposalMatchingRead> {
  if (!buildings.length) return { candidates: [], observedOn: shanghaiToday(), proofs: [] };
  const authority = await loadDataAuthority(ctx.client, ctx.identity, ctx.signal, "pitch");
  if (!authority.grants.includes("query:quarter") || !authority.grants.includes("export:internal")) throw new Error("QUERY_DENIED");
  const fields = (["vacantArea", "netEffectiveRent"] as const).filter(field => authority.fields.includes(field));
  const quarter: Quarter = { year: Number(period.slice(0, 4)), quarter: Number(period.at(-1)) };
  const buildingIds = buildings.map(row => row.id).sort();
  const groups = Array.from({ length: Math.ceil(buildingIds.length / 500) }, (_, i) => buildingIds.slice(i * 500, (i + 1) * 500));
  const [inventories, references] = await Promise.all([
    Promise.all(groups.map(async ids => ({ ids, result: inventorySchema.parse(await pitchRpc(ctx,
      { action: "proposal_inventory_read", buildingIds: ids, scope, ...(projectId ? { projectId } : {}) })) }))),
    fields.length ? Promise.all(groups.map(async ids => (await readQuerySnapshots(ctx.client,
      ctx.identity, authority, { operation: "list", scope: { inventory: "tracked", buildingIds: ids,
        ...(submarkets.length ? { submarkets } : {}) }, fields, period: quarter }, ctx.signal))[0])) : [],
  ]);
  const { permissionRevision, observedOn } = inventories[0].result;
  const fresh = await loadDataAuthority(ctx.client, ctx.identity, ctx.signal, "pitch");
  if (fresh.permissionRevision !== authority.permissionRevision || fresh.policyVersion !== authority.policyVersion) throw new Error("QUERY_DENIED");
  const proofs: ProposalInventoryProof[] = [];
  const byBuilding = new Map<string, ProposalMatchingUnit[]>();
  const referenceById = new Map(references.flatMap(reference => reference.rows.map(row => [row.id, row.facts] as const)));
  for (const { ids, result } of inventories) {
    const allowed = new Set(ids);
    if (permissionRevision !== result.permissionRevision || observedOn !== result.observedOn
      || result.rows.some(row => !allowed.has(row.buildingId)) || (!permissionRevision && result.rows.length)) throw new Error("QUERY_DENIED");
    if (!permissionRevision) continue;
    for (const row of result.rows) {
      const proof = inventoryProof(row, scope, permissionRevision);
      proofs.push(proof);
      const units = byBuilding.get(row.buildingId) ?? [];
      units.push(inventoryUnit(row, proof.source.locator));
      byBuilding.set(row.buildingId, units);
    }
  }
  const candidates = buildings.map(({ id, name }) => {
    const facts = referenceById.get(id);
    const vacantArea = numeric(facts?.vacantArea);
    const netEffectiveRent = numeric(facts?.netEffectiveRent);
    return { id, name, units: byBuilding.get(id), ...(vacantArea !== null || netEffectiveRent !== null ? {
      quarter: { period, sourceLabel: language === "en" ? "Formal quarterly records" : "正式季度记录", vacantArea, netEffectiveRent },
    } : {}) };
  });
  return { candidates, observedOn, proofs };
}
