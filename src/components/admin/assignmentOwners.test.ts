import { describe, expect, it } from 'vitest';
import { assignmentOwners, closedPeriod } from './assignmentOwners';

describe('assignment ownership in the active submission period', () => {
  it('uses the configured quarter across a year boundary', () => {
    const active = { year: 2026, quarter: 4 };
    expect(closedPeriod({ year: 2026, quarter: 3 }, active)).toBe(true);
    expect(closedPeriod({ year: 2026, quarter: 4 }, active)).toBe(false);
    expect(closedPeriod({ year: 2027, quarter: 1 }, active)).toBe(false);
    expect(closedPeriod(active)).toBe(false);
  });

  it('deduplicates and filters active owners while retaining historical owners', () => {
    const ids = ['left', 'active', 'active', '', 'disabled'];
    expect(assignmentOwners(ids, new Set(['active']))).toEqual(['active']);
    expect(assignmentOwners(ids, null)).toEqual(['left', 'active', 'disabled']);
  });
});
