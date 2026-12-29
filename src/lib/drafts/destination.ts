import { draftFormFor, DRAFT_FORMS, DRAFT_MODULES, type DraftForm } from './registry';
import type { DraftIdentity, DraftSummary } from './types';

const admin = (section: string, tab?: string) => '/admin?section=' + section + (tab ? '&tab=' + tab : '');
const records = admin('database','tables');
const projects = admin('buildings-materials','buildings');
const library = admin('buildings-materials','library');
const reports = admin('buildings-materials','quarterly-reports');
const shares = '/intelligence/pitch/shares';
const pitch = '/intelligence/pitch';
const users = admin('users');
const settings = admin('settings');
const controls = admin('ai-management');

// No draft data, actor, grant, question or share identifier is a URL parameter.
// Entries are deliberately exhaustive so a new form must choose a real destination.
const destinations: Record<DraftForm, string> = {
  adminQuarter: '/update?mode=all', quarterlyImport: admin('submissions','overview'), quarter: '/update', quarterPaste: '/update',
  backfill: '/update', adminBackfill: admin('submissions','backfill'), leaseNew: '/lease-submission', leaseEdit: '/lease-submission',
  leaseTransfer: '/lease-submission', leaseVoid: '/lease-submission/history', buildingNew: projects, buildingEdit: projects, buildingDetail: projects,
  coordinates: projects, submarket: '/map', gridNew: records, gridEdit: records, gridVoid: records, gridImport: records,
  stackingInit: '/map', stackingUnit: '/map', pitchEditor: pitch, pitchCanvas: pitch, pitchRename: pitch,
  pitchExample: pitch, pitchProjects: pitch, pitchFollowUp: shares, pitchRevoke: shares, pitchCalculator: pitch,
  aiQuestion: '/ai', aiImport: '/ai', aiFeedback: '/ai', knowledge: library, buildingMedia: projects,
  ossFolder: '/oss', ossRename: '/oss', ossUpload: '/oss', quarterlyPublish: reports, quarterlyRestore: admin('submissions','review'),
  quarterlyRollback: admin('submissions','review'),
  submissionPeriod: admin('submissions'), expiryReview: '/lease-submission/expiry', expiryAssign: '/lease-submission/expiry',
  buildingSort: admin('submissions','overview') + '&sort=1', baselineImport: admin('submissions','overview') + '&sort=1', projectAssignment: admin('submissions','assign'),
  displayOverride: admin('buildings-materials','display-overrides'), feedback: '/', feedbackReply: '/',
  issue: admin('operations','feedback'), issueReply: admin('operations','feedback'), communication: '/',
  devPlan: admin('pm','plans'), roadmap: admin('pm','roadmap'), notice: admin('operations','notice'),
  noticeEdit: admin('operations','notice'), buildingReview: admin('buildings-materials','data-enrichment'),
  changelog: records, adminMemo: records, markdownMemo: records, userCreate: users, userEdit: users, rolePermission: users,
  moduleFlags: settings, submarketOrder: admin('settings','submarket_order'),
  monitorExclusions: admin('settings','team_monitor_exclusions'), anomalyThresholds: admin('settings','anomaly_thresholds'),
  industry: admin('settings','industry_dictionary'),
  aiControl: controls, aiModel: controls, aiAlert: controls, aiSimulation: controls, aiEvaluation: controls,
  aiTrace: controls, aiEmergency: controls, aiRollback: controls, quarterLock: records, rowUnlock: records,
  auditRetention: admin('logs') + '&view=health', pitchShare: pitch,
};

export { draftFormFor } from './registry';
export function draftLabel(item: DraftSummary) {
  const form = draftFormFor(item);
  const name = form ? DRAFT_FORMS[form][2] : DRAFT_MODULES[item.module];
  return name + (item.version === 0 ? ' · 仅本机' : '');
}
export function draftDestination(item: DraftIdentity) {
  const form = draftFormFor(item);
  const [,id,second,kind,object] = item.draft_id.split(':');
  const validId = (part?: string) => !!part && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(part);
  const uuid = validId(id);
  if (form === 'adminQuarter' && /^(?:20\d{2}|2100)$/.test(id) && /^Q[1-4]$/.test(second)) {
    const params = new URLSearchParams({ mode: 'all', year: id, quarter: second.slice(1) });
    if (kind === 'target' && validId(object)) params.set('buildingId',object);
    return '/update?' + params;
  }
  if (form === 'projectAssignment' && /^(?:20\d{2}|2100)$/.test(second) && /^[1-4]$/.test(kind))
    return destinations[form] + '&returnYear=' + second + '&returnQuarter=' + kind;
  if (form === 'expiryAssign') {
    const params = new URLSearchParams({ source: id === 'history' ? 'history' : 'live' });
    if (validId(second) || second === 'unassigned') params.set('assignedTo',second);
    return destinations[form] + '?' + params;
  }
  if (uuid && (form === 'stackingInit' || form === 'stackingUnit')) return '/stacking-plan/' + id;
  if (form === 'buildingEdit' && second === 'promote') return admin('buildings-materials','pipeline');
  if (form === 'knowledge' && id === 'new' && validId(second)) return library + '&building_id=' + second;
  if (form === 'devPlan' && (id === 'new' || uuid)) {
    const requested = id === 'new' && second !== 'all' && /^[a-zA-Z0-9_-]{1,40}$/.test(second ?? '');
    return destinations.devPlan + '&plan=' + id + (requested ? '&project=' + second : '');
  }
  if (form === 'quarterlyPublish' && /^20\d{2}Q[1-4]$/.test(id)) return reports + '&quarter=' + id;
  if ((form === 'quarterlyRestore' || form === 'quarterlyRollback') && /^20\d{2}$/.test(id) && /^[1-4]$/.test(second))
    return destinations[form] + '&returnYear=' + id + '&returnQuarter=' + second;
  if (uuid && (form === 'pitchEditor' || form === 'pitchCanvas')) return pitch + '?draft=' + id;
  if (form === 'aiQuestion' && id === 'new' && second === 'home') return '/';
  if (form === 'aiQuestion' || form === 'aiImport' || form === 'aiFeedback') {
    if (uuid) return '/ai?conversation=' + id;
    if (id === 'new' || second === 'map') return '/ai?new=1';
  }
  if (uuid && form === 'userEdit') return users + '&userId=' + id;
  if (uuid && form === 'pitchFollowUp') return shares + '?requestId=' + id;
  return form ? destinations[form] : '/';
}
