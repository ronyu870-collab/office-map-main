import 'server-only';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { configuredPdfAdapter } from '@/src/lib/pdf/wysiwygPdf';
import { pitchDownloadResponse, renderDownload } from './download';
import { drawPitchPdf } from './export-pdf';
import { preparePitchExportDeck, type PitchExportOptions } from './export-content';
import { pitchJson, type withPitchRequest } from './http';
import { isPitchExportImageSource, pitchSlideImages } from './image-source';
import { PITCH_PDF_ATTEMPT_HEADER, PITCH_PDF_JOB_HEADER, PITCH_PDF_TASK, type PitchPdfProgress } from './pdf-export-protocol';
import { printPitchDeck } from './print-slides';
import type { PitchDeck } from './types';

type Context = Parameters<Parameters<typeof withPitchRequest>[0]>[0];
type Edition = NonNullable<PitchExportOptions['edition']>;
const editionSchema = z.enum(['internal', 'client']);
const clientCatalog = z.object({ scopes: z.array(z.object({
  organizationId: z.string(), canGenerate: z.boolean(), canClientExport: z.boolean(),
})) });
const receiptSchema = z.strictObject({
  run: z.string().regex(/^[a-z0-9_-]{1,100}$/i),
  backend: z.enum(['trigger', 'local']),
  edition: editionSchema,
  key: z.string().regex(/^[a-f0-9]{64}$/),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  total: z.number().int().positive(),
  expires: z.number().int(),
});
type Receipt = z.infer<typeof receiptSchema>;
const jobTtl = 25 * 60_000;
const maxSyncPages = 20;
const triggerRequest = { retry: { maxAttempts: 1 } };

export async function pitchExportOrganization({ actor, client, request }: Context, edition: Edition) {
  const identity = { p_actor: actor.actorId, p_session: actor.sessionId };
  const [scope, catalog] = await Promise.all([
    client.rpc('pitch_v2_draft_scope', identity).abortSignal(request.signal),
    edition === 'client'
      ? client.rpc('pitch_studio_access', { ...identity, p_input: { action: 'catalog' } }).abortSignal(request.signal)
      : undefined,
  ]);
  if (scope.error || typeof scope.data !== 'string' || !scope.data) return;
  if (edition === 'client') {
    const grants = clientCatalog.safeParse(catalog?.data);
    if (catalog?.error || !grants.success || !grants.data.scopes.some(grant =>
      grant.organizationId === scope.data && grant.canGenerate && grant.canClientExport)) return;
  }
  return scope.data;
}

const unavailable = () => pitchJson({ error: '暂时无法读取 PDF 任务，请重试。' }, 503);
const denied = () => pitchJson({ error: '当前账号没有访问此 PDF 的权限。' }, 403);
const expired = () => pitchJson({ error: 'PDF 任务已过期，请重新导出。', code: 'PITCH_PDF_EXPIRED' }, 410);

function scopeMac(context: Context, organization: string, purpose: string, payload: string) {
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret || !context.authority.permissionRevision) throw Error('QUERY_DENIED');
  return createHmac('sha256', secret).update(JSON.stringify(['pitch-pdf/1', purpose,
    context.actor.actorId, context.actor.sessionId, organization, context.authority.permissionRevision, payload])).digest();
}

async function authorizeJob(context: Context, handle: string, expectedEdition?: Edition, verifiedOrganization?: string) {
  const [payload, signature, extra] = handle.split('.');
  if (handle.length > 1500 || !payload || !/^[A-Za-z0-9_-]{43}$/.test(signature ?? '') || extra !== undefined) return denied();
  let receipt: Receipt;
  try {
    receipt = receiptSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
  } catch {
    return denied();
  }
  if (expectedEdition && expectedEdition !== receipt.edition) return denied();
  const organization = verifiedOrganization ?? await pitchExportOrganization(context, receipt.edition);
  if (!organization || !timingSafeEqual(scopeMac(context, organization, 'receipt', payload), Buffer.from(signature, 'base64url'))) return denied();
  if (receipt.expires <= Date.now()) return expired();
  return { receipt, organization };
}

