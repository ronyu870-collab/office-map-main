import { slideContentSchema, type SourceReference } from "../contracts/content";
import { stableId } from "../library/extract";
import type { ComposedProposalPage, ProposalSelectionEvidence } from "./proposal-director";
import { inventoryRestrictionNote, type ProposalCandidateReview } from "./proposal-matching";

export const proposalMatchingPageKind = "selection-matching";

const statusLabels = {
  exact: ["精确匹配", "Exact match"],
  relaxed: ["放宽备选", "Nearby alternative"],
  reference: ["季度参考", "Quarterly reference"],
  unverified: ["待核验", "Verification required"],
  outside: ["条件未满足", "Outside requirements"],
} satisfies Record<ProposalCandidateReview["status"], [string, string]>;

export function composeProposalMatchingPage(
  selection: ProposalSelectionEvidence | undefined, language: "zh" | "en", period: string | null,
): ComposedProposalPage | null {
  if (!selection?.candidates.length || !period) return null;
  const english = language === "en";
  const periodEnd = ["03-31", "06-30", "09-30", "12-31"][Number(period.at(-1)) - 1];
  if (!periodEnd) throw new Error("PITCH_PROPOSAL_RECIPE_BINDING_MISMATCH");
  const referenceDate = `${period.slice(0, 4)}-${periodEnd}`;
  const proofByRow = new Map(selection.proofs.map(proof => [proof.source.locator, proof]));
  const selectedDate = selection.candidates.flatMap(candidate => candidate.unit ? [candidate.unit.asOf] : []).sort().at(-1);
  const dataAsOf = selectedDate ?? referenceDate;
  const ruleId = stableId(JSON.stringify(["pitch-selection-rule/1", selection.requirements, referenceDate]));
  const rule: SourceReference = {
    id: ruleId, kind: "record", label: english ? "Reviewed requirements and selection rules" : "本次需求及选楼规则",
    recordId: ruleId, locator: "pitch-proposal/site-selection", version: "selection-rule/1", dataAsOf,
  };
  const sources = new Map<string, SourceReference>([[ruleId, rule]]);
  const blocks = selection.candidates.map(candidate => {
    const status = statusLabels[candidate.status][english ? 1 : 0];
    const tier = candidate.status === "relaxed" && candidate.tier ? ` ${candidate.tier}%` : "";
    const explicit = candidate.explicit ? (english ? " · User selected" : " · 指定") : "";
    const proof = candidate.unit ? proofByRow.get(candidate.unit.sourceRow) : undefined;
    if (candidate.unit && (!proof || proof.source.version !== candidate.unit.sourceVersion
      || proof.snapshot.entityId !== candidate.id)) throw new Error("PITCH_PROPOSAL_RECIPE_BINDING_MISMATCH");
    if (proof) sources.set(proof.source.id, proof.source);
    const reason = candidate.status === "reference"
      ? [english ? "Quarterly records are indicative. Confirm the available unit and its quote." : "季度记录仅供参考，需核验实际可租单元及报价。",
        inventoryRestrictionNote(candidate.inventoryRestriction, language)].filter(Boolean).join(" · ")
      : candidate.reason;
    return { kind: "paragraph" as const, text: `${candidate.name} · ${status}${tier}${explicit}\n${reason}`,
      sourceIds: proof ? [ruleId, proof.source.id] : [ruleId] };
  });
  return {
    pageKind: proposalMatchingPageKind, layoutId: "two-columns", businessIntent: "recommendation", essential: true, data: [], visuals: [],
    content: slideContentSchema.parse({
      protocol: "colliers-pitch/1", locale: language, title: english ? "Why these buildings made the shortlist" : "选楼理由",
      blocks, sources: [...sources.values()], dataAsOf, disclosure: "internal",
      isTestData: [...sources.values()].some(source => source.kind === "synthetic"),
    }),
  };
}

export function proposalInventorySnapshots(selection: ProposalSelectionEvidence | undefined, pages: readonly { content: { sources: readonly SourceReference[] } }[]) {
  const ids = new Set(pages.flatMap(page => page.content.sources.map(source => source.id)));
  return selection?.proofs.filter(proof => ids.has(proof.source.id)).map(proof => proof.snapshot) ?? [];
}
