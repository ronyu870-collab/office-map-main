// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { buildingId, dataAuthority, fixture, identity, requestFor, viewerId } from '@/src/features/colliers-ai/server/testFixture';
import { pitchPrepareRegeneration } from '@/src/components/pitch-v2/client';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { issuePitchSourceReceipt, readPitchSourceReceipt, retainVerifiedOfficialPitchPages } from '@/src/lib/pitch-v2/server-source-receipt';
import { signPitchEvidence } from '@/src/lib/pitch-v2/server-evidence-receipt';
import { pitchRetrievedEvidencePageId, pitchRetrievedEvidencePage, refreshLegacyEvidencePage } from '@/src/lib/pitch-v2/retrieved-evidence-page';
import { createPitchDataPort } from '@/src/lib/pitch-v2/server-data';
import { isPlausiblePitchImage } from '@/src/lib/pitch-v2/image-source';
import { PITCH_REGENERATION_DECODED_BYTES, PITCH_REGENERATION_GZIP_MEDIA_TYPE, PITCH_REGENERATION_WIRE_BYTES,
  PITCH_SINGLE_PAGE_REQUEST_BYTES } from '@/src/lib/pitch-v2/regeneration-transport';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';
import type { AuthorizedPitchPhoto } from '@/src/lib/pitch-v2/authorized-photos';
import { POST } from './route';

const { create, readPhotos, getSession } = vi.hoisted(() => ({ create: vi.fn(), readPhotos: vi.fn(), getSession: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: create }));
vi.mock('@/src/lib/pitch-v2/authorized-photos', () => ({ readAuthorizedPitchPhotos: readPhotos }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { auth: { getSession } } }));
const url = '/api/intelligence/pitch/v2/generate-slide';
const jobId = 'ec76cf76-ddc2-497f-97c0-cc26e071f109';
const page = { index: 2, pageId: 'page3', title: '租金', source: '报价需要核实' };
const copy = { title: '核实报价', points: [{ heading: '租金', body: '先确认报价日期' }] };
let db: ReturnType<typeof fixture>;
const provider = vi.fn<typeof fetch>();
beforeEach(() => {
  db = fixture();
  create.mockReset().mockReturnValue(db.client);
  readPhotos.mockReset().mockResolvedValue([]);
  getSession.mockReset().mockResolvedValue({ data: { session: {
    access_token: requestFor(url).headers.get('authorization')!.slice(7),
  } }, error: null });
  vi.stubGlobal('fetch', provider.mockReset());
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'fixture-public');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'test-audit');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', 'c'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'd'.repeat(64));
  vi.stubEnv('DEEPSEEK_API_KEY', 'fixture');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('单页使用 Pro 原生 JSON，按次预占和结算，结果绑定服务端请求页', async () => {
  provider.mockResolvedValue(Response.json({ id: 'mock', model: 'fixture', created: 1,
    choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(copy) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } }));
  const response = await POST(requestFor(url, page));
  expect(await response.json()).toEqual({ index: 2, pageId: 'page3', copy });
  expect(JSON.parse(String(provider.mock.calls[0][1]?.body))).toMatchObject({
    model: 'deepseek-v4-pro', response_format: { type: 'json_object' },
  });
  expect(db.calls.filter(call => call.name === 'pitch_model_budget').map(call => call.args.p_action)).toEqual(['reserve', 'settle']);
});
it('拒绝未登录、越界请求及模型急停', async () => {
  expect((await POST(requestFor(url, page, { signed: false }))).status).toBe(401);
  expect((await POST(requestFor(url, { ...page, index: 120 }))).status).toBe(400);
  db.control.paused = true;
  expect((await POST(requestFor(url, page))).status).toBe(403);
  db.control.paused = false;
  db.settings.pitchExternalAi = false;
  expect((await POST(requestFor(url, page))).status).toBe(429);
  expect(provider).not.toHaveBeenCalled();
});

