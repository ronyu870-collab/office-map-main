const reviewRequired = new Set([
  "PITCH_CONFLICT",
  "PITCH_DENIED",
  "PITCH_EDITION_LAYOUT",
  "PITCH_PROPOSAL_ATTEMPT_LIMIT",
  "PITCH_PROPOSAL_BUILDING_UNAVAILABLE",
  "PITCH_PROPOSAL_PERIOD_REQUIRED",
  "PITCH_PROPOSAL_RECIPE_BINDING_MISMATCH",
  "PITCH_PROPOSAL_RECIPE_BINDING_MISSING",
  "PITCH_PROPOSAL_REVIEW_REQUIRED",
  "PITCH_PROPOSAL_SCOPE_REQUIRED",
  "PITCH_SOURCE_CHANGED",
]);

export const proposalReviewMessage = "原方案的核对信息缺失或项目、资料已变化。请返回提案规划，重新预览并确认。";
export const proposalAttemptLimit = 3;

export function proposalRequiresReview(code?: string | null): boolean {
  return !!code && reviewRequired.has(code);
}
