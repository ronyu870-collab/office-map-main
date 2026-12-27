// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { POST as refine } from '@/src/app/api/intelligence/pitch/v2/refine/route';
import { POST as planRequest } from '@/src/app/api/intelligence/pitch/v2/plan/route';
import { POST as generate } from '@/src/app/api/intelligence/pitch/v2/generate-slide/route';
import { POST as download } from '@/src/app/api/intelligence/pitch/v2/download/route';
import { POST as direct } from '@/src/app/api/intelligence/pitch/v2/export/route';
import { permissionFixture } from '@/src/lib/permissions/testing';
import * as quarterly from '@/src/lib/quarterly-research/reading/officialReport';
import type { PitchContext } from '@/src/lib/pitch-shared/data/store';
import { publicationView, researchView, type PublicationUnit } from '@/src/lib/quarterly-research/readingView';
import { generateDeckFromOutline } from '../generator';
import { pitchOutlinePlanSchema } from '../outline-types';
import { runPitchDeckPages } from '../per-slide-runner';
import { resolvePitchHandoff, type HandoffRequest } from '../server-handoff';
import type { PitchDataPort } from '../server-data';
import { readPitchSourceReceipt } from '../server-source-receipt';
import { assertHandoffReplay } from '../source-replay';
import { auditPitchDeck } from '../visual-audit';

const testContext = vi.hoisted(() => ({
  actorId: 'dddddddd-1111-4111-8111-dddddddddddd', ports: vi.fn(), external: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/intelligence/aiTrace', () => ({
  startAiTrace: () => ({ target: vi.fn(), result: vi.fn(), retry: vi.fn(), fail: vi.fn() }),
}));
vi.mock('../http', async original => {
  const actual = await original<typeof import('../http')>();
  return {
    ...actual,
    pitchWriting: () => testContext.external, pitchBriefWriting: () => testContext.external,
    pitchEvidenceDirection: () => testContext.external,
    withPitchRequest: (handler: (context: unknown, summarize: () => void) => Promise<Response>) => async (request: Request) => {
      try {
        return await handler({ request, client: {}, actor: { actorId: testContext.actorId },
          authority: { permissionRevision: 'fixture' }, ports: testContext.ports }, () => {});
      } catch (error) {
        return actual.pitchFailure(error);
      }
    },
  };
});

const { actorId } = testContext;
const sessionId = 'dddddddd-1111-4111-8111-eeeeeeeeeeee';
const access = { role: 'admin', revision: 'a', ppt: true, grants: ['query:quarter', 'export:internal'] };
const rpc = vi.fn((name: string) => ({ abortSignal: async () => ({
  data: name === 'pitch_query_authority' && !access.ppt ? { allowed: false } : {
    allowed: true, access_policy: 'unified-role/1', permission_context: permissionFixture(), policy_version: 'fixture/1',
    actor_id: actorId, effective_user_id: actorId, session_id: sessionId, permission_revision: access.revision.repeat(64),
    capabilities: access.grants, fields: ['totalArea', 'vacantArea', 'netEffectiveRent'],
    all_submarkets: true, submarkets: [], all_buildings: true, building_ids: [],
  }, error: null,
}) }));
const ctx = (): PitchContext => ({
  identity: { actorId, effectiveUserId: actorId, sessionId, expiresAt: Date.now() + 60_000 },
  signal: AbortSignal.timeout(60_000),
  client: { rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: access.role } }) }) }) }),
    auth: { admin: { getUserById: async () => ({ data: { user: { id: actorId, app_metadata: {} } } }) } },
  },
} as unknown as PitchContext);
const readHandoff = (input: HandoffRequest) => resolvePitchHandoff(ctx(), input);
const ports = { readHandoff } as PitchDataPort;
const post = (handler: typeof download, body: unknown) => handler(new Request('https://example.test/pitch', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}));
async function success(response: Response) {
  expect(response.status, response.ok ? undefined : await response.clone().text()).toBe(200);
  return response;
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'publication-test-only');
  testContext.external.mockReset();
  testContext.ports.mockReturnValue(ports);
  Object.assign(access, { role: 'admin', revision: 'a', ppt: true, grants: ['query:quarter', 'export:internal'] });
});
afterEach(() => { vi.unstubAllEnvs(); });

function request(unit: PublicationUnit, edition: '2026Q2' | '2026Q3' = '2026Q3') {
  const filters: Record<string, string> = {};
  if (unit === 'scatter' || unit === 'vacancy') filters.area = '金融街';
  if (unit === 'scatter') filters.peer = 'CBD';
  if (unit === 'forecast') filters.scope = 'a';
  return { source: { kind: 'quarterly-research' as const, edition, view: publicationView(unit, filters) } };
}

