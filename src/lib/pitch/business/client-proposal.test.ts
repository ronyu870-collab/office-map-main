import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL, slideContentSchema } from "../contracts/content";
import { studioRegistry } from "../data/renderWorkflow";
import { pitchRpc, type PitchContext } from "../../pitch-shared/data/store";
import { normalizationPlan } from "../library/normalize";
import { generateClientProposal, readClientProposalPlan } from "./client-proposal";
import { prepareBusinessPages } from "./workflow";

vi.mock("../../pitch-shared/data/store", async original => ({ ...await original<typeof import("../../pitch-shared/data/store")>(), pitchRpc: vi.fn() }));
vi.mock("../data/renderWorkflow", () => ({ studioRegistry: vi.fn() }));
vi.mock("../library/normalize", () => ({ normalizationPlan: vi.fn() }));
vi.mock("./workflow", () => ({ prepareBusinessPages: vi.fn(), checkGenerationSize: vi.fn() }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ctx = { signal: new AbortController().signal } as PitchContext;
const scope = { organizationId: "test", region: "华北", city: "北京", businessLine: "办公" };
const pin = { id: id(1), version: 3, sha256: "a".repeat(64) };
const input = { action: "client_generate" as const, projectId: id(2), childId: id(3), expectedVersion: 7, materials: [pin] };
const content = slideContentSchema.parse({
  protocol: PROTOCOL, locale: "zh", title: "已发布顾问资料", disclosure: "client_approved", isTestData: false, dataAsOf: "2026-09-30",
  blocks: [{ kind: "paragraph", text: "已核验的信息。", sourceIds: [id(4)] }],
  sources: [{ id: id(4), kind: "record", label: "已审核记录", locator: "第 1 节", version: "3", dataAsOf: "2026-09-30" }],
});
const stored = { scope, projectVersion: 7, themeId: "colliers-default-v1", themeVersion: 2, content, caseProfile: null, media: [] };
const group = { content, layoutId: "two-columns" as const, variant: "standard" as const, blockIndices: [0], changes: [] };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(pitchRpc).mockResolvedValue({ projectId: input.childId });
  vi.mocked(studioRegistry).mockResolvedValue({ theme: { definition: {} } } as Awaited<ReturnType<typeof studioRegistry>>);
  vi.mocked(normalizationPlan).mockResolvedValue([group]);
  vi.mocked(prepareBusinessPages).mockResolvedValue({ slides: [], generated: [], changes: [], capturedAssets: [], slideGroups: [] });
});

describe("Chinese client proposal", () => {
  it("lists approved fixed versions and only counts excluded materials", async () => {
    vi.mocked(pitchRpc).mockResolvedValueOnce({ projectVersion: 7, materials: [
      { ...pin, title: content.title, reason: null },
      { ...pin, id: id(5), title: "internal title", reason: "not_approved" },
    ] });
    const plan = await readClientProposalPlan(ctx, { projectId: input.projectId });
    expect(plan).toEqual({ projectVersion: 7, materials: [{ ...pin, title: content.title }], excluded: { not_approved: 1 }, next: null });
    expect(JSON.stringify(plan)).not.toContain("internal title");
  });

  it("uses pinned sources and commits a linked copy with no snapshots or internal context", async () => {
    vi.mocked(pitchRpc).mockResolvedValueOnce(null).mockResolvedValueOnce(stored);
    await expect(generateClientProposal(ctx, input)).resolves.toEqual({ projectId: input.childId });
    expect(pitchRpc).toHaveBeenNthCalledWith(1, ctx, { action: "client_proposal_lookup", projectId: input.projectId,
      childId: input.childId, requestKey: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(pitchRpc).toHaveBeenNthCalledWith(2, ctx, { action: "client_proposal_asset", projectId: input.projectId,
      assetId: pin.id, version: pin.version, sha256: pin.sha256 });
    expect(normalizationPlan).toHaveBeenCalledWith(content, {});
    expect(pitchRpc).toHaveBeenNthCalledWith(3, ctx, expect.objectContaining({
      action: "business_generate_commit", clientProposal: "client-proposal/1", projectId: input.childId,
      parentProjectId: input.projectId, expectedParentVersion: 7, bindings: [pin], scope, language: "zh", snapshots: [], recipes: [],
    }));
    expect(vi.mocked(pitchRpc).mock.calls[2][1]).not.toHaveProperty("proposalContext");
  });

  it("replays a saved receipt before reading sources or validating the old parent version", async () => {
    await expect(generateClientProposal(ctx, input)).resolves.toEqual({ projectId: input.childId });
    expect(pitchRpc).toHaveBeenCalledTimes(1);
    expect(prepareBusinessPages).not.toHaveBeenCalled();
  });

  it("keeps a denied receipt fail-closed without generating a different project", async () => {
    vi.mocked(pitchRpc).mockRejectedValueOnce(new Error("PITCH_DENIED"));
    await expect(generateClientProposal(ctx, input)).rejects.toThrow("PITCH_DENIED");
    expect(pitchRpc).toHaveBeenCalledTimes(1);
  });

  it("renders the reviewed anonymous case instead of the private profile or original title", async () => {
    const privateName = "未披露客户名称";
    const localized = { zh: privateName };
    const source = { ...content, title: privateName, sources: [{ ...content.sources[0], label: privateName }] };
    const reviewed = { ...content, title: "已审核匿名案例", sources: source.sources };
    vi.mocked(pitchRpc).mockResolvedValueOnce(null).mockResolvedValueOnce({ ...stored, content: source,
      caseProfile: { kind: "case", project: localized, city: "北京", submarket: null, propertyType: "商办", serviceType: "租赁",
        clientIndustry: "制造", clientType: "租户", scale: { value: null, unit: "㎡" }, background: localized, challenge: localized,
        strategy: localized, process: localized, outcome: localized, occurredOn: content.dataAsOf, buildingId: null,
        teamAssetIds: [], photos: [], disclosureMode: "anonymous", internalClientName: privateName, displayApproved: true, display: reviewed },
    });
    await generateClientProposal(ctx, input);
    expect(normalizationPlan).toHaveBeenCalledWith(expect.objectContaining({ title: reviewed.title,
      sources: [expect.objectContaining({ label: "经确认的匿名案例资料" })],
    }), {});
    expect(JSON.stringify(vi.mocked(normalizationPlan).mock.calls)).not.toContain(privateName);
  });

  it.each([
    { ...stored, projectVersion: 8 },
    { ...stored, content: { ...content, disclosure: "internal" } },
    { ...stored, content: { ...content, isTestData: true } },
    { ...stored, content: { ...content, blocks: [{ kind: "map", mapId: "id", snapshotVersion: "v1", buildingIds: [], sourceIds: [id(4)] }] } },
  ])("rejects stale or ineligible evidence before any write", async evidence => {
    vi.mocked(pitchRpc).mockResolvedValueOnce(null).mockResolvedValueOnce(evidence);
    await expect(generateClientProposal(ctx, input)).rejects.toThrow(/PITCH_(DENIED|CONFLICT)/);
    expect(pitchRpc).toHaveBeenCalledTimes(2);
    expect(prepareBusinessPages).not.toHaveBeenCalled();
  });
});
