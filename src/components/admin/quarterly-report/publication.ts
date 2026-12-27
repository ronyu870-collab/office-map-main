import { supabase } from '@/src/services/supabaseClient';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import type { Period } from './model';

export interface Publication {
  metricsFingerprint: string;
  published: boolean; snapshotId: string | null; publishedAt: string | null;
  snapshots: { id: string; snapshot_kind: 'full_publish'|'single_patch'|'rollback'; published_at: string; building_count: number }[];
  history: { building_id: string; snapshot_id: string; name: string; changed_at: string; old_rent: number | null; new_rent: number | null;
    old_vacancy: number | null; new_vacancy: number | null }[];
  pending: { building_id: string; submission_id: string; name: string; submitted_at: string; operator_name: string; source: string }[];
}
export type PublishAction =
  | { action: 'publish'; expectedIds: string[]; expectedEventId: string | null; expectedMetricsFingerprint: string }
  | { action: 'rollback'; snapshotId: string; reason: string; expectedEventId: string; expectedMetricsFingerprint: string }
  | { action: 'patch_buildings'; snapshotId: string; buildingIds: string[]; expectedIds: string[]; expectedRevisions: string[] };

export async function publicationRequest(period: Period, body?: PublishAction, signal?: AbortSignal) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('请重新登录');
  const response = await fetch('/api/admin/quarterly-publish' + (body ? '' : '?year=' + period.year + '&quarter=' + period.quarter), {
    method: body ? 'POST' : 'GET', cache: 'no-store', signal,
    headers: withImpersonationHeaders({ Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' }),
    body: body ? JSON.stringify({ ...period, ...body }) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '发布状态未确认，请刷新后核对');
  if (body && result.action !== body.action) throw new Error('发布状态未确认，请刷新后核对');
  return result as Publication;
}
