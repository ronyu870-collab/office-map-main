// @vitest-environment node
import { adminPermissions } from '@/src/lib/permissions/testing';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { POST, maxDuration as exportDuration } from './route';
import { maxDuration as interviewDuration } from '../interview/route';
import { maxDuration as planDuration } from '../plan/route';
import { maxDuration as generateDuration } from '../generate/route';
import { maxDuration as refineDuration } from '../refine/route';
import { maxDuration as downloadDuration } from '../download/route';
import { maxDuration as syncDuration } from '../sync/route';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), authority: vi.fn() }));
vi.mock('server-only', () => ({}));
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
const post = (body: unknown, authenticated = true) => POST(new Request('http://localhost/api/intelligence/pitch/v2/export', {
  method: 'POST',
  headers: authenticated ? { Authorization: 'Bearer test-session' } : {},
  body: JSON.stringify(body),
}));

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
});

it.each([
  ['interview', interviewDuration, 120], ['plan', planDuration, 120], ['generate', generateDuration, 120], ['refine', refineDuration, 120],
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
