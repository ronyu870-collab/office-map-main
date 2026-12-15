import { evaluatePermission, type PermissionContext } from '@/src/lib/permissions';

export function pitchStudioEnabled(context: PermissionContext) {
  return evaluatePermission(context, 'ppt_studio');
}
export function leaseExpiryReviewEnabled(context: PermissionContext) {
  return evaluatePermission(context, 'lease_expiry');
}
export function buildingPhotoPreviewMode(context: PermissionContext) {
  if (!evaluatePermission(context, 'building_photo_previews')) return 'original';
  return process.env.BUILDING_PHOTO_INLINE_PREVIEWS_ENABLED === '0' ? 'link' : 'inline';
}
