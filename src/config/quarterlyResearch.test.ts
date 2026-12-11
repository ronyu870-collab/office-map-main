import { describe, expect, it } from 'vitest';
import { getPreviousResearchEdition, isResearchEdition, isResearchEditionId, LATEST_RESEARCH_EDITION, researchEditions } from './quarterlyResearch';

describe('quarterly research editions', () => {
  it.each([
    ['2026Q4', '2026Q3'],
    ['2026Q3', '2026Q2'],
    ['2026Q2', '2026Q1'],
    ['2026Q1', '2025Q4'],
    ['2027Q1', '2026Q4'],
    ['2026FY', '2025FY'],
  ])('finds the previous edition of %s', (edition, previous) => {
    expect(getPreviousResearchEdition(edition)).toBe(previous);
  });

  it.each(['2026Q0', '2026Q5', '26Q1', '2026 Q1', '2026F', '../2026Q3', '0000Q1', '0001Q1'])(
    'returns no previous edition for %s',
    edition => expect(getPreviousResearchEdition(edition)).toBeNull(),
  );

  it('keeps calendar format validation separate from the publication allowlist', () => {
    expect(LATEST_RESEARCH_EDITION).toBe(researchEditions[0]);
    for (const edition of ['2026Q4', '2026FY']) {
      expect(isResearchEditionId(edition)).toBe(true);
      expect(isResearchEdition(edition)).toBe(false);
    }
  });
});
