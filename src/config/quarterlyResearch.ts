import { isAdminRole } from '@/src/utils/adminAccess';

export function canReadQuarterlyResearch(role: string | null | undefined, impersonating = false) {
  return isAdminRole(role) && !impersonating;
}

export type ResearchEditionId = `${number}Q${1 | 2 | 3 | 4}` | `${number}FY`;

export const researchEditions = ['2026Q3', '2026Q2'] as const satisfies readonly ResearchEditionId[];
export const LATEST_RESEARCH_EDITION = researchEditions[0];
export type ResearchEdition = typeof researchEditions[number];
export function isResearchEdition(value: unknown): value is ResearchEdition {
  return researchEditions.some(edition => edition === value);
}

export function isResearchEditionId(value: string): value is ResearchEditionId {
  return /^(?!0000)\d{4}(?:Q[1-4]|FY)$/.test(value);
}

export function getPreviousResearchEdition(edition: string): ResearchEditionId | null {
  if (!isResearchEditionId(edition)) return null;
  const year = edition.slice(0, 4);
  const period = edition.slice(4);
  const previousYear = (Number(year) - 1).toString().padStart(4, '0');
  const previous = period === 'FY' ? `${previousYear}FY`
    : period === 'Q1' ? `${previousYear}Q4`
    : `${year}Q${Number(period[1]) - 1}`;

  return isResearchEditionId(previous) ? previous : null;
}
