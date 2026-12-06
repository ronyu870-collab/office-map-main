export function checkDeliveryConsistency(answer: string, evidence: {
  sources: readonly string[];
  permissionDenied?: boolean;
  conflicting?: boolean;
}) {
  if (!answer.trim()) return [];
  const cited = [...answer.matchAll(/〔([^〔〕\n]+)〕/g)].map(match => match[1]);
  const sources = new Set(evidence.sources);
  const issues: string[] = [];
  if (cited.some(name => !sources.has(name))) issues.push('unknown_source');
  if (sources.size && !cited.some(name => sources.has(name))) issues.push('missing_source');
  if (evidence.permissionDenied && !/权限|未获权|无法(?:访问|查看|披露|提供)|授权|access|permission/i.test(answer)) {
    issues.push('missing_permission_boundary');
  }
  if (evidence.conflicting && (!/冲突|不一致|不同|分歧|口径有异|conflict|differ/i.test(answer)
    || !/待核|核对|核实|核验|确认|verif|confirm/i.test(answer))) issues.push('missing_conflict_boundary');
  return issues;
}