type LocalJob = { progress: PitchPdfProgress; expires: number; bytes?: Uint8Array };
// In local Node development the independently bundled routes share this process registry.
// Deployed routes always use Trigger's durable run records.
const localRegistry = globalThis as typeof globalThis & { colliersPitchLocalPdfJobs?: Map<string, LocalJob> };
const localJobs = localRegistry.colliersPitchLocalPdfJobs ??= new Map<string, LocalJob>();
function pruneLocalJobs() {
  for (const [key, value] of localJobs) if (value.expires <= Date.now()) localJobs.delete(key);
}

function enqueueLocal(key: string, model: PitchDeck, original: PitchDeck, options: PitchExportOptions) {
  pruneLocalJobs();
  if (localJobs.has(key)) return true;
  if (localJobs.size >= 4) {
    const oldestFinished = [...localJobs].find(([, job]) => job.progress.state === 'ready' || job.progress.state === 'failed');
    if (!oldestFinished) return false;
    localJobs.delete(oldestFinished[0]);
  }
  const progress: PitchPdfProgress = { state: 'queued', completed: 0, total: model.slides.length };
  const job: LocalJob = { progress, expires: Date.now() + jobTtl };
  localJobs.set(key, job);
  const expire = setTimeout(() => {
    if (localJobs.get(key) === job) localJobs.delete(key);
  }, jobTtl);
  expire.unref();
  setImmediate(() => {
    progress.state = 'rendering';
    void printPitchDeck(model, options, {
      container: false, onProgress: completed => { progress.completed = completed; },
    }).catch(error => {
      if (error instanceof Error && error.message === 'CHROME_NOT_INSTALLED') return drawPitchPdf(original, options);
      throw error;
    }).then(bytes => {
      job.bytes = bytes;
      progress.completed = progress.total;
      progress.state = 'ready';
    }).catch(() => { progress.state = 'failed'; });
  });
  return true;
}

function localQueueEnabled() {
  return !process.env.VERCEL && process.env.NODE_ENV !== 'production'
    && configuredPdfAdapter() === 'local_chrome' && !process.env.TRIGGER_SECRET_KEY;
}

export async function pitchPdfStatus(context: Context) {
  const authorized = await authorizeJob(context, context.request.headers.get(PITCH_PDF_JOB_HEADER) ?? '');
  if (authorized instanceof Response) return authorized;
  const { receipt, organization } = authorized;
  if (receipt.backend === 'local') {
    if (!localQueueEnabled()) return expired();
    pruneLocalJobs();
    const job = localJobs.get(receipt.run);
    return job ? pitchJson(job.progress) : expired();
  }
  const { runs } = await import('@trigger.dev/sdk');
  // Listing by the unique server-issued tag avoids retrieving large payload/output packets during polling.
  const page = await runs.list({ tag: receipt.key, taskIdentifier: PITCH_PDF_TASK, limit: 2 }, triggerRequest);
  const run = page.data.find(item => item.id === receipt.run && item.taskIdentifier === PITCH_PDF_TASK
    && item.tags.includes(receipt.key));
  if (await pitchExportOrganization(context, receipt.edition) !== organization) return denied();
  if (!run) return pitchJson({ state: 'queued', completed: 0, total: receipt.total } satisfies PitchPdfProgress);
  const terminalFailure = ['CANCELED', 'CRASHED', 'EXPIRED', 'FAILED', 'SYSTEM_FAILURE', 'TIMED_OUT'].includes(run.status);
  const state = run.isSuccess ? 'ready' : terminalFailure ? 'failed'
    : run.isExecuting || run.isWaiting ? 'rendering' : 'queued';
  const measured = z.number().int().nonnegative().safeParse(run.metadata?.completed);
  const completed = state === 'ready' ? receipt.total : measured.success ? Math.min(measured.data, receipt.total) : 0;
  return pitchJson({ state, completed, total: receipt.total } satisfies PitchPdfProgress);
}

