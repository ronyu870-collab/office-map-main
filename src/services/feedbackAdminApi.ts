import { feedbackRowId, submitFeedbackTransition, type Submission } from './feedbackSubmission';
import { supabase } from '@/src/services/supabaseClient';

export type AdminFeedbackStatus = 'open' | 'in_progress' | 'resolved' | 'wontfix' | 'duplicate';
export type AdminFeedbackPriority = 'high' | 'medium' | 'low';
export type AdminFeedbackCategory = 'bug' | 'feature' | 'data' | 'other';
export type AdminFeedbackCommentKind = 'comment' | 'status_change' | 'system';

export interface AdminFeedbackIssue {
  id: string;
  title: string;
  description: string;
  status: AdminFeedbackStatus;
  priority: AdminFeedbackPriority;
  category: AdminFeedbackCategory;
  module: string;
  images: string[];
  created_at: string;
  created_by: string;
  resolved_at: string | null;
  resolved_by: string | null;
  reopened_at: string | null;
  source: 'admin' | 'user_feedback';
  context: Record<string, unknown>;
  last_activity_at: string | null;
  last_admin_activity_at: string | null;
  last_user_activity_at: string | null;
  last_read_at: string | null;
  has_unread_user_activity: boolean;
}

export interface AdminFeedbackComment {
  id: string;
  issue_id: string;
  content: string;
  images: string[];
  created_by: string;
  is_admin: boolean;
  created_at: string;
  kind: AdminFeedbackCommentKind;
  metadata: Record<string, unknown>;
}

const ISSUE_SELECT = [
  'id', 'title', 'description', 'status', 'priority', 'category', 'module', 'images',
  'created_at', 'created_by', 'resolved_at', 'resolved_by', 'reopened_at', 'source', 'context',
  'last_activity_at', 'last_admin_activity_at', 'last_user_activity_at',
].join(',');

function isLater(value: string | null, baseline: string | null): boolean {
  if (!value) return false;
  if (!baseline) return true;
  return new Date(value).getTime() > new Date(baseline).getTime();
}

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.id) throw new Error('当前登录状态无效');
  return data.user.id;
}

// A direct issue link must also work beyond the first PostgREST response page.
async function readPages<T>(
  label: string,
  fetch: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null; count?: number | null }>,
) {
  const rows: T[] = [];
  const pageSize = 500;
  for (;;) {
    const { data, error, count } = await fetch(rows.length, rows.length + pageSize - 1);
    if (error) throw new Error(`${label}：${error.message}`);
    rows.push(...(data ?? []));
    if (!data?.length || (count != null ? rows.length >= count : data.length < pageSize)) return rows;
  }
}

export async function getAdminFeedbackIssues(): Promise<AdminFeedbackIssue[]> {
  const userId = await currentUserId();
  const [issues, reads] = await Promise.all([
    readPages('获取需求反馈失败', (from, to) => supabase
      .from('admin_issues')
      .select(ISSUE_SELECT, { count: 'exact' })
      .order('last_activity_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to)),
    readPages('获取已读状态失败', (from, to) => supabase
      .from('admin_issue_reads')
      .select('issue_id,last_read_at', { count: 'exact' })
      .eq('user_id', userId)
      .order('issue_id')
      .range(from, to)),
  ]);

  const readMap = new Map(reads.map((row) => [row.issue_id as string, row.last_read_at as string]));
  const rows = issues as unknown as Omit<AdminFeedbackIssue, 'last_read_at' | 'has_unread_user_activity'>[];
  return Array.from(new Map(rows.map(issue => [issue.id, issue])).values(), issue => {
    const lastReadAt = readMap.get(issue.id) ?? null;
    return {
      ...issue,
      last_read_at: lastReadAt,
      has_unread_user_activity: issue.source === 'user_feedback' && isLater(issue.last_user_activity_at, lastReadAt),
    };
  });
}

export async function adminReplyToFeedback(params: {
  draft?: Submission;
  issueId: string;
  content: string;
  images?: string[];
  nextStatus?: AdminFeedbackStatus | null;
}): Promise<void> {
  if (params.draft) return submitFeedbackTransition(params.draft, params.issueId, params.content,
    params.images ?? [], params.nextStatus ?? null, false);
  const { data, error } = await supabase.rpc('feedback_admin_reply', {
    p_issue_id: params.issueId,
    p_content: params.content.trim(),
    p_images: params.images ?? [],
    p_next_status: params.nextStatus ?? null,
  });
  if (error) throw new Error(`回复反馈失败：${error.message}`);
  const receipt = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data;
  if (receipt?.id !== params.issueId) throw new Error('未能确认回复结果。已保留草稿，请刷新核对沟通记录后再发送。');
}

function checkMutation(result: { data: { id: string } | null; error: { message: string } | null }, issueId: string, label: string) {
  if (result.error) throw new Error(`${label}失败：${result.error.message}`);
  if (result.data?.id !== issueId) throw new Error('工单已变更、已删除或无权操作，请刷新后重试。');
}

export async function updateAdminFeedbackStatus(issueId: string, status: AdminFeedbackStatus, expected: AdminFeedbackStatus) {
  const result = await supabase.from('admin_issues').update({ status })
    .eq('id', issueId).eq('status', expected).select('id').maybeSingle();
  checkMutation(result, issueId, '更新状态');
}

export async function updateAdminFeedbackPriority(issueId: string, priority: AdminFeedbackPriority, expected: AdminFeedbackPriority) {
  const result = await supabase.from('admin_issues').update({ priority })
    .eq('id', issueId).eq('priority', expected).select('id').maybeSingle();
  checkMutation(result, issueId, '更新优先级');
}

export async function createAdminFeedback(input: {
  draft?: Submission;
  images?: string[];
  title: string;
  description: string;
  priority: AdminFeedbackPriority;
  category: AdminFeedbackCategory;
  module: string;
  createdBy: string;
}): Promise<void> {
  const id = await feedbackRowId(input.draft);
  const { error } = await supabase.from('admin_issues').insert({
    ...(id && { id }),
    title: input.title.trim(),
    description: input.description.trim(),
    priority: input.priority,
    category: input.category,
    module: input.module,
    images: input.images ?? [],
    created_by: input.createdBy,
    source: 'admin',
    status: 'open',
  });
  if (id && error?.code === '23505') {
    const prior = await supabase.from('admin_issues').select('id,title,description,images,created_by')
      .eq('id', id).eq('source', 'admin').single();
    const row = prior.data;
    if (row?.id === id && row.title === input.title.trim() && row.description === input.description.trim()
      && row.created_by === input.createdBy && JSON.stringify(row.images) === JSON.stringify(input.images ?? [])) return;
  }
  if (error) throw new Error(`创建问题失败：${error.message}`);
}

export async function deleteAdminFeedback(issueId: string, expected: Pick<AdminFeedbackIssue, 'status' | 'priority' | 'last_activity_at'>) {
  const query = supabase.from('admin_issues').delete().eq('id', issueId)
    .eq('status', expected.status).eq('priority', expected.priority);
  if (expected.last_activity_at === null) query.is('last_activity_at', null);
  else query.eq('last_activity_at', expected.last_activity_at);
  checkMutation(await query.select('id').maybeSingle(), issueId, '删除问题');
}
