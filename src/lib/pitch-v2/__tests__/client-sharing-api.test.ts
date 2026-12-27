// @vitest-environment node
import { clientCopyPlaceholder, colloquialRentFloorClauses, naturalRentFloorClauses } from '@/src/lib/shared-intelligence/delivery/client-copy.fixture';
import { adminPermissions } from '@/src/lib/permissions/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/src/app/api/intelligence/pitch/v2/projects/route';
import { CLIENT_SHARE_COPY_POLICY } from '@/src/lib/pitch-shared/workspace/share-access';
import { readV2ClientShare } from '@/src/lib/pitch-shared/workspace/sharing-v2';
import { layoutFixture } from '@/src/lib/pitch/fixtures/layouts';
import { DEFAULT_THEME } from '@/src/lib/pitch/design/theme';
import { DAYS_PER_RENT_MONTH, YUAN_PER_WAN } from '../cost-model';
import { createSampleSiteSelectionDeck } from '../sample-deck';

const mock = vi.hoisted(() => ({
  rpc: vi.fn(), verifyIdentity: vi.fn(), authority: vi.fn(), verifyAuthority: vi.fn(), audit: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: mock.rpc, from: () => ({ insert: mock.audit }) }) }));
vi.mock('@/src/lib/business-core', () => ({ verifyQueryIdentity: mock.verifyIdentity, loadDataAuthority: mock.authority }));
vi.mock('../server-data', () => ({ checkPitchAuthority: mock.verifyAuthority }));

const uuid = '11111111-1111-4111-8111-111111111111';
const session = '22222222-2222-4222-8222-222222222222';
const requestId = '33333333-3333-4333-8333-333333333333';
const second = '44444444-4444-4444-8444-444444444444';
const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
const sourceProject = { projectId: uuid, revision: 4 };
const ok = (data: unknown) => ({ abortSignal: () => Promise.resolve({ data, error: null }) });
const fail = (code: string) => ({ abortSignal: () => Promise.resolve({ data: null, error: { code } }) });

const fixture = layoutFixture('section-divider');
const approved = {
  ...fixture, title: '已核对的客户页', disclosure: 'client_approved', isTestData: false,
  sources: fixture.sources.map(source => ({ ...source, kind: 'record', recordId: 'approved-library-material' })),
};
const scene = {
  protocol: 'colliers-pitch/1', layoutId: 'section-divider', layoutVersion: 1,
  themeId: DEFAULT_THEME.id, themeVersion: DEFAULT_THEME.version, width: 13.333333, height: 7.5,
  elements: [{ kind: 'text', role: 'title', bold: true, text: approved.title, x: 1, y: 1, w: 8, h: 2 }],
};
const report = { projectVersion: 4, audienceAllowed: true, pages: [{ id: uuid, reasons: [] }] };
const stored = { slides: [{ id: uuid, content: approved, scene }], themes: [{ definition: DEFAULT_THEME }], media: [] };
const webp = 'data:image/webp;base64,AAAA';
const frozen = { format: 'pitch-v2-presentation/1', title: '客户稿', slides: [{
  id: uuid, title: '客户页', palette: { canvas: '#ffffff', ink: '#141517', accent: '#8b6239', line: '#ddd4c5', soft: '#faf8f4' },
  marks: [{ kind: 'image', box: { x: 0, y: 0, w: 960, h: 540 }, media: { src: webp, alt: '客户页' } }],
}] };

const reviewedSnapshot = (deck: object = frozen) =>
  ok({ status: 'ready', expiresAt, deck: { ...deck, clientCopyPolicy: CLIENT_SHARE_COPY_POLICY } });

function request(body: Record<string, unknown> = {}, { auth = true, origin }: { auth?: boolean; origin?: string } = {}) {
  return new Request('https://studio.example/api/intelligence/pitch/v2/projects?action=share_v2_create', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: 'Bearer fixture' }), ...(origin && { Origin: origin }) },
    body: JSON.stringify({ sourceProject, requestId, expiresInDays: 7, clientApproved: true, ...body }),
  });
}

