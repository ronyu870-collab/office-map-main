type Period = {year: number; quarter: number}
export function closedPeriod(selected:Period, open?:Period) {
  return !!open && selected.year*4+selected.quarter < open.year*4+open.quarter
}

// The authenticated assignment snapshot excludes departed, banned, deleted and
// viewer accounts. Only closed periods retain the original unfiltered IDs.
export function assignmentOwners(ids: string[], eligible: Pick<ReadonlySet<string>,'has'> | null) {
  return [...new Set(ids.filter(id => id && (!eligible || eligible.has(id))))]
}
