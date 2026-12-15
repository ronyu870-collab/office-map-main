// Preserve the request limit for normal page generation. Only the exact preflight
// media type permits a compressed body and the larger, bounded draft snapshot.
export const PITCH_SINGLE_PAGE_REQUEST_BYTES = 3 * 1024 * 1024;
export const PITCH_REGENERATION_GZIP_MEDIA_TYPE = 'application/vnd.colliers.pitch-preflight+gzip';
export const PITCH_REGENERATION_WIRE_BYTES = 4_000_000;
export const PITCH_REGENERATION_DECODED_BYTES = 24 * 1024 * 1024;
