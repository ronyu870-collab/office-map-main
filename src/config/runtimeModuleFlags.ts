export function pitchStudioEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.PITCH_STUDIO_ENABLED === 'true' && env.PITCH_STUDIO_V2_ENABLED === 'true';
}

export function leaseExpiryReviewEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.LEASE_EXPIRY_REVIEW_ENABLED === 'true';
}

export function buildingPhotoPreviewMode(env: NodeJS.ProcessEnv = process.env) {
  if (env.BUILDING_PHOTO_PREVIEWS_ENABLED === '0') return 'original';
  return env.BUILDING_PHOTO_INLINE_PREVIEWS_ENABLED === '0' ? 'link' : 'inline';
}
