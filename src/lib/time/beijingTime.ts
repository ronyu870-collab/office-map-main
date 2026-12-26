export const BEIJING_TIME_ZONE = 'Asia/Shanghai'

const fullTime: Intl.DateTimeFormatOptions = {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: BEIJING_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
})

export function formatBeijingTime(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = fullTime,
) {
  if (value == null || value === '') return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  return new Intl.DateTimeFormat('zh-CN', { ...options, timeZone: BEIJING_TIME_ZONE }).format(date)
}

export function formatBeijingNoticeDate(value: string, now = new Date()) {
  const year = { year: 'numeric' } as const
  const includeYear = formatBeijingTime(value, year) !== formatBeijingTime(now, year)
  return formatBeijingTime(value, { ...(includeYear ? year : {}), month: 'long', day: 'numeric' })
}

/** Administrative reporting windows use Beijing civil time regardless of the device's zone. */
export function beijingDayStart(now: Date, period: 'today' | 'month' = 'today') {
  const parts = calendar.formatToParts(now)
  const part = (key: 'year' | 'month' | 'day') => parts.find(item => item.type === key)?.value
  const day = period === 'month' ? '01' : part('day')
  return new Date(`${part('year')}-${part('month')}-${day}T00:00:00+08:00`).toISOString()
}
