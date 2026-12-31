import type { SystemConfig } from '@/src/lib/system-config/schema';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import { supabase } from '@/src/services/supabaseClient';
import { fetchAllSubmissionPages, pageCount } from '../submissionReliability';
import {
  buildReport,
  createUserNameResolver,
  futureRows,
  previousPeriod,
  yoyPeriod,
  type Building,
  type BuildingAssignmentInput,
  type MetricRow,
  type ReportInput,
  type Period,
  type SupplyAssignment,
  type SupplyProject,
  type SupplySubmission,
  type User,
} from './model';

function readUsers() {
  return fetchAllSubmissionPages<User>((from, to) => supabase.from('user_roles')
    .select('user_id,chinese_name,full_name,is_offboarded', pageCount(from)).order('user_id').range(from, to));
}

// One manager instance owns the request. Never retain resolved data or failures.
export function createDirectoryReader() {
  let pending: Promise<User[]> | undefined;
  return () => pending ??= readUsers().finally(() => { pending = undefined; });
}

export async function loadReport(period: Period, config?: SystemConfig, loadUsers = readUsers, captureInput?: (input: ReportInput) => void, history: 'all' | 'formal' = 'all') {
  const previousFields = 'id,building_id,record_year,record_quarter,created_at,updated_at,total_area,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,vacant_area,vacancy_rate';
  const yoyFields = 'id,building_id,record_year,record_quarter,created_at,updated_at,total_area,net_effective_rent,vacant_area,vacancy_rate';
  function readHistory(target: Period, detail: boolean) {
    return fetchAllSubmissionPages<MetricRow>((from, to) => {
      const metrics = supabase.from('building_metrics');
      const query = detail ? metrics.select(previousFields, pageCount(from)) : metrics.select(yoyFields, pageCount(from));
      query.eq('record_year', target.year).eq('record_quarter', target.quarter);
      if (history === 'formal') query.not('is_draft', 'is', true);
      return query.order('id').range(from, to);
    });
  }
  const previous = previousPeriod(period);
  const yoy = yoyPeriod(period);
  const capturedAt = new Date().toISOString();
  // Fix the upper submission timestamp before pagination. A later insert cannot shift these pages.
  const [submissions, previousMetrics, yoyMetrics, buildings, assignments, users] = await Promise.all([
    fetchAllSubmissionPages<MetricRow>((from, to) => supabase.from('quarterly_submissions').select('*', pageCount(from))
      .eq('record_year', period.year).eq('record_quarter', period.quarter).lte('created_at', capturedAt)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
    readHistory(previous, true),
    readHistory(yoy, false),
    fetchAllSubmissionPages<Building>((from, to) => supabase.from('buildings')
      .select('id,name,grade,submarket,district,completion_year,leasable_area,owner,property_management,sort_order,is_active,project_type,tracking_scope,quarterly_reporting_enabled', pageCount(from))
      .order('id').range(from, to)),
    fetchAllSubmissionPages<BuildingAssignmentInput>((from, to) => supabase.from('building_assignments')
      .select('building_id,user_id', pageCount(from)).order('id').range(from, to)),
    loadUsers(),
  ]);
  // No user/assignment filter, current-activity filter, draft fallback or cross-quarter carry-forward.
  const input = { period, submissions, previousMetrics, yoyMetrics, buildings, assignments, users, capturedAt };
  captureInput?.(input);
  return buildReport(input, config);
}

export async function loadFutureSupply(period: Period, config: SystemConfig = DEFAULT_SYSTEM_CONFIG, loadUsers = readUsers) {
  const capturedAt = new Date().toISOString();
  const [projects, submissions, assignments, users] = await Promise.all([
    fetchAllSubmissionPages<SupplyProject>((from,to) => supabase.from('future_supplies')
      .select('id,buildingId:building_id,name,grade,submarket,district,launch_year,launch_quarter,total_area,owner,property_management,is_entered_market,notes,quarterly_reporting_enabled', pageCount(from)).order('id').range(from,to)),
    fetchAllSubmissionPages<SupplySubmission>((from,to) => supabase.from('future_supply_submissions').select('*', pageCount(from))
      .eq('record_year', period.year).eq('record_quarter', period.quarter).lte('created_at', capturedAt)
      .order('created_at').order('id').range(from,to)),
    fetchAllSubmissionPages<SupplyAssignment>((from,to) => supabase.from('future_supply_assignments')
      .select('future_supply_id,user_id,user_name', pageCount(from)).eq('record_year', period.year).eq('record_quarter', period.quarter)
      .order('created_at').order('id').range(from,to)),
    loadUsers(),
  ]);
  const userResolver = createUserNameResolver(users);
  const normalizedSubmissions = submissions.map(s => ({
    ...s,
    owner_user_name: userResolver.resolve(s.owner_user_id, s.owner_user_name) || s.owner_user_name,
    actual_operator_name: userResolver.resolve(s.actual_operator_id, s.actual_operator_name) || s.actual_operator_name,
    user_name: userResolver.resolve(s.user_id, s.user_name) || s.user_name,
  }));
  return { period, capturedAt, submissions: normalizedSubmissions, rows: futureRows(period, projects, normalizedSubmissions, assignments, users, config.submarket_order) };
}
