import { expect, it } from 'vitest'
import { beijingDayStart, formatBeijingNoticeDate, formatBeijingTime } from './beijingTime'

it('uses the Beijing date and midnight at both calendar boundaries', () => {
  const jan = new Date('2026-12-31T16:00:00Z')
  expect(formatBeijingTime(jan)).toMatch(/2027.01.01.*00:00:00/)
  expect(formatBeijingNoticeDate('2026-12-31T15:59:59Z', jan)).toBe('2026年12月31日')
  expect(formatBeijingNoticeDate('2026-12-31T16:00:00Z', jan)).toBe('1月1日')
  expect(beijingDayStart(jan)).toBe('2026-12-31T16:00:00.000Z')
  expect(beijingDayStart(new Date('2027-01-24T00:00:00Z'), 'month')).toBe('2026-12-31T16:00:00.000Z')
  expect(formatBeijingTime(jan, { year: 'numeric', timeZone: 'UTC' })).toBe('2027年')
})
it.each(['', null, undefined, 'not-a-date', Number.NaN])('shows a dash for missing or invalid values %#', value => {
  expect(formatBeijingTime(value)).toBe('—')
})
