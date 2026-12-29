// @vitest-environment node
import { adminPermissions } from '@/src/lib/permissions/testing';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { GET as routeGet, POST as routePost, maxDuration as exportDuration } from './route';
import * as pdfExport from '@/src/lib/pitch-v2/server-pdf-export';
import { maxDuration as interviewDuration } from '../interview/route';
import { maxDuration as planDuration } from '../plan/route';
import { maxDuration as generateDuration } from '../generate/route';
import { maxDuration as refineDuration } from '../refine/route';
import { POST as replayPost, maxDuration as downloadDuration } from '../download/route';
import { maxDuration as syncDuration } from '../sync/route';
import { PITCH_PDF_ATTEMPT_HEADER, PITCH_PDF_JOB_HEADER, PITCH_PDF_TASK } from '@/src/lib/pitch-v2/pdf-export-protocol';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';

// A real server invokes after() only once the response is committed. Run that
// phase explicitly so assertions cover persisted ordinary events as well as receipts.
const deferred = vi.hoisted(() => [] as Array<() => Promise<void>>);
vi.mock('next/server', async original => ({
  ...await original<typeof import('next/server')>(),
  after: (task: () => Promise<void>) => { deferred.push(task); },
}));
function withAfter(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    const response = await handler(request);
    for (const task of deferred.splice(0)) await task();
    return response;
  };
}
const GET = withAfter(routeGet);
const POST = withAfter(routePost);
const replayDownload = withAfter(replayPost);

const mocks = vi.hoisted(() => ({ verify: vi.fn(), authority: vi.fn(), trigger: vi.fn(), list: vi.fn(), retrieve: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@trigger.dev/sdk', () => ({ tasks: { trigger: mocks.trigger }, runs: { list: mocks.list, retrieve: mocks.retrieve } }));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: mocks.verify,
  loadDataAuthority: mocks.authority,
}));

const deck = createSampleSiteSelectionDeck();
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const audit = vi.fn<typeof fetch>();
const auditRow = () => JSON.parse(String(audit.mock.calls.at(-1)?.[1]?.body));
const access = { permissions: adminPermissions, grants: ['query:catalog', 'export:internal'], permissionRevision: 'same' };
const postRequest = (body: unknown, authenticated = true, headers?: Record<string, string>) => new Request('http://localhost/api/intelligence/pitch/v2/export', {
  method: 'POST',
  headers: { ...(authenticated && { Authorization: 'Bearer test-session' }), ...headers },
  body: JSON.stringify(body),
});
const post = (body: unknown, authenticated = true, headers?: Record<string, string>) => POST(postRequest(body, authenticated, headers));

beforeEach(() => {
  mocks.verify.mockReset().mockResolvedValue({ actorId, effectiveUserId: actorId, sessionId });
  audit.mockReset().mockImplementation(async input => {
    expect(String(input)).toBe('https://example.invalid/rest/v1/audit_logs');
    return new Response(null, { status: 201 });
  });
  vi.stubGlobal('fetch', audit);
  mocks.authority.mockReset().mockResolvedValue(access);
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture-only');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  ['interview', interviewDuration, 120], ['plan', planDuration, 120], ['generate', generateDuration, 130], ['refine', refineDuration, 130],
  ['export', exportDuration, 60], ['download', downloadDuration, 60], ['sync', syncDuration, 60],
])('uses the configured execution budget for Pitch Studio V2 %s', (_route, duration, expected) => {
  expect(duration).toBe(expected);
});

