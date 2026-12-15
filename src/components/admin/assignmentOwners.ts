export type AssignmentPeriod = { year: number; quarter: number }

export function closedPeriod(selected: AssignmentPeriod, active?: AssignmentPeriod) {
  return Boolean(active && (selected.year < active.year
    || (selected.year === active.year && selected.quarter < active.quarter)))
}

// The authenticated assignment snapshot excludes departed, banned, deleted and
// viewer accounts. Only closed periods retain the original unfiltered IDs.
export function assignmentOwners(ids: string[], eligible: Pick<ReadonlySet<string>,'has'> | null) {
  return [...new Set(ids.filter(id => id && (!eligible || eligible.has(id))))]
}