beforeEach(() => {
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.example');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-only');
  mock.verifyIdentity.mockResolvedValue({ actorId: uuid, effectiveUserId: uuid, sessionId: session, expiresAt: Date.now() + 60_000 });
  mock.authority.mockResolvedValue({ permissions: adminPermissions, grants: ['query:catalog', 'export:internal'] });
  mock.verifyAuthority.mockResolvedValue(undefined);
  mock.audit.mockResolvedValue({ error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('V2 对客分享', () => {
  it('拒绝浏览器草稿和伪造的标记，只记录已核验账号的拒绝结果', async () => {
    expect((await POST(request({}, { auth: false }))).status).toBe(401);
    expect((await POST(request({}, { origin: 'https://unrelated.example' }))).status).toBe(403);
    expect((await POST(request({ clientApproved: false }))).status).toBe(403);
    const deck = { ...createSampleSiteSelectionDeck(), restrictedSource: undefined };
    expect((await POST(request({ deck }))).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(mock.audit).toHaveBeenCalledTimes(3);
    expect(mock.audit).toHaveBeenCalledWith(expect.objectContaining({ user_id: uuid, auth_session_id: session,
      action_type: 'PITCH_SHARE_CREATE', module: 'pitch', target_name: '客户分享链接',
      details: expect.objectContaining({ outcome: 'denied' }) }));
    expect(JSON.stringify(mock.audit.mock.calls)).not.toContain('sourceProject');
  });

  it.each(['内部 Colliers AI 成交', '普通销控', '测试素材'])('拒绝含 %s 的已保存项目', async source => {
    mock.rpc.mockImplementation((name, input) => {
      expect(name).toBe('pitch_studio_access');
      expect(input.p_input).toMatchObject({ action: 'export_eligibility', audience: 'client', projectId: uuid });
      return ok({ ...report, pages: [...report.pages, { id: second, reasons: [source === '测试素材' ? 'test_data' : 'internal_only'] }] });
    });
    expect((await POST(request())).status).toBe(403);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it('对比已批准的每一页、拒绝预览读取期间的素材替换', async () => {
    mock.rpc.mockReturnValueOnce(ok(report)).mockReturnValueOnce(ok({ ...stored, slides: [{ ...stored.slides[0], id: second }] }));
    expect((await POST(request())).status).toBe(409);
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });

  it.each([{ ...approved, disclosure: 'internal' }, fixture])('页面编号吻合也必须审核保存内容', async content => {
    mock.rpc.mockReturnValueOnce(ok(report)).mockReturnValueOnce(ok({ ...stored, slides: [{ ...stored.slides[0], content }] }));
    expect((await POST(request())).status).toBe(403);
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });

  it('服务端只为真实保存版本生成公开快照，重试传递相同请求 ID', async () => {
    const receipt = { id: uuid, expiresAt };
    const receipts = new Map<string, { id: string; expiresAt: string }>();
    mock.rpc.mockImplementation((name, args) => {
      if (name === 'pitch_studio_access') return ok(args.p_input.action === 'export_eligibility' ? report : stored);
      if (name === 'pitch_workspace_v2_share_read') return reviewedSnapshot();
      expect(args).toMatchObject({ p_request: requestId, p_project: uuid, p_revision: 4, p_days: 7 });
      const saved = receipts.get(args.p_request) ?? receipt;
      receipts.set(args.p_request, saved);
      return ok(saved);
    });
    const result = await POST(request());
    expect(result.status).toBe(201);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await result.json()).toEqual(receipt);
    expect(await (await POST(request())).json()).toEqual(receipt);
    expect(receipts.size).toBe(1);
    expect(mock.audit).not.toHaveBeenCalled();
    const write = mock.rpc.mock.calls.find(([name]) => name === 'pitch_workspace_v2_share_create')![1];
    expect(write.p_snapshot.clientCopyPolicy).toBe(CLIENT_SHARE_COPY_POLICY);
    expect(write.p_snapshot.slides[0].marks[0].media.src).toMatch(/^data:image\/webp;base64,/);
    expect(JSON.stringify(write.p_snapshot)).not.toContain('speakerNotes');
  });

  it('撤权与存储故障均不会发布快照', async () => {
    mock.rpc.mockReturnValueOnce(fail('42501'));
    expect((await POST(request())).status).toBe(403);
    mock.rpc.mockReturnValueOnce(fail('PGRST202'));
    expect((await POST(request())).status).toBe(503);
    mock.rpc.mockReturnValueOnce(ok({ status: 'unavailable' })).mockReturnValueOnce(reviewedSnapshot());
    await expect(readV2ClientShare(uuid)).resolves.toEqual({ status: 'unavailable' });
    await expect(readV2ClientShare(uuid)).resolves.toEqual({ status: 'ready', expiresAt, allowTourBooking: false, deck: frozen });
  });

  it('拒绝旧收件人分享动作', async () => {
    const invalid = new Request('https://studio.example/api/intelligence/pitch/v2/projects', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'share_create' }),
    });
    expect((await POST(invalid)).status).toBe(400);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});

it('签发从审核稿的可见条款与联系封底生成试算和预约能力，拒绝缺失的封底', async () => {
  const columns = ['候选楼宇', '面积（㎡）', '租期（月）', '租金（元/㎡/天）', '物业费（元/㎡/月）', '免租（月）', '年递增（%）', '装修（元/㎡）'];
  const rows = [['正大中心', 1200, 36, 10, 50, 2, 3, 300]];
  const categories = ['正大中心'];
  const recurring = (1200 * 10 * DAYS_PER_RENT_MONTH * (10 + 12 * 1.03 + 12 * 1.03 ** 2) + 1200 * 50 * 36) / YUAN_PER_WAN;
  const series = [{ name: '经常性支出', values: [recurring], unit: '万元' }, { name: '装修', values: [36], unit: '万元' }];
  const sourceIds = [approved.sources[0].id];
  const savedCost = {
    id: uuid,
    content: { ...approved, title: '三年租赁支出', blocks: [
      { kind: 'table', columns, rows, sourceIds },
      { kind: 'chart', chartType: 'stacked-column', categories, series, sourceIds },
    ] },
    scene: { ...scene, rendererVersion: 'pitch-scene/2', designVersion: 1, elements: [
      ...scene.elements,
      { kind: 'table', columns, rows, columnWidths: columns.map(() => 1.4), rowHeights: [.5, .5], x: 1, y: 3, w: 11.2, h: 1 },
      { kind: 'chart', chartType: 'stacked-column', categories, series, x: 1, y: 4.1, w: 10, h: 3.1 },
    ] },
  };
  const closing = { id: second, content: { ...approved, title: '联系项目顾问' }, scene };
  let slides = [savedCost];
  mock.rpc.mockImplementation((name, args) => {
    if (name === 'pitch_studio_access') return ok(args.p_input.action === 'export_eligibility'
      ? { ...report, pages: slides.map(({ id }) => ({ id, reasons: [] })) }
      : { ...stored, slides });
    if (name === 'pitch_workspace_v2_share_read') return reviewedSnapshot();
    expect(name).toBe('pitch_workspace_v2_share_create');
    expect(args.p_allow_tour_booking).toBe(true);
    expect(args.p_snapshot.tourBuildings).toEqual(['正大中心']);
    expect(args.p_snapshot.slides[0].reading).toContainEqual({ columns, rows: rows.map(row => row.map(String)) });
    expect(args.p_snapshot.slides[0].interaction).toMatchObject({ kind: 'cost-model', areaSqm: 1200 });
    expect(args.p_snapshot.slides[1].interaction).toEqual({ kind: 'closing-contact' });
    expect(JSON.stringify(args.p_snapshot)).not.toContain('speakerNotes');
    return ok({ id: uuid, expiresAt });
  });
  expect((await POST(request({ allowTourBooking: true }))).status).toBe(422);
  slides = [savedCost, closing as typeof savedCost];
  expect((await POST(request({ allowTourBooking: true }))).status).toBe(201);
});

it('密码不进入页面，客户 PDF 只取授权快照，关下载、过期及跨链接票据都不能读取', async () => {
  const { POST: unlock } = await import('@/src/app/api/intelligence/pitch/shared/[shareId]/unlock/route');
  const { GET: pdf } = await import('@/src/app/api/intelligence/pitch/shared/[shareId]/pdf/route');
  const { PDFDocument } = await import('pdf-lib');
  let snapshot = { ...frozen, access: { allowPdf: true } };
  const password = 'testing-7208';
  mock.rpc.mockImplementation((name, args) => {
    if (name === 'pitch_studio_access') return ok(args.p_input.action === 'export_eligibility' ? report : stored);
    if (name === 'pitch_workspace_v2_share_read') return ok({ status: 'ready', expiresAt, deck: snapshot });
    snapshot = args.p_snapshot;
    return ok({ id: uuid, expiresAt });
  });
  const receipt = await POST(request({ password, allowPdf: true }));
  expect(receipt.status).toBe(201);
  expect(JSON.stringify(snapshot)).not.toContain(password);
  const context = { params: Promise.resolve({ shareId: uuid }) };
  expect(await readV2ClientShare(uuid, request())).toEqual({ status: 'locked' });
  expect((await unlock(request({ password: 'incorrect' }), context)).status).toBe(403);
  expect((await pdf(request(), context)).status).toBe(403);
  const response = await unlock(request({ password }), context);
  expect(response.status).toBe(204);
  const cookie = response.headers.get('set-cookie')!;
  expect(cookie).toContain('HttpOnly');
  const reader = new Request('https://studio.example/', { headers: { cookie: cookie.split(';')[0] } });
  const ready = await readV2ClientShare(uuid, reader);
  expect(ready?.status).toBe('ready');
  expect(JSON.stringify(ready)).not.toMatch(/speakerNotes|access|password|digest|salt|clientCopyPolicy/);
  expect((await readV2ClientShare(second, reader))?.status).toBe('locked');
  const projected = new Request(reader, { headers: { cookie: cookie.split(';')[0], 'X-Colliers-Impersonate-User': uuid } });
  expect((await pdf(projected, context)).status).toBe(403);
  const file = await pdf(reader, context);
  expect(file.status).toBe(200);
  expect((await PDFDocument.load(await file.arrayBuffer())).getPageCount()).toBe(1);
  snapshot.access.allowPdf = false;
  expect((await pdf(reader, context)).status).toBe(403);
  mock.rpc.mockReturnValueOnce(ok({ status: 'ready', expiresAt: new Date(0).toISOString(), deck: snapshot }));
  expect(await readV2ClientShare(uuid, reader)).toEqual({ status: 'unavailable' });
});

it('rejects an unreviewed legacy WebP even when the reading copy has no confidential line', async () => {
  const { approvedReading } = await import('@/src/lib/pitch-shared/workspace/client-share-source');
  const { slideSceneSchema } = await import('@/src/lib/pitch/contracts/scene');
  const { renderScenePng } = await import('@/src/lib/pitch/render/svg');
  const { default: sharp } = await import('sharp');
  const { GET: pdf } = await import('@/src/app/api/intelligence/pitch/shared/[shareId]/pdf/route');
  const footer = naturalRentFloorClauses[2];
  const legacy = slideSceneSchema.parse({ ...scene, elements: [...scene.elements, {
    ...scene.elements[0], text: footer, role: 'body', purpose: 'footer', y: 6, h: 1,
  }] });
  const reading = approvedReading(legacy, approved.title, false);
  expect(reading).toEqual([]);
  const image = await sharp(await renderScenePng(legacy, DEFAULT_THEME, [])).webp().toBuffer();
  const deck = { ...frozen, access: { allowPdf: true }, slides: [{ ...frozen.slides[0], reading, marks: [{
    ...frozen.slides[0].marks[0], media: { src: 'data:image/webp;base64,' + image.toString('base64'), alt: '已核对的客户页' },
  }] }] };
  mock.rpc.mockReturnValue(ok({ status: 'ready', expiresAt, deck: { ...deck, clientCopyPolicy: 'client-copy/2' } }));
  expect(await readV2ClientShare(uuid)).toEqual({ status: 'unavailable' });
  const response = await pdf(request(), { params: Promise.resolve({ shareId: uuid }) });
  expect(response.status).toBe(403);
  expect((await response.arrayBuffer()).byteLength).toBe(0);

  // The current issuer checks the rendered footer before minting a reviewed snapshot.
  mock.rpc.mockClear().mockReturnValueOnce(ok(report)).mockReturnValueOnce(ok({
    ...stored, slides: [{ ...stored.slides[0], scene: legacy }],
  }));
  expect((await POST(request())).status).toBe(403);
  expect(mock.rpc).toHaveBeenCalledTimes(2);
});

it.each([...naturalRentFloorClauses, ...colloquialRentFloorClauses])('rejects a previously stored customer image with a natural rent floor (%s)', async text => {
  const withReading = (rows: string[][]) => ({ ...frozen, slides: [{
    ...frozen.slides[0], hasVisual: true, reading: [{ columns: ['楼宇', '报价'], rows }],
  }] });
  const clean = withReading([['北座', '挂牌报价 258 元'], ['市场', '市场均价 178 元']]);
  mock.rpc.mockReturnValueOnce(reviewedSnapshot(clean));
  const visible = await readV2ClientShare(uuid);
  expect(visible).toMatchObject({ status: 'ready', deck: clean });
  expect(JSON.stringify(visible)).not.toMatch(clientCopyPlaceholder);

  const tainted = withReading([...clean.slides[0].reading[0].rows, ['谈判参考', text]]);
  const check = async (deck: object) => {
    mock.rpc.mockReturnValueOnce(reviewedSnapshot(deck));
    const result = await readV2ClientShare(uuid);
    expect(result).toEqual({ status: 'unavailable' });
    expect(JSON.stringify(result)).not.toContain(text);
    expect(JSON.stringify(result)).not.toContain(webp);
  };
  await check(tainted);
  await check({ ...clean, title: text });
  await check({ ...clean, slides: [{ ...clean.slides[0], reading: [{ text }] }] });
});

it.each([...naturalRentFloorClauses, ...colloquialRentFloorClauses, '保密底价 328 万', '电话 138 1234 5678', '{{REDACTED_PRIVATE_2}}',
  '内部口播 356 万', '高力国际正式季度数据 · 2026Q2', 'Colliers Official Quarterly Data · 2026-Q2'])('拒绝出现在可见图层的 %s', async text => {
  const contaminated = { ...scene, elements: [{ ...scene.elements[0], text }] };
  mock.rpc.mockReturnValueOnce(ok(report)).mockReturnValueOnce(ok({ ...stored, slides: [{ ...stored.slides[0], scene: contaminated }] }));
  expect((await POST(request())).status).toBe(403);
  expect(mock.rpc).toHaveBeenCalledTimes(2);
});


it('重复请求返回旧快照时拒绝降级访问密码或 PDF 权限', async () => {
  mock.rpc.mockImplementation((name, args) => {
    if (name === 'pitch_studio_access') return ok(args.p_input.action === 'export_eligibility' ? report : stored);
    if (name === 'pitch_workspace_v2_share_read') return reviewedSnapshot();
    return ok({ id: uuid, expiresAt });
  });
  expect((await POST(request({ password: 'testing-7208' }))).status).toBe(409);
  expect((await POST(request({ allowPdf: true }))).status).toBe(409);
  mock.rpc.mockImplementation((name, args) => {
    if (name === 'pitch_studio_access') return ok(args.p_input.action === 'export_eligibility' ? report : stored);
    if (name === 'pitch_workspace_v2_share_read') return ok({ status: 'ready', expiresAt, deck: frozen });
    return ok({ id: uuid, expiresAt });
  });
  expect((await POST(request())).status).toBe(409);
});

it.each(['revoked', 'expired'] as const)('never returns slide bytes for a %s link', async status => {
  mock.rpc.mockReturnValueOnce(ok({ status, deck: frozen }));
  expect(await readV2ClientShare(uuid)).toEqual({ status });
});

it.each(['租户名单', 'Restricted tenant details', '受限租户明细', '内部口径', '***', '[已脱敏]'])('blocks a restricted mobile block before release (%s)', async text => {
  const deck = { ...frozen, slides: [{ ...frozen.slides[0], reading: [{ text }] }] };
  mock.rpc.mockReturnValueOnce(reviewedSnapshot(deck));
  expect(await readV2ClientShare(uuid)).toEqual({ status: 'unavailable' });
});