describe('Pitch Studio V2 export security', () => {
  it('returns 401 before rendering for an anonymous caller', async () => {
    expect((await post({ deck, format: 'pptx' }, false)).status).toBe(401);
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('returns 401 when the session cannot be verified', async () => {
    mocks.verify.mockRejectedValueOnce(new Error('QUERY_UNAUTHENTICATED'));
    expect((await post({ deck, format: 'pdf' })).status).toBe(401);
    expect(mocks.authority).not.toHaveBeenCalled();
  });

  it.each(['aiPaused', 'budgetExhausted'])('returns 403 with %s', async flag => {
    mocks.authority.mockResolvedValueOnce({ ...access, permissions: { ...adminPermissions, [flag]: true } });
    expect((await post({ deck, format: 'pdf' })).status).toBe(403);
    expect(auditRow()).toMatchObject({ action_type: 'PPT_STUDIO_EXPORT', user_id: actorId, auth_session_id: sessionId,
      module: 'ppt-studio', target_name: '提案文件', details: { outcome: 'denied' } });
    expect(mocks.verify).toHaveBeenCalledOnce();
    expect(mocks.authority).toHaveBeenCalledOnce();
  });

  it.each(['query:catalog', 'export:internal'])('returns 403 with only %s', async grant => {
    mocks.authority.mockResolvedValueOnce({ ...access, grants: [grant] });
    expect((await post({ deck, format: 'pptx' })).status).toBe(403);
  });

  it.each([
    [false, false, 403, 1], [true, false, 403, 2], [true, true, 200, 2],
  ] as const)('checks client permission before and after rendering (%s → %s)', async (initial, final, status, calls) => {
    let checks = 0;
    const organizationId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const log = audit.getMockImplementation()!;
    audit.mockImplementation(async (input, init) => {
      const path = String(input);
      if (path.endsWith('/rpc/pitch_v2_draft_scope')) return Response.json(organizationId);
      if (path.endsWith('/rpc/pitch_studio_access')) {
        const canClientExport = checks++ === 0 ? initial : final;
        return Response.json({ scopes: [{ organizationId, canGenerate: true, canClientExport }] });
      }
      return log(input, init);
    });
    const slide = { id: 'report', title: '年度回顾', kind: 'cover', variant: 'minimal-center',
      recommendation: '年度计划', speakerNotes: '内部口播 8765432' };
    const response = await post({ deck: { title: '年度回顾', themeId: 'swiss-slate', slides: [slide] },
      format: 'pptx', audience: 'client' });
    expect(response.status).toBe(status);
    expect(checks).toBe(calls);
    if (status === 403) {
      expect(response.headers.get('Content-Disposition')).toBeNull();
      expect(await response.text()).not.toContain('8765432');
    } else {
      const zip = await JSZip.loadAsync(await response.arrayBuffer());
      for (const file of zip.file(/\.xml$/)) expect(await file.async('string')).not.toContain('8765432');
    }
  });

  it.each(['session', 'organization'])('rejects revoked %s even if the generated stream ignores cancellation', async revoke => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      vi.spyOn(pdfExport, 'renderPitchDownload').mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
      if (revoke === 'session') {
        mocks.authority.mockResolvedValueOnce(access).mockResolvedValueOnce({ ...access, permissionRevision: 'revoked' });
      } else {
        vi.spyOn(pdfExport, 'pitchExportOrganization').mockResolvedValueOnce('org').mockResolvedValueOnce(undefined);
      }
      const slide = { id: 'report', title: '年度回顾', kind: 'cover', variant: 'minimal-center', recommendation: '年度计划' };
      const settled = vi.fn();
      const result = post({ deck: { title: '年度回顾', themeId: 'swiss-slate', slides: [slide] },
        format: 'pptx', edition: revoke === 'session' ? 'internal' : 'client' });
      void result.then(settled);
      await vi.advanceTimersByTimeAsync(99);
      expect(cancel).toHaveBeenCalledOnce();
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveBeenCalledOnce();
      expect((await result).status).toBe(403);
      expect(auditRow().details.outcome).toBe('denied');
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('rechecks authority before sending rendered bytes', async () => {
    mocks.authority.mockResolvedValueOnce(access).mockResolvedValueOnce({ ...access, permissionRevision: 'revoked' });
    const response = await post({ deck: { ...deck, slides: [deck.slides[0]] }, format: 'pptx' });
    expect(response.status).toBe(403);
    expect(response.headers.get('Content-Disposition')).toBeNull();
    expect(mocks.authority).toHaveBeenCalledTimes(2);
    expect(auditRow().details.outcome).toBe('denied');
  });

  it.each([
    ['https://example.invalid/image.png', 'cover'],
    ['//example.invalid/image.png', 'spotlight'],
    ['http://127.0.0.1/image.png', 'freeform'],
    ['https%3a%2f%2fexample.invalid%2fimage.png', 'property-gallery'],
    ['data:image/svg+xml;base64,AAAA', 'cover'],
    ['https://example.invalid/image.png', 'executive-summary'],
    ['//example.invalid/image.png', 'dual-showcase'],
    ['data:image/svg+xml;base64,AAAA', 'closing-contact'],
  ])('rejects unsupported image sources in %s before rendering', async (src, kind) => {
    const image = { src, alt: '图片' };
    const base = { id: 'image', title: '图片' };
    const slides = {
      cover: { ...base, kind, variant: 'minimal-center', recommendation: '建议', image },
      'executive-summary': { ...deck.slides.find(page => page.kind === 'executive-summary')!, image },
      'dual-showcase': (() => {
        const page = deck.slides.find(page => page.kind === 'dual-showcase')!;
        return { ...page, properties: page.properties.map((property, i) => i ? property : { ...property, image }) };
      })(),
      'closing-contact': { ...base, kind, variant: 'contact', contacts: [], image },
      spotlight: { ...base, kind, variant: 'data-only', buildingName: '楼宇', image,
        facts: [{ label: '位置', value: '望京' }], highlights: [{ heading: '交通', body: '到站' }] },
      freeform: { ...base, kind, variant: 'gallery-strip', sections: [{ heading: '交通', body: '到站' }], images: [image] },
      'property-gallery': { ...base, kind, variant: 'three-up-cards', properties: ['甲楼', '乙楼'].map(name => ({
        name, facts: [{ label: '位置', value: '望京' }, { label: '用途', value: '写字楼' }], image,
      })) },
    };
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(audit);
    vi.stubGlobal('fetch', fetchSpy);
    const response = await post({ deck: { ...deck, slides: [slides[kind as keyof typeof slides]] }, format: 'pdf' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('图片') });
    expect(fetchSpy.mock.calls.map(call => String(call[0]))).toEqual(['https://example.invalid/rest/v1/audit_logs']);
  });

  it.each([{ handoffFingerprint: 'a'.repeat(64) }, { restrictedSource: true }])(
    '受限稿件通过简化导出入口仍须复核来源', async binding => {
      const response = await post({ deck: { ...deck, ...binding, slides: [deck.slides[0]] }, format: 'pdf' });
      expect(response.status).toBe(409);
      expect(response.headers.get('Content-Disposition')).toBeNull();
    },
  );

  it('redirects legacy transaction content to the source-replay download gate', async () => {
    const response = await post({ format: 'pdf', deck: { ...deck, slides: [{
      id: 'transactions', kind: 'freeform', variant: 'two-column-story', title: '成交',
      sourceNote: '候选楼宇成交汇总', sections: [{ heading: '成交面积', body: '1200 平方米' }],
    }] } });
    expect(response.status).toBe(409);
    expect(response.headers.get('Content-Disposition')).toBeNull();
  });

  it.each([
    ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'PK'],
    ['pdf', 'application/pdf', '%PDF-'],
  ])('returns a valid authorized %s including inline and bundled images', async (format, mime, signature) => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
    const cover = deck.slides.find(slide => slide.kind === 'cover')!;
    const withImage = { ...deck, slides: [
      { ...cover, id: 'uploaded-cover', image: { src: 'data:image/png;base64,' + png.toString('base64'), alt: '上传图' } },
      ...deck.slides,
    ] };
    const response = await post({ deck: withImage, format });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(mime);
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="pitch.${format}"; filename*=UTF-8''${encodeURIComponent(deck.title)}.${format}`,
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, signature.length).toString()).toBe(signature);
    if (format === 'pptx') expect((await JSZip.loadAsync(bytes)).file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(deck.slides.length + 1);
    else expect((await PDFDocument.load(bytes)).getPageCount()).toBe(deck.slides.length + 1);
    expect(mocks.authority).toHaveBeenCalledTimes(2);
    expect(auditRow()).toMatchObject({ action_type: 'PPT_STUDIO_EXPORT', user_id: actorId, module: 'ppt-studio',
      target_name: deck.title, details: { outcome: 'success', format, page_count: deck.slides.length + 1 } });
    expect(auditRow().details).not.toHaveProperty('slides');
  });

  it.each([['pptx', 'PK'], ['pdf', '%PDF-']])('returns the full 19-page sample as %s', async (format, signature) => {
    const response = await post({ deck, format });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="pitch.${format}"; filename*=UTF-8''${encodeURIComponent(deck.title)}.${format}`,
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, signature.length).toString()).toBe(signature);
    if (format === 'pptx') expect((await JSZip.loadAsync(bytes)).file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(19);
    else expect((await PDFDocument.load(bytes)).getPageCount()).toBe(19);
  });

  it('returns 400 for unsupported formats, empty decks and malformed JSON', async () => {
    const responses = await Promise.all([
      post({ deck, format: 'docx' }),
      post({ deck: { ...deck, slides: [] }, format: 'pdf' }),
      POST(new Request('http://localhost/api/intelligence/pitch/v2/export', {
        method: 'POST', headers: { Authorization: 'Bearer test-session' }, body: '{',
      })),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining('方案') });
    }
  });
});

