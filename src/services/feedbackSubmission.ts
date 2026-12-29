import type { DraftDocument } from '@/src/lib/drafts/types';
import { isImpersonationReadOnly } from './impersonationHeaders';
import { supabase } from './supabaseClient';

export type Submission = Pick<DraftDocument, 'owner_id' | 'id' | 'version'>;

export async function ensureFeedbackOwner(owner?: string) {
  if (isImpersonationReadOnly()) throw new Error('模拟身份为只读模式。');
  if (owner && (await supabase.auth.getSession()).data.session?.user?.id !== owner)
    throw new Error('登录账号已变化，请切回原账号继续。');
}

// A document may be reused after archival. Its exact version distinguishes
// a lost HTTP response from a second, intentional submission of the same text.
export async function feedbackRowId(draft?: Submission) {
  await ensureFeedbackOwner(draft?.owner_id);
  if (!draft) return;
  const bytes = new TextEncoder().encode([draft.id, draft.version, draft.owner_id].join('/'));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 16);
  digest[6] = (digest[6] & 15) | 128;
  digest[8] = (digest[8] & 63) | 128;
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

export async function putFeedbackImage(path: string, file: File, owner?: string, retryable = false) {
  await ensureFeedbackOwner(owner);
  const bucket = supabase.storage.from('issue-images');
  const { error } = await bucket.upload(path, file, { cacheControl: '3600', upsert: false });
  if (error) {
    const duplicate = error.name === 'Duplicate' || ('statusCode' in error && String(error.statusCode) === '409');
    if (!retryable || !duplicate) throw new Error('图片上传失败，请重试。');
    const { data } = await bucket.download(path);
    if (!data || data.size !== file.size) throw new Error('图片版本不同，请重新选择。');
    const received = new Uint8Array(await data.arrayBuffer());
    const expected = new Uint8Array(await file.arrayBuffer());
    if (!received.every((byte, index) => byte === expected[index])) throw new Error('图片版本不同，请重新选择。');
  }
  return bucket.getPublicUrl(path).data.publicUrl;
}

// A single RPC wraps the existing status transition and its reply. Only the
// exact draft version may replay a previously committed request.
export async function submitFeedbackTransition(draft: Submission, issueId: string, content: string,
  images: string[], nextStatus: string | null, reopen: boolean) {
  await ensureFeedbackOwner(draft.owner_id);
  const { data, error } = await supabase.rpc('feedback_submit_draft_once', {
    p_draft: draft.id, p_version: draft.version, p_issue: issueId, p_content: content.trim(),
    p_images: images, p_next_status: nextStatus, p_reopen: reopen,
  });
  if (error || data !== true) throw new Error('未能确认处理结果，请刷新并核对反馈记录。');
}
