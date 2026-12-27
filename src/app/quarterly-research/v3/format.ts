export function amount(value: number | null | undefined, unit = '') {
  return typeof value === 'number' && Number.isFinite(value) ? value + unit : '—';
}

export function percent(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) + '%' : '—';
}

export function difference(current: number | null, previous: number | null) {
  if (current === null || previous === null) return null;
  return Number((current - previous).toFixed(2));
}

export function quarterLabel(period: string) {
  return period.replace(/^(\d{4})Q([1-4])$/, (_, year: string, quarter: string) =>
    year + ' 年第' + '一二三四'[Number(quarter) - 1] + '季度');
}

export function domain(values: number[], includeZero = false) {
  const low = Math.min(...values, ...(includeZero ? [0] : []));
  const high = Math.max(...values, ...(includeZero ? [0] : []));
  if (!Number.isFinite(low) || !Number.isFinite(high) || (low === 0 && high === 0)) return [0, 1];
  const span = high - low || Math.max(Math.abs(high) * .1, 1);
  const power = 10 ** Math.floor(Math.log10(span / 4));
  const step = Math.ceil(span / 4 / power) * power;
  const min = Math.floor((low - (includeZero ? 0 : .08 * span)) / step) * step;
  const max = Math.ceil((high + (includeZero ? 0 : .08 * span)) / step) * step;
  return [min, max];
}

export function axisNumber(value: number) {
  return Number(value.toFixed(2));
}
