export interface SubmissionPeriodLag {
  isLagging: boolean;
  calendarYear: number;
  calendarQuarter: number;
  configuredYear: number;
  configuredQuarter: number;
}

export function configuredSubmissionPeriod(rows: readonly { key: string; value: unknown }[]) {
  const year = String(rows.find(row => row.key === 'current_submission_year')?.value ?? '');
  const quarter = String(rows.find(row => row.key === 'current_submission_quarter')?.value ?? '');
  if (!/^[0-9]{4}$/.test(year) || Number(year) < 2000 || Number(year) > 2100 || !/^[1-4]$/.test(quarter)) return null;
  return { year: Number(year), quarter: Number(quarter) };
}

export function getShanghaiCalendarParts(now: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  quarter: number;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')?.value ?? now.getFullYear());
  const month = Number(parts.find((part) => part.type === 'month')?.value ?? now.getMonth() + 1);
  const day = Number(parts.find((part) => part.type === 'day')?.value ?? now.getDate());
  return { year, month, day, quarter: Math.ceil(month / 3) };
}

/**
 * Flags when the configured submission period appears to lag behind the active
 * quarterly collection window (the last ~45 days of a calendar quarter, or two+
 * quarters behind), while staying quiet during the early-quarter wrap-up period
 * of the immediately preceding quarter (e.g., Oct 1 – Nov 14 for Q3).
 */
export function assessSubmissionPeriodLag(
  configuredYear: number,
  configuredQuarter: number,
  now: Date = new Date(),
): SubmissionPeriodLag {
  const calendar = getShanghaiCalendarParts(now);
  const calendarIndex = calendar.year * 4 + calendar.quarter;
  const configuredIndex = configuredYear * 4 + configuredQuarter;
  const gap = calendarIndex - configuredIndex;
  const monthInQuarter = ((calendar.month - 1) % 3) + 1;
  const inNewQuarterCollectionWindow = monthInQuarter === 3 || (monthInQuarter === 2 && calendar.day >= 15);
  const isLagging = gap >= 2 || (gap === 1 && inNewQuarterCollectionWindow);
  return {
    isLagging,
    calendarYear: calendar.year,
    calendarQuarter: calendar.quarter,
    configuredYear,
    configuredQuarter,
  };
}

export function formatShanghaiDateTime(iso: string | undefined): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '此前';
  return new Date(iso).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