it('单页校验失败只纠偏一次，失败原因可供画布重试', async () => {
  provider.mockImplementation(async () => Response.json({ id: 'mock', model: 'fixture', created: 1,
    choices: [{ index: 0, message: { role: 'assistant', content: '{"points":[]}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } }));
  const response = await POST(requestFor(url, page));
  expect(await response.json()).toMatchObject({ pageId: page.pageId, index: page.index, generationStatus: 'failed',
    failureMessage: expect.stringMatching(/核对|重试/) });
  expect(provider).toHaveBeenCalledTimes(2);
  expect(db.calls.find(call => call.name === 'record_ai_trace_v1')?.args.p_run).toMatchObject({
    request_kind: 'ppt_generate', selected_model: 'deepseek-v4-pro', provider: 'deepseek', status: 'failed',
    slide_count: 1, failed_slide_count: 1, retry_count: 1, estimated_usd: expect.any(Number),
    retry_reasons: ['retry', 'failed'].map(event => ({ event, page_number: 3, page_id: 'page3', reason: 'schema_invalid' })),
  });
  expect(provider.mock.calls[1][1]?.body).not.toEqual(provider.mock.calls[0][1]?.body);
});

it('整份大纲仅生成当前页并返回可落盘的成稿，保留前后页语境', async () => {
  const slides = Array.from({ length: 12 }, (_, index) => ({ id: 'p' + index, title: '第' + (index + 1) + '页培训',
    purpose: '统一入职培训安排', kind: 'key-points', variant: 'anchor-split' }));
  const plan = { scenario: 'general-business', title: '新人培训', themeId: 'warm-atelier', language: 'zh',
    clientSummary: '明确签到安排', prompt: '入职培训由行政组核对签到表。', authoring: 'guided', pageCount: 12,
    assumptions: { areaSqm: 1, termMonths: 1, depositMonths: 0, fitOutPerSqm: 0 },
    slides, candidates: [], dataNotes: [], engineMode: 'structured' };
  provider.mockImplementation(async () => Response.json({ id: 'mock', model: 'fixture', created: 1,
    choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ pages: [{
      pageId: 'p6', points: [{ heading: '培训签到', body: '行政组核对签到表。' }],
    }] }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } }));
  const response = await POST(requestFor(url, { plan, jobId, index: 6, pageId: 'p6', used: [] }));
  const output = await response.json();
  expect(response.status, JSON.stringify(output).slice(0, 180)).toBe(200);
  expect(output.slides).toMatchObject([{ id: 'p6', kind: 'key-points', points: [{ body: '行政组核对签到表。' }] }]);
  expect(provider).toHaveBeenCalledOnce();
  expect(db.calls.find(call => call.name === 'record_ai_trace_v1')?.args.p_run).toMatchObject({
    job_id: jobId, expected_slide_count: 12, slide_count: 1,
    page_results: [{ page_number: 7, status: 'ok', retried: false }],
  });
  const data = JSON.parse(JSON.parse(String(provider.mock.calls[0][1]?.body)).messages.at(-1).content);
  expect(data.pages).toMatchObject([{ pageId: 'p6' }]);
  expect(JSON.stringify(data.storyline)).toContain('第6页培训');
  expect(JSON.stringify(data.storyline)).toContain('第8页培训');
});

it('重排前核验锁页，拒绝无登录或恶意替换回执', async () => {
  const { plan, deck } = createPitchPreset('law-firm');
  const revised = { ...plan, candidates: [] };
  const retained = { ...deck, slides: [{ ...deck.slides[0], locked: true }] };
  const prepare = { plan: revised, operation: 'prepare-regeneration', retainedDeck: retained };
  expect((await POST(requestFor(url, prepare, { signed: false }))).status).toBe(401);
  const response = await POST(requestFor(url, prepare));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ prepared: true });
  const forged = issuePitchSourceReceipt(retained, revised, { buildingIds: [], topics: ['transactions'] }, 'other-actor');
  expect((await POST(requestFor(url, { ...prepare, retainedDeck: forged }))).status).toBe(409);
  expect(provider).not.toHaveBeenCalled();
});

function mockAuthorizedBuildingCatalog() {
  const previous = db.client.from.bind(db.client);
  db.client.from = ((table: string) => {
    if (!['buildings', 'building_metrics', 'quarterly_submissions'].includes(table)) return previous(table);
    const query = {
      select: () => query, in: () => query, eq: () => query, is: () => query, order: () => query, range: () => query, not: () => query,
      abortSignal: async () => ({ error: null, data: table === 'buildings' ? db.catalogBuildings.map(building => ({ ...building, grade: 'A' })) : [] }),
    };
    return query;
  }) as typeof db.client.from;
}

it('认证回放旧版签名资料，允许重排其他页，拒绝篡改标题和正文、他人回执及已变更来源', async () => {
  mockAuthorizedBuildingCatalog();
  db.settings.marketValues = () => ({ netEffectiveRent: '210' });
  const { plan, deck } = createPitchPreset('law-firm', 'zh');
  const period = '2026-Q2';
  const source = '高力国际北京写字楼正式季度统计';
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const version = hash([
    hash([{ label: '北京净有效租金', value: '210 元/㎡/月', source, period }, []]),
    hash([{ label: '北京空置率', value: '12%', source, period }, []]),
  ]);
  const reference = signPitchEvidence({ request: { tool: 'quarterly_market', submarkets: ['北京'], period },
    version, permissionRevision: dataAuthority.permissionRevision }, buildingId);
  const legacy: PitchSlide = { id: pitchRetrievedEvidencePageId(reference), kind: 'freeform', variant: 'open-story',
    title: '季度行情', sourceNote: source, locked: true, speakerNotes: '与客户核对租金口径',
    sections: [{ heading: '北京净有效租金', body: '2026-Q2 · 210 元/㎡/月' }, { heading: '北京空置率', body: '2026-Q2 · 12%' }],
  };
  const revised = { ...plan, title: '调整其他页', candidates: [],
    slides: [{ id: legacy.id, kind: legacy.kind, variant: legacy.variant, title: legacy.title, purpose: '保留原稿' }, ...plan.slides],
  };
  const retained = issuePitchSourceReceipt({ ...deck, slides: [legacy] }, revised, {
    buildingIds: [], topics: [], retrievedEvidence: [reference],
  }, buildingId);
  const ports = createPitchDataPort({ client: db.client, userClient: db.client, actor: identity(),
    authority: { ...dataAuthority, source: 'pitch' }, request: requestFor(url) });
  const authenticatedFacts = await ports.replayEvidence!(reference);
  expect(refreshLegacyEvidencePage(legacy, pitchRetrievedEvidencePage(reference, authenticatedFacts, 'zh'))).toBeDefined();
  const prepare = (patch: Partial<typeof legacy> = {}, actor = buildingId) => POST(requestFor(url, {
    operation: 'prepare-regeneration', plan: revised, retainedDeck: { ...retained, slides: [{ ...retained.slides[0], ...patch }] },
  }, { actor }));
  const response = await prepare();
  expect(response.status, await response.clone().text()).toBe(200);
  const prepared = await response.json();
  expect(prepared).toMatchObject({ prepared: true, refreshed: [{ id: legacy.id, locked: true, provenance: 'official_locked',
    sourceKind: 'market', sourcePeriods: [period], speakerNotes: legacy.speakerNotes, sections: legacy.sections }] });
  expect(prepared.sourceReceipt).not.toBe(retained.sourceReceipt);
  const refreshed = { ...retained, sourceReceipt: prepared.sourceReceipt, slides: prepared.refreshed };
  expect(retainVerifiedOfficialPitchPages(refreshed, readPitchSourceReceipt(refreshed, buildingId))).toBe(refreshed);
  const forgedNote = await prepare({ sourceNote: '北京净有效租金为 88 元' });
  expect(forgedNote.status).toBe(200);
  expect(await forgedNote.json()).toEqual(prepared);
  expect((await prepare({ title: '其他季度行情' })).status).toBe(409);
  expect((await prepare({ sections: [{ heading: '北京净有效租金', body: '2026-Q2 · 88 元/㎡/月' }] })).status).toBe(409);
  expect((await prepare({}, viewerId)).status).toBe(409);
  db.settings.marketValues = () => ({ netEffectiveRent: '211' });
  expect((await prepare()).status).toBe(409);
  expect(provider).not.toHaveBeenCalled();
});

it('真实预检往返传输四张约 1.15 MiB 内嵌图，保留权威签名和图库撤权检查', async () => {
  mockAuthorizedBuildingCatalog();
  const size = 550;
  const photos = await Promise.all(Array.from({ length: 4 }, async () => {
    const image = await sharp(randomBytes(size * size * 3), { raw: { width: size, height: size, channels: 3 } })
      .png({ compressionLevel: 0 }).toBuffer();
    const src = 'data:image/png;base64,' + image.toString('base64');
    expect(src.length).toBeGreaterThan(1_200_000);
    expect(isPlausiblePitchImage(src)).toBe(true);
    return { src, alt: '合成写字楼实景', buildingId };
  }));
  const authorized: AuthorizedPitchPhoto[] = photos.map(({ src }, index) => ({
    id: 'image-' + index, buildingId, buildingName: '合成金融大厦', caption: '合成实景', dataUrl: src,
  }));
  readPhotos.mockResolvedValue(authorized);
  const { plan, deck } = createPitchPreset('law-firm', 'zh');
  const fact = { label: '资料', value: '批准版本' };
  const gallery: PitchSlide = { id: 'locked-gallery', kind: 'monograph-spread', variant: 'detail-pair',
    title: '合成金融大厦', image: photos[0], detailLeft: photos[1], detailRight: photos[2], facts: [fact, fact, fact, fact],
    locked: true, provenance: 'official_locked', sourceKind: 'building',
  };
  const cover: PitchSlide = { id: 'locked-opening', kind: 'cover', variant: 'minimal-center', title: '已确认的开篇',
    recommendation: '先核对楼宇条件', image: photos[3], locked: true };
  const revised = { ...plan, candidates: [{ id: buildingId, name: gallery.title, submarket: '金融街', photoSrc: photos[0].src,
    matchStatus: 'pinned' as const, matchReason: '已选楼宇' }],
    slides: [cover, gallery].map(({ id, kind, variant, title }) => ({ id, kind, variant, title, purpose: '保留原稿', locked: true as const })) };
  const retained = issuePitchSourceReceipt({ ...deck, slides: [cover, gallery] }, revised, { buildingIds: [buildingId], topics: [] }, buildingId);
  const originalBytes = Buffer.byteLength(JSON.stringify({ operation: 'prepare-regeneration',
    plan: { ...revised, candidates: [] }, retainedDeck: retained }));
  expect(originalBytes).toBeGreaterThan(PITCH_REGENERATION_WIRE_BYTES);
  provider.mockImplementation(async (input, init) => {
    expect(input).toBe(url);
    const body = init?.body;
    expect(body).toBeInstanceOf(Blob);
    expect((body as Blob).size).toBeLessThan(PITCH_REGENERATION_WIRE_BYTES);
    expect(new Headers(init?.headers).get('content-type')).toBe(PITCH_REGENERATION_GZIP_MEDIA_TYPE);
    return POST(new Request('https://example.test' + input, init));
  });
  const signal = new AbortController().signal;
  await expect(pitchPrepareRegeneration(revised, retained, signal)).resolves.toBe(retained);
  expect(readPhotos).toHaveBeenCalledOnce();
  const changed = { ...retained, slides: [cover, { ...gallery, detailRight: photos[3] }] };
  await expect(pitchPrepareRegeneration(revised, changed, signal)).rejects.toMatchObject({ status: 409 });
  readPhotos.mockResolvedValue(authorized.slice(0, 3));
  await expect(pitchPrepareRegeneration(revised, retained, signal)).rejects.toMatchObject({ status: 409 });
  const owned = { ...retained, slides: [{ ...cover, image: { src: photos[3].src, alt: '自有封面', origin: 'client-upload' as const } }, ...retained.slides.slice(1)] };
  await expect(pitchPrepareRegeneration(revised, owned, signal)).resolves.toBe(owned);
}, 15000);

it('保留普通请求大小限制，压缩格式只接收预检且限制解压大小', async () => {
  const { plan, deck } = createPitchPreset('law-firm');
  const retainedDeck = { ...deck, slides: [{ ...deck.slides[0], locked: true }] };
  const json = JSON.stringify({ operation: 'prepare-regeneration', plan, retainedDeck });
  const headers = requestFor(url).headers;
  const post = (body: BodyInit) => POST(new Request('https://example.test' + url, { method: 'POST', headers, body }));
  expect((await post(json + ' '.repeat(PITCH_SINGLE_PAGE_REQUEST_BYTES))).status).toBe(400);
  headers.set('content-type', PITCH_REGENERATION_GZIP_MEDIA_TYPE);
  expect((await post(new Uint8Array(gzipSync(JSON.stringify(page))))).status).toBe(400);
  expect((await post(new Uint8Array(gzipSync(json + ' '.repeat(PITCH_REGENERATION_DECODED_BYTES))))).status).toBe(400);
  expect(provider).not.toHaveBeenCalled();
});
