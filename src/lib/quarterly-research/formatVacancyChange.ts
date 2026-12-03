/** Both editions print "%" in the data tables but define vacancy change in percentage points. */
export function formatVacancyChange(raw: string, unit: 'full' | 'number' = 'full'): string {
  const match = /^([+-]?\d+(?:\.\d+)?)\s*[%％]$/.exec(raw.trim());
  if (!match) return raw;
  return unit === 'number' ? match[1] : `${match[1]} 个百分点`;
}
