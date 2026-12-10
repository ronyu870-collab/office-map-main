import { z } from 'zod';
import { readAuthorizedPitchPhotos } from '@/src/lib/pitch-v2/authorized-photos';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';

const UUID = z.uuid();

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
  return pitchJson({ photos: await readAuthorizedPitchPhotos(context.client, nameById, context.request.signal) });
});
