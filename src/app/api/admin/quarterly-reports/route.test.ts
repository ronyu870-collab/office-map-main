// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isProjectedFixture, simulationFixture, simulatedEmployee, withProjectionFixture, type ClientFixtureOptions } from '@/src/lib/permissions/testing';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import type { QuarterlyReportAdminPayload, QuarterlyReportPublication } from '@/src/lib/quarterly-research/publicationTypes';
import type { ResearchEditionId } from '@/src/config/quarterlyResearch';
import { GET, PATCH, POST } from './route';
import { GET as readQuarter, HEAD as checkQuarter } from '../../quarterly-research/v2/route';

const quarter = '2026Q4';
const snapshotId = '6b434de8-ba58-47bc-855a-6caad7822a8a';
const buildingA = {
  building_id: 'a311d32d-aaa3-4a20-8e63-a555338f6645', name: '甲楼', grade: 'P', submarket: 'CBD',
  district: '朝阳区', total_area: 100, net_effective_rent: 100, vacancy_rate: .1, vacant_area: 10,
};
const buildingB = {
  ...buildingA, building_id: 'b1575ba4-657f-4718-9fad-ebb754d411fa', name: '乙楼', grade: 'B', submarket: '金融街',
  district: '西城区', total_area: 300, net_effective_rent: 200, vacancy_rate: .3, vacant_area: null,
};
const fixture = {
  sourceSnapshotId: snapshotId,
  sourceFingerprint: 'a'.repeat(64),
  current: [buildingA, buildingB],
  previous: [
    { ...buildingA, net_effective_rent: 90, vacancy_rate: .05, vacant_area: 5 },
    { ...buildingB, net_effective_rent: 180, vacancy_rate: .2, vacant_area: 60 },
  ],
};
type Row = Record<string, unknown>;
type Role = 'admin' | 'editor' | 'viewer';

class PublicationQuery {
  constructor(private readonly rows: Row[]) {}
  pending?: { kind: 'insert' | 'update'; values: Row };
  filters: Array<(item: Row) => boolean> = [];
  withPreviousIntro = false;

