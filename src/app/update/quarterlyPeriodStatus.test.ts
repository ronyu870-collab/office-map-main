import { describe, expect, it } from 'vitest';
import { assessSubmissionPeriodLag, formatShanghaiDateTime } from './quarterlyPeriodStatus';

describe('assessSubmissionPeriodLag', () => {
  it('stays quiet when configured period matches the current calendar quarter', () => {
    expect(assessSubmissionPeriodLag(2026, 4, new Date('2026-12-10T05:00:00Z'))).toEqual({
      isLagging: false,
      calendarYear: 2026,
      calendarQuarter: 4,
      configuredYear: 2026,
      configuredQuarter: 4,
    });
  });

  it('stays quiet during early-quarter wrap-up of the immediately preceding quarter', () => {
    expect(assessSubmissionPeriodLag(2026, 3, new Date('2026-10-09T06:00:00Z')).isLagging).toBe(false);
    expect(assessSubmissionPeriodLag(2026, 3, new Date('2026-11-14T10:00:00+08:00')).isLagging).toBe(false);
  });

  it('warns once the calendar enters the new-quarter collection window while still on the prior quarter', () => {
    expect(assessSubmissionPeriodLag(2026, 3, new Date('2026-11-15T09:00:00+08:00'))).toMatchObject({
      isLagging: true,
      calendarYear: 2026,
      calendarQuarter: 4,
    });
    expect(assessSubmissionPeriodLag(2026, 3, new Date('2026-12-10T13:06:00+08:00'))).toMatchObject({
      isLagging: true,
      calendarYear: 2026,
      calendarQuarter: 4,
    });
    expect(assessSubmissionPeriodLag(2026, 4, new Date('2027-03-01T09:00:00+08:00'))).toMatchObject({
      isLagging: true,
      calendarYear: 2027,
      calendarQuarter: 1,
    });
  });

  it('always warns when configured period is two or more quarters behind', () => {
    expect(assessSubmissionPeriodLag(2026, 2, new Date('2026-10-05T09:00:00+08:00')).isLagging).toBe(true);
  });
});

describe('formatShanghaiDateTime', () => {
  it('formats ISO timestamps in Asia/Shanghai timezone and falls back safely', () => {
    expect(formatShanghaiDateTime('2026-10-09T06:54:31.556Z')).toMatch(/10.*9.*14:54/);
    expect(formatShanghaiDateTime(undefined)).toBe('此前');
    expect(formatShanghaiDateTime('invalid')).toBe('此前');
  });
});
