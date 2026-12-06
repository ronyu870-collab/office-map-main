import { z } from 'zod';
import { BUILDING_PHOTO_BUCKET, BUILDING_PHOTO_TABLE, isBuildingPhotoPath } from '@/src/lib/building-photos/model';
import { loadInlineBuildingPhoto } from '@/src/app/api/map/building-photos/inlinePreview';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';

const UUID = z.uuid();
const MAX_FALLBACK_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg', 'image/png']);

export const runtime = 'nodejs';

export const GET = withPitchRequest(async context => {
  const params = new URL(context.request.url).searchParams;
  const raw = params.get('buildingIds') ?? params.get('buildingId') ?? '';
  const ids = [...new Set(raw.split(',').map(v => v.trim()).filter(Boolean))].slice(0, MAX_PITCH_CANDIDATES);
  if (!ids.length || ids.some(id => !UUID.safeParse(id).success)) {
    return pitchJson({ error: '楼宇编号格式无效。' }, 400);
  }

  const authorized = await context.ports().searchBuildings({ buildingIds: ids, limit: ids.length });
  const nameById = new Map(authorized.map(row => [row.id, row.name]));
  const allowedIds = [...nameById.keys()];
  if (!allowedIds.length) return pitchJson({ photos: [] });

  const { data: rows, error } = await context.client
    .from(BUILDING_PHOTO_TABLE)
    .select('id,building_id,caption,storage_path,sha256,source_name')
    .in('building_id', allowedIds)
    .eq('status', 'ready')
    .not('storage_path', 'is', null)
    .order('created_at', { ascending: false })
    .limit(allowedIds.length * 3)
    .abortSignal(context.request.signal);

  if (error || !rows?.length) return pitchJson({ photos: [] });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const secret = process.env.SUPABASE_SECRET_KEY!;
  const perBuilding = new Map<string, number>();
  const picked = rows.filter(row => {
    if (!row.storage_path || !isBuildingPhotoPath(row.storage_path, row.building_id, row.id)) return false;
    const count = perBuilding.get(row.building_id) ?? 0;
    if (count >= 3) return false;
    perBuilding.set(row.building_id, count + 1);
    return true;
  });

  const photos = (await Promise.all(picked.map(async row => {
    const inline = await loadInlineBuildingPhoto(
      supabaseUrl, secret, row.storage_path!, row.sha256,
      { source_name: String(row.source_name || '') }, context.request.signal,
    );
    let dataUrl: string | null = null;
    if (inline) {
      dataUrl = `data:image/webp;base64,${Buffer.from(inline.bytes).toString('base64')}`;
    } else {
      const { data: blob } = await context.client.storage.from(BUILDING_PHOTO_BUCKET).download(row.storage_path!);
      if (blob && blob.size <= MAX_FALLBACK_BYTES && ALLOWED_MIME.has(blob.type)) {
        const bytes = Buffer.from(await blob.arrayBuffer());
        dataUrl = `data:${blob.type};base64,${bytes.toString('base64')}`;
      }
    }
    if (!dataUrl) return null;
    const buildingName = nameById.get(row.building_id) ?? '候选楼宇';
    return {
      id: row.id,
      buildingId: row.building_id,
      buildingName,
      caption: row.caption?.trim() || `${buildingName}实景`,
      dataUrl,
    };
  }))).filter((item): item is NonNullable<typeof item> => item !== null);

  return pitchJson({ photos });
});
