import { inspectOutcomeCoverage } from './audit-outcome-coverage.mjs';
import { CORE_AUDIT_SOURCES,RELIABLE_ROUTES,unawaitedServerAuditCalls,reliableSourceGaps } from './audit-coverage-policy.mjs';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const ROOT = process.cwd();
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const READ_ONLY_RPCS = new Set([
  'read_quarterly_backfill_v1', 'lease_creation_receipt_v1',
  'unified_permission_context',
  'search_standard_company_registry_v1',
  'quarterly_research_available_quarters_v1',
  'quarterly_research_source_v1',
  'pitch_v2_share_management_list_v1',
  'search_lease_transactions_fuzzy_v1',
  'check_lease_fuzzy_duplicates_v1',
  'lease_expiry_context_list',
  'lease_expiry_review_list',
  'get_all_tables',
  'get_table_columns',
  'get_all_memo_tags',
  'admin_get_auth_audit_logs', 'admin_auth_timeline',
  'get_quarterly_submission_summary',
]);
const TRANSACTION_AUDIT_RPCS = new Set(['submit_quarterly_batch_v2', 'save_quarterly_backfill_drafts_v1', 'submit_quarterly_backfill_v1', 'submit_quarterly_backfill_v2', 'lease_expiry_review_save', 'admin_rename_building',
  'pitch_v2_share_revoke_v1', 'pitch_v2_tour_request_update_v1',
  'revise_lease_transaction_v1', 'void_lease_transaction_v1', 'restore_lease_transaction_v1',
  'publish_quarterly_metrics_v1', 'rollback_quarterly_publish_v1', 'patch_published_building_metric_v1']);

const SERVER_MUTATION_AUDIT_EXEMPTIONS = new Map([
  [
    'src/app/api/audit-events/route.ts',
    'This route is the audit ingestion sink itself; recursively auditing its own audit write would create an audit loop.',
  ],
]);
// A route is not covered merely because its source contains the word audit.
// These contracts complement the actual HTTP/PG tests; they do not prove control flow.

const errors = [];
// The share manager has two independent mutation branches. Check both RPCs
// and the matching in-transaction audit statements.
const pitchShareManagementAudit = {
  route: 'src/app/api/intelligence/pitch/v2/shares/route.ts',
  migration: 'supabase/migrations/20261215212000_phase6_pitch_share_management_and_notifications.sql',
  mutations: [
    ['pitch_v2_share_revoke_v1', 'PITCH_SHARE_REVOKE'],
    ['pitch_v2_tour_request_update_v1', 'PITCH_TOUR_REQUEST_UPDATE'],
  ],
};