it('withholds an otherwise authorized file when the unified audit insert fails', async () => {
  audit.mockResolvedValueOnce(Response.json({ message: 'synthetic write failure' }, { status: 500 }));
  const { status, headers } = await post({ deck, format: 'pptx' });
  expect(status).toBe(503);
  expect(headers.has('Content-Disposition')).toBe(false);
});

describe('鉴权 PDF 队列', () => {
  const input = { deck: { ...deck, slides: [deck.slides[0]] }, format: 'pdf' };
  const attempt = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  let organization = 'colliers-china';
  let clientExport = true;
  const jobHeaders = (job: string) => ({ [PITCH_PDF_JOB_HEADER]: job });
  const status = (job: string, authenticated = true) => GET(new Request('http://localhost/api/intelligence/pitch/v2/export', {
    headers: { ...jobHeaders(job), ...(authenticated && { Authorization: 'Bearer test-session' }) },
  }));
  async function start(body = input) {
    const response = await post(body, true, { [PITCH_PDF_ATTEMPT_HEADER]: attempt });
    expect(response.status).toBe(202);
    expect(response.headers.get('Content-Disposition')).toBeNull();
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const accepted = await response.json();
    expect(accepted).toMatchObject({ state: 'queued', completed: 0, total: body.deck.slides.length });
    return accepted.job as string;
  }

  beforeEach(() => {
    vi.stubEnv('WYSIWYG_PDF_ADAPTER', 'trigger_headless_chromium');
    organization = 'colliers-china';
    clientExport = true;
    mocks.trigger.mockReset().mockResolvedValue({ id: 'run_pdf' });
    mocks.list.mockReset();
    mocks.retrieve.mockReset();
    const log = audit.getMockImplementation()!;
    audit.mockImplementation(async (url, init) => {
      const path = String(url);
      if (path.endsWith('/rpc/pitch_v2_draft_scope')) return Response.json(organization);
      if (path.endsWith('/rpc/pitch_studio_access')) return Response.json({
        scopes: [{ organizationId: organization, canGenerate: true, canClientExport: clientExport }],
      });
      return log(url, init);
    });
  });

  it('never audits a successful JSON response as a delivered PDF', async () => {
    vi.spyOn(pdfExport, 'renderPitchDownload').mockResolvedValueOnce(Response.json({ state: 'ready' }));
    const response = await post(input);
    expect(response.status).toBe(503);
    expect(auditRow()).toMatchObject({ action_type: 'PPT_STUDIO_EXPORT', details: { outcome: 'failed' } });
  });

  it('returns 202 before rendering, reports actual progress, and audits the authorized attachment', async () => {
    const job = await start();
    const key = mocks.trigger.mock.calls[0][2].idempotencyKey;
    expect(mocks.trigger).toHaveBeenCalledWith(PITCH_PDF_TASK, expect.objectContaining({ edition: 'internal' }),
      expect.objectContaining({ tags: [key] }), expect.anything());
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.retrieve).not.toHaveBeenCalled();
    const records = () => audit.mock.calls.filter(([url]) => String(url).endsWith('/audit_logs'))
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(records()).toEqual([expect.objectContaining({ action_type: 'PPT_STUDIO_PDF_JOB',
      details: expect.objectContaining({ http_status: 202, outcome: 'success', operation: 'queue' }) })]);

    const run = { id: 'run_pdf', taskIdentifier: PITCH_PDF_TASK, tags: [key] };
    mocks.list.mockResolvedValueOnce({ data: [{ ...run, status: 'EXECUTING', isExecuting: true, metadata: { completed: 1 } }] })
      .mockResolvedValueOnce({ data: [{ ...run, status: 'COMPLETED', isSuccess: true }] })
      .mockResolvedValueOnce({ data: [{ ...run, status: 'TIMED_OUT' }] });
    await expect((await status(job)).json()).resolves.toEqual({ state: 'rendering', total: 1, completed: 1 });
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ tag: key, taskIdentifier: PITCH_PDF_TASK }), expect.anything());
    await expect((await status(job)).json()).resolves.toEqual({ state: 'ready', total: 1, completed: 1 });
    await expect((await status(job)).json()).resolves.toEqual({ state: 'failed', total: 1, completed: 0 });
    expect(records()).toHaveLength(1);

    const pdf = await PDFDocument.create();
    pdf.addPage([960, 540]);
    mocks.retrieve.mockResolvedValue({ ...run, isSuccess: true, output: { base64: Buffer.from(await pdf.save()).toString('base64') } });
    const response = await post(input, true, jobHeaders(job));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Content-Disposition')).toMatch(/\.pdf/);
    expect((await PDFDocument.load(await response.arrayBuffer())).getPageCount()).toBe(1);
    expect(records().map(row => row.action_type)).toEqual(['PPT_STUDIO_PDF_JOB', 'PPT_STUDIO_EXPORT']);
    expect(auditRow().details).toMatchObject({ http_status: 200, outcome: 'success', format: 'pdf' });
  });

  it('requires the same actor, session, organization and live grants for each request', async () => {
    const job = await start();
    expect((await status(job, false)).status).toBe(401);
    expect((await post(input, false, jobHeaders(job))).status).toBe(401);
    for (const identity of [
      { actorId: attempt, effectiveUserId: attempt, sessionId },
      { actorId, effectiveUserId: actorId, sessionId: attempt },
    ]) {
      mocks.verify.mockResolvedValueOnce(identity).mockResolvedValueOnce(identity);
      expect((await status(job)).status).toBe(403);
      expect(auditRow()).toMatchObject({ action_type: 'PPT_STUDIO_PDF_JOB',
        details: { outcome: 'denied', operation: 'export-status' } });
      expect((await post(input, true, jobHeaders(job))).status).toBe(403);
    }
    organization = 'different-organization';
    expect((await status(job)).status).toBe(403);
    expect((await post(input, true, jobHeaders(job))).status).toBe(403);
    organization = 'colliers-china';
    mocks.authority.mockResolvedValueOnce({ ...access, grants: ['query:catalog'] })
      .mockResolvedValueOnce({ ...access, permissionRevision: 'changed' });
    expect((await status(job)).status).toBe(403);
    expect((await post(input, true, jobHeaders(job))).status).toBe(403);
    expect((await status(job.slice(0, -3) + '---')).status).toBe(403);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it('rechecks the client export grant and refuses expired jobs before queue access', async () => {
    const clientInput = { ...input, audience: 'client' };
    const job = await start(clientInput);
    clientExport = false;
    expect((await status(job)).status).toBe(403);
    expect((await post(clientInput, true, jobHeaders(job))).status).toBe(403);
    clientExport = true;
    const later = Date.now() + 26 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    expect((await status(job)).status).toBe(410);
    expect((await post(clientInput, true, jobHeaders(job))).status).toBe(410);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it('binds source replay downloads to the original input and refuses delivery when audit fails', async () => {
    const { plan } = createPitchPreset('law-firm');
    const replayInput = { ...input, plan: { ...plan, candidates: [], slides: [plan.slides[0]] } };
    const response = await replayDownload(postRequest(replayInput, true, { [PITCH_PDF_ATTEMPT_HEADER]: attempt }));
    expect(response.status).toBe(202);
    expect(auditRow()).toMatchObject({ action_type: 'PPT_STUDIO_PDF_JOB', details: { operation: 'queue' } });
    const { job } = await response.json();
    expect((await post(input, true, jobHeaders(job))).status).toBe(409);
    expect((await replayDownload(postRequest({ ...replayInput, deck: { ...input.deck, title: '新版' } }, true, jobHeaders(job)))).status).toBe(409);
    expect(mocks.retrieve).not.toHaveBeenCalled();
    const pdf = await PDFDocument.create();
    pdf.addPage([960, 540]);
    const key = mocks.trigger.mock.calls[0][2].idempotencyKey;
    mocks.retrieve.mockResolvedValue({ taskIdentifier: PITCH_PDF_TASK, tags: [key], isSuccess: true,
      output: { base64: Buffer.from(await pdf.save()).toString('base64') } });
    const log = audit.getMockImplementation()!;
    audit.mockImplementation((url, init) => String(url).endsWith('/audit_logs')
      ? Promise.resolve(new Response(null, { status: 500 })) : log(url, init));
    const denied = await replayDownload(postRequest(replayInput, true, jobHeaders(job)));
    expect(denied.status).toBe(503);
    expect(denied.headers.has('Content-Disposition')).toBe(false);
  });

  it('uses the queue for a long deck even with the local adapter configured', async () => {
    vi.stubEnv('WYSIWYG_PDF_ADAPTER', 'local_chrome');
    vi.stubEnv('TRIGGER_SECRET_KEY', 'fixture-trigger');
    const slides = Array.from({ length: 21 }, (_, i) => ({ ...input.deck.slides[0], id: 'long-' + i }));
    await start({ ...input, deck: { ...input.deck, slides } });
    expect(mocks.trigger).toHaveBeenCalledOnce();
  });

  it('shares local long-deck tasks across independently loaded route modules', async () => {
    vi.stubEnv('WYSIWYG_PDF_ADAPTER', 'local_chrome');
    vi.stubEnv('TRIGGER_SECRET_KEY', undefined);
    vi.stubEnv('VERCEL', undefined);
    const printer = await import('@/src/lib/pitch-v2/print-slides');
    const pdf = await PDFDocument.create();
    const slides = Array.from({ length: 21 }, (_, i) => {
      pdf.addPage([960, 540]);
      return { ...input.deck.slides[0], id: 'local-' + i };
    });
    const rendered = await pdf.save();
    const printerSpy = vi.spyOn(printer, 'printPitchDeck').mockResolvedValue(rendered);
    const { plan } = createPitchPreset('law-firm');
    const replayInput = { ...input, deck: { ...input.deck, slides }, plan: { ...plan, candidates: [], slides: [plan.slides[0]] } };
    const queued = await replayDownload(postRequest(replayInput));
    expect(queued.status).toBe(202);
    const { job } = await queued.json();
    await new Promise<void>(resolve => setImmediate(resolve));
    vi.resetModules();
    const route = await import('./route');
    const response = await route.GET(new Request('http://localhost/api/intelligence/pitch/v2/export', {
      headers: { Authorization: 'Bearer test-session', ...jobHeaders(job) },
    }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ state: 'ready', completed: 21, total: 21 });
    const otherDownload = await import('../download/route');
    const file = await otherDownload.POST(postRequest(replayInput, true, jobHeaders(job)));
    expect(file.status).toBe(200);
    expect((await PDFDocument.load(await file.arrayBuffer())).getPageCount()).toBe(21);
    expect(printerSpy).toHaveBeenCalledOnce();
    expect(mocks.trigger).not.toHaveBeenCalled();
  });
});
