import 'server-only';
import { z } from 'zod';
import { historyReader } from '@/src/features/colliers-ai/server/historyReader';
import { loadDataAuthority } from '@/src/lib/business-core/authority/serverAuthority';
import { evaluatePermission, type PermissionContext } from '@/src/lib/permissions';
import { pitchDependencies, mediaRowSchema, type PitchContext } from '@/src/lib/pitch-shared/data/store';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { slideSceneSchema } from '@/src/lib/pitch/contracts/scene';
import { designThemeSchema } from '@/src/lib/pitch/design/theme';
import { loadMedia } from '@/src/lib/pitch-shared/data/slide-media';

export const historyProject = z.object({
  id: z.uuid(), title: z.string(), version: z.number().int().positive(), state: z.string(), updated_at: z.string(),
});
const historyPage = z.object({ id: z.uuid(), title: z.string() });
const storedProject = z.object({
  project: historyProject, pages: z.array(historyPage),
  page: historyPage.extend({ scene: slideSceneSchema, theme: designThemeSchema, media: z.array(mediaRowSchema) }).nullable(),
});
const projectQuery = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list_projects'), before: z.uuid().optional() }),
  z.strictObject({ action: z.literal('get_project'), projectId: z.uuid(),
    page: z.coerce.number().int().positive().max(10_000).default(1), version: z.coerce.number().int().positive().optional() }),
]);

type Read = PitchContext & { permissions: PermissionContext; revision: string };
export async function withPitchHistory<T>(request: Request, read: (ctx: Read) => Promise<T>) {
  if (request.method !== 'GET' || !isQuerySameOrigin(request)) throw new Error('QUERY_DENIED');
  const { client, actor } = await historyReader(request, pitchDependencies().client, 'pitch');
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
  const access = await loadDataAuthority(client, actor, signal, 'pitch');
  const { permissions, permissionRevision } = access;
  if (!permissions || !evaluatePermission(permissions, 'ppt_studio')
    || !access.grants.includes('query:catalog') || !permissionRevision) throw new Error('QUERY_DENIED');
  const response = await read({ client, identity: actor, signal, permissions, revision: permissionRevision });
  // A session/role change during decompression, media reads or rendering
  // invalidates the whole response. Do not fall back to the operator's data.
  const latest = await loadDataAuthority(client, actor, signal, 'pitch');
  if (latest.permissionRevision !== permissionRevision || latest.permissions?.role !== permissions.role) {
    throw new Error('QUERY_DENIED');
  }
  return response;
}

export async function readHistoryProject(request: Request, params: URLSearchParams) {
  const input = projectQuery.safeParse(Object.fromEntries(params));
  if (!input.success) throw new Error('QUERY_DENIED');
  return withPitchHistory(request, async ctx => {
    const query = input.data;
    const { data, error } = await ctx.client.rpc('pitch_history_projects', query.action === 'list_projects'
      ? { before: query.before } : { projectId: query.projectId, page: query.page, version: query.version }).abortSignal(ctx.signal);
    if (error?.code === '42501') throw new Error('QUERY_DENIED');
    if (error?.code === '23505') throw new Error('PITCH_CONFLICT');
    if (error) throw new Error('QUERY_READ_UNAVAILABLE');
    if (query.action === 'list_projects') {
      const items = z.array(historyProject).max(51).parse(data);
      return { items: items.slice(0, 50), next: items.length > 50 ? items[49].id : null };
    }
    const { project, pages, page } = storedProject.parse(data);
    if (project.id !== query.projectId || pages[query.page - 1]?.id !== page?.id
      || (query.version !== undefined && query.version !== project.version)) throw new Error('PITCH_CONFLICT');
    if (!page) return { project, pages, page: null };
    if (page.theme.id !== page.scene.themeId || page.theme.version !== page.scene.themeVersion) throw new Error('PITCH_CONFLICT');

    // Render the exact saved scene locally and return one page at a time.
    // Never return raw media paths, create an export job, or mint a share.
    const [{ renderScenePng }, { default: sharp }] = await Promise.all([
      import('@/src/lib/pitch/render/svg'), import('sharp'),
    ]);
    const media = await loadMedia(ctx, page.media, [page.scene]);
    const bytes = await sharp(await renderScenePng(page.scene, page.theme, media))
      .resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 90 }).toBuffer();
    // A role revision does not change when a slide, project or source is
    // revoked. Recheck the saved version and visibility after rendering.
    const latest = await ctx.client.rpc('pitch_history_projects', {
      projectId: project.id, page: query.page, version: project.version,
    }).abortSignal(ctx.signal);
    if (latest.error?.code === '42501') throw new Error('QUERY_DENIED');
    if (latest.error?.code === '23505') throw new Error('PITCH_CONFLICT');
    if (latest.error) throw new Error('QUERY_READ_UNAVAILABLE');
    const checked = storedProject.parse(latest.data);
    if (checked.project.id !== project.id || checked.project.version !== project.version
      || checked.pages[query.page - 1]?.id !== page.id || checked.page?.id !== page.id
      || checked.page.media.length !== page.media.length || page.media.some(media =>
        !checked.page?.media.some(row => row.id === media.id && row.version === media.version && row.sha256 === media.sha256))) {
      throw new Error('PITCH_CONFLICT');
    }
    return { project, pages, page: { id: page.id, title: page.title, image: 'data:image/webp;base64,' + bytes.toString('base64') } };
  });
}