  select(fields = '') {
    this.withPreviousIntro = fields.includes('previous_intro:snapshot_payload->>intro');
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push(row => row[column] === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push(row => values.includes(row[column]));
    return this;
  }
  update(values: Row) {
    this.pending = { kind: 'update', values };
    return this;
  }
  insert(values: Row) {
    this.pending = { kind: 'insert', values };
    return this;
  }
  async order() {
    return { data: this.rows.filter(row => this.filters.every(matches => matches(row))), error: null };
  }
  async maybeSingle() {
    const found = this.rows.find(row => this.filters.every(matches => matches(row)));
    if (!this.pending) {
      const snapshot = found?.snapshot_payload as { intro?: string } | undefined;
      const data = found && this.withPreviousIntro ? { ...found, previous_intro: snapshot?.intro ?? null } : found ?? null;
      return { data, error: null };
    }
    const { kind, values } = this.pending;
    if (kind === 'update' && !found) return { data: null, error: null };
    expect(this.rows).toBe(drafts);
    expect(values).not.toHaveProperty('visibility');
    const saved: Row = {
      id: '1e6eeaf8-65e7-4c07-a39f-9e1827285e2c',
      subtitle: '', executive_summary: '', commentary_markdown: '',
      cover_image_url: null, cover_storage_path: null, visibility: 'draft', published_at: null,
      ...found,
      ...values,
      updated_at: new Date(1700000000000 + tick++).toISOString(),
    };
    saved.published_at = saved.visibility === 'draft' ? null : saved.updated_at;
    if (found) this.rows.splice(this.rows.indexOf(found), 1, saved);
    else this.rows.push(saved);
    return { data: saved, error: null };
  }
}

let publications: Row[];
let drafts: Row[];
let tick: number;
let source: typeof fixture | null;
const storage = {
  upload: vi.fn(),
  remove: vi.fn(),
  createSignedUrl: vi.fn(),
};

vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options?: ClientFixtureOptions) => ({
    auth: { getUser: async (role: string) => ({ data: { user: { id: role, app_metadata: {} } }, error: null }) },
    storage: { from: () => storage },
    rpc: withProjectionFixture(options, async (name: string, params: Row) => {
      const role = isProjectedFixture(options) ? 'editor' : await options?.accessToken?.() as Role | undefined;
      if (name === 'unified_permission_context') {
        return {
          data: role ? {
            role, active: true, aiPaused: false, budgetExhausted: false,
            config: { module_flags: DEFAULT_SYSTEM_CONFIG.module_flags, role_ai_policy: DEFAULT_SYSTEM_CONFIG.role_ai_policy },
          } : null,
          error: null,
        };
      }
      if (role !== 'admin') throw new Error('Administrative source used without a caller-scoped JWT');
      switch (name) {
        case 'quarterly_research_available_quarters_v1': return {
          data: [quarter, '2026Q3', '2026Q2'].map(quarterKey => ({ quarterKey, publishedAt: '2026-12-15T08:00:00+00:00' })),
          error: null,
        };
        case 'quarterly_research_source_v1': return { data: source, error: null };
        case 'release_quarterly_research_v1': {
          const current = drafts.find(d => d.quarter_key === params.p_quarter_key);
          const live = publications.find(row => row.quarter_key === params.p_quarter_key);
          const revision = live?.updated_at ?? null;
          if (!current || current.updated_at !== params.p_draft_updated_at || revision !== params.p_live_updated_at) {
            return { data: null, error: { code: '40001', message: 'REPORT_CHANGED' } };
          }
          const withdraw = params.p_visibility === 'draft';
          const payload = current.snapshot_payload as { sourceVersion?: string };
          if (!withdraw && (!source || source.sourceSnapshotId !== current.source_snapshot_id
            || source.sourceFingerprint !== payload.sourceVersion)) {
            return { data: null, error: { code: 'P0001', message: 'QUARTERLY_RESEARCH_SOURCE_CHANGED' } };
          }
          const stamp = new Date(1700000000000 + tick++).toISOString();
          const saved = { ...(withdraw ? live : current), visibility: params.p_visibility, updated_at: stamp,
            published_at: withdraw ? null : stamp };
          publications = [saved];
          return { data: saved, error: null };
        }
        default: throw new Error('Unexpected RPC: ' + name);
      }
    }),
    from: (table: string) => {
      if (table === 'quarterly_research_publications') return new PublicationQuery(publications);
      if (table === 'quarterly_research_drafts') return new PublicationQuery(drafts);
      if (table === 'site_system_config') return { select: async () => ({ data: [], error: null }) };
      if (table === 'user_roles') {
        return { select: () => ({ eq: (_: string, role: string) => ({ maybeSingle: async () => ({
          data: { user_id: role, role: role === simulatedEmployee ? 'editor' : role, session_id: 'active' }, error: null,
        }) }) }) };
      }
      return { select: () => ({ in: () => ({ eq: () => ({ order: () => ({
        limit: async () => ({ data: [], error: null }),
      }) }) }) }) };
    },
  }),
}));

function manage(method: string, body?: unknown, role: Role = 'admin', impersonated = false) {
  const headers = new Headers({ Authorization: 'Bearer ' + role });
  if (impersonated) headers.set('X-Colliers-Impersonate-User', 'editor');
  if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
  return new Request('https://synthetic.invalid/api/admin/quarterly-reports', {
    method, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : null,
  });
}

function read(role: Role = 'admin', edition = quarter, preview = false, target?: 'editor') {
  const params = new URLSearchParams({ edition });
  if (preview) params.set('preview', '1');
  const headers = new Headers({ Authorization: 'Bearer ' + role });
  if (target) for (const [key, value] of Object.entries(simulationFixture)) headers.set(key, value);
  return new NextRequest('https://synthetic.invalid/api/quarterly-research/v2?' + params, { headers });
}

const extract = async (result: Response): Promise<QuarterlyReportPublication> => {
  expect(result.status).toBe(200);
  return (await result.json()).draft;
};
const draft = async () => extract(await POST(manage('POST', {
  action: 'generate_draft', quarterKey: quarter, updatedAt: drafts[0]?.updated_at,
})));
const previewDraft = (updatedAt: string, role: Role = 'admin') => {
  const request = manage('GET', undefined, role);
  return GET(new Request(request.url + '?' + new URLSearchParams({ preview: quarter, updatedAt }), { headers: request.headers }));
};
const release = (draft: QuarterlyReportPublication, visibility: 'all' | 'admin_only' | 'draft',
  liveUpdatedAt = publications[0]?.updated_at ?? null) =>
  POST(manage('POST', {
    action: visibility === 'draft' ? 'withdraw' : 'publish', quarterKey: quarter,
    updatedAt: draft.updatedAt, liveUpdatedAt, ...(visibility !== 'draft' ? { visibility } : {}),
  }));
