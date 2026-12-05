import { z } from 'zod';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';

export const runtime = 'nodejs';

export const GET = withPitchRequest(async context => {
  const params = new URL(context.request.url).searchParams;
  const query = z.string().trim().max(100).safeParse(params.get('q') ?? '');
  if (!query.success || params.getAll('q').length > 1) return pitchJson({ error: '楼宇搜索词请控制在 100 字以内。' }, 400);
  const rows = await context.ports().searchBuildings({ keyword: query.data, limit: 20 });
  const buildings = rows.map(row => ({ ...row, matchStatus: 'pinned', matchReason: '手动加入候选清单。' }));
  return pitchJson({ buildings });
});