async function create(unit: PublicationUnit, edition?: '2026Q2' | '2026Q3') {
  const handoff = request(unit, edition);
  const plan = pitchOutlinePlanSchema.parse(await (await success(await post(planRequest, {
    prompt: '本季研究', authoring: 'guided', handoff, pageCount: 12,
  }))).json());
  expect(plan).toMatchObject({ scenario: 'quarterly-brief', pageCount: 1, modelWithheld: true, handoff });
  expect(plan.slides).toHaveLength(1);
  const checkpoint = vi.fn();
  const deck = await runPitchDeckPages({ plan, signal: AbortSignal.timeout(10_000), checkpoint,
    generate: async input => (await success(await post(generate, input))).json() });
  expect(checkpoint).toHaveBeenCalledTimes(1);
  expect(deck).toMatchObject({ restrictedSource: true, modelWithheld: true, handoffFingerprint: plan.handoffFingerprint });
  expect(deck.slides).toHaveLength(1);
  expect(deck.slides[0].provenance).toBe('unverified');
  expect(readPitchSourceReceipt(deck, actorId)).toMatchObject({ handoff, handoffPageIds: [deck.slides[0].id] });
  expect(testContext.external).not.toHaveBeenCalled();
  return { plan, deck, format: 'pptx' };
}

