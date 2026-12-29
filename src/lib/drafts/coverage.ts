import { DRAFT_FORMS, type DraftForm, type DraftModule } from './registry';

// This small inventory can ship with the health panel. CI compares it to the
// reviewed source map and the actual hooks. No source scan or telemetry at runtime.
const attached = new Set<string>([
  // admin
  'adminQuarter', 'quarterlyImport', 'adminBackfill', 'leaseVoid', 'gridNew', 'gridEdit', 'gridVoid', 'gridImport', 'knowledge', 'buildingMedia', 'buildingReview', 'ossFolder', 'ossRename', 'ossUpload', 'quarterlyPublish', 'quarterlyRestore', 'quarterlyRollback', 'submissionPeriod', 'buildingSort', 'baselineImport', 'displayOverride', 'issue', 'issueReply', 'devPlan', 'roadmap', 'changelog', 'adminMemo', 'markdownMemo', 'userCreate', 'userEdit', 'aiControl', 'aiModel', 'aiAlert', 'aiSimulation', 'aiEvaluation', 'aiTrace', 'aiEmergency', 'aiRollback', 'quarterLock', 'rowUnlock', 'auditRetention',
  // update
  'quarter', 'quarterPaste',
  // backfill
  'backfill',
  // lease-submission
  'leaseNew', 'leaseEdit', 'leaseTransfer',
  // buildings
  'buildingNew', 'buildingEdit', 'buildingDetail', 'coordinates',
  // research
  'submarket',
  // stacking-plan
  'stackingInit', 'stackingUnit',
  // pitch
  'pitchEditor', 'pitchCanvas', 'pitchRename', 'pitchExample', 'pitchProjects',
  // pitch-management
  'pitchFollowUp', 'pitchRevoke', 'pitchShare',
  // pitch-trial
  'pitchCalculator',
  // colliers-ai
  'aiQuestion', 'aiImport', 'aiFeedback',
  // lease-expiry
  'expiryReview', 'expiryAssign',
  // assignments
  'projectAssignment',
  // feedback
  'feedback', 'feedbackReply', 'communication',
  // notice
  'notice', 'noticeEdit',
  // settings
  'rolePermission', 'moduleFlags', 'submarketOrder', 'monitorExclusions', 'anomalyThresholds', 'industry',
]);
const retained = new Set<DraftForm>(['adminMemo', 'markdownMemo', 'changelog', 'expiryReview']);

export function isRetainedDraft(form?: DraftForm) {
  return !!form && retained.has(form);
}

export function draftCoverage() {
  const modules = new Map<DraftModule, { total: number; connected: number }>();
  for (const name of Object.keys(DRAFT_FORMS) as DraftForm[]) {
    if (retained.has(name)) continue;
    const [module] = DRAFT_FORMS[name];
    const counts = modules.get(module) ?? { total: 0, connected: 0 };
    counts.total++;
    if (attached.has(name)) counts.connected++;
    modules.set(module, counts);
  }
  return [...modules].map(([module, counts]) => ({ module, ...counts }));
}