export async function renderPitchDownload(context: Context, deck: PitchDeck, format: 'pptx' | 'pdf',
  options: PitchExportOptions, admission: { organization?: string; source: 'direct' | 'replay'; input: object }) {
  const handle = context.request.headers.get(PITCH_PDF_JOB_HEADER);
  if (format !== 'pdf') return handle ? denied() : renderDownload(deck, format, options);
  const images = deck.slides.flatMap(pitchSlideImages);
  if (images.some(image => image && !isPitchExportImageSource(image.src))) {
    return pitchJson({ error: '请使用工作台图库或上传 PNG、JPEG、WebP 图片。' }, 400);
  }
  const adapter = configuredPdfAdapter();
  if (!handle && adapter === 'local_chrome' && deck.slides.length <= maxSyncPages
    && images.reduce((size, image) => size + (image?.src.length ?? 0), 0) <= 2_000_000) {
    // Pagination or other export preparation can increase the actual render size.
    if (preparePitchExportDeck(deck, options).slides.length <= maxSyncPages) return renderDownload(deck, format, options);
  }
  const edition = options.edition ?? 'internal';
  const model = preparePitchExportDeck(deck, { ...options, edition });
  const fingerprint = createHash('sha256').update(JSON.stringify([admission.source, admission.input, model])).digest('hex');
  if (handle) {
    const authorized = await authorizeJob(context, handle, edition, admission.organization);
    if (authorized instanceof Response) return authorized;
    const { receipt, organization } = authorized;
    if (receipt.fingerprint !== fingerprint) return pitchJson({ error: '方案或引用资料已更新，请重新导出。', code: 'PITCH_PDF_CHANGED' }, 409);
    let bytes: Uint8Array | undefined;
    if (receipt.backend === 'local') {
      if (!localQueueEnabled()) return expired();
      pruneLocalJobs();
      const job = localJobs.get(receipt.run);
      if (!job) return expired();
      bytes = job.bytes;
    } else {
      const { runs } = await import('@trigger.dev/sdk');
      const run = await runs.retrieve(receipt.run, triggerRequest);
      if (run.taskIdentifier !== PITCH_PDF_TASK || !run.tags.includes(receipt.key)) return denied();
      if (run.isSuccess) {
        const result = z.object({ base64: z.string() }).safeParse(run.output);
        if (result.success) bytes = Buffer.from(result.data.base64, 'base64');
      }
    }
    if (!bytes) return pitchJson({ error: 'PDF 尚未生成完成，请重试。', code: 'PITCH_PDF_NOT_READY' }, 409);
    if (Buffer.from(bytes.subarray(0, 5)).toString() !== '%PDF-') return unavailable();
    if (await pitchExportOrganization(context, edition) !== organization) return denied();
    return pitchDownloadResponse(bytes, model.title, 'pdf', true);
  }
  const organization = admission.organization ?? await pitchExportOrganization(context, edition);
  if (!organization) return denied();
  const suppliedAttempt = context.request.headers.get(PITCH_PDF_ATTEMPT_HEADER);
  if (suppliedAttempt && !z.uuid().safeParse(suppliedAttempt).success) return pitchJson({ error: '请重新发起 PDF 导出。' }, 400);
  const attempt = suppliedAttempt ?? randomUUID();
  const key = scopeMac(context, organization, 'request', JSON.stringify([edition, fingerprint, attempt])).toString('hex');
  const backend = localQueueEnabled() ? 'local' : 'trigger';
  let run: string;
  if (backend === 'local') {
    if (!enqueueLocal(key, model, deck, { ...options, edition })) return unavailable();
    run = key;
  } else {
    if (adapter === 'cloud_browser_rendering') return unavailable();
    const { tasks } = await import('@trigger.dev/sdk');
    const printable = { ...model, slides: model.slides.map(slide => ({ ...slide, speakerNotes: undefined })) };
    const queued = await tasks.trigger(PITCH_PDF_TASK, { deck: printable, edition }, {
      idempotencyKey: key, idempotencyKeyTTL: '25m', tags: [key], ttl: '15m',
    }, triggerRequest);
    run = queued.id;
  }
  const receipt = receiptSchema.parse({ run, key, backend, edition, fingerprint,
    total: model.slides.length, expires: Date.now() + jobTtl });
  const payload = Buffer.from(JSON.stringify(receipt)).toString('base64url');
  const signature = scopeMac(context, organization, 'receipt', payload).toString('base64url');
  return pitchJson({ job: payload + '.' + signature, state: 'queued', completed: 0, total: receipt.total }, 202);
}
