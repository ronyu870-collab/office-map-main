import { supabase } from '@/src/services/supabaseClient';
import { isImpersonationReadOnly } from './impersonationHeaders';

function assertFeedbackWritable() {
  if (isImpersonationReadOnly()) throw new Error('只读模拟期间不能代提交反馈或上传附件。');
}

export type FeedbackCategory = 'bug' | 'feature' | 'data' | 'other';
export type FeedbackStatus = 'open' | 'in_progress' | 'resolved' | 'wontfix' | 'duplicate';
export type FeedbackCommentKind = 'comment' | 'status_change' | 'system';

export interface FeedbackIssue {
  id: string;
  title: string;
  description: string;
  status: FeedbackStatus;
  priority: 'high' | 'medium' | 'low';
  category: FeedbackCategory;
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
  has_unread_admin_activity: boolean;
}

export interface FeedbackComment {
  id: string;
  issue_id: string;
  content: string;
  images: string[];
  created_by: string;
  is_admin: boolean;
  created_at: string;
  kind: FeedbackCommentKind;
  metadata: Record<string, unknown>;
}

export interface CreateFeedbackInput {
  title: string;
  description: string;
  category: FeedbackCategory;
  module: string;
  images: string[];
  createdBy: string;
  context: Record<string, unknown>;
}

const ISSUE_SELECT = [
  'id',
  'title',
  'description',
  'status',
  'priority',
  'category',
  'module',
  'images',
  'created_at',
  'created_by',
  'resolved_at',
  'resolved_by',
  'reopened_at',
  'source',
  'context',
  'last_activity_at',
  'last_admin_activity_at',
  'last_user_activity_at',
].join(',');

function isLater(value: string | null, baseline: string | null): boolean {
  if (!value) return false;
  if (!baseline) return true;
  return new Date(value).getTime() > new Date(baseline).getTime();
}

export async function getMyFeedback(userEmail: string, userId: string, readOnly = false): Promise<FeedbackIssue[]> {
  if (readOnly || isImpersonationReadOnly()) {
    // The server derives the owner and their receipt from the validated session, never these arguments.
    const { data, error } = await supabase.rpc('impersonation_feedback_list_v1', {}, { get: true });
    if (error || !Array.isArray(data)) throw new Error('暂时无法读取这位员工的反馈，请稍后重试。');
    return data as FeedbackIssue[];
  }

  const [{ data: issues, error: issueError }, { data: reads, error: readError }] = await Promise.all([
    supabase
      .from('admin_issues')
      .select(ISSUE_SELECT)
      .eq('source', 'user_feedback')
      .eq('created_by', userEmail)
      .order('last_activity_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('admin_issue_reads')
      .select('issue_id,last_read_at')
      .eq('user_id', userId),
  ]);

  if (issueError) throw new Error(`获取反馈失败：${issueError.message}`);
  if (readError) throw new Error(`获取反馈已读状态失败：${readError.message}`);

  const readMap = new Map((reads ?? []).map((row) => [row.issue_id as string, row.last_read_at as string]));
  return ((issues ?? []) as unknown as Omit<FeedbackIssue, 'last_read_at' | 'has_unread_admin_activity'>[]).map((issue) => {
    const lastReadAt = readMap.get(issue.id) ?? null;
    return {
      ...issue,
      last_read_at: lastReadAt,
      has_unread_admin_activity: isLater(issue.last_admin_activity_at, lastReadAt),
    };
  });
}

export async function createFeedback(input: CreateFeedbackInput): Promise<FeedbackIssue> {
  assertFeedbackWritable();
  const { data, error } = await supabase
    .from('admin_issues')
    .insert({
      title: input.title.trim(),
      description: input.description.trim(),
      category: input.category,
      module: input.module,
      images: input.images,
      priority: 'medium',
      status: 'open',
      created_by: input.createdBy,
      source: 'user_feedback',
      context: input.context,
      last_user_activity_at: new Date().toISOString(),
    })
    .select(ISSUE_SELECT)
    .single();

  if (error) throw new Error(`提交反馈失败：${error.message}`);
  return {
    ...(data as unknown as Omit<FeedbackIssue, 'last_read_at' | 'has_unread_admin_activity'>),
    last_read_at: null,
    has_unread_admin_activity: false,
  };
}

export async function addFeedbackComment(
  issueId: string,
  content: string,
  images: string[],
  createdBy: string,
): Promise<FeedbackComment> {
  assertFeedbackWritable();
  const { data, error } = await supabase
    .from('admin_issue_comments')
    .insert({
      issue_id: issueId,
      content: content.trim(),
      images,
      created_by: createdBy,
      is_admin: false,
      kind: 'comment',
      metadata: {},
    })
    .select('id,issue_id,content,images,created_by,is_admin,created_at,kind,metadata')
    .single();

  if (error) throw new Error(`补充反馈失败：${error.message}`);
  return data as FeedbackComment;
}

export async function reopenFeedback(issueId: string, message: string): Promise<void> {
  assertFeedbackWritable();
  const { error } = await supabase.rpc('feedback_reopen', {
    p_issue_id: issueId,
    p_message: message.trim(),
  });
  if (error) throw new Error(`重新打开反馈失败：${error.message}`);
}

async function compressImage(file: File, maxDim = 1600, quality = 0.8): Promise<File> {
  if (file.size < 500 * 1024) return file;

  return new Promise((resolve) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = image;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        resolve(file);
        return;
      }

      context.drawImage(image, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name, { type: 'image/jpeg' }));
        },
        'image/jpeg',
        quality,
      );
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    image.src = objectUrl;
  });
}

export async function uploadFeedbackImage(file: File, userId: string): Promise<string> {
  assertFeedbackWritable();
  if (!file.type.startsWith('image/')) throw new Error('仅支持上传图片');
  if (file.size > 8 * 1024 * 1024) throw new Error('单张图片不能超过 8MB');

  const compressed = await compressImage(file);
  assertFeedbackWritable();
  const ext = compressed.type === 'image/jpeg' ? 'jpg' : (file.name.split('.').pop() || 'png');
  const path = `feedback/${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error } = await supabase.storage.from('issue-images').upload(path, compressed, {
    cacheControl: '3600',
    upsert: false,
  });
  if (error) throw new Error(`图片上传失败：${error.message}`);

  const { data } = supabase.storage.from('issue-images').getPublicUrl(path);
  return data.publicUrl;
}