async function publish(draft: QuarterlyReportPublication, visibility: 'all' | 'admin_only' = 'all') {
  const res = await release(draft, visibility);
  expect(res.status).toBe(200);
  return (await res.json()).publication as QuarterlyReportPublication;
}
const edit = async (publication: QuarterlyReportPublication, fields: Row) =>
  extract(await PATCH(manage('PATCH', { quarterKey: quarter, updatedAt: publication.updatedAt, ...fields })));

beforeEach(() => {
  publications = [];
  drafts = [];
  tick = 0;
  source = structuredClone(fixture);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-service-key');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-public-key');
  storage.upload.mockReset().mockResolvedValue({ data: {}, error: null });
  storage.remove.mockReset().mockResolvedValue({ data: [], error: null });
  storage.createSignedUrl.mockReset().mockImplementation(async path => ({
    data: { signedUrl: 'https://storage.synthetic.invalid/' + path }, error: null,
  }));
});
afterEach(() => vi.unstubAllEnvs());

describe('quarterly report publishing', () => {
  it('generates weighted metrics, edits content, changes visibility, and withdraws the new edition', async () => {
    const generated = await draft();
    expect(generated.visibility).toBe('draft');
    expect(publications).toHaveLength(0);
    expect(drafts[0].source_snapshot_id).toBe(snapshotId);
    expect((drafts[0].snapshot_payload as QuarterlyFlagshipPayload<ResearchEditionId>).sourceVersion)
      .toBe(fixture.sourceFingerprint);
    const list = await GET(manage('GET'));
    const catalog: QuarterlyReportAdminPayload & { drafts: QuarterlyReportPublication[] } = await list.json();
    expect(catalog.availableQuarters.map(item => item.quarterKey)).toEqual([quarter]);
    expect(catalog.staticEditions.map(item => item.quarterKey)).toEqual(['2026Q3', '2026Q2']);
    expect(catalog.publications).toEqual([]);
    expect(catalog.drafts.map(item => item.quarterKey)).toEqual([quarter]);
    expect((await readQuarter(read())).status).toBe(404);
    expect((await checkQuarter(read())).status).toBe(404);
    expect((await checkQuarter(read('editor', quarter, true))).status).toBe(403);

    expect((await previewDraft(generated.updatedAt, 'viewer')).status).toBe(403);
    const preview = await previewDraft(generated.updatedAt);
    expect(preview.status).toBe(200);
    const { payload }: { payload: QuarterlyFlagshipPayload<ResearchEditionId> } = await preview.json();
    expect(payload.citySummary).toMatchObject({
      rent: 175, rentDisplay: '175.0', rentQoqReported: '+11.1%',
      vacancy: 25, vacancyDisplay: '25.0%', vacancyQoqReported: '+8.8%',
    });
    expect(payload.citySummary.priorVacancy).toBeCloseTo(16.25);
    expect(payload.metricGroups?.[0].rows.map(row => [row.area, row.rent, row.vacancy])).toEqual([
      ['甲级（含超甲）', 100, 10], ['乙级', 200, 30],
    ]);
    expect(payload.metricGroups?.[1].rows.map(row => row.area)).toEqual(['CBD', '金融街']);
    expect(payload.representativeBuildings?.map(row => row.buildingName)).toEqual(['乙楼', '甲楼']);

    const edited = await edit(generated, {
      title: '北京写字楼市场观察', subtitle: '租赁市场', executiveSummary: '全市租金较上季增加。',
      commentaryMarkdown: '## 商圈观察\n\n- 关注租赁需求。', coverImageUrl: 'https://covers.synthetic.invalid/q4.webp',
    });
    expect(edited.coverKind).toBe('external');
    expect(edited.publishedAt).toBeNull();
    expect((await previewDraft(generated.updatedAt)).status).toBe(409);
    expect((await checkQuarter(read())).status).toBe(404);
    const internal = await publish(edited, 'admin_only');
    expect(internal.publishedAt).toBeTruthy();
    expect((await checkQuarter(read())).status).toBe(204);
    expect((await checkQuarter(read('viewer'))).status).toBe(404);
    expect((await checkQuarter(read('admin', quarter, false, 'editor'))).status).toBe(404);

    const published = await publish(edited);
    expect((await release(edited, 'draft', internal.updatedAt)).status).toBe(409);
    for (const role of ['viewer', 'editor', 'admin'] as const) {
      const result = await readQuarter(read(role));
      expect(result.status).toBe(200);
      expect((await result.json()).payload).toMatchObject({
        title: '北京写字楼市场观察',
        publication: {
          subtitle: '租赁市场', executiveSummary: '全市租金较上季增加。',
          commentaryMarkdown: '## 商圈观察\n\n- 关注租赁需求。', coverImageUrl: 'https://covers.synthetic.invalid/q4.webp',
        },
      });
    }
    expect((await POST(manage('POST', { action: 'generate_draft', quarterKey: quarter }))).status).toBe(409);
    const refreshed = await draft();
    const revision = await edit(refreshed, { title: '尚未发布的独立修订' });
    expect((await previewDraft(revision.updatedAt)).status).toBe(200);
    expect((await (await readQuarter(read('viewer'))).json()).payload.title).toBe(published.title);
    expect((await release(edited, 'all')).status).toBe(409);
    const withdrawn = await release(revision, 'draft');
    expect(await withdrawn.json()).toEqual({ publication: null });
    expect((await release(revision, 'all', null)).status).toBe(409);
    expect((await checkQuarter(read('viewer'))).status).toBe(404);
    expect((await readQuarter(read())).status).toBe(404);
    expect((await previewDraft(revision.updatedAt)).status).toBe(200);
    expect((await draft()).title).toBe(revision.title);
  });

  it('refreshes the generated summary alongside the numbers and preserves editorial replacements', async () => {
    const generated = await draft();
    expect(generated.executiveSummary).toContain('175.0');
    source = { ...fixture, current: [{ ...buildingA, net_effective_rent: 200 }, buildingB] };
    const refreshed = await draft();
    expect(refreshed.executiveSummary).toContain('200.0');
    await edit(refreshed, { executiveSummary: '北京办公租赁需求仍在调整。', commentaryMarkdown: '继续观察空置变化。' });
    source = { ...fixture, current: [{ ...buildingA, net_effective_rent: 300 }, buildingB] };
    const again = await draft();
    expect(again.executiveSummary).toBe('北京办公租赁需求仍在调整。');
    expect(again.commentaryMarkdown).toBe('继续观察空置变化。');
    const preview = await previewDraft(again.updatedAt);
    expect((await preview.json()).payload.citySummary.rent).toBe(225);
  });

  it('asks for a refreshed source before expanding visibility after a new release', async () => {
    const generated = await draft();
    source = null;
    const failed = await release(generated, 'admin_only');
    expect(failed.status).toBe(409);
    expect((await failed.json()).error).toContain('刷新季度数据');
    expect(publications).toHaveLength(0);

    source = { ...fixture, sourceSnapshotId: 'd056eff6-932b-4943-8bd3-c344f292efcb' };
    const refreshed = await draft();
    await publish(refreshed, 'admin_only');
    source = fixture;
    expect((await release(refreshed, 'all')).status).toBe(409);
    expect((await release(refreshed, 'draft')).status).toBe(200);

    const withoutPrior = { ...fixture, sourceFingerprint: 'b'.repeat(64), previous: [] };
    const beforeRollback = await draft();
    source = withoutPrior;
    expect((await release(beforeRollback, 'all')).status).toBe(409);
    const withoutComparison = await draft();
    const published = await publish(withoutComparison);
    expect(published.visibility).toBe('all');
    const report = await readQuarter(read('viewer'));
    expect((await report.json()).payload.citySummary).toMatchObject({ priorRent: null, priorVacancy: null, rentQoqReported: '—' });
  });

  it('uploads private covers, signs only visible reports, and rejects invalid files and stale edits', async () => {
    const generated = await draft();
    const fields = { quarterKey: quarter, updatedAt: generated.updatedAt, commentaryMarkdown: '## 市场点评' };
    const bad = new FormData();
    bad.set('payload', JSON.stringify(fields));
    bad.set('cover', new File(['bad'], 'spoof.png', { type: 'image/png' }));
    expect((await PATCH(manage('PATCH', bad))).status).toBe(400);
    expect(storage.upload).not.toHaveBeenCalled();
    for (const coverImageUrl of ['invalid-url', 'http://example.invalid/photo.png', 'https://user@example.invalid/photo.png']) {
      expect((await PATCH(manage('PATCH', { ...fields, coverImageUrl }))).status).toBe(400);
    }

    const file = new File([Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZuYAAAAASUVORK5CYII=', 'base64',
    )], 'quarter.png', { type: 'image/png' });
    const multipart = new FormData();
    multipart.set('payload', JSON.stringify(fields));
    multipart.set('cover', file);
    const withCover = await extract(await PATCH(manage('PATCH', multipart)));
    expect(withCover.coverKind).toBe('uploaded');
    expect(withCover.coverImageUrl).toMatch(/https:\/\/storage\.synthetic\.invalid\/2026Q4\/[^/]+\.png$/);
    expect(storage.upload.mock.calls[0][2]).toMatchObject({ upsert: false, contentType: 'image/png' });
    expect(storage.createSignedUrl.mock.calls[0][1]).toBe(300);

    expect((await PATCH(manage('PATCH', { ...fields, title: '冲突修改' }))).status).toBe(409);
    storage.createSignedUrl.mockClear();
    expect((await readQuarter(read('viewer'))).status).toBe(404);
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
    const visible = await publish(withCover);
    const forViewer = await readQuarter(read('viewer'));
    expect((await forViewer.json()).payload.publication.coverImageUrl).toBe(withCover.coverImageUrl);

    const replaced = await edit(withCover, { coverImageUrl: 'https://example.invalid/new.jpg' });
    expect(storage.remove).not.toHaveBeenCalled();
    expect((await (await readQuarter(read('viewer'))).json()).payload.publication.coverImageUrl).toBe(visible.coverImageUrl);
    expect((await release(replaced, 'draft')).status).toBe(200);
    storage.createSignedUrl.mockClear();
    expect((await checkQuarter(read('viewer'))).status).toBe(404);
    expect((await readQuarter(read('viewer'))).status).toBe(404);
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
  });

  it('rejects combined edits and release requests and requires the current live version on withdrawal', async () => {
    const generated = await draft();
    const fields = { quarterKey: quarter, updatedAt: generated.updatedAt, title: '不应写入', visibility: 'all' };
    expect((await PATCH(manage('PATCH', fields))).status).toBe(400);
    expect((await POST(manage('POST', { ...fields, action: 'publish', liveUpdatedAt: null }))).status).toBe(400);
    expect((await release(generated, 'draft', null)).status).toBe(400);
    expect(publications).toHaveLength(0);
    expect(drafts[0].title).toBe(generated.title);
    const first = await publish(generated);
    const changed = await edit(generated, { title: '正式修订' });
    expect((await (await readQuarter(read('viewer'))).json()).payload.title).toBe(first.title);
    expect((await (await previewDraft(changed.updatedAt)).json()).payload.title).toBe('正式修订');
    const next = await publish(changed);
    expect(next.updatedAt).not.toBe(first.updatedAt);
    expect((await (await readQuarter(read('viewer'))).json()).payload.title).toBe('正式修订');
  });

  it('denies non-managers, protects static editions, and rejects a quarter without published data', async () => {
    expect((await GET(manage('GET', undefined, 'editor'))).status).toBe(403);
    expect((await POST(manage('POST', { action: 'generate_draft', quarterKey: quarter }, 'admin', true))).status).toBe(403);
    for (const key of ['2026Q3', '2026Q2']) {
      expect((await POST(manage('POST', { action: 'generate_draft', quarterKey: key }))).status).toBe(409);
      expect((await PATCH(manage('PATCH', { quarterKey: key, updatedAt: '2026-12-15T08:00:00Z', title: '归档不能更改' }))).status).toBe(409);
      const legacy = await readQuarter(read('admin', key));
      expect(legacy.status).toBe(200);
      const { payload } = await legacy.json();
      expect(payload.edition).toBe(key);
      expect(payload.publication).toBeUndefined();
      expect(payload.evidence.verified).toBe(true);
    }
    source = null;
    expect((await POST(manage('POST', { action: 'generate_draft', quarterKey: quarter }))).status).toBe(409);
    expect(publications).toHaveLength(0);
  });
});