function walk(directory) {
  const output = [];
  for (const entry of readdirSync(join(ROOT, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...walk(path));
    else if (SOURCE_EXTENSIONS.has(extname(entry.name))) output.push(path.replaceAll('\\', '/'));
  }
  return output;
}

function source(path) {
  return readFileSync(join(ROOT, path), 'utf8');
}

function rpcNames(text) {
  const names = [];
  const regex = /\.rpc\s*\(\s*['"`]([^'"`]+)['"`]/g;
  for (const match of text.matchAll(regex)) names.push(match[1]);
  return names;
}


function mutationSignals(text) {
  const hasPostgrestMutation = /\.from\s*\([^)]*\)[\s\S]{0,1800}?\.(?:insert|update|delete|upsert)\s*\(/.test(text);
  const hasAuthAdminMutation = /auth\.admin\.(?:createUser|updateUserById|deleteUser|inviteUserByEmail)\s*\(/.test(text);
  const hasUnknownRpc = rpcNames(text).some(name => !READ_ONLY_RPCS.has(name))
    || text.includes('.rpc(DRAFT_ACTIONS[');
  const hasOssMutation = /\bclient\.(?:put|copy|delete|deleteMulti|multipartUpload)\s*\(/.test(text);
  // A delegated account action or protected export writes through the shared
  // receipt writer even when no direct table mutation remains in the route.
  const hasReceiptMutation = /\bwithCriticalAudit\s*\(/.test(text);
  return { hasPostgrestMutation, hasAuthAdminMutation, hasUnknownRpc, hasOssMutation, hasReceiptMutation };
}

const pitchShareRpcs = rpcNames(source(pitchShareManagementAudit.route));
const pitchShareMigration = source(pitchShareManagementAudit.migration);
for (const [rpc, action] of pitchShareManagementAudit.mutations) {
  const sql = pitchShareMigration.split('function public.' + rpc + '(')[1]?.split('end $$;')[0];
  if (!pitchShareRpcs.includes(rpc) || !sql?.includes('insert into public.audit_logs') || !sql.includes("'" + action + "'")) {
    errors.push(`${pitchShareManagementAudit.route}: transactional audit source for ${rpc} is missing or changed`);
  }
}

const supabaseClient = source('src/services/supabaseClient.ts');
const auditQueue = source('src/utils/audit.ts');
if (!supabaseClient.includes('createAuditAwareFetch')) errors.push('shared Supabase client no longer wires createAuditAwareFetch');
if (!auditQueue.includes('subscribeSupabaseMutations')) errors.push('audit queue no longer subscribes to automatic Supabase mutation coverage');

const allSources = walk('src').filter(path => !path.includes('/__tests__/') && !/\.(test|spec)\.[jt]sx?$/.test(path));
for (const path of allSources) {
  if (path === 'src/services/supabaseClient.ts') continue;
  const text = source(path);
  const isClient = /^\s*['"]use client['"];?/m.test(text);
  if (isClient && /\bcreateClient\s*\(/.test(text)) {
    errors.push(`${path}: client code creates a Supabase client directly and would bypass the audit-aware singleton`);
  }
}

function auditRouteSource(path) {
  const route = source(path);
  return path === 'src/app/api/admin/dev-plans/[[...path]]/route.ts'
    ? route + '\n' + source('src/lib/admin/dev-plans/server.ts')
    : route;
}
const serverRoutes = allSources.filter(path => /^src\/app\/api\/.+\/route\.[jt]s$/.test(path));
let reviewedServerMutationRoutes = 0;
let reviewedOutcomes = 0;
let exemptServerMutationRoutes = 0;
for (const path of serverRoutes) {
  const { count, gaps, excluded } = inspectOutcomeCoverage(path, source(path));
  reviewedOutcomes += count;
  if (gaps.length) errors.push(`${path} ${gaps.join(', ')}: ${excluded ? 'isolated endpoint cannot join the ordinary audit' : 'untracked HTTP failure or denial'}`);
  const text = auditRouteSource(path);
  const violations = unawaitedServerAuditCalls(text);
  if (violations.length > 0) {
    errors.push(`${path}: server audit write is unawaited (${[...new Set(violations)].join(', ')}); critical/reliable writes must be awaited; ordinary events must use scheduleAuditBestEffort (Next after), never a detached promise.`);
  }

  const signals = mutationSignals(text);
  if (!Object.values(signals).some(Boolean)) continue;
  reviewedServerMutationRoutes += 1;

  const exemption = SERVER_MUTATION_AUDIT_EXEMPTIONS.get(path);
  if (exemption) {
    exemptServerMutationRoutes += 1;
    continue;
  }

  const hasTransactionAudit = rpcNames(text).some(name => TRANSACTION_AUDIT_RPCS.has(name));
  const required=RELIABLE_ROUTES.get(path);
  const hasAuditSignal = Boolean(required && reliableSourceGaps(path,text).length===0) || hasTransactionAudit;
  if (!hasAuditSignal) {
    errors.push(`${path}: server mutation route has no explicit audit signal. Add a reliable transaction/server source or guarded managed B-class delivery, or a narrowly reviewed exemption in scripts/check-audit-coverage.mjs.`);
  }
}

for(const [path,markers] of RELIABLE_ROUTES){
 if(!serverRoutes.includes(path))errors.push(`${path}: stale reliable audit contract`);
 else if(!markers.every(marker=>auditRouteSource(path).includes(marker)))errors.push(`${path}: critical audit source missing or changed; update the reliable contract and behavioral regression together`);
}

for (const [path, markers] of CORE_AUDIT_SOURCES) {
  const implementation = source(path);
  if (markers.some(marker => !implementation.includes(marker)) || unawaitedServerAuditCalls(implementation).length) {
    errors.push(`${path}: unified core audit source missing or changed; update the contract and behavioral regression together`);
  }
}

for (const [path, rationale] of SERVER_MUTATION_AUDIT_EXEMPTIONS) {
  if (!serverRoutes.includes(path)) {
    errors.push(`${path}: stale audit exemption; route no longer exists. Remove exemption: ${rationale}`);
    continue;
  }
  const signals = mutationSignals(source(path));
  if (!Object.values(signals).some(Boolean)) {
    errors.push(`${path}: stale audit exemption; route no longer contains a recognized mutation. Remove exemption: ${rationale}`);
  }
}

if (errors.length) {
  console.error('\nAudit coverage contract failed:');
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(`Audit coverage contract passed: shared browser fallback is wired; ${reviewedOutcomes} authenticated outcome handler(s); ${reviewedServerMutationRoutes} server mutation route(s) reviewed across the full API baseline; ${exemptServerMutationRoutes} explicit exemption(s); critical routes match explicit reliable-source contracts; managed ordinary delivery is runtime guarded; known transaction sources are supported.`);
