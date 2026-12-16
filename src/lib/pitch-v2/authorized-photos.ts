import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BUILDING_PHOTO_BUCKET, BUILDING_PHOTO_TABLE, isBuildingPhotoPath } from '@/src/lib/building-photos/model';
import { loadInlineBuildingPhoto } from '@/src/app/api/map/building-photos/inlinePreview';

const MAX_FALLBACK_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg', 'image/png']);

export type AuthorizedPitchPhoto = { id: string; buildingId: string; buildingName: string; caption: string; dataUrl: string };

/** The caller supplies only buildings returned by the authorized Pitch catalog. */
export async function readAuthorizedPitchPhotos(
  client: SupabaseClient, nameById: ReadonlyMap<string, string>, signal: AbortSignal, perBuildingLimit = 3,
): Promise<AuthorizedPitchPhoto[]> {
  const allowedIds = [...nameById.keys()];
  if (!allowedIds.length) return [];
  const { data: rows, error } = await client
    .from(BUILDING_PHOTO_TABLE)
    .select('id,building_id,caption,storage_path,sha256,source_name')
    .in('building_id', allowedIds)
    .eq('status', 'ready').eq('photo_kind', 'exterior')
    .not('storage_path', 'is', null)
    .order('is_cover', { ascending: false })
    .order('created_at', { ascending: false }).order('id')
    .limit(allowedIds.length * perBuildingLimit)
    .abortSignal(signal);

  if (error || !rows?.length) return [];

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !secret) return [];
  const perBuilding = new Map<string, number>();
  const picked = rows.filter(row => {
    if (!nameById.has(row.building_id) || !row.storage_path || !isBuildingPhotoPath(row.storage_path, row.building_id, row.id)) return false;
    const count = perBuilding.get(row.building_id) ?? 0;
    if (count >= perBuildingLimit) return false;
    perBuilding.set(row.building_id, count + 1);
    return true;
  });

  const photos = (await Promise.all(picked.map(async row => {
    const inline = await loadInlineBuildingPhoto(
      supabaseUrl, secret, row.storage_path!, row.sha256,
      { source_name: String(row.source_name || '') }, signal,
    );
    let dataUrl: string | null = null;
    if (inline) {
      dataUrl = `data:image/webp;base64,${Buffer.from(inline.bytes).toString('base64')}`;
    } else {
      const { data: blob } = await client.storage.from(BUILDING_PHOTO_BUCKET).download(row.storage_path!);
      if (blob && blob.size <= MAX_FALLBACK_BYTES && ALLOWED_MIME.has(blob.type)) {
        const bytes = Buffer.from(await blob.arrayBuffer());
        dataUrl = `data:${blob.type};base64,${bytes.toString('base64')}`;
      }
    }
    if (!dataUrl) return null;
    const buildingName = nameById.get(row.building_id)!;
    return {
      id: row.id,
      buildingId: row.building_id,
      buildingName,
      caption: row.caption?.trim() || `${buildingName}实景`,
      dataUrl,
    };
  }))).filter((item): item is NonNullable<typeof item> => item !== null);

  return photos;
}
