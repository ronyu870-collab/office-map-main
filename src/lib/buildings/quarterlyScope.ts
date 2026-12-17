/**
 * Submarkets whose newly added non-Grade-A buildings default to exempt from
 * quarterly data reporting while staying visible on the map and directory.
 * Individual buildings in these submarkets can still opt in via
 * `quarterly_reporting_enabled = true`.
 */
export const DEFAULT_QUARTERLY_EXEMPT_SUBMARKETS: ReadonlySet<string> = new Set([
  '四季青',
  '玉渊潭',
]);

export function defaultQuarterlyReportingEnabled(submarket?: string | null): boolean {
  const normalized = submarket?.trim() ?? '';
  return !DEFAULT_QUARTERLY_EXEMPT_SUBMARKETS.has(normalized);
}
