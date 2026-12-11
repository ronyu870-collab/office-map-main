import { supabase } from './supabaseClient';
import { withImpersonationHeaders } from './impersonationHeaders';
import { IMAGE_BUCKET, imageInput, type DevPlan, type PlanFields, type PlanImage } from '@/src/lib/admin/dev-plans/model';
import { planBaseName } from '@/src/lib/admin/dev-plans/markdown';

async function call(path = '', init: RequestInit = {}) {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.access_token) throw new Error('请重新登录后再操作');
  const headers = withImpersonationHeaders({
    Authorization: 'Bearer ' + data.session.access_token,
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
  });
  const response = await fetch('/api/admin/dev-plans' + path, { ...init, headers });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error ?? '操作未完成，请重试');
  }
  return response;
}
async function json<T>(path: string, method: string, data?: object): Promise<T> {
  return (await call(path, { method, body: data ? JSON.stringify(data) : undefined })).json() as Promise<T>;
}

export const listDevPlans = async (signal?: AbortSignal) => (await call('', { signal })).json() as Promise<DevPlan[]>;
export const createDevPlan = (id: string, input: PlanFields) => json<DevPlan>('', 'POST', { ...input, id });
export const convertFeedbackToDevPlan = (id: string) => json<DevPlan>('', 'POST', { source_issue_id: id });
export const updateDevPlan = (plan: DevPlan, update: Partial<PlanFields>) => json<DevPlan>('/' + plan.id, 'PATCH', { ...update, updated_at: plan.updated_at });
export const deleteDevPlan = async (id: string) => { await call('/' + id, { method: 'DELETE' }); };
export const orderPlanImages = (plan: DevPlan, images: Pick<PlanImage, 'id' | 'caption'>[]) => json<DevPlan>('/' + plan.id + '/images', 'PATCH', { images, updated_at: plan.updated_at });
export const deletePlanImage = (id: string, imageId: string) => json<DevPlan>('/' + id + '/images/' + imageId, 'DELETE');
export const readPlanImage = async (id: string, imageId: string, signal: AbortSignal) => (await call('/' + id + '/images/' + imageId, { signal })).blob();

export async function uploadPlanImage(planId: string, file: File) {
  const input = imageInput.parse({ file_name: file.name, mime_type: file.type, size_bytes: file.size });
  const path = '/' + planId + '/images';
  const upload = await json<{ id: string; bucket: string; path: string; token: string }>(path, 'POST', input);
  if (upload.bucket !== IMAGE_BUCKET) throw new Error('截图上传地址有误，请重试');
  try {
    const { error } = await supabase.storage.from(IMAGE_BUCKET).uploadToSignedUrl(upload.path, upload.token, file, { contentType: input.mime_type });
    if (error) throw new Error('截图上传失败，请重试');
  } catch (error) {
    await deletePlanImage(planId, upload.id).catch(() => {});
    throw error;
  }
  // If the response was lost after committing, confirm once more with the same image ID.
  const complete = () => json<DevPlan>(path + '/' + upload.id, 'POST');
  let plan: DevPlan;
  try { plan = await complete(); } catch {
    try { plan = await complete(); } catch (error) {
      await deletePlanImage(planId, upload.id).catch(() => {});
      throw error;
    }
  }
  return { plan, imageId: upload.id };
}

export async function downloadDevPlan(plan: DevPlan) {
  const response = await call('/' + plan.id + '/export', { method: 'POST' });
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const filename = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
  link.download = filename ? decodeURIComponent(filename) : planBaseName(plan) + (blob.type === 'application/zip' ? '.zip' : '.md');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
