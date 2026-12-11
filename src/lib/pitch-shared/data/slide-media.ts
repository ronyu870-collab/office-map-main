import type { z } from 'zod';
import type { slideSceneSchema } from '../../pitch/contracts/scene';
import { inspectMedia, sceneMediaReferences, type SceneMedia } from '../../pitch/render/media';
import { readFile, type mediaRowSchema, type PitchContext } from './store';

export const mediaKey = ({ id, version }: Pick<SceneMedia, 'id' | 'version'>) => `${id}:${version}`;
export async function readStoredMedia(ctx: PitchContext, row: z.infer<typeof mediaRowSchema>): Promise<SceneMedia> {
  ctx.signal.throwIfAborted();
  const bytes = await readFile(ctx, { bucket: 'pitch-studio-private', path: row.storage_path,
    mime: row.mime, size: row.size_bytes, sha256: row.sha256 });
  return { id: row.id, version: row.version, mime: row.mime, bytes };
}
export async function loadMedia(ctx: PitchContext, rows: z.infer<typeof mediaRowSchema>[], scenes: z.infer<typeof slideSceneSchema>[],
  { missing = 'PITCH_MEDIA_UNAVAILABLE', resolved = [] }: { missing?: string; resolved?: readonly SceneMedia[] } = {}) {
  const refs = sceneMediaReferences(scenes), files: SceneMedia[] = [...resolved];
  const available = new Map(rows.map(row => [mediaKey(row), row]));
  const seen = new Set(resolved.map(mediaKey));
  for (const ref of refs) {
    const key = mediaKey(ref);
    if (seen.has(key)) continue;
    const row = available.get(key);
    if (!row) throw new Error(missing);
    seen.add(key);
    files.push(await readStoredMedia(ctx, row));
  }
  return inspectMedia(files);
}