describe('正式季报单页移交、生成和下载', () => {
  it.each(['current-supply', 'vacancy', 'scatter', 'industry', 'supply', 'rent-vacancy', 'absorption', 'forecast'] as const)(
    '%s 经工作台逐页生成和内部复核，只导出一页完整 PPTX', async unit => {
      const input = await create(unit);
      const { deck } = input;
      const slide = deck.slides[0];
      expect(auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
      expect((await post(direct, { deck, format: 'pptx', edition: 'client' })).status).toBe(409);
      expect((await post(direct, { deck, format: 'pptx' })).status).toBe(409);
      expect((await post(download, { ...input, edition: 'client' })).status).toBe(400);
      const response = await success(await post(download, input));
      const bytes = await response.arrayBuffer();
      const zip = await JSZip.loadAsync(bytes);
      expect(zip.file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(1);
      const xml = await zip.file('ppt/slides/slide1.xml')!.async('string');
      expect(xml).not.toMatch(/official_locked|示意|待核|[?&]token=|blob:/i);
      const visible = xml.replace(/<[^>]+>|\s/g, '');
      expect(visible).toContain('北京写字楼市场研究报告');
      expect(visible).not.toMatch(/20\d{2}Q[1-4][:：]|P\d+\/S\d+/i);
      if (unit === 'scatter') {
        expect(xml).toContain('金融街');
        expect(xml).toContain('351.1');
        expect(xml).toContain('8.4');
        const shapes = xml.match(/<p:sp>[\s\S]*?<\/p:sp>/g) ?? [];
        const focused = shapes.findIndex(shape => shape.replace(/<[^>]+>|\s/g, '') === '3金融街');
        expect(focused).toBeGreaterThan(0);
        expect(shapes[focused]).toContain('b="1"');
        const accent = shapes[focused].match(/<a:srgbClr val="([A-Fa-f0-9]+)"/)?.[1];
        expect(accent).toBeTruthy();
        const points = shapes.filter(shape => shape.includes('prst="ellipse"'));
        expect(points).toHaveLength(8);
        expect(points.filter(shape => shape.includes('val="' + accent + '"'))).toEqual([points[2]]);
        expect(slide).toMatchObject({ chart: { type: 'scatter', focusIndex: 2 } });
      } else if (['industry', 'rent-vacancy', 'supply'].includes(unit)) {
        expect(slide).toMatchObject({ kind: 'comparison', variant: 'matrix-table' });
        expect(xml).toContain('<a:tbl>');
        if (unit === 'industry') {
          expect(xml).toContain('不含续租');
          expect(xml).toContain('前三季度');
          const copy = xml.replace(/<[^>]+>|\s/g, '');
          for (const item of ['互联网科技31', '金融20', '专业服务15', '制造业8', '广告媒体/娱乐出版5',
            '医疗健康6', '政府及公用事业5', '能源化工4', '其他6']) expect(copy).toContain(item);
        }
        if (unit === 'supply') expect(xml).toContain('—');
      } else {
        const charts = zip.file(/^ppt\/charts\/chart\d+\.xml$/);
        expect(charts).toHaveLength(1);
        const chart = await charts[0].async('string');
        expect(chart).toContain('<c:barChart>');
        expect(chart).toContain(unit === 'current-supply' || unit === 'forecast' ? 'val="col"' : 'val="bar"');
        if (unit === 'current-supply') {
          expect(chart).toContain('56.9');
          expect(chart).toContain('15.1');
          expect(chart).toMatch(/<c:min val="0"/);
          expect(chart).toContain('val="clustered"');
          expect(xml.replace(/<[^>]+>|\s/g, '')).toContain('万㎡');
        }
      }
    });

  it('绑定期次、图、筛选和权限版本，在生成和下载前重验，个人模式不可使用', async () => {
    const input = await create('scatter');
    const { plan, deck } = input;
    const q2 = request('scatter', '2026Q2');
    const changed = request('scatter');
    changed.source.view = publicationView('scatter', { area: 'CBD', peer: '金融街' });
    for (const handoff of [q2, changed, request('industry')]) {
      await expect(generateDeckFromOutline({ ...plan, handoff }, ports)).rejects.toThrow('PITCH_HANDOFF_CHANGED');
    }
    await expect(generateDeckFromOutline(plan, ports, { personalOnly: true })).rejects.toThrow('QUERY_DENIED');
    const altered = structuredClone(deck);
    if (altered.slides[0].kind === 'chart-insight') altered.slides[0].chart.focusIndex = 0;
    expect((await post(download, { ...input, deck: altered })).status).toBe(409);
    access.revision = 'b';
    expect((await post(download, input)).status).toBe(409);
    access.revision = 'a';
    access.ppt = false;
    expect((await post(download, input)).status).toBe(403);
    access.ppt = true;
    access.role = 'editor';
    expect((await post(download, input)).status).toBe(403);
    access.role = 'admin';
    access.grants = ['query:quarter'];
    expect((await post(download, input)).status).toBe(403);
  });

  it('移除客户端外部 AI 限制也不能发起季报模型改稿', async () => {
    const { deck } = await create('industry');
    const response = await post(refine, {
      deck: { ...deck, modelWithheld: undefined }, activeSlideId: deck.slides[0].id, scope: 'deck', instruction: '改写所有标题',
    });
    expect(response.status).toBe(403);
    expect(testContext.external).not.toHaveBeenCalled();
  });

  it('即使数值不变，正式租金口径修订后也必须重新引用', async () => {
    const input = await create('scatter');
    const report = await quarterly.buildOfficialReport('2026Q3');
    const revised = vi.spyOn(quarterly, 'buildOfficialReport').mockResolvedValue({
      ...report, rentDefinition: report.rentDefinition + '（修订）',
    });
    try {
      await expect(generateDeckFromOutline(input.plan, ports)).rejects.toThrow('PITCH_HANDOFF_CHANGED');
      expect((await post(download, input)).status).toBe(409);
    } finally {
      revised.mockRestore();
    }
  });

  // 用 cd31269d 按同一组模拟权限和选图生成，防止改动前后共用新逻辑而漏检旧稿。
  const legacy = {
    classic: ['d657723d45d02bf796559d65c8b3ee02606fba923d65c290067acbb7a444e302',
      '76e9f1c1159df1958f2d1015283edb1868dc36033af39fca351f94dc345caef4'],
    flagship: ['19e7f2fcc1624a886336b3e76f1dcc1ed59a8b9aa93c577b76cecadb876d2a51',
      '0fcc462f57bc874273454dcf10ccfa0d2e43581182117fc3a97720c5df660bc7'],
  };
  it.each(['classic', 'flagship'] as const)('保留 %s 旧提案指纹与兼容指纹回读', async reader => {
    const handoff = { source: { kind: 'quarterly-research' as const, edition: '2026Q3' as const,
      view: researchView(reader, reader === 'classic' ? '?section=overview' : '?section=scene-spatial') } };
    const current = await readHandoff({ handoff });
    expect(current.compactPages).toBeUndefined();
    expect(current.pages.length).toBeGreaterThan(0);
    expect([current.fingerprint, current.compatibleFingerprint]).toEqual(legacy[reader]);
    for (const handoffFingerprint of legacy[reader]) {
      const plan = pitchOutlinePlanSchema.parse({ handoff, handoffFingerprint, title: '已有提案', prompt: '旧稿',
        clientSummary: '季报', engineMode: 'structured', themeId: 'pine-editorial',
        assumptions: { areaSqm: 1, termMonths: 1, fitOutPerSqm: 0, depositMonths: 0 },
        candidates: [], dataNotes: [], slides: current.pages.map(({ id, kind, variant, title }) => ({
          id, kind, variant, title, purpose: '市场概况', handoffEvidence: true,
        })) });
      expect(() => assertHandoffReplay(plan, current)).not.toThrow();
    }
  });
});
