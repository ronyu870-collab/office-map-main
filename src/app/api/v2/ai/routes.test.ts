// @vitest-environment node
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APICallError } from 'ai';
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { flushAiTraces } from '@/src/lib/intelligence/aiTrace';
import { decryptAuditContent } from '@/src/lib/intelligence/query/auditCrypto';
import * as chartPng from '@/src/features/colliers-ai/server/chartExport';
import * as historyDelivery from '@/src/features/colliers-ai/server/history';
import { clientCopyPlaceholder, naturalRentFloorClauses } from '@/src/lib/shared-intelligence/delivery/client-copy.fixture';
import { buildingIntentQuestions } from '@/src/lib/intelligence/query/buildingNavigation';
import { createEvidence } from '@/src/lib/business-core';
import { aiPitchSnapshot, runPitchDataAdapter } from '@/src/lib/pitch/business/adapter';
import { sourceCaption } from '@/src/lib/pitch/layout/source-caption';
import { buildingId, fixture, requestFor, viewerId } from '@/src/features/colliers-ai/server/testFixture';
import { privateConversationStore, type Turn } from '@/src/features/colliers-ai/server/conversations';
import { readAiPitchEvidence } from '@/src/features/colliers-ai/server/pitchEvidence';
import { restoreKnowledgeCitations } from '@/src/features/colliers-ai/server/tools/knowledge';
import type { PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { resolvePitchHandoff } from '@/src/lib/pitch-v2/server-handoff';
import { assertHandoffReplay } from '@/src/lib/pitch-v2/source-replay';
import { pitchSlideSchema } from '@/src/lib/pitch-v2/types';
import { identity } from '@/src/features/colliers-ai/server/testFixture';
import { GET as status } from './status/route';
import { POST as chat } from './chat/route';
import { GET as list, POST as create } from './conversations/route';
import { GET as open, DELETE as remove, PATCH as rename } from './conversations/[id]/route';
import { POST as documentProxy } from './knowledge/document/route';
import { POST as download } from './export/route';
import { POST as downloadResearch } from './export/research/route';
import { POST as feedback } from './feedback/route';
import { POST as briefImage } from './brief-image/route';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), controlledSdkModel: vi.fn(), after: vi.fn() }));
vi.mock('next/server', async importOriginal => ({
  ...await importOriginal<typeof import('next/server')>(), after: mocks.after,
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('@/src/features/colliers-ai/server/modelControl', async importOriginal => ({
  ...await importOriginal<typeof import('@/src/features/colliers-ai/server/modelControl')>(),
  controlledSdkModel: mocks.controlledSdkModel,
}));

const endpoint = '/api/v2/ai';
const userMessage = (id: string, text: string) => ({ id, role: 'user', parts: [{ type: 'text', text }] });
const routes = (id: string) => ({ params: Promise.resolve({ id }) });
const patchTitle = (id: string, title: unknown, actor?: string) =>
  rename(requestFor(`${endpoint}/conversations/${id}`, { title }, { method: 'PATCH', actor }), routes(id));
const usage = { inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 } };
const rank = { field: 'height', submarkets: ['Financial Street'] };
const cbdBuildingId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000009';
const firstStep = (toolName = 'building_profile_and_compare', input: Record<string, unknown> = rank, toolCallId = 'rank-1') => ({ stream: simulateReadableStream({ chunks: [
  { type: 'stream-start' as const, warnings: [] },
  { type: 'tool-call' as const, toolCallId, toolName, input: JSON.stringify(input) },
  { type: 'finish' as const, usage, finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' } },
] }) });
const secondStep = (text = '合成金融大厦高 210 米。') => ({ stream: simulateReadableStream({ chunks: [
  { type: 'stream-start' as const, warnings: [] },
  { type: 'text-start' as const, id: 'answer' },
  { type: 'text-delta' as const, id: 'answer', delta: text },
  { type: 'text-end' as const, id: 'answer' },
  { type: 'finish' as const, usage, finishReason: { unified: 'stop' as const, raw: 'stop' } },
] }) });

const encryptionKey = 'a'.repeat(64);
function sealStoredPayload(path: string, payload: Buffer) {
  const key = createHash('sha256').update('colliers-ai-v2/conversations/1\0').update(Buffer.from(encryptionKey, 'hex')).digest();
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(path));
  const body = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

let db: ReturnType<typeof fixture>;
beforeEach(() => {
  db = fixture();
  mocks.after.mockClear();
  mocks.controlledSdkModel.mockReset();
  mocks.createClient.mockReturnValue(db.client);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.test');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture-key');
  vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'false');
  vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', 'open');
  vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL', '');
  vi.stubEnv('DEEPSEEK_API_KEY', 'fixture-provider-key');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'fixture');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', encryptionKey);
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'b'.repeat(64));
});
afterEach(() => vi.unstubAllEnvs());

function installMockModel(model: MockLanguageModelV3) {
  const settle = vi.fn().mockResolvedValue(undefined);
  mocks.controlledSdkModel.mockReturnValue({ model, destination: { provider: 'deepseek', modelId: 'fixture' },
    maxOutputTokens: 800, maxSteps: 10, timeout: 3000, settle });
  return settle;
}

async function runRank(question = '金融街最高的楼多高？') {
  const model = new MockLanguageModelV3({ doStream: [firstStep(), secondStep()] });
  installMockModel(model);
  const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('rank-user', question) }));
  const text = await response.text();
  const chunks = text.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
  const id = response.headers.get('x-colliers-conversation-id')!;
  return { id, text, chunks, response, model };
}

describe('整轮 ZIP 导出', () => {
  const manifestPath = '00-打包清单与口径说明.md';
  const question = '核对本轮行情与楼宇结果。内部备注：甲方保密租户，销控 P401，谈判底价 183 元。';
  const answer = '已核对本轮统计口径。';
  const multiBuildingRank = () => firstStep('building_profile_and_compare', { ...rank, submarkets: ['Financial Street', 'CBD'] });
  const market = () => firstStep('market_trends_and_supply', { focus: 'metrics',
    period: { year: 2026, quarter: 2 }, metrics: ['vacancy', 'rent'], submarkets: ['CBD', 'Financial Street'],
  }, 'market');

  async function saveTurn(steps: ReturnType<typeof firstStep>[], text = answer, id?: string) {
    installMockModel(new MockLanguageModelV3({ doStream: [...steps, secondStep(text)] }));
    const response = await chat(requestFor(`${endpoint}/chat`, { conversationId: id, reasoningMode: 'deep',
      message: userMessage(id ? 'bundle-followup' : 'bundle-question', question) }));
    const wire = await response.text();
    expect(wire).toContain('data-turn-persisted');
    const conversationId = response.headers.get('x-colliers-conversation-id')!;
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    const turn = (await store.read(conversationId)).turns.at(-1)!;
    return { conversationId, messageId: turn.assistant.id, wire, receipts: turn.evidence };
  }

  const exportBundle = ({ conversationId, messageId }: { conversationId: string; messageId: string }, variant?: 'internal' | 'client', actor?: string) =>
    download(requestFor(`${endpoint}/export`, { conversationId, messageId, format: 'zip', variant }, { actor }));

  function expectAudit(state: 'succeeded' | 'failed', { conversationId, messageId }: { conversationId: string; messageId: string },
    details: { variant?: string } & Record<string, unknown>, requestId = [...db.auditStates.keys()].at(-1)!) {
    expect(db.auditStates.get(requestId)).toBe(state);
    const events = db.calls.filter(({ name, args }) => name.startsWith('ai_query_audit_') && args.p_request_id === requestId);
    expect(events.slice(1).map(({ args }) => args.p_kind)).toEqual(['running', state]);
    const content = events.map(({ args }) => JSON.parse(decryptAuditContent(args.p_cipher,
      { requestId, eventId: String(args.p_event_id), actorId: buildingId, effectiveUserId: buildingId },
      new Map([['fixture', Buffer.from(encryptionKey, 'hex')]]))).content);
    const metadata = { conversationId, messageId, format: 'zip', variant: details.variant ?? 'internal' };
    expect(content[0]).toMatchObject({ submittedText: '', plan: { operation: 'export' }, metadata });
    expect(content.at(-1)).toEqual({ ...metadata, ...details });
  }

  it.each([undefined, 'client'] as const)('bundles authorized tables, charts and methodology for variant %s', async variant => {
    const turn = await saveTurn([multiBuildingRank(), market()]);
    const render = vi.spyOn(chartPng, 'renderChartPng');
    let response: Response;
    try {
      response = await exportBundle(turn, variant);
      expect(render).toHaveBeenCalledTimes(3);
      for (const [, options] of render.mock.calls) {
        expect(options).toEqual({ english: false, footer: `${variant ? '客户参考' : '内部使用'}。数据来源与统计口径见同包 ${manifestPath}。` });
      }
    } finally { render.mockRestore(); }
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(db.coreAudit.at(-1)).toMatchObject({ action_type: 'AI_ARTIFACT_DOWNLOAD', user_id: buildingId,
      module: 'ai', target_name: 'AI 产物文件', details: { outcome: 'success', format: 'zip' } });
    expect(response.headers.get('content-disposition')).toMatch(new RegExp(`colliers-ai-bundle${variant ? '-client' : ''}-\\d{4}-\\d{2}-\\d{2}\\.zip`));
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    const table = 'tables/02-query_market_metrics.xlsx';
    const chartFiles = ['charts/01-rank_buildings-chart-1.png', 'charts/02-query_market_metrics-chart-1.png', 'charts/02-query_market_metrics-chart-2.png'];
    expect(Object.values(zip.files).filter(file => !file.dir).map(file => file.name).sort()).toEqual([
      manifestPath, table, 'tables/01-rank_buildings.xlsx', ...chartFiles,
    ].sort());
    const workbook = XLSX.read(await zip.file(table)!.async('uint8array'), { type: 'array' });
    if (variant === 'client') expect(workbook.SheetNames).toEqual(['数据', '口径说明']);
    else expect(workbook.SheetNames.length).toBeGreaterThan(2);
    for (const path of chartFiles) expect(Array.from((await zip.file(path)!.async('uint8array')).slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const manifest = await zip.file(manifestPath)!.async('string');
    for (const text of [table, '导出时间', variant ? '客户版' : '内部版', '正式']) expect(manifest).toContain(text);
    if (variant) {
      expect(manifest).not.toContain(answer);
      expect(manifest).not.toMatch(/## (提问|回答|跳过项)|甲方保密租户|销控 P401|谈判底价 183/);
      const single = await download(requestFor(endpoint + '/export', { conversationId: turn.conversationId,
        evidence: { evidenceId: turn.receipts[1].evidence[0].evidenceId, digest: turn.receipts[1].evidence[0].digest }, variant }));
      expect(single.status).toBe(200);
      const sameBook = XLSX.read(await single.arrayBuffer(), { type: 'array' });
      for (const name of workbook.SheetNames) {
        expect(XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1 })).toEqual(
          XLSX.utils.sheet_to_json(sameBook.Sheets[name], { header: 1 }));
      }
    } else {
      expect(manifest).toContain(question);
      expect(manifest).toContain(answer);
    }
    expectAudit('succeeded', turn, { variant: variant ?? 'internal', artifactCount: 5,
      evidenceIds: [...new Set(turn.receipts.flatMap(receipt => receipt.evidence.map(item => item.evidenceId)))],
    }, response.headers.get('x-colliers-request-id')!);
  });

  it.each(naturalRentFloorClauses)('keeps public quotes beside %s in the client ZIP workbook', async clause => {
    const mixed = '挂牌报价 258 元。' + clause.replace(/。$/, '') + '。市场均价 178 元。';
    db.catalogBuildings.push({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000079', name: mixed, submarket: '金融街' });
    db.catalogBuildings.push(...naturalRentFloorClauses.map((name, i) => ({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-00000000008' + i, name, submarket: '金融街',
    })));
    const turn = await saveTurn([multiBuildingRank()], naturalRentFloorClauses.join('\n'));
    expect(turn.wire).toContain(mixed);
    for (const floor of naturalRentFloorClauses) expect(turn.wire).toContain(floor);
    const render = vi.spyOn(chartPng, 'renderChartPng');
    try {
      const response = await exportBundle(turn, 'client');
      expect(response.status).toBe(200);
      const zip = await JSZip.loadAsync(await response.arrayBuffer(), { checkCRC32: true });
      const table = await JSZip.loadAsync(await zip.file('tables/01-rank_buildings.xlsx')!.async('uint8array'));
      const xml = (await Promise.all(table.file(/\.xml$/).map(file => file.async('string')))).join('');
      const manifest = await zip.file(manifestPath)!.async('string');
      expect(xml).toContain('合成金融大厦');
      expect(xml).toContain('合成 CBD 楼宇');
      expect(xml).toContain('挂牌报价 258 元。市场均价 178 元。');
      expect(render).toHaveBeenCalledOnce();
      for (const copy of [xml, manifest, JSON.stringify(render.mock.calls)]) {
        expect(copy).not.toContain('123 元');
        expect(copy).not.toMatch(clientCopyPlaceholder);
      }
    } finally {
      render.mockRestore();
    }
  });

  it.each(['confidential', 'restricted'] as const)('rechecks client file access on refreshed %s evidence', async classification => {
    const turn = await saveTurn([multiBuildingRank()]);
    const original = historyDelivery.refreshReceipt;
    const refresh = vi.spyOn(historyDelivery, 'refreshReceipt').mockImplementation(async (...args) => {
      const current = await original(...args);
      return { ...current, evidence: current.evidence.map(item => ({ ...item, accessPolicy: {
        ...item.accessPolicy, classification, externalModel: 'prohibited',
      } })) };
    });
    try {
      const { evidenceId, digest } = turn.receipts[0].evidence[0];
      for (const format of ['xlsx', 'pdf', 'png']) {
        const result = await download(requestFor(endpoint + '/export', {
          conversationId: turn.conversationId, evidence: { evidenceId, digest }, variant: 'client', format,
          ...(format === 'pdf' && { messageId: turn.messageId }),
        }));
        expect(result.status).toBe(403);
        expect(result.headers.get('content-disposition')).toBeNull();
      }
      expect(refresh).toHaveBeenCalledTimes(3);
    } finally { refresh.mockRestore(); }
  });

  function controlledSteps() {
    vi.stubEnv('LEASE_EXPIRY_REVIEW_ENABLED', 'true');
    db.stackingUnits.push({ buildingId, unit: 'CONTROLLED-ZIP-UNIT', area: '321.75' });
    db.settings.expiryItems = [{ sourceKind: 'live', sourceId: viewerId, fingerprint: 'b'.repeat(64), tenant: '仅系统可见租户', building: '合成金融大厦',
      buildingId, submarket: '金融街', industry: '金融', area: '8765', expiryStart: '2026-12-30', expiryEnd: '2027-01-20',
      sourceDate: '2025-11-01', sourceFile: '历史台账', sourceSheet: '记录', sourceRow: 8 }];
    return [firstStep('find_buildings_and_vacancies', { focus: 'units', buildingIds: [buildingId] }, 'vacants'),
      firstStep('lease_deals_and_expiry', { submarkets: ['Financial Street'], months: 3 }, 'expiries')];
  }

  it('omits controlled tools and synthesis from the customer bundle without rereading sensitive records', async () => {
    const secret = '本轮内部分析及仅系统可见租户。';
    const turn = await saveTurn([...controlledSteps(), multiBuildingRank()], secret);
    expect(turn.wire).toContain('CONTROLLED-ZIP-UNIT');
    expect(turn.wire).toContain('仅系统可见租户');
    db.calls.length = 0;
    const response = await exportBundle(turn, 'client');
    expect(response.status).toBe(200);
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    expect(Object.values(zip.files).filter(file => !file.dir).map(file => file.name)).toEqual([
      'tables/03-rank_buildings.xlsx', 'charts/03-rank_buildings-chart-1.png', manifestPath,
    ]);
    const manifest = await zip.file(manifestPath)!.async('string');
    expect(manifest).not.toMatch(/## (提问|回答|跳过项)|内部受限|受控资料|已脱敏/);
    expect(manifest).not.toMatch(/仅系统可见租户|本轮内部分析|CONTROLLED-ZIP-UNIT|8765|search_vacant_units|query_lease_expiry_leads/);
    expect(db.calls.some(({ name, args }) => name === 'ai_lease_expiry_leads'
      || (args.p_plan as { tool?: string } | undefined)?.tool === 'query_stacking_plan')).toBe(false);
    expectAudit('succeeded', turn, { variant: 'client', artifactCount: 2,
      evidenceIds: turn.receipts.filter(receipt => receipt.name === 'rank_buildings').flatMap(receipt => receipt.evidence.map(item => item.evidenceId)),
    });

    const internal = await exportBundle(turn);
    expect(internal.status).toBe(200);
    const internalZip = await JSZip.loadAsync(await internal.arrayBuffer());
    const internalManifest = await internalZip.file(manifestPath)!.async('string');
    expect(internalManifest).toContain('因引用系统内只读资料，回答正文未随包导出。');
    expect(internalManifest).not.toContain(secret);
  });

  it('does not replay saved stacking-plan details for an AI-enabled editor', async () => {
    const turn = await saveTurn([controlledSteps()[0]]);
    const { evidenceId, digest } = turn.receipts[0].evidence[0];
    db.settings.role = 'editor';
    db.calls.length = 0;
    const result = await download(requestFor(endpoint + '/export', {
      conversationId: turn.conversationId, evidence: { evidenceId, digest }, format: 'xlsx', variant: 'internal',
    }));
    expect(result.status).toBe(403);
    expect(db.calls.some(({ args }) => (args.p_plan as { tool?: string } | undefined)?.tool === 'query_stacking_plan')).toBe(false);
  });

  it('rejects a customer bundle with only restricted artifacts and audits denied export grants', async () => {
    const turn = await saveTurn(controlledSteps());
    expect((await exportBundle(turn, 'client')).status).toBe(403);
    expectAudit('failed', turn, { variant: 'client', failureCode: 'FORBIDDEN' });
    db.settings.export = false;
    const withoutGrant = await exportBundle(turn);
    expect(withoutGrant.status).toBe(403);
    expectAudit('failed', turn, { failureCode: 'FORBIDDEN' });
  });

  it('rejects turns without an exportable artifact, missing replies and changed data', async () => {
    const empty = await saveTurn([]);
    expect((await exportBundle(empty)).status).toBe(403);
    const turn = await saveTurn([firstStep()]);
    const missing = { ...turn, messageId: 'missing-assistant' };
    expect((await exportBundle(missing)).status).toBe(404);
    expectAudit('failed', missing, { failureCode: 'NOT_FOUND' });
    expect((await exportBundle(turn, 'internal', viewerId)).status).toBe(404);
    db.settings.height = '250';
    expect((await exportBundle(turn)).status).toBe(409);
    expectAudit('failed', turn, { failureCode: 'CONFLICT' });
  });

  it('withholds a customer follow-up that inherits prior internal business content', async () => {
    const prior = await saveTurn([controlledSteps()[0]]);
    expect(prior.receipts[0].name).toBe('search_vacant_units');
    expect(prior.receipts[0].evidence[0].accessPolicy.exportAllowedAtRead).toBe(true);
    const secret = '此前内部销控结论：CONTROLLED-ZIP-UNIT。';
    const current = await saveTurn([firstStep()], secret, prior.conversationId);
    const result = await exportBundle(current, 'client');
    expect(result.status).toBe(200);
    const zip = await JSZip.loadAsync(await result.arrayBuffer());
    const manifest = await zip.file(manifestPath)!.async('string');
    expect(manifest).not.toMatch(/## (提问|回答|跳过项)|已脱敏/);
    expect(manifest).not.toContain(secret);
    expect(zip.file('tables/01-rank_buildings.xlsx')).not.toBeNull();
  });

  it.each(['search_knowledge_base', 'read_knowledge_passage'] as const)('withholds an internal follow-up that inherits %s', async tool => {
    const { documentId, chunkId, excerpt } = db.knowledge.passages[0];
    const input = tool === 'search_knowledge_base' ? { query: '楼书' } : { documentId, chunkId };
    const prior = await saveTurn([firstStep('brochure_and_research_kb', input)], excerpt);
    expect(prior.receipts[0].name).toBe(tool);
    const current = await saveTurn([firstStep()], excerpt, prior.conversationId);
    const result = await exportBundle(current);
    expect(result.status).toBe(200);
    const zip = await JSZip.loadAsync(await result.arrayBuffer());
    const manifest = await zip.file(manifestPath)!.async('string');
    expect(manifest).toContain('因引用系统内只读资料，回答正文未随包导出。');
    expect(manifest).not.toContain(excerpt);
  });

  const brochure = () => firstStep('brochure_and_research_kb', { buildingIds: [buildingId, cbdBuildingId], topics: ['hvac', 'height'] });
  function setupBrochure() {
    const excerpt = '工作日加班空调按区计费 450 元/区/小时，吊顶净高 2.85 米。';
    Object.assign(db.knowledge.passages[0], { classification: 'internal', excerpt,
      chunkSha256: createHash('sha256').update(excerpt).digest('hex') });
    return excerpt;
  }

  it('exports the separately authorized brochure matrix and suppresses text after current or earlier knowledge is withdrawn', async () => {
    const excerpt = setupBrochure();
    const first = await saveTurn([brochure()], excerpt);
    const matrix = await exportBundle(first, 'client');
    expect(matrix.status).toBe(200);
    const matrixZip = await JSZip.loadAsync(await matrix.arrayBuffer());
    expect(matrixZip.file('tables/01-compare_brochure_clauses.xlsx')).not.toBeNull();
    expect(await matrixZip.file(manifestPath)!.async('string')).not.toContain(excerpt);
    expectAudit('succeeded', first, { variant: 'client', artifactCount: 1,
      evidenceIds: first.receipts[0].evidence.map(item => item.evidenceId),
    });
    const later = await saveTurn([firstStep()], excerpt, first.conversationId);
    db.knowledge.allowed = false;
    expect((await exportBundle(first)).status).toBe(409);
    expectAudit('failed', first, { failureCode: 'CONFLICT' });
    const allowed = await exportBundle(later);
    expect(allowed.status).toBe(200);
    const zipped = await JSZip.loadAsync(await allowed.arrayBuffer());
    const manifest = await zipped.file(manifestPath)!.async('string');
    expect(manifest).toContain('因引用资料已撤权或不可用');
    expect(manifest).not.toContain(excerpt);
  });

  it.each([
    ['revoked', 409, 'CONFLICT'], ['version changed', 409, 'CONFLICT'], ['restricted', 403, 'FORBIDDEN'],
  ] as const)('aborts delivery if included knowledge is %s after ZIP generation', async (change, status, failureCode) => {
    setupBrochure();
    const turn = await saveTurn([brochure()]);
    const generate = JSZip.prototype.generateAsync;
    let bundleGenerated = false;
    const spy = vi.spyOn(JSZip.prototype, 'generateAsync').mockImplementation(async function (this: JSZip, options, onUpdate) {
      const bytes = await generate.call(this, options, onUpdate);
      if (!this.file(manifestPath)) return bytes;
      bundleGenerated = true;
      if (change === 'restricted') db.knowledge.passages[0].classification = 'restricted';
      else if (change === 'version changed') db.knowledge.passages[0].sourceVersion = 'f'.repeat(64);
      else db.knowledge.allowed = false;
      return bytes;
    });
    try {
      const response = await exportBundle(turn, 'client');
      expect(bundleGenerated).toBe(true);
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ error: { code: failureCode } });
      expectAudit('failed', turn, { variant: 'client', failureCode });
    } finally { spy.mockRestore(); }
  });
});

describe('回答反馈', () => {
  const path = `${endpoint}/feedback`;
  async function savedReply() {
    const { id, chunks } = await runRank();
    const messageId = chunks.find(chunk => chunk.type === 'start')?.messageId;
    expect(messageId).toEqual(expect.any(String));
    return { conversationId: id, messageId, rating: 'helpful' };
  }

  it.runIf(process.env.AI_TRACE_PG_BIN || process.env.PGLITE_MODULE)('点踩经真实 PostgreSQL 入列并由管理员复盘，审计失败同步回滚', async () => {
    const { verifyTraceReview } = await import('../../admin/ai-trace-review/postgres.fixture');
    db.settings.role = 'editor';
    await verifyTraceReview(db, mocks.createClient, async () => {
      const payload = await savedReply();
      const voted = await feedback(requestFor(path, { ...payload, rating: 'needs_fix', reasonTag: 'inaccurate_data' }));
      const { POST: slide } = await import('../../intelligence/pitch/v2/generate-slide/route');
      const model = new MockLanguageModelV3({ doGenerate: {
        content: [{ type: 'text', text: '{"points":[]}' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [],
      } });
      installMockModel(model);
      const result = await slide(requestFor('/api/intelligence/pitch/v2/generate-slide',
        { index: 2, pageId: 'page3', title: '租金', source: '报价需要核实' }));
      expect(await result.json()).toMatchObject({ pageId: 'page3', generationStatus: 'failed' });
      expect(model.doGenerateCalls).toHaveLength(2);
      return voted;
    });
  }, 45000);

  it('追踪写入不可用时仍能收齐问答并点踩', async () => {
    const rpc = db.client.rpc.bind(db.client);
    mocks.createClient.mockReturnValue({ ...db.client, rpc: (name: string, args: Record<string, unknown>) => {
      if (name === 'record_ai_trace_v1') throw new Error('trace unavailable');
      return rpc(name, args);
    } });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const reply = await savedReply();
      const result = await feedback(requestFor(path, { ...reply, rating: 'needs_fix', reasonTag: 'wrong_scope' }));
      expect(result.status).toBe(200);
      await flushAiTraces();
      expect(warning).toHaveBeenCalledWith('AI_TRACE_WRITE_UNAVAILABLE');
    } finally { warning.mockRestore(); }
  });

  it('反馈沿用登录、灰度和业务权限，拒绝其他账号和伪造的消息', async () => {
    const payload = await savedReply();
    expect((await feedback(requestFor(path, payload, { signed: false }))).status).toBe(401);
    vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'true');
    expect((await feedback(requestFor(path, payload))).status).toBe(403);
    vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'false');
    db.settings.catalog = false;
    expect((await feedback(requestFor(path, payload))).status).toBe(403);
    db.settings.catalog = true;
    expect((await feedback(requestFor(path, payload, { actor: viewerId }))).status).toBe(404);
    expect((await feedback(requestFor(path, { ...payload, messageId: 'rank-user' }))).status).toBe(404);
    expect((await feedback(requestFor(path, { ...payload, actorId: viewerId }))).status).toBe(400);
    expect(db.feedback.size).toBe(0);
  });

  it('反馈先脱敏再截断，同一账号的同一回答可幂等更新', async () => {
    const payload = await savedReply();
    const negative = { ...payload, rating: 'needs_fix', reasonTag: 'inaccurate_data',
      note: 'password="example-credential"；access_token="example-token"；' + '核'.repeat(300) };
    expect((await feedback(requestFor(path, { ...negative, reasonTag: 'invalid' }))).status).toBe(400);
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await feedback(requestFor(path, negative));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'saved' });
    }
    expect(db.feedback.size).toBe(1);
    const [saved] = db.feedback.values();
    expect(saved).toMatchObject({ p_actor: buildingId, p_conversation: payload.conversationId,
      p_message: payload.messageId, p_rating: 'needs_fix', p_reason: 'inaccurate_data' });
    const trace = db.calls.find(call => call.name === 'record_ai_trace_v1')?.args.p_run;
    expect(trace).toMatchObject({ actor_id: buildingId, selected_model: 'fixture', request_kind: 'qa', status: 'partial' });
    expect(saved).toMatchObject({ p_trace_id: (trace as { id: string }).id, p_question: '金融街最高的楼多高？',
      p_answer_summary: '合成金融大厦高 210 米。' });
    expect(saved.p_note).toContain('[已脱敏:explicit_credential]');
    expect(saved.p_note).not.toContain('example-credential');
    expect(saved.p_note).not.toContain('example-token');
    expect(Array.from(String(saved.p_note))).toHaveLength(280);
    expect((await feedback(requestFor(path, payload))).status).toBe(200);
    expect([...db.feedback.values()]).toEqual([expect.objectContaining({ p_rating: 'helpful', p_reason: null, p_note: null })]);
  });
});

describe('V2 authenticated routes', () => {
  it.each([true, false])('renames a saved conversation and reads back both titles (upsert=%s)', async indexUpsert => {
    db.settings.indexUpsert = indexUpsert;
    const { id } = await runRank();
    const title = 'CBD 季度租金';
    const patched = await patchTitle(id, '  CBD \n\t季度租金  ');
    expect(patched.status).toBe(200);
    const { conversation } = await patched.json();
    expect(conversation).toEqual({ id, createdAt: expect.any(String), title });
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [conversation] });
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({
      conversation, confirmedMessageIds: ['rank-user'],
    });
  });

  it('keeps the previous title when a replacement upload fails without upsert', async () => {
    db.settings.indexUpsert = false;
    const { conversation: { id } } = await (await create(requestFor(endpoint, {}))).json();
    const title = '已保存的手动标题';
    expect((await patchTitle(id, title)).status).toBe(200);
    db.settings.failTitleWrite = true;
    expect((await patchTitle(id, '保存失败的新标题')).status).toBe(503);
    expect(await (await list(requestFor(endpoint))).json()).toMatchObject({ conversations: [{ id, title }] });
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({ conversation: { id, title } });
  });

  it('recovers the latest titles of both conversations after a stale index overwrite', async () => {
    const { id: first } = (await (await create(requestFor(endpoint, {}))).json()).conversation;
    const { id: second } = (await (await create(requestFor(endpoint, {}))).json()).conversation;
    expect((await patchTitle(first, '较早的标题版本')).status).toBe(200);
    const index = [...db.files.keys()].find(path => path.endsWith('/index.json'))!;
    const stale = db.files.get(index)!;
    const [one, two] = await Promise.all([patchTitle(first, '第一条最新标题'), patchTitle(second, '第二条最新标题')]);
    expect([one.status, two.status]).toEqual([200, 200]);
    db.files.set(index, stale);
    expect(await (await list(requestFor(endpoint))).json()).toMatchObject({ conversations: expect.arrayContaining([
      expect.objectContaining({ id: first, title: '第一条最新标题' }),
      expect.objectContaining({ id: second, title: '第二条最新标题' }),
    ]) });
    expect(await (await open(requestFor(endpoint), routes(first))).json())
      .toMatchObject({ conversation: { id: first, title: '第一条最新标题' } });
    expect((await remove(requestFor(endpoint), routes(first))).status).toBe(204);
    expect([...db.files.keys()].some(path => path.includes(`/title-${first}-`))).toBe(false);
  });

  it('rejects invalid, absent, cross-account and deleted conversation title edits', async () => {
    const { conversation: { id } } = await (await create(requestFor(endpoint, {}))).json();
    for (const title of ['', ' \t ', '写'.repeat(61), 42, undefined]) {
      expect((await patchTitle(id, title)).status).toBe(400);
    }
    expect((await patchTitle('invalid-id', '标题')).status).toBe(400);
    expect((await patchTitle(cbdBuildingId, '标题')).status).toBe(404);
    expect((await patchTitle(id, '标题', viewerId)).status).toBe(404);
    const title = '楼'.repeat(60);
    const patched = await patchTitle(id, title);
    expect(patched.status).toBe(200);
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({ conversation: { id, title }, messages: [] });
    expect((await remove(requestFor(endpoint), routes(id))).status).toBe(204);
    expect((await patchTitle(id, '标题')).status).toBe(404);
  });

  it('preserves a manual title when the first turn is saved and the index needs rebuilding', async () => {
    const { conversation: { id } } = await (await create(requestFor(endpoint, {}))).json();
    db.settings.failIndexWrite = true;
    const title = '投委会材料';
    expect((await patchTitle(id, title)).status).toBe(200);
    expect(await (await list(requestFor(endpoint))).json()).toMatchObject({ conversations: [{ id, title }] });
    db.settings.failIndexWrite = false;
    installMockModel(new MockLanguageModelV3({ doStream: [secondStep()] }));
    const response = await chat(requestFor(endpoint, { conversationId: id, message: userMessage('first-manual', '查询 CBD') }));
    const receipt = (await response.text()).split('\n').find(line => line.includes('data-turn-persisted'));
    expect(receipt).toContain(title);
    expect(await (await list(requestFor(endpoint))).json()).toMatchObject({ conversations: [{ id, title }] });
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({ conversation: { id, title } });
  });

  it('checks login, current query grants, role gates and returns a masked status', async () => {
    expect((await status(requestFor(endpoint + '/status', undefined, { signed: false }))).status).toBe(401);
    vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'true');
    expect((await status(requestFor(endpoint + '/status'))).status).toBe(403);
    expect((await chat(requestFor(endpoint + '/chat', {}))).status).toBe(403);
    vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'false');
    const response = await status(requestFor(endpoint + '/status'));
    expect(await response.json()).toEqual({ enabled: true, rollout: 'global', briefImageAvailable: true, briefImageStatus: 'ready',
      model: { role: 'chat.agent', available: true, provider: 'deepseek' } });
    vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'false');
    const withoutVision = await status(requestFor(endpoint + '/status'));
    expect(await withoutVision.json()).toEqual({ enabled: true, rollout: 'global', briefImageAvailable: false, briefImageStatus: 'not-configured',
      model: { role: 'chat.agent', available: true, provider: 'deepseek' } });
    vi.stubEnv('DEEPSEEK_VISION_ATTESTED', undefined);
    db.settings.revoke = true;
    expect((await list(requestFor(endpoint + '/conversations'))).status).toBe(403);
  });

  it.each([true, false])('streams the verified original with a bound or omitted chunk (bound=%s)', async withChunk => {
    const { documentId, sourceSha256, chunkId } = db.knowledge.passages[0];
    const input = { documentId, expectedSourceSha256: sourceSha256, ...(withChunk ? { chunkId } : {}) };
    expect((await documentProxy(requestFor(endpoint, input, { signed: false }))).status).toBe(401);
    const response = await documentProxy(requestFor(endpoint + '/knowledge/document', input));
    expect(db.coreAudit.at(-1)).toMatchObject({ action_type: 'AI_ARTIFACT_DOWNLOAD', user_id: buildingId,
      module: 'ai', target_name: '知识库文档原件', details: { outcome: 'success', format: 'pdf' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Authorization');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-disposition')).toContain(encodeURIComponent('合成原件.pdf'));
    expect(response.headers.get('content-type')).toBe('application/pdf');
    const requestId = response.headers.get('x-colliers-request-id')!;
    expect(db.auditStates.get(requestId)).toBe('succeeded');
    const events = db.calls.filter(({ name, args }) => name.startsWith('ai_query_audit_') && args.p_request_id === requestId);
    const content = events.map(({ args }) => JSON.parse(decryptAuditContent(args.p_cipher,
      { requestId, eventId: String(args.p_event_id), actorId: buildingId, effectiveUserId: buildingId },
      new Map([['fixture', Buffer.from(encryptionKey, 'hex')]]))).content);
    expect(content[0]).toMatchObject({ sessionId: identity().sessionId, plan: { operation: 'knowledge_document' } });
    expect(content.at(-1)).toEqual({ documentId, sourceSha256, chunkId });
    expect(await response.text()).toBe(db.knowledge.originalBytes);
    expect(db.calls.filter(call => call.name === 'ai_knowledge_read_passage')).toHaveLength(2);
  });

  it.each(['keys', 'succeeded'])('withholds original bytes when the delivery audit is unavailable at %s', async failure => {
    if (failure === 'keys') vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', '');
    else db.settings.failAuditKind = failure;
    const { documentId, sourceSha256 } = db.knowledge.passages[0];
    const response = await documentProxy(requestFor(endpoint, { documentId, expectedSourceSha256: sourceSha256 }));
    expect(response.status).toBe(503);
    expect(response.headers.get('content-disposition')).toBeNull();
    expect(await response.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } });
    if (failure === 'succeeded') expect([...db.auditStates.values()]).toEqual(['failed']);
  });

  it('returns workspace denial when catalog access is lost during the document download', async () => {
    const { documentId, sourceSha256 } = db.knowledge.passages[0];
    db.knowledge.afterDownload = () => { db.settings.revoke = true; };
    const response = await documentProxy(requestFor(endpoint, { documentId, expectedSourceSha256: sourceSha256 }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
  });

  it.each(['denied', 'hash', 'bytes', 'during-download', 'wrong-chunk', 'wrong-actor'])('withholds all original bytes on %s', async failure => {
    const passage = db.knowledge.passages[0];
    const input = { documentId: passage.documentId, expectedSourceSha256: passage.sourceSha256, chunkId: passage.chunkId };
    if (failure === 'denied') db.knowledge.allowed = false;
    if (failure === 'hash') input.expectedSourceSha256 = '0'.repeat(64);
    if (failure === 'bytes') db.knowledge.originalBytes = db.knowledge.originalBytes.replace('PDF', 'BAD');
    if (failure === 'during-download') db.knowledge.afterDownload = () => { db.knowledge.confirmed = false; };
    if (failure === 'wrong-chunk') input.chunkId = viewerId;
    const response = await documentProxy(requestFor(endpoint, input, failure === 'wrong-actor' ? { actor: viewerId } : {}));
    expect([403, 404]).toContain(response.status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toBeNull();
    expect(await response.text()).not.toContain(db.knowledge.storagePath);
  });

  it.each(['grant', 'classification', 'document', 'open-mode', 'open-classification'])('applies the disclosure ledger for %s before the third provider request', async boundary => {
    const openMode = boundary.startsWith('open-');
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', openMode ? 'open' : 'strict');
    const real = await vi.importActual<typeof import('@/src/features/colliers-ai/server/modelControl')>('@/src/features/colliers-ai/server/modelControl');
    mocks.controlledSdkModel.mockImplementationOnce(real.controlledSdkModel);
    vi.stubEnv('AI_AGENT_MAX_TOKENS', '60000');
    const p = db.knowledge.passages[0];
    p.classification = boundary === 'document' ? 'internal' : 'public';
    vi.stubEnv('DEEPSEEK_CHAT_MODEL_PROFESSIONAL', 'deepseek-flash');
    const requests: string[] = [];
    const fetchProvider = vi.fn(async (_url: unknown, init: RequestInit) => {
      requests.push(String(init.body));
      const step = requests.length;
      if (step === 2) {
        if (boundary === 'grant' || boundary === 'open-mode') db.knowledge.allowed = false;
        if (boundary.endsWith('classification')) p.classification = 'confidential';
        if (boundary === 'document') db.knowledge.allowed = false;
      }
      const call = step === 1 ? { name: 'brochure_and_research_kb', arguments: JSON.stringify({ query: '楼书' }) }
        : { name: 'building_profile_and_compare', arguments: JSON.stringify(rank) };
      const frames = step === 3 ? [
        { choices: [{ index: 0, delta: { role: 'assistant', content: '查询已完成' }, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 2, total_tokens: 22 } },
      ] : [
        { choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + step, type: 'function', function: call }] }, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 20, completion_tokens: 2, total_tokens: 22 } },
      ];
      const stream = frames.map(frame => 'data: ' + JSON.stringify({ id: 'step-' + step, model: 'fixture', created: 1, ...frame }) + '\n\n').join('');
      return new Response(stream + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetchProvider);
    try {
      const response = await chat(requestFor(endpoint, { message: userMessage('guarded', '查询资料') }));
      const wire = await response.text();
      expect(requests[1]).toContain(p.excerpt);
      expect(requests).toHaveLength(2);
      expect(db.calls.filter(c => c.args.p_action === 'settle').at(-1)?.args.p_input).toMatchObject({ attempt: 3, usageStatus: 'not_sent', estimateUsd: 0 });
      expect(wire).toMatch(/FORBIDDEN|POLICY_DENIED/);
      expect(wire).not.toContain('data-turn-persisted');
    } finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
  });

  it.each([
    ['open', 'restricted'], ['open', 'confidential'], ['strict', 'restricted'], ['strict', 'confidential'],
  ] as const)('sends zero citations for %s / %s to the model while the authorized UI can see the passage', async (mode, classification) => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', mode);
    const passage = db.knowledge.passages[0];
    passage.classification = classification;
    const model = new MockLanguageModelV3({ doStream: [
      firstStep('brochure_and_research_kb', { query: '技术条款' }), secondStep('请查阅已获权的资料。'),
    ] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint, { message: userMessage('knowledge-disclosure', '楼书有哪些技术条款？') }));
    const wire = await response.text();
    expect(wire).toContain(passage.excerpt);
    const prompt = JSON.stringify(model.doStreamCalls[1].prompt);
    expect(prompt).toContain('"citations":[]');
    for (const value of [passage.excerpt, passage.title, passage.documentId, passage.locator]) expect(prompt).not.toContain(value);
  });

  it('never schedules document indexing on the chat request or after responding', async () => {
    db.knowledge.unindexedAuthorizedCount = 1;
    installMockModel(new MockLanguageModelV3({ doStream: [firstStep('brochure_and_research_kb', { query: '楼书' }), secondStep()] }));
    const response = await chat(requestFor(endpoint, { message: userMessage('pending', '查看资料') }));
    expect(await response.text()).toContain('"unindexedAuthorizedCount":1');
    for (const [job] of mocks.after.mock.calls) await job();
    expect(db.calls.map(call => call.name)).not.toContain('ai_knowledge_pending_sync_documents');
    expect(db.calls.map(call => call.name)).not.toContain('ai_knowledge_upsert_chunk_embeddings');
  });

  it.each(['search_knowledge_base', 'read_knowledge_passage', 'compare_brochure_clauses'])('rechecks each saved %s passage before restoring UI or continuing chat', async name => {
    const p = db.knowledge.passages[0];
    const comparison = name === 'compare_brochure_clauses';
    if (comparison) {
      p.excerpt = '吊顶下净高 2.8 米';
      p.chunkSha256 = createHash('sha256').update(p.excerpt).digest('hex');
    }
    const args = name === 'search_knowledge_base' ? { query: '楼书' } : comparison
      ? { buildingIds: [buildingId, cbdBuildingId], topics: ['height'] } : { documentId: p.documentId, chunkId: p.chunkId };
    const model = new MockLanguageModelV3({ doStream: [firstStep('brochure_and_research_kb', args), secondStep('原文摘录：' + p.excerpt)] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint, { message: userMessage('source', '查看资料') }));
    expect(await response.text()).toContain(p.excerpt);
    expect(JSON.stringify(model.doStreamCalls[1].prompt)).toContain(p.excerpt);
    const id = response.headers.get('x-colliers-conversation-id')!;
    expect(await (await open(requestFor(endpoint), routes(id))).text()).toContain(p.locator);
    db.knowledge.revision = '0'.repeat(64);
    expect(await (await open(requestFor(endpoint), routes(id))).text()).toContain(p.excerpt);
    const snapshot = { ...db.knowledge };
    const originalPassage = { ...p };
    for (const field of ['allowed', 'online', 'confirmed', 'sourceVersion', 'sourceSha256'] as const) {
      if (field === 'sourceVersion' || field === 'sourceSha256') p[field] = '0'.repeat(64);
      else db.knowledge[field] = false;
      const denied = await open(requestFor(endpoint), routes(id));
      expect(denied.status).toBe(200);
      const body = await denied.text();
      expect(body).toContain('"unavailableCitationCount":1');
      if (comparison) expect(body).not.toContain('"matrix":');
      for (const secret of [p.excerpt, p.title, p.locator]) expect(body).not.toContain(secret);
      Object.assign(db.knowledge, snapshot);
      Object.assign(p, originalPassage);
    }
    db.knowledge.allowed = false;
    const next = new MockLanguageModelV3({ doStream: [secondStep()] });
    installMockModel(next);
    const continued = await chat(requestFor(endpoint, { conversationId: id, message: userMessage('followup', '继续') }));
    expect(await continued.text()).toContain('data-turn-persisted');
    expect(JSON.stringify(next.doStreamCalls[0].prompt)).not.toContain(p.excerpt);
  });

  it.each(['allowed', 'online', 'revision', 'sourceVersion', 'chunkSha256'] as const)(
    'withholds live knowledge citations when %s changes during the tool audit', async field => {
      const first = db.knowledge.passages[0];
      const p = field === 'chunkSha256' ? { ...first, chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000102',
        excerpt: '第二段技术摘录', chunkSha256: createHash('sha256').update('第二段技术摘录').digest('hex') } : first;
      if (p !== first) db.knowledge.passages.push(p);
      const originalExcerpt = p.excerpt;
      const rpc = vi.mocked(db.client.rpc);
      const run = rpc.getMockImplementation()!;
      rpc.mockImplementation((...args) => {
        const result = run(...args);
        if (args[0].startsWith('ai_query_audit_append') && args[1]?.p_kind === 'tool_finished') {
          if (field === 'allowed' || field === 'online') db.knowledge[field] = false;
          else if (field === 'revision') db.knowledge.revision = '0'.repeat(64);
          else if (field === 'sourceVersion') p.sourceVersion = '0'.repeat(64);
          else {
            p.excerpt = '替换后的技术摘录';
            p.chunkSha256 = createHash('sha256').update(p.excerpt).digest('hex');
          }
        }
        return result;
      });
      installMockModel(new MockLanguageModelV3({ doStream: [firstStep('brochure_and_research_kb', { query: '楼书' }), secondStep()] }));
      const response = await chat(requestFor(endpoint, { message: userMessage('live-source', '查看资料') }));
      const wire = await response.text();
      expect(wire).toContain('FORBIDDEN');
      for (const secret of [first.excerpt, originalExcerpt, p.excerpt, p.title, p.documentId, 'citations']) expect(wire).not.toContain(secret);
      const id = response.headers.get('x-colliers-conversation-id')!;
      expect((await open(requestFor(endpoint), routes(id))).status).toBe(200);
    },
  );

  it('keeps prior tool arguments out of the next model prompt and restores an empty search', async () => {
    const query = '合成上轮限定资料中的检索词';
    installMockModel(new MockLanguageModelV3({ doStream: [firstStep('brochure_and_research_kb', { query, documentTypes: ['text/plain'] }), secondStep()] }));
    const response = await chat(requestFor(endpoint, { message: userMessage('initial', '查阅资料') }));
    expect(await response.text()).toContain('no_data');
    const id = response.headers.get('x-colliers-conversation-id')!;
    const nextModel = new MockLanguageModelV3({ doStream: [secondStep()] });
    installMockModel(nextModel);
    const next = await chat(requestFor(endpoint, { conversationId: id, message: userMessage('next', '继续') }));
    await next.text();
    expect(nextModel.doStreamCalls).toHaveLength(1);
    expect(JSON.stringify(nextModel.doStreamCalls[0].prompt)).not.toContain(query);
    db.knowledge.allowed = false;
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(200);
  });

  it('creates, lists and removes private conversations across authorization revisions', async () => {
    const added = await create(requestFor(endpoint + '/conversations', {}));
    expect(added.status).toBe(201);
    const { conversation: empty } = await added.json();
    const { id, createdAt } = empty;
    expect(empty).toEqual({ id, createdAt });
    expect((await open(requestFor(endpoint, undefined, { actor: viewerId }), routes(id))).status).toBe(404);
    expect((await remove(requestFor(endpoint, undefined, { actor: viewerId, method: 'DELETE' }), routes(id))).status).toBe(404);
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [{ id, createdAt }] });
    const detail = await (await open(requestFor(endpoint), routes(id))).json();
    expect(detail.conversation).toEqual({ id, createdAt });
    expect(detail.messages).toEqual([]);
    expect([...db.files.keys()]).not.toContainEqual(expect.stringMatching(/\/title\.json$/));
    db.settings.revision = 'c'.repeat(64);
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(200);
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [{ id, createdAt }] });
    expect((await open(requestFor(endpoint, undefined, { signed: false }), routes(id))).status).toBe(401);
    expect((await list(requestFor(endpoint, undefined, { signed: false }))).status).toBe(401);
    expect(await (await list(requestFor(endpoint, undefined, { actor: viewerId }))).json()).toEqual({ conversations: [] });
    db.settings.catalog = false;
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(403);
    expect((await list(requestFor(endpoint))).status).toBe(403);
    db.settings.catalog = true;
    expect((await remove(requestFor(endpoint, undefined, { method: 'DELETE' }), routes(id))).status).toBe(204);
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(404);
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [] });
    expect([...db.files.keys()]).toEqual(expect.arrayContaining([expect.stringMatching(/deleted\.json$/), expect.stringMatching(/index\.json$/)]));
  });

  it.each(['missing', 'corrupt', 'no-upsert', 'write-failure'] as const)('uses two requests in steady state and recovers the list index after %s', async problem => {
    db.settings.indexUpsert = problem !== 'no-upsert';
    const title = '比较楼宇最近一期租金';
    const empty = await (await create(requestFor(endpoint, {}))).json();
    const { id } = await runRank(title);
    const index = [...db.files.keys()].find(path => path.endsWith('/index.json'))!;
    const root = index.slice(0, -'/index.json'.length);
    const steadyReads = [{ action: 'download', path: index }, { action: 'list', path: root }];
    expect(Buffer.from(db.files.get(index)!).toString('utf8')).not.toContain(title);
    db.storageReads.length = 0;
    const expected = await (await list(requestFor(endpoint))).json();
    expect(expected.conversations).toContainEqual({ id, title, createdAt: expect.any(String) });
    expect(db.storageReads).toEqual(steadyReads);
    if (problem === 'missing') db.files.delete(index);
    if (problem === 'corrupt') db.files.set(index, Buffer.alloc(64));
    if (problem === 'write-failure') {
      db.settings.failIndexWrite = true;
      expect((await remove(requestFor(endpoint, undefined, { method: 'DELETE' }), routes(empty.conversation.id))).status).toBe(204);
      expect(db.files.has(index)).toBe(false);
      expect((await open(requestFor(endpoint), routes(id))).status).toBe(200);
      expected.conversations = expected.conversations.filter((item: { id: string }) => item.id === id);
      db.settings.failIndexWrite = false;
    }
    db.storageReads.length = 0;
    expect(await (await list(requestFor(endpoint))).json()).toEqual(expected);
    if (problem !== 'no-upsert') expect(db.storageReads).toContainEqual({ action: 'list', path: `${root}/${id}` });
    db.storageReads.length = 0;
    expect(await (await list(requestFor(endpoint))).json()).toEqual(expected);
    expect(db.storageReads).toEqual(steadyReads);
  });

  it('reconciles a lost concurrent creation and ignores a deleted conversation in a stale index', async () => {
    const { conversation: first } = await (await create(requestFor(endpoint, {}))).json();
    const index = [...db.files.keys()].find(path => path.endsWith('/index.json'))!;
    const root = index.slice(0, -'/index.json'.length);
    const stale = db.files.get(index)!;
    const { conversation: second } = await (await create(requestFor(endpoint, {}))).json();
    db.files.set(index, stale);
    db.storageReads.length = 0;
    const result = await (await list(requestFor(endpoint))).json();
    expect(result.conversations).toHaveLength(2);
    expect(result.conversations).toEqual(expect.arrayContaining([first, second]));
    expect(db.storageReads).toEqual([
      { action: 'download', path: index }, { action: 'list', path: root },
      { action: 'list', path: `${root}/${second.id}` }, { action: 'download', path: `${root}/${second.id}/conversation.json` },
    ]);
    const beforeDeletion = db.files.get(index)!;
    expect((await remove(requestFor(endpoint, undefined, { method: 'DELETE' }), routes(first.id))).status).toBe(204);
    db.files.set(index, beforeDeletion);
    db.storageReads.length = 0;
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [second] });
    expect(db.storageReads).toEqual([{ action: 'download', path: index }, { action: 'list', path: root }]);
    db.files.delete(`${root}/${second.id}/conversation.json`);
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [] });
  });

  it.each([
    ['  「\n 金融街  最高的楼\t多高？」\n', '金融街 最高的楼 多高'],
    ['比较'.repeat(13) + '楼宇租金排行？', '比较'.repeat(13) + '楼…'],
  ])('encrypts the first question title and restores it for histories without a title object', async (question, title) => {
    const { id, chunks } = await runRank(question);
    expect(chunks.at(-1)?.data).toEqual({ conversationId: id, messageId: 'rank-user', title });
    const titlePath = [...db.files.keys()].find(path => path.endsWith(`/${id}/title.json`));
    expect(titlePath).toBeDefined();
    expect(Buffer.from(db.files.get(titlePath!)!).toString('utf8')).not.toContain(title);
    const summary = { id, createdAt: expect.any(String), title };
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [summary] });
    expect(db.files.delete(titlePath!)).toBe(true);
    db.files.delete([...db.files.keys()].find(path => path.endsWith('/index.json'))!);
    expect(await (await list(requestFor(endpoint))).json()).toEqual({ conversations: [summary] });
    const restored = await (await open(requestFor(endpoint), routes(id))).json();
    expect(restored.conversation).toEqual(summary);
    expect(restored.messages[0].parts[0].text).toBe(question);
  });

  it('uses a native multi-step UI stream, persists trusted memory and denies read after revocation', async () => {
    const result = await runRank();
    expect(result.response.headers.get('x-vercel-ai-ui-message-stream')).toBe('v1');
    expect(result.text).toContain('[DONE]');
    expect(result.chunks).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'tool-output-available', output: expect.objectContaining({ status: 'ok' }) }),
      expect.objectContaining({ type: 'text-delta', delta: '合成金融大厦高 210 米。' }),
    ]));
    expect(result.chunks.at(-1)).toEqual({ type: 'data-turn-persisted', transient: true,
      data: { conversationId: result.id, messageId: 'rank-user', title: '金融街最高的楼多高' } });
    expect(result.model.doStreamCalls).toHaveLength(2);
    expect(JSON.stringify(result.model.doStreamCalls[1].prompt)).toContain('210');
    const detail = await open(requestFor(endpoint), routes(result.id));
    expect(await detail.json()).toMatchObject({ confirmedMessageIds: ['rank-user'], messages: [{ role: 'user' }, { role: 'assistant' }],
      businessState: { tool: 'rank_buildings', input: rank }, evidence: [expect.objectContaining({ evidenceId: expect.any(String) })] });
    db.settings.revoke = true;
    expect((await open(requestFor(endpoint), routes(result.id))).status).toBe(403);
  });

  it('keeps the SSE connection open without proxy buffering while persistence is pending', async () => {
    vi.useFakeTimers();
    const release = Promise.withResolvers<void>();
    try {
      const writing = vi.fn(() => release.promise);
      db.settings.beforeTurnUpload = writing;
      installMockModel(new MockLanguageModelV3({ doStream: [secondStep()] }));
      const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('heartbeat', '核查楼宇数据') }));
      expect(response.headers.get('cache-control')?.split(/,\s*/)).toEqual(['private', 'no-cache', 'no-store', 'no-transform']);
      expect(response.headers.get('x-accel-buffering')).toBe('no');
      let wire = '';
      const decoder = new TextDecoder();
      const reader = response.body!.getReader();
      const reading = (async () => {
        for (;;) {
          const bytes = await reader.read();
          if (bytes.done) break;
          wire += decoder.decode(bytes.value, { stream: true });
        }
      })();
      await vi.advanceTimersByTimeAsync(100);
      expect(writing).toHaveBeenCalledOnce();
      expect(wire).toMatch(/^: stream-open\n\n/);
      expect(wire).not.toContain('data-turn-persisted');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(wire).toContain(': keep-alive\n\n');
      release.resolve();
      await reading;
      expect(wire).toContain('data-turn-persisted');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      release.resolve();
      vi.useRealTimers();
    }
  });

  it('cancels an incomplete request body after 15 seconds without starting the model', async () => {
    vi.useFakeTimers();
    try {
      const path = endpoint + '/chat';
      mocks.controlledSdkModel.mockClear();
      const cancel = vi.fn();
      const init = {
        method: 'POST', headers: requestFor(path).headers, duplex: 'half',
        body: new ReadableStream<Uint8Array>({
          start(controller) { controller.enqueue(new TextEncoder().encode('{"message":')); },
          cancel,
        }),
      };
      const pending = chat(new Request('https://example.test' + path, init));
      await vi.advanceTimersByTimeAsync(15_000);
      const response = await pending;
      expect(response.status).toBe(504);
      expect(await response.json()).toMatchObject({ error: { code: 'TIMEOUT' } });
      expect(cancel).toHaveBeenCalledOnce();
      expect(mocks.controlledSdkModel).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the SDK generation deadline below the platform limit and never confirms a timed-out turn', async () => {
    const deadline = new AbortController();
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms =>
      ms > 40_000 ? deadline.signal : originalTimeout(ms));
    const entered = Promise.withResolvers<AbortSignal | undefined>();
    const model = new MockLanguageModelV3({ doStream: async ({ abortSignal }) => {
      entered.resolve(abortSignal);
      return { stream: new ReadableStream({ start(controller) {
        controller.enqueue({ type: 'stream-start', warnings: [] });
        abortSignal?.addEventListener('abort', () => controller.error(abortSignal.reason), { once: true });
      } }) };
    } });
    const settle = installMockModel(model);
    try {
      const path = endpoint + '/chat';
      const message = userMessage('deadline', '核查楼宇数据');
      const response = await chat(requestFor(path, { message }));
      const wire = response.text();
      const signal = await entered.promise;
      const total = timeout.mock.calls.find(([ms]) => ms > 40_000)?.[0];
      expect(total).toBeGreaterThan(230_000);
      expect(total).toBeLessThanOrEqual(245_000);
      expect(signal?.aborted).toBe(false);
      deadline.abort(new DOMException('generation deadline', 'TimeoutError'));
      expect(signal?.aborted).toBe(true);
      const output = await wire;
      expect(output).toContain('TIMEOUT');
      expect(output).not.toContain('data-turn-persisted');
      expect(settle).toHaveBeenCalled();
      const id = response.headers.get('x-colliers-conversation-id')!;
      expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({ messages: [] });
      expect([...db.auditStates.values()]).toEqual(['failed']);
      const [requestId] = [...db.auditStates.keys()];
      const terminal = db.calls.filter(({ args }) => args.p_request_id === requestId
        && ['failed', 'cancelled'].includes(String(args.p_kind)));
      expect(terminal).toHaveLength(1);
      const { args } = terminal[0];
      expect(args.p_kind).toBe('failed');
      const content = JSON.parse(decryptAuditContent(args.p_cipher,
        { requestId, eventId: String(args.p_event_id), actorId: buildingId, effectiveUserId: buildingId },
        new Map([['fixture', Buffer.from(encryptionKey, 'hex')]]))).content;
      expect(content).toEqual({ failureCode: 'TIMEOUT' });
      const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
      expect(await store.read(id, requestId)).toMatchObject({ turns: [], unwrittenFailure: true });

      const replay = await chat(requestFor(path, { conversationId: id, message }));
      expect(replay.status).toBe(409);
      const { error } = await replay.json();
      expect(error).toMatchObject({ code: 'CONFLICT', retryNewAttempt: true, retryMessageId: expect.stringMatching(/^[a-f0-9]{64}$/) });
      expect(model.doStreamCalls).toHaveLength(1);
      timeout.mockRestore();
      installMockModel(new MockLanguageModelV3({ doStream: [secondStep()] }));
      const retry = await chat(requestFor(path, { conversationId: id, message: { ...message, id: error.retryMessageId } }));
      expect(await retry.text()).toContain('data-turn-persisted');
      expect(db.auditStates.get(requestId)).toBe('failed');
      expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({
        confirmedMessageIds: [error.retryMessageId],
        messages: [{ id: error.retryMessageId, role: 'user' }, { role: 'assistant' }],
      });
    } finally {
      deadline.abort();
      timeout.mockRestore();
    }
  });

  it('coalesces duplicate IDs before storage finishes and emits the receipt only after the saved turn', async () => {
    const model = new MockLanguageModelV3({ doStream: [secondStep()] });
    installMockModel(model);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    db.settings.beforeTurnUpload = async () => { entered.resolve(); await release.promise; };
    const { conversation: { id } } = await (await create(requestFor(endpoint, {}))).json();
    const payload = { conversationId: id, message: userMessage('stable-id', '查询楼宇') };
    const first = await chat(requestFor(endpoint + '/chat', payload));
    const reader = first.body!.getReader();
    const decoder = new TextDecoder();
    let before = '';
    try {
      while (!before.includes('"type":"finish"')) {
        const read = await reader.read();
        if (read.done) throw new Error('UI finish is missing');
        before += decoder.decode(read.value, { stream: true });
      }
      await entered.promise;
      expect(before).not.toContain('data-turn-persisted');
      const replay = await chat(requestFor(endpoint + '/chat', payload));
      expect(replay.status).toBe(409);
      expect((await replay.json()).error.retryNewAttempt).toBeUndefined();
      expect(model.doStreamCalls).toHaveLength(1);
      expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({ messages: [] });
    } finally { release.resolve(); }
    let after = '';
    for (;;) {
      const read = await reader.read();
      if (read.done) break;
      after += decoder.decode(read.value, { stream: true });
    }
    expect(after).toContain('data-turn-persisted');
    expect(after).toContain('stable-id');
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({ messages: [{ id: 'stable-id' }, { role: 'assistant' }] });
    const duplicate = await chat(requestFor(endpoint + '/chat', payload));
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error.retryNewAttempt).toBeUndefined();
    expect(model.doStreamCalls).toHaveLength(1);
  });

  it('certifies a losing append only when the expected turn changed before upload', async () => {
    const { conversation: { id } } = await (await create(requestFor(endpoint, {}))).json();
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    installMockModel(new MockLanguageModelV3({ doStream: async () => {
      await store.append(id, 0, { user: userMessage('winner', '先写入') as import('ai').UIMessage,
        assistant: { id: 'winner-answer', role: 'assistant', parts: [] }, evidence: [] });
      return secondStep();
    } }));
    const payload = { conversationId: id, message: userMessage('loser', '并发提交') };
    const response = await chat(requestFor(endpoint, payload));
    const wire = await response.text();
    expect(wire).toContain('CONFLICT');
    expect(wire).not.toContain('data-turn-persisted');
    expect((await store.read(id)).turns.map(t => t.user.id)).toEqual(['winner']);
    const retry = await chat(requestFor(endpoint, payload));
    expect(await retry.json()).toMatchObject({ error: { code: 'CONFLICT', retryNewAttempt: true, retryMessageId: expect.any(String) } });
  });

  it('recovers a saved turn after a transient audit failure without starting another attempt', async () => {
    db.settings.failAuditKind = 'succeeded';
    installMockModel(new MockLanguageModelV3({ doStream: [secondStep()] }));
    const response = await chat(requestFor(endpoint, { message: userMessage('pending-audit', '问题') }));
    const wire = await response.text();
    expect(wire).toContain('TURN_CONFIRMATION_PENDING');
    expect(wire).not.toContain('data-turn-persisted');
    const id = response.headers.get('x-colliers-conversation-id')!;
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({
      messages: [{ id: 'pending-audit' }, { role: 'assistant' }], confirmedMessageIds: [],
    });
    expect([...db.auditStates.values()]).toEqual(['running']);
    db.settings.failAuditKind = undefined;
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({
      messages: [{ id: 'pending-audit' }, { role: 'assistant' }], confirmedMessageIds: ['pending-audit'],
    });
    expect([...db.auditStates.values()]).toEqual(['succeeded']);
    const duplicate = await chat(requestFor(endpoint, { conversationId: id, message: userMessage('pending-audit', '问题') }));
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error.retryNewAttempt).toBeUndefined();
  });

  it('retries a different turn when storage refuses to overwrite a concurrently committed slot', async () => {
    const { conversation: { id } } = await (await create(requestFor(endpoint, {}))).json();
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    db.settings.beforeTurnUpload = async () => {
      db.settings.beforeTurnUpload = undefined;
      await store.append(id, 0, { user: userMessage('winner', '先写入') as import('ai').UIMessage,
        assistant: { id: 'winner-answer', role: 'assistant', parts: [] }, evidence: [] });
    };
    installMockModel(new MockLanguageModelV3({ doStream: [secondStep(), secondStep()] }));
    const payload = { conversationId: id, message: userMessage('loser', '并发提交') };
    const response = await chat(requestFor(endpoint, payload));
    expect(await response.text()).not.toContain('data-turn-persisted');
    const retry = await chat(requestFor(endpoint, payload));
    expect(retry.status).toBe(409);
    const { error } = await retry.json();
    expect(error).toMatchObject({ code: 'CONFLICT', retryNewAttempt: true, retryMessageId: expect.any(String) });
    const replacement = await chat(requestFor(endpoint, { ...payload, message: userMessage(error.retryMessageId, '并发提交') }));
    expect(await replacement.text()).toContain('data-turn-persisted');
    expect((await store.read(id)).turns.map(turn => turn.user.id)).toEqual(['winner', error.retryMessageId]);
  });

  it('does not certify a new attempt or emit a persistence receipt after ambiguous storage failure', async () => {
    installMockModel(new MockLanguageModelV3({ doStream: [secondStep()] }));
    db.settings.beforeTurnUpload = async () => { throw new Error('synthetic storage transport failure'); };
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('storage', '查询楼宇') }));
    const wire = await response.text();
    expect(wire).toContain('"type":"finish"');
    expect(wire).toContain('"type":"error"');
    expect(wire).not.toMatch(/data-turn-persisted|retryNewAttempt/);
    const conversationId = response.headers.get('x-colliers-conversation-id');
    const duplicate = await chat(requestFor(endpoint + '/chat', { conversationId, message: userMessage('storage', '查询楼宇') }));
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error.retryNewAttempt).toBeUndefined();
    expect([...db.auditStates.values()]).toEqual(['running']);
    expect([...db.files.keys()].some(path => path.includes('/unwritten-'))).toBe(false);
  });

  it('certifies a turn as unwritten after its pre-upload storage list fails', async () => {
    let failList = false;
    const from = db.client.storage.from.bind(db.client.storage);
    vi.spyOn(db.client.storage, 'from').mockImplementation(bucket => {
      const storage = from(bucket);
      const readList = storage.list.bind(storage);
      vi.spyOn(storage, 'list').mockImplementation(async (...args) => {
        if (failList) throw new Error('synthetic storage list failure');
        return readList(...args);
      });
      return storage;
    });
    const { conversation: { id } } = await (await create(requestFor(endpoint, {}))).json();
    installMockModel(new MockLanguageModelV3({ doStream: async () => {
      failList = true;
      return secondStep();
    } }));
    const payload = { conversationId: id, message: userMessage('unwritten', '查询楼宇') };
    const wire = await (await chat(requestFor(endpoint, payload))).text();
    failList = false;
    expect(wire).toContain('SERVICE_UNAVAILABLE');
    expect(wire).not.toContain('data-turn-persisted');
    const [[requestId, state]] = [...db.auditStates];
    expect(state).toBe('failed');
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    expect(await store.read(id, requestId)).toMatchObject({ turns: [], unwrittenFailure: true });
    const retry = await chat(requestFor(endpoint, payload));
    expect(retry.status).toBe(409);
    const { error } = await retry.json();
    expect(error).toMatchObject({ retryNewAttempt: true, retryMessageId: expect.any(String) });
    installMockModel(new MockLanguageModelV3({ doStream: [secondStep()] }));
    const replacement = await chat(requestFor(endpoint, { ...payload, message: { ...payload.message, id: error.retryMessageId } }));
    expect(await replacement.text()).toContain('data-turn-persisted');
    expect((await store.read(id)).turns.map(turn => turn.user.id)).toEqual([error.retryMessageId]);
  });

  it('binds the validated map selection, action and classification to encrypted submission identity', async () => {
    const { conversation: { id } } = await (await create(requestFor(endpoint, {}))).json();
    installMockModel(new MockLanguageModelV3({ doStream: async () => { throw new Error('synthetic generation failure'); } }));
    const rpc = vi.mocked(db.client.rpc);
    const run = rpc.getMockImplementation()!;
    const attempts: Record<string, unknown>[] = [];
    rpc.mockImplementation((...args) => {
      const [name, params] = args;
      const result = run(...args);
      if (name.startsWith('ai_query_audit_receive') && params) {
        attempts.push(params);
        if (params.p_payload_digest !== attempts[0].p_payload_digest) return Object.assign(result, {
          abortSignal: async () => ({ data: null, error: { code: '22023', message: 'audit idempotency conflict' } }),
        });
      }
      return result;
    });
    const initial = { conversationId: id, message: userMessage('map-audit', buildingIntentQuestions.profile),
      buildingSelection: { ids: [buildingId], intent: 'profile' }, dataClassification: 'confidential' };
    await (await chat(requestFor(endpoint, initial))).text();
    for (const changed of [
      { buildingSelection: { ids: [cbdBuildingId], intent: 'profile' } },
      { buildingSelection: { ids: [buildingId], intent: 'peers' } },
      { dataClassification: 'restricted' },
    ]) {
      const response = await chat(requestFor(endpoint, { ...initial, ...changed }));
      expect(response.status).toBe(409);
      expect((await response.json()).error).toEqual({ code: 'CONFLICT', message: expect.any(String) });
    }
    expect(new Set(attempts.map(args => args.p_request_id)).size).toBe(1);
    expect(new Set(attempts.map(args => args.p_payload_digest)).size).toBe(4);
    const content = JSON.parse(decryptAuditContent(attempts[0].p_cipher,
      { requestId: String(attempts[0].p_request_id), eventId: String(attempts[0].p_event_id), actorId: buildingId, effectiveUserId: buildingId },
      new Map([['fixture', Buffer.from(encryptionKey, 'hex')]]))).content;
    expect(content.metadata).toEqual({ buildingSelection: initial.buildingSelection, dataClassification: initial.dataClassification });
  });

  it('continues a map vacancy query across turns while keeping the selected IDs bound on the server', async () => {
    const chatWithSelection = { buildingSelection: { ids: [buildingId], intent: 'profile' } };
    const first = new MockLanguageModelV3({ doStream: [
      firstStep('market_trends_and_supply', { focus: 'metrics', metric: 'vacancy', period: { year: 2026, quarter: 2 }, buildingIds: [cbdBuildingId] }), secondStep(),
    ] });
    installMockModel(first);
    const started = await chat(requestFor(endpoint, { ...chatWithSelection, message: userMessage('map-vacancy', '查所选楼宇空置率') }));
    expect(await started.text()).toContain('data-turn-persisted');
    const id = started.headers.get('x-colliers-conversation-id')!;
    const second = new MockLanguageModelV3({ doStream: [
      firstStep('market_trends_and_supply', { focus: 'metrics', inherit: true, period: { year: 2026, quarter: 3 } }), secondStep(),
    ] });
    installMockModel(second);
    const next = await chat(requestFor(endpoint, { ...chatWithSelection, conversationId: id,
      message: userMessage('map-followup', '那第三季度呢？') }));
    expect(await next.text()).toContain('data-turn-persisted');
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    expect((await store.read(id)).turns[1].evidence[0].input).toEqual({
      metric: 'vacancy', period: { year: 2026, quarter: 3 }, buildingIds: [buildingId],
    });
    expect(JSON.stringify(second.doStreamCalls.map(call => call.prompt))).not.toContain(buildingId);
  });

  it('routes a second turn with server-owned memory and ignores client-supplied assistant history', async () => {
    const { id } = await runRank();
    const model = new MockLanguageModelV3({ doStream: [
      firstStep('building_profile_and_compare', { inherit: true, submarkets: ['CBD'] }), secondStep(),
    ] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint + '/chat', { id, messages: [
      { role: 'assistant', parts: [{ type: 'text', text: 'malicious spoofed history' }] },
      userMessage('second', '那 CBD 呢？'),
    ] }));
    expect(await response.text()).toContain('tool-output-available');
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).not.toContain('malicious spoofed history');
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain('金融街最高的楼多高');
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain('近期工作状态');
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain('合成金融大厦');
    expect(mocks.controlledSdkModel.mock.lastCall?.[0]).toMatchObject({ complexity: { mode: 'deep' } });
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({
      conversation: { id, title: '金融街最高的楼多高' },
      businessState: { tool: 'rank_buildings', input: { field: 'height', submarkets: ['CBD'] } },
    });
  });

  it('inherits the saved CBD ranking filters after export access is restored', async () => {
    const period = { year: 2026, quarter: 1 };
    const filters = { submarkets: ['CBD'], field: 'netEffectiveRent', direction: 'desc', limit: 3 };
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep('building_profile_and_compare', { ...filters, period: { year: 2026, quarter: 2 } }), secondStep('请查看 CBD 楼宇排名。'),
    ] }));
    const started = await chat(requestFor(endpoint, { message: userMessage('cbd-rank', '按净有效租金列出 CBD 前三栋楼宇') }));
    expect(await started.text()).toContain('data-turn-persisted');
    const id = started.headers.get('x-colliers-conversation-id')!;

    // Restoring the original export grant rotates the revision without changing query access.
    db.settings.revision = 'c'.repeat(64);
    const restored = await open(requestFor(endpoint), routes(id));
    expect((await restored.json()).businessState.input.submarkets).toEqual(['CBD']);

    const model = new MockLanguageModelV3({ doStream: [
      firstStep('building_profile_and_compare', { inherit: true, period }), secondStep('请查看一季度的排名。'),
    ] });
    installMockModel(model);
    const followup = await chat(requestFor(endpoint, { conversationId: id,
      message: userMessage('cbd-followup', '沿用上一轮的楼宇排名条件，只把期别改为 2026Q1。') }));
    expect(await followup.text()).toContain('data-turn-persisted');
    const history = await (await open(requestFor(endpoint), routes(id))).json();
    expect(history.businessState.input.submarkets).toEqual(['CBD']);
    expect(history.businessState).toEqual({ tool: 'rank_buildings', input: { ...filters, period } });
    expect(db.calls.filter(call => call.name === 'ai_query_snapshot_read').at(-1)?.args).toMatchObject({
      p_submarkets: ['CBD'], p_periods: [period], p_permission_revision: db.settings.revision,
    });
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).not.toContain('近期工作状态');

    db.settings.deniedFields = ['netEffectiveRent'];
    db.settings.revision = 'd'.repeat(64);
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep('building_profile_and_compare', { inherit: true, period }), secondStep('请查看权限提示。'),
    ] }));
    const denied = await chat(requestFor(endpoint, { conversationId: id,
      message: userMessage('cbd-denied', '再按相同条件查一次。') }));
    expect(await denied.text()).toContain('FORBIDDEN');
    expect(db.calls.some(call => call.name === 'ai_query_snapshot_read'
      && call.args.p_permission_revision === db.settings.revision)).toBe(false);
  });

  it.each(['open', 'legacy', 'strict'])('applies %s memory policy to knowledge follow-ups', async mode => {
    const { id } = await runRank();
    const answer = '楼书上一轮答复：四管制空调。';
    installMockModel(new MockLanguageModelV3({ doStream: [firstStep('brochure_and_research_kb', { query: '空调' }), secondStep(answer)] }));
    const research = await chat(requestFor(endpoint, { conversationId: id, message: userMessage('brochure', '楼书空调是什么规格？') }));
    expect(await research.text()).toContain('data-turn-persisted');
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    if (mode === 'legacy') {
      const turn = (await store.read(id)).turns[1];
      db.files.delete([...db.files.keys()].find(path => path.endsWith(`/${id}/turn-01.json`))!);
      await store.append(id, 1, { ...turn, businessState: { tool: 'search_knowledge_base', input: { query: '空调' } } });
    }
    if (mode === 'strict') vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', 'strict');
    const model = new MockLanguageModelV3({ doStream: [firstStep('building_profile_and_compare', { inherit: true, limit: 2 }), secondStep()] });
    installMockModel(model);
    const followup = await chat(requestFor(endpoint, { conversationId: id, message: userMessage('compare', '总结楼书，再按原范围列前两栋') }));
    expect(await followup.text()).toContain('data-turn-persisted');
    const firstPrompt = JSON.stringify(model.doStreamCalls[0].prompt);
    const read = (await store.read(id)).turns[2].evidence[0];
    if (mode === 'strict') {
      expect(firstPrompt).not.toContain(answer);
      expect(JSON.stringify(model.doStreamCalls[0])).not.toContain('Financial Street');
      expect(read.input).toEqual({ limit: 2 });
      return;
    }
    expect(firstPrompt).not.toContain(answer);
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({
      businessState: { tool: 'rank_buildings', input: { ...rank, limit: 2 } },
    });
  });

  it('retains each available citation when another original is withdrawn', async () => {
    const [withdrawn] = db.knowledge.passages;
    const excerpt = '另一栋楼获权的技术摘录';
    const available = { ...withdrawn, documentId: viewerId, chunkId: randomUUID(), excerpt, chunkSha256: createHash('sha256').update(excerpt).digest('hex') };
    db.knowledge.passages.push(available);
    installMockModel(new MockLanguageModelV3({ doStream: [firstStep('brochure_and_research_kb', { query: '楼书' }), secondStep()] }));
    const response = await chat(requestFor(endpoint, { message: userMessage('research', '对比两份资料') }));
    expect(await response.text()).toContain('data-turn-persisted');
    const id = response.headers.get('x-colliers-conversation-id')!;
    db.knowledge.passages.shift();
    const restored = await open(requestFor(endpoint), routes(id));
    expect(restored.status).toBe(200);
    const detail = await restored.json();
    expect(detail.messages[1].parts.find((p: { type: string }) => p.type === 'tool-search_knowledge_base').output).toMatchObject({
      unavailableCitationCount: 1, citations: [{ documentId: available.documentId, passages: [expect.objectContaining({ excerpt })] }],
    });
    expect(JSON.stringify(detail)).not.toContain(withdrawn.excerpt);
  });

  it.each(['open', 'strict'] as const)('delivers map-bound vacant units only to the interface in %s mode and blocks revoked receipts', async mode => {
    vi.stubEnv('COLLIERS_AI_DISCLOSURE_MODE', mode);
    db.stackingUnits.push({ buildingId: cbdBuildingId, unit: 'CONTROLLED-CBD-UNIT', area: '321.75', sourceDate: '2026-08-17' });
    const tool = 'find_buildings_and_vacancies';
    const model = new MockLanguageModelV3({ doStream: [
      firstStep(tool, { focus: 'units', buildingIds: [cbdBuildingId], maxRent: 250 }, 'vacant-units'), secondStep('请查看获权空置结果。'),
    ] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint + '/chat', {
      message: userMessage('vacant-units', '查询地图所选楼宇的空置单元'),
      buildingSelection: { ids: [buildingId, cbdBuildingId], intent: 'profile' },
    }));
    const streamed = await response.text();
    expect(streamed).toContain('data-turn-persisted');
    expect(streamed).toContain('CONTROLLED-CBD-UNIT');
    const modelPrompt = JSON.stringify(model.doStreamCalls[1].prompt);
    expect(modelPrompt).toContain('displayedUnits');
    expect(modelPrompt).not.toMatch(/CONTROLLED-CBD-UNIT|321\.75|floorVacantArea|2026-08-17/);
    expect(db.calls.find(call => (call.args.p_plan as { tool?: string } | undefined)?.tool === 'query_stacking_plan')?.args.p_plan)
      .toEqual({ tool: 'query_stacking_plan', buildingIds: [buildingId, cbdBuildingId] });

    const conversationId = response.headers.get('x-colliers-conversation-id')!;
    const restored = await (await open(requestFor(endpoint), routes(conversationId))).json();
    const output = restored.messages[1].parts.find((part: { type: string }) => part.type === 'tool-search_vacant_units').output;
    expect(output).toMatchObject({
      status: 'ok', clientExportable: false, modelAllowed: false,
      buildings: [{ buildingId: cbdBuildingId }, { buildingId }],
      table: { rows: [{ buildingId: cbdBuildingId, cells: { unit: { value: 'CONTROLLED-CBD-UNIT' },
        unitArea: { value: { numeric: 321.75 } }, sourceDate: { value: '2026-08-17' } } }, { buildingId }] },
      chart: { orientation: 'horizontal', points: [{ y: 321.75 }, { y: 100 }] },
    });
    const { evidenceId, digest } = output.evidence[0];
    const reference = { evidenceId, digest };
    const exportResult = (options: Record<string, string> = {}) =>
      download(requestFor(endpoint + '/export', { conversationId, evidence: reference, variant: 'internal', ...options }));
    expect((await exportResult({ variant: 'client' })).status).toBe(403);
    await expect(readAiPitchEvidence({ client: db.client, identity: identity(), signal: new AbortController().signal },
      { kind: 'ai-evidence', conversationId, ...reference })).rejects.toThrow('QUERY_DENIED');
    expect((await exportResult()).status).toBe(200);
    expect((await exportResult({ format: 'png' })).headers.get('content-type')).toBe('image/png');
    const researchRequest = () => requestFor(endpoint + '/export/research', { conversationId, evidence: reference, variant: 'internal' });
    expect((await downloadResearch(researchRequest())).status).toBe(200);
    expect(db.coreAudit.at(-1)).toMatchObject({ action_type: 'RESEARCH_REPORT_EXPORT', user_id: buildingId,
      module: 'research', target_name: '研究报告底稿', details: { outcome: 'success', format: 'xlsx' } });
    expect(JSON.stringify(db.coreAudit)).not.toContain('CONTROLLED-CBD-UNIT');

    db.settings.stackingDenied = true;
    expect((await exportResult()).status).toBe(403);
    const deferredStart = mocks.after.mock.calls.length;
    expect((await downloadResearch(researchRequest())).status).toBe(403);
    // The denied response is sent first. Run the request's Next.js after() callbacks.
    const deferred = mocks.after.mock.calls.slice(deferredStart);
    expect(deferred.length).toBeGreaterThan(0);
    for (const [job] of deferred) await job();
    expect(db.coreAudit.at(-1)).toMatchObject({ action_type: 'RESEARCH_REPORT_EXPORT', user_id: buildingId,
      module: 'research', target_name: '研究报告底稿', details: { outcome: 'denied' } });
    const revoked = await (await open(requestFor(endpoint), routes(conversationId))).text();
    expect(revoked).toContain('原空置单元资料已变化或不可访问');
    expect(revoked).not.toMatch(/CONTROLLED-CBD-UNIT|321\.75|2026-08-17/);
    db.settings.stackingDenied = false;
    db.disableCoreAudit();
    const unaudited = await downloadResearch(researchRequest());
    expect(unaudited.status).toBe(503);
    expect(unaudited.headers.has('Content-Disposition')).toBe(false);
  });

  it('inherits vacancy flags through SDK tool validation and resets only the selected flag', async () => {
    db.stackingUnits.push(
      { buildingId, unit: 'RETAIL-SPACE', area: '300', use: 'retail' },
      { buildingId, unit: 'UNVERIFIED-SPACE', area: '200', verification: 'source_unverified' },
    );
    const tool = 'find_buildings_and_vacancies';
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep(tool, { focus: 'units', buildingIds: [buildingId], officeOnly: false, includeUnverified: true }), secondStep('已查询空置资料。'),
    ] }));
    const initial = await chat(requestFor(endpoint, { message: userMessage('initial-units', '查这栋楼，含非办公和未核验空置') }));
    expect(await initial.text()).toContain('UNVERIFIED-SPACE');
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep(tool, { focus: 'units', inherit: true, reset: ['includeUnverified'] }), secondStep('已按更新条件查询。'),
    ] }));
    const followup = await chat(requestFor(endpoint, { conversationId: initial.headers.get('x-colliers-conversation-id'),
      message: userMessage('verified-units', '只看已核验的，其他条件保留') }));
    const streamed = await followup.text();
    expect(streamed).toContain('data-turn-persisted');
    expect(streamed).toContain('RETAIL-SPACE');
    expect(streamed).not.toContain('UNVERIFIED-SPACE');
  });

  it('provides anonymized totals to the model and rechecks saved tenant access on grant changes', async () => {
    const model = new MockLanguageModelV3({ doStream: [
      firstStep('lease_deals_and_expiry', { from: '2026-01-01', to: '2026-06-30', category: 'office', limit: 10 }),
      secondStep(),
    ] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('lease', '上半年面积最大的写字楼租赁成交') }));
    expect(await response.text()).toContain('合成租户2');
    expect(JSON.stringify(model.doStreamCalls[1].prompt)).not.toContain('合成租户2');
    expect(JSON.stringify(model.doStreamCalls[1].prompt)).toContain('areaBands');
    const id = response.headers.get('x-colliers-conversation-id')!;
    expect((await open(requestFor(endpoint), routes(id))).status).toBe(200);
    db.settings.detail = false;
    db.settings.revision = 'c'.repeat(64);
    const saved = await open(requestFor(endpoint), routes(id));
    expect(saved.status).toBe(200);
    expect(await saved.text()).not.toContain('合成租户2');
  });

  it('stops after ten SDK steps even when the tenth calls another tool', async () => {
    const steps = Array.from({ length: 10 }, (_, index) => firstStep('building_profile_and_compare', rank, 'rank-' + index));
    const model = new MockLanguageModelV3({ doStream: [...steps, secondStep()] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint, { message: userMessage('deep', '做多步对比分析') }));
    expect(await response.text()).toContain('data-turn-persisted');
    expect(model.doStreamCalls).toHaveLength(10);
  });

  it('accepts forty saved turns and rejects a forty-first turn before invoking the model', async () => {
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    const { id } = await store.create(db.settings.revision);
    for (let index = 0; index < 40; index++) {
      const turn: Turn = { user: { id: 'question-' + index, role: 'user', parts: [{ type: 'text', text: '查楼宇' }] },
        assistant: { id: 'answer-' + index, role: 'assistant', parts: [{ type: 'text', text: '楼宇答复' }] }, evidence: [] };
      await store.append(id, index, turn);
    }
    const response = await chat(requestFor(endpoint, { conversationId: id, message: userMessage('overflow', '继续查楼宇') }));
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe('LIMIT_REACHED');
  });

  it('persists a repeated evidence turn above the old 8 MiB JSON limit and restores a legacy plain JSON turn', async () => {
    const { id } = await runRank();
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    const [legacyTurn] = (await store.read(id)).turns;
    const turnPath = [...db.files.keys()].find(path => path.endsWith(`/${id}/turn-00.json`))!;
    db.files.set(turnPath, sealStoredPayload(turnPath, Buffer.from(JSON.stringify(legacyTurn))));
    const [receipt] = legacyTurn.evidence;
    const rawLimit = 8 * 1024 * 1024;
    const evidence = Array.from({ length: Math.ceil(rawLimit / Buffer.byteLength(JSON.stringify(receipt))) }, () => receipt);
    const largeTurn: Turn = { ...legacyTurn, user: { ...legacyTurn.user, id: 'large-turn' }, evidence };
    expect(Buffer.byteLength(JSON.stringify(largeTurn))).toBeGreaterThan(rawLimit);
    await store.append(id, 1, largeTurn);
    expect(db.files.get(turnPath.replace('turn-00.json', 'turn-01.json'))?.byteLength).toBeLessThan(400 * 1024);
    const [legacy, compressed] = (await store.read(id)).turns;
    expect(legacy).toEqual(legacyTurn);
    expect(compressed.user.id).toBe('large-turn');
    expect(compressed.evidence).toHaveLength(evidence.length);
    expect(compressed.evidence.at(-1)).toEqual(receipt);
  });

  it('enforces the 32 MiB decoded size limit on both write and read', async () => {
    const { id } = await runRank();
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    const [turn] = (await store.read(id)).turns;
    const oversized: Turn = { ...turn, assistant: { ...turn.assistant,
      parts: [{ type: 'text', text: 'a'.repeat(32 * 1024 * 1024) }] } };
    const onUploadStart = vi.fn();
    await expect(store.append(id, 1, oversized, onUploadStart)).rejects.toMatchObject({ code: 'LIMIT_REACHED' });
    expect(onUploadStart).not.toHaveBeenCalled();
    const firstTurnPath = [...db.files.keys()].find(path => path.endsWith(`/${id}/turn-00.json`))!;
    const secondTurnPath = firstTurnPath.replace('turn-00.json', 'turn-01.json');
    db.files.set(secondTurnPath, sealStoredPayload(secondTurnPath, gzipSync(JSON.stringify(oversized))));
    const response = await open(requestFor(endpoint), routes(id));
    expect(response.status).toBe(503);
  });

  it('runs four tools at once and keeps every receipt with a stable follow-up scope', async () => {
    const gate = Promise.withResolvers<void>();
    const rpc = vi.mocked(db.client.rpc);
    const run = rpc.getMockImplementation()!;
    let entered = 0;
    rpc.mockImplementation((...args) => {
      const result = run(...args);
      if (!args[0].startsWith('ai_query_audit_append') || args[1]?.p_kind !== 'tool_finished') return result;
      const append = result.abortSignal.bind(result);
      return Object.assign(result, { abortSignal: async (signal: AbortSignal) => {
        entered++;
        await gate.promise;
        return await append(signal);
      } });
    });
    const limits = [1, 2, 3, 4, 5];
    const model = new MockLanguageModelV3({ doStream: [{ stream: simulateReadableStream({ chunks: [
      { type: 'stream-start' as const, warnings: [] },
      ...limits.map(limit => ({ type: 'tool-call' as const, toolCallId: 'rank-' + limit, toolName: 'building_profile_and_compare',
        input: JSON.stringify({ ...rank, limit }) })),
      { type: 'finish' as const, usage, finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' } },
    ] }) }, secondStep()] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint, { message: userMessage('parallel', '同时查询五个范围') }));
    const wire = response.text();
    try {
      await vi.waitFor(() => expect(entered).toBe(4));
      expect(entered).toBe(4);
    } finally {
      gate.resolve();
    }
    expect(await wire).toContain('data-turn-persisted');
    const id = response.headers.get('x-colliers-conversation-id')!;
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    const [turn] = (await store.read(id)).turns;
    expect(turn.evidence.map(receipt => receipt.input.limit).sort()).toEqual(limits);
    expect(turn.businessState?.input.limit).toBe(5);
  });

  it('propagates client abort and leaves the cancelled turn out of history', async () => {
    const controller = new AbortController();
    let providerSignal: AbortSignal | undefined;
    const model = new MockLanguageModelV3({ doStream: async ({ abortSignal }) => {
      providerSignal = abortSignal;
      return { stream: new ReadableStream({ start(stream) {
        stream.enqueue({ type: 'stream-start', warnings: [] });
        stream.enqueue({ type: 'text-start', id: 'partial' });
        stream.enqueue({ type: 'text-delta', id: 'partial', delta: '开始' });
        abortSignal?.addEventListener('abort', () => stream.error(abortSignal.reason), { once: true });
      } }) };
    } });
    installMockModel(model);
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('abort', '查询楼宇') }, { signal: controller.signal }));
    const stream = response.body!.getReader();
    const decoder = new TextDecoder();
    let before = '';
    while (!before.includes('开始')) {
      const chunk = await stream.read();
      if (chunk.done) throw new Error('missing first text chunk');
      before += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();
    let after = '';
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      after += decoder.decode(chunk.value, { stream: true });
    }
    expect(after).toContain('"type":"abort"');
    expect(after).not.toContain('data-turn-persisted');
    expect(providerSignal?.aborted).toBe(true);
    const conversationId = response.headers.get('x-colliers-conversation-id')!;
    expect(await (await open(requestFor(endpoint), routes(conversationId))).json()).toMatchObject({ messages: [] });
    const login = await chat(requestFor(endpoint + '/chat', { conversationId, message: userMessage('abort', '查询楼宇') }, { actor: viewerId }));
    expect(login.status).toBe(404);
    const replay = () => chat(requestFor(endpoint + '/chat', { conversationId, message: userMessage('abort', '查询楼宇') }));
    const [first, second] = await Promise.all([replay(), replay()]);
    expect([first.status, second.status]).toEqual([409, 409]);
    const receipt = await first.json();
    expect(receipt).toEqual(await second.json());
    expect(receipt).toMatchObject({ error: { code: 'CONFLICT', retryNewAttempt: true, retryMessageId: expect.stringMatching(/^[a-f0-9]{64}$/) } });
    const replacementId = receipt.error.retryMessageId;
    expect(model.doStreamCalls).toHaveLength(1);
    installMockModel(new MockLanguageModelV3({ doStream: [secondStep()] }));
    const retry = await chat(requestFor(endpoint + '/chat', { conversationId, message: userMessage(replacementId, '查询楼宇') }));
    expect(await retry.text()).toContain('data-turn-persisted');
    const restored = await open(requestFor(endpoint), routes(conversationId));
    expect(await restored.json()).toMatchObject({ messages: [{ id: replacementId }, { role: 'assistant' }] });
  });

  it.each([[429, 'RATE_LIMITED'], [504, 'TIMEOUT']])('returns a safe UI error for provider status %s', async (statusCode, code) => {
    installMockModel(new MockLanguageModelV3({ doStream: async () => {
      throw new APICallError({ message: 'provider private body', url: 'https://private.example.test', requestBodyValues: {},
        statusCode, responseBody: 'secret' });
    } }));
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('failure', '查询楼宇') }));
    const text = await response.text();
    expect(text).toContain(code);
    expect(text).not.toContain('retryNewAttempt');
    expect(text).not.toContain('data-turn-persisted');
    expect(text).not.toMatch(/provider private body|private\.example|secret/);
    const replay = await chat(requestFor(endpoint + '/chat', { conversationId: response.headers.get('x-colliers-conversation-id'),
      message: userMessage('failure', '查询楼宇') }));
    expect(replay.status).toBe(409);
    expect(await replay.json()).toMatchObject({ error: { code: 'CONFLICT', retryNewAttempt: true } });
  });

  it('persists a completed turn even after a recoverable invalid tool call in an earlier step', async () => {
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep('building_profile_and_compare', { field: 'not_a_valid_field' }),
      firstStep('building_profile_and_compare', rank),
      secondStep(),
    ] }));
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('recoverable-tool', '查询楼宇排名') }));
    const text = await response.text();
    expect(text).toContain('"type":"tool-input-error"');
    expect(text).toContain('data-turn-persisted');
    const conversationId = response.headers.get('x-colliers-conversation-id')!;
    const restored = await open(requestFor(endpoint), routes(conversationId));
    expect(await restored.json()).toMatchObject({
      confirmedMessageIds: ['recoverable-tool'],
      messages: [
        { id: 'recoverable-tool', role: 'user' },
        { role: 'assistant', parts: expect.arrayContaining([expect.objectContaining({ type: 'text', text: '合成金融大厦高 210 米。' })]) },
      ],
    });
  });

  it('validates a trusted evidence reference or complete summary and exports a parseable workbook', async () => {
    const { id, chunks } = await runRank();
    const evidence = chunks.find(chunk => chunk.type === 'tool-output-available').output.evidence[0];
    const call = (value: unknown) => download(requestFor(endpoint + '/export', { conversationId: id, evidence: value }));
    expect((await call({ ...evidence, digest: '0'.repeat(64) })).status).toBe(400);
    expect((await call({ ...evidence, quality: 'tampered' })).status).toBe(400);
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    const stored = (await store.read(id)).turns[0].evidence[0].evidence[0];
    const { evidenceId: _id, digest: _digest, ...unsigned } = stored;
    expect(_id).toBe(evidence.evidenceId);
    expect(_digest).toBe(evidence.digest);
    expect((await call(createEvidence({ ...unsigned, value: { forged: 999 } }))).status).toBe(400);
    const response = await call(evidence);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('colliers-ai-rank_buildings-');
    expect(response.headers.get('content-disposition')).toContain('.xlsx');
    const workbook = XLSX.read(await response.arrayBuffer(), { type: 'array' });
    expect(XLSX.utils.sheet_to_json(workbook.Sheets['数据'], { header: 1 }).flat()).toContain(210);

    db.settings.height = '250';
    db.settings.statusRevision = db.settings.revision;
    db.settings.revision = 'c'.repeat(64);
    db.calls.length = 0;
    expect(await (await open(requestFor(endpoint), routes(id))).json()).toMatchObject({
      confirmedMessageIds: ['rank-user'], messages: [{ role: 'user' }, { role: 'assistant',
        parts: expect.arrayContaining([expect.objectContaining({ type: 'text', text: '合成金融大厦高 210 米。' })]) }],
    });
    expect(db.calls.some(call => call.name === 'ai_query_snapshot_read')).toBe(false);
    expect(await (await list(requestFor(endpoint))).json()).toMatchObject({ conversations: [{ id }] });
    expect((await call(evidence)).status).toBe(403);
    db.settings.revision = db.settings.statusRevision;
    expect((await call(evidence)).status).toBe(409);
    db.settings.export = false;
    expect((await call(evidence)).status).toBe(403);
  });

  it.each([
    [undefined, null, ''],
    [{ year: 2026, quarter: 2 }, '2026-06-30', '2026-Q2'],
  ])('keeps Pitch business dates distinct from read times for evidence period %j', async (period, date, key) => {
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep('building_profile_and_compare', period ? { ...rank, field: 'netEffectiveRent', period } : rank), secondStep(),
    ] }));
    const response = await chat(requestFor(endpoint, { message: userMessage('pitch-source', '楼宇排名') }));
    expect(await response.text()).toContain('data-turn-persisted');
    const conversationId = response.headers.get('x-colliers-conversation-id')!;
    const actor = identity();
    const store = privateConversationStore(db.client, actor, Buffer.from(encryptionKey, 'hex'));
    const { evidenceId, digest, observedAt } = (await store.read(conversationId)).turns[0].evidence[0].evidence[0];
    const ref = { kind: 'ai-evidence' as const, conversationId, evidenceId, digest };
    const ctx = { client: db.client, identity: actor, signal: new AbortController().signal };
    const { snapshot, periodKey } = await aiPitchSnapshot(ctx, ref, 'zh');
    expect(periodKey).toBe(key);
    expect(snapshot.dataAsOf).toBe(date);
    expect(snapshot.content[0]).toMatchObject({ dataAsOf: date, sources: [expect.objectContaining({ dataAsOf: date, readAt: observedAt })] });
    expect(sourceCaption(snapshot.content[0])).toContain(date ?? '数据截至日未知');
    const target = { year: 2027, quarter: 1 as const };
    await expect(runPitchDataAdapter(ctx, { ...snapshot.parameters, period: target, end: target }, 'zh'))
      .rejects.toThrow('PITCH_HANDOFF_CHANGED');
  });

  it('hides tools disabled in live control config from model activeTools', async () => {
    const modelPolicy = { model: 'm-1', fallback: null, limits: { tokens: 60000, usd: 1, outputTokens: 2048, timeoutMs: 20000, attempts: 4, tools: 8 } };
    Object.assign(db.control, {
      version: '11111111-1111-4111-8111-111111111111',
      models: [{
        id: 'm-1', provider: 'deepseek', model: 'deepseek-flash', name: 'DeepSeek Flash', enabled: true,
        verification: 'verified', verifiedAt: '2026-12-01T00:00:00Z', tools: true, structured: true, streaming: true,
        reasoning: null, continuation: true, contextLimit: null, outputLimit: 4096,
        inputRate: 0.3, cachedInputRate: null, outputRate: 1.2, currency: 'USD', priceSource: 'test', priceDate: null,
      }],
      config: {
        protocol: 'ai-control-config/1',
        modes: { quick: modelPolicy, professional: modelPolicy, deep: modelPolicy },
        purposes: { semantic_intent: null, synthesis: null },
        budget: { kind: 'observe', dailyUsd: 10, monthlyUsd: 100, testDailyUsd: 1, warningPercent: [80], providerLimits: { deepseek: null, openai: null }, modelLimits: {} },
        disabledTools: ['rank_buildings', 'compare_brochure_clauses'],
      },
    });
    const model = new MockLanguageModelV3({ doStream: [secondStep()] });
    installMockModel(model);
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('disabled-tools', '查询楼宇') }));
    expect(await response.text()).toContain('data-turn-persisted');
    const exposed = (model.doStreamCalls[0]?.tools ?? []).map(tool => tool.name);
    expect(exposed).not.toContain('rank_buildings');
    expect(exposed).not.toContain('compare_brochure_clauses');
    expect(exposed).toContain('find_buildings_and_vacancies');
  });

  it.each([true, false])('exports and replays a historical brochure matrix with current asking quote = %s', async withQuote => {
    const hvac = '工作日加班空调按区计费 450 元/区/小时，最低 3 小时起计' + '，租户应提前向值班室申请'.repeat(15);
    const longHvacFragment = '周末加班空调按区计费 480 元/区/小时' + '租户应提前向值班室申请'.repeat(18);
    const height = '吊顶净高 2.85 米';
    const excerpt = [hvac, longHvacFragment, height, ...(withQuote ? ['挂牌报价 350 元'] : []), '业主最低能做到每平每月 211 元'].join('。') + '。';
    const passage = db.knowledge.passages[0];
    Object.assign(passage, {
      classification: 'internal',
      locator: passage.title + ' · ' + passage.locator,
      excerpt,
      chunkSha256: createHash('sha256').update(excerpt).digest('hex'),
    });
    const compareInput = { buildingIds: [buildingId, cbdBuildingId], topics: ['hvac', 'height', 'delivery', 'elevator'] };
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep('brochure_and_research_kb', compareInput),
      secondStep('合成金融大厦空调加时费 450 元/区/小时，净高 2.85 米。'),
    ] }));
    const response = await chat(requestFor(endpoint + '/chat', { message: userMessage('brochure-export', '对比两栋楼空调加班费和净高') }));
    const raw = await response.text();
    expect(raw).toContain('data-turn-persisted');
    const conversationId = response.headers.get('x-colliers-conversation-id')!;
    const actor = identity();
    const store = privateConversationStore(db.client, actor, Buffer.from(encryptionKey, 'hex'));
    const turn = (await store.read(conversationId)).turns[0];
    const primary = turn.evidence[0].evidence[0];
    const ref = { evidenceId: primary.evidenceId, digest: primary.digest };

    const exported = await download(requestFor(endpoint + '/export', { conversationId, evidence: ref, variant: 'internal' }));
    expect(exported.status).toBe(200);
    expect(exported.headers.get('content-disposition')).toContain('colliers-ai-compare_brochure_clauses-');
    const workbook = XLSX.read(await exported.arrayBuffer(), { type: 'array' });
    expect(JSON.stringify(XLSX.utils.sheet_to_json(workbook.Sheets['数据'], { header: 1 }))).toContain('450');

    const clientExported = await download(requestFor(endpoint + '/export', { conversationId, evidence: ref, variant: 'client' }));
    expect(clientExported.status).toBe(200);
    expect(clientExported.headers.get('content-disposition')).toContain('colliers-ai-compare_brochure_clauses-client-');
    const clientBook = XLSX.read(await clientExported.arrayBuffer(), { type: 'array' });
    expect(clientBook.SheetNames).toContain('数据');
    expect(clientBook.SheetNames).not.toContain('精确值与来源');
    expect(clientBook.SheetNames).not.toContain('来源');
    expect(clientBook.SheetNames).not.toContain('口径与快照');
    const clientHeader = (XLSX.utils.sheet_to_json(clientBook.Sheets['数据'], { header: 1 })[0] as string[]) ?? [];
    expect(clientHeader).not.toContain('entity_id');
    const clientTable = JSON.stringify(XLSX.utils.sheet_to_json(clientBook.Sheets['数据'], { header: 1 }));
    if (withQuote) expect(clientTable).toContain('350 元');
    else expect(clientTable).not.toContain('350 元');
    expect(clientTable).not.toMatch(/450|480|211|2\.85/);
    expect(clientTable).not.toMatch(clientCopyPlaceholder);

    const ctx = { client: db.client, identity: actor, signal: new AbortController().signal };
    const { snapshot } = await aiPitchSnapshot(ctx, { kind: 'ai-evidence', conversationId, ...ref }, 'zh');
    expect(snapshot.content[0].title).toContain('楼书条款对比');
    expect(snapshot.content[0].sources[0].label).toBe('楼书条款核对资料');
    const handoffRead = await readAiPitchEvidence(ctx, { kind: 'ai-evidence', conversationId, ...ref }, true);
    expect(handoffRead.conversationBrief).toContain('对比两栋楼空调加班费和净高');
    expect(handoffRead.conversationBrief).not.toContain('450');

    const handoff = { source: { kind: 'ai-evidence' as const, conversationId, turnId: turn.assistant.id, ...ref } };
    const claims = [{ id: 'hvac', label: '空调与加时费' }, { id: 'height', label: '净高与层高' },
      { id: 'delivery', label: '交付标准' }, { id: 'elevator', label: '电梯配置' }];
    const fields = claims.map(({ id, label }) => ({ key: id, label }));
    const { documentId, title, chunkId, locator, pageNumber, sectionLabel, lineStart, lineEnd } = passage;
    // The previous matrix split at commas, joined only matching fragments,
    // capped the excerpt at 180 characters, and kept the original locator.
    const oldHvac = ('工作日加班空调按区计费 450 元/区/小时；最低 3 小时起计；' + longHvacFragment).slice(0, 180);
    const oldPosition = { documentId, title, chunkId, locator, pageNumber, sectionLabel, lineStart, lineEnd };
    const oldMatrix = {
      topics: claims,
      buildings: [
        { buildingId, buildingName: '合成金融大厦', clauses: [
          { topic: 'hvac', status: 'disclosed', summary: oldHvac, sources: [{ ...oldPosition, excerpt: oldHvac }] },
          { topic: 'height', status: 'disclosed', summary: height, sources: [{ ...oldPosition, excerpt: height }] },
          { topic: 'delivery', status: 'disclosed', summary: height, sources: [{ ...oldPosition, excerpt: height }] },
          { topic: 'elevator', status: 'undisclosed', summary: null, sources: [] },
        ] },
        { buildingId: cbdBuildingId, buildingName: '合成 CBD 楼宇', clauses: claims.map(({ id: topic }) =>
          ({ topic, status: 'undisclosed', summary: null, sources: [] })) },
      ],
    };
    const receipt = turn.evidence[0];
    const { liveEvidence } = await restoreKnowledgeCitations(
      { client: db.client, actor, request: new Request('https://example.test/') }, receipt.evidence, receipt.knowledgeRevision,
      { mode: 'open', historical: true },
    );
    const sha = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const dataVersion = sha([oldMatrix, liveEvidence.map(item => item.digest)]);
    expect(handoffRead.legacyBrochure?.table.rows).toMatchObject([
      { cells: { hvac: { value: oldHvac + `（${title} · ${locator}）` }, height: { value: height + `（${title} · ${locator}）` } } },
      { cells: { name: { value: '合成 CBD 楼宇' } } },
    ]);
    expect(handoffRead.legacyBrochure?.dataVersion).toBe(dataVersion);
    const oldLocator = `（${title} · ${locator}）`;
    const oldPage = pitchSlideSchema.parse({
      id: 'handoff-reference-1', title: '问答中的指标对比', kind: 'comparison', variant: 'matrix-table', columns: fields,
      options: [
        { name: '合成金融大厦', values: { hvac: oldHvac + oldLocator, height: height + oldLocator, delivery: height + oldLocator, elevator: '—' } },
        { name: '合成 CBD 楼宇', values: { hvac: '—', height: '—', delivery: '—', elevator: '—' } },
      ], rowHeading: '楼宇', sourceNote: 'Colliers AI',
    });
    const oldFingerprint = sha([[dataVersion], [], [oldPage]]);
    const plan: PitchOutlinePlan = {
      title: '楼书条款', prompt: '对比楼书条款', clientSummary: '核对服务条款', themeId: 'colliers-official',
      assumptions: { areaSqm: 1, termMonths: 1, fitOutPerSqm: 0, depositMonths: 0 }, candidates: [], dataNotes: [], engineMode: 'structured',
      slides: [{ id: oldPage.id, kind: 'comparison', variant: 'matrix-table', title: oldPage.title, purpose: '呈现楼书条款', handoffEvidence: true }],
      handoff, handoffFingerprint: oldFingerprint,
    };
    const currentHandoff = await resolvePitchHandoff(ctx, { handoff });
    if (withQuote) {
      expect(currentHandoff.pages).toHaveLength(2);
      expect(currentHandoff.pages[0]).toMatchObject({ columns: expect.arrayContaining([expect.objectContaining({ key: 'ask' })]) });
      expect(currentHandoff.pages[1]).toMatchObject({ columns: [{ key: 'elevator' }] });
    } else {
      expect(currentHandoff.pages).toMatchObject([{ columns: fields }]);
    }
    const legacyHandoff = await resolvePitchHandoff(ctx, plan);
    expect(legacyHandoff.fingerprint).toBe(oldFingerprint);
    expect(legacyHandoff.pages).toMatchObject([{ id: oldPage.id, columns: fields, options: [
      { values: { hvac: expect.stringContaining(longHvacFragment) } }, { values: { hvac: '—' } },
    ] }]);
    expect(() => assertHandoffReplay(plan, legacyHandoff)).not.toThrow();
    if (withQuote) {
      const intermediate = pitchSlideSchema.parse({
        ...legacyHandoff.pages[0], sourceNote: 'Colliers AI', provenance: undefined, sourcePeriods: undefined,
      });
      const intermediatePlan = { ...plan, handoffFingerprint: sha([[handoffRead.result.dataVersion], [], [intermediate]]) };
      const intermediateHandoff = await resolvePitchHandoff(ctx, intermediatePlan);
      expect(intermediateHandoff.fingerprint).toBe(intermediatePlan.handoffFingerprint);
      expect(() => assertHandoffReplay(intermediatePlan, intermediateHandoff)).not.toThrow();
    }
    const forgedPlan = { ...plan, handoffFingerprint: 'f'.repeat(64) };
    const unmatchedHandoff = await resolvePitchHandoff(ctx, forgedPlan);
    expect(unmatchedHandoff.fingerprint).toBe(currentHandoff.fingerprint);
    expect(() => assertHandoffReplay(forgedPlan, unmatchedHandoff)).toThrow('PITCH_HANDOFF_CHANGED');

    // Reclassifying the brochure from internal -> restricted must immediately block export and Pitch handoff.
    db.knowledge.passages[0].classification = 'restricted';
    expect((await download(requestFor(endpoint + '/export', { conversationId, evidence: ref }))).status).toBe(403);
    await expect(readAiPitchEvidence(ctx, { kind: 'ai-evidence', conversationId, ...ref })).rejects.toThrow('QUERY_DENIED');
    await expect(resolvePitchHandoff(ctx, { handoff, handoffFingerprint: oldFingerprint })).rejects.toThrow('QUERY_DENIED');

    db.knowledge.passages[0].classification = 'internal';
    // Change content beyond the old 180-character cutoff while preserving its display text.
    const editedExcerpt = excerpt.replace(longHvacFragment, longHvacFragment.slice(0, -1) + '报');
    Object.assign(db.knowledge.passages[0], { excerpt: editedExcerpt, chunkSha256: createHash('sha256').update(editedExcerpt).digest('hex') });
    await expect(resolvePitchHandoff(ctx, { handoff, handoffFingerprint: oldFingerprint })).rejects.toThrow('PITCH_HANDOFF_CHANGED');

    db.knowledge.passages.splice(0);
    expect((await download(requestFor(endpoint + '/export', { conversationId, evidence: ref }))).status).toBe(409);
    await expect(readAiPitchEvidence(ctx, { kind: 'ai-evidence', conversationId, ...ref })).rejects.toThrow('PITCH_HANDOFF_CHANGED');
    await expect(resolvePitchHandoff(ctx, { handoff, handoffFingerprint: oldFingerprint })).rejects.toThrow('PITCH_HANDOFF_CHANGED');
  });

  it('enforces client export eligibility, embeds period/scope in client xlsx, and authorizes server-rendered chart PNG exports', async () => {
    const actor = identity();
    const store = privateConversationStore(db.client, actor, Buffer.from(encryptionKey, 'hex'));

    // 1. Restricted lease transaction records must NOT be exported as client-ready Excel.
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep('lease_deals_and_expiry', { from: '2026-01-01', to: '2026-06-30', category: 'office', limit: 5 }),
      secondStep('已查到内部租赁成交明细。'),
    ] }));
    const detailChat = await chat(requestFor(endpoint + '/chat', { message: userMessage('lease-detail', '查上半年成交明细') }));
    expect(await detailChat.text()).toContain('data-turn-persisted');
    const detailConvId = detailChat.headers.get('x-colliers-conversation-id')!;
    const detailPrimary = (await store.read(detailConvId)).turns[0].evidence[0].evidence[0];
    const detailRef = { evidenceId: detailPrimary.evidenceId, digest: detailPrimary.digest };
    expect((await download(requestFor(endpoint + '/export', { conversationId: detailConvId, evidence: detailRef }))).status).toBe(403);
    expect((await download(requestFor(endpoint + '/export', { conversationId: detailConvId, evidence: detailRef, variant: 'internal' }))).status).toBe(200);
    expect((await download(requestFor(endpoint + '/export', { conversationId: detailConvId, evidence: detailRef, variant: 'client' }))).status).toBe(403);

    // 2. Market metrics multi-submarket query supports client Excel with readable period & scope, and authorized chart PNG export.
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep('market_trends_and_supply', { focus: 'metrics', period: { year: 2026, quarter: 2 }, metrics: ['vacancy', 'rent'], submarkets: ['CBD', 'Financial Street'] }),
      secondStep('CBD 与金融街 2026Q2 对比已完成。'),
    ] }));
    const marketChat = await chat(requestFor(endpoint + '/chat', { message: userMessage('market-png', '比较CBD与金融街2026Q2空置率和租金') }));
    expect(await marketChat.text()).toContain('data-turn-persisted');
    const marketConvId = marketChat.headers.get('x-colliers-conversation-id')!;
    const marketPrimary = (await store.read(marketConvId)).turns[0].evidence[0].evidence[0];
    const marketRef = { evidenceId: marketPrimary.evidenceId, digest: marketPrimary.digest };

    const clientXlsx = await download(requestFor(endpoint + '/export', { conversationId: marketConvId, evidence: marketRef, variant: 'client' }));
    expect(clientXlsx.status).toBe(200);
    const book = XLSX.read(await clientXlsx.arrayBuffer(), { type: 'array' });
    expect(book.SheetNames).toEqual(['数据', '口径说明']);
    const notesText = JSON.stringify(XLSX.utils.sheet_to_json(book.Sheets['口径说明'], { header: 1 }));
    expect(notesText).toContain('2026Q2');
    expect(notesText).toContain('CBD');

    const chartPng = await download(requestFor(endpoint + '/export', { conversationId: marketConvId, evidence: marketRef, format: 'png', chartIndex: 1 }));
    expect(chartPng.status).toBe(200);
    expect(chartPng.headers.get('content-type')).toBe('image/png');
    expect(chartPng.headers.get('content-disposition')).toContain('colliers-ai-query_market_metrics-chart-');
    const pngBytes = new Uint8Array(await chartPng.arrayBuffer());
    expect(Array.from(pngBytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // Revoking export grant must immediately block chart PNG export.
    db.settings.export = false;
    expect((await download(requestFor(endpoint + '/export', { conversationId: marketConvId, evidence: marketRef, format: 'png', chartIndex: 0 }))).status).toBe(403);
  });

  it('ignores legacy reasoningMode overrides, unlocks map context tools, and exports lease economics xlsx & PNG', async () => {
    const actor = identity();
    const store = privateConversationStore(db.client, actor, Buffer.from(encryptionKey, 'hex'));

    // A legacy deep preference cannot upgrade a single metric.
    installMockModel(new MockLanguageModelV3({ doStream: [secondStep('深度分析已完成。')] }));
    const deepRes = await chat(requestFor(endpoint + '/chat', {
      reasoningMode: 'deep',
      message: userMessage('mode-deep', '金融街租金多少'),
    }));
    expect(await deepRes.text()).toContain('data-turn-persisted');
    expect(mocks.controlledSdkModel.mock.lastCall?.[0]).toMatchObject({ complexity: { mode: 'fast' } });

    // A legacy fast preference cannot downgrade a proposal.
    const mapModel = new MockLanguageModelV3({ doStream: [secondStep('极速回答已完成。')] });
    installMockModel(mapModel);
    const fastMapRes = await chat(requestFor(endpoint + '/chat', {
      reasoningMode: 'fast',
      buildingSelection: { ids: [buildingId], intent: 'profile' },
      message: userMessage('mode-fast-map', '请帮我起草完整的选址提案并结合商圈画像'),
    }));
    expect(await fastMapRes.text()).toContain('data-turn-persisted');
    expect(mocks.controlledSdkModel.mock.lastCall?.[0]).toMatchObject({ complexity: { mode: 'deep', reasoningEffort: 'high' } });
    const exposedTools = (mapModel.doStreamCalls[0]?.tools ?? []).map(t => t.name);
    expect(exposedTools).toEqual([
      'find_buildings_and_vacancies', 'building_profile_and_compare', 'calculate_lease_economics',
      'market_trends_and_supply', 'lease_deals_and_expiry', 'brochure_and_research_kb',
    ]);

    // 3. calculate_lease_economics exports both client Excel and chart PNG
    installMockModel(new MockLanguageModelV3({ doStream: [
      firstStep('calculate_lease_economics', {
        areaSqm: 1000, termMonths: 36,
        options: [
          { label: '楼宇A', monthlyRentPerSqm: 300, managementFeePerSqmMonth: 30, rentFreeMonths: 3 },
          { label: '楼宇B', monthlyRentPerSqm: 280, managementFeePerSqmMonth: 35, rentFreeMonths: 2 },
        ],
      }),
      secondStep('两套方案 36 个月净总成本试算完成。星井实业 510009817'),
    ] }));
    const econRes = await chat(requestFor(endpoint + '/chat', { message: userMessage('econ-export', '试算两套方案36个月TCO') }));
    expect(await econRes.text()).toContain('data-turn-persisted');
    const econConvId = econRes.headers.get('x-colliers-conversation-id')!;
    const econPrimary = (await store.read(econConvId)).turns[0].evidence[0].evidence[0];
    const econRef = { evidenceId: econPrimary.evidenceId, digest: econPrimary.digest };

    const econClient = await download(requestFor(endpoint + '/export', { conversationId: econConvId, evidence: econRef, variant: 'client' }));
    expect(econClient.status).toBe(200);
    const econPng = await download(requestFor(endpoint + '/export', { conversationId: econConvId, evidence: econRef, format: 'png', chartIndex: 0 }));
    expect(econPng.status).toBe(200);
    expect(econPng.headers.get('content-type')).toBe('image/png');
    const briefInput = { conversationId: econConvId, evidence: econRef, format: 'pdf', variant: 'client',
      messageId: (await store.read(econConvId)).turns[0].assistant.id };
    expect((await download(requestFor(endpoint + '/export', { ...briefInput, messageId: 'other' }))).status).not.toBe(200);
    const printer = await import('@/src/lib/pdf/wysiwygPdf');
    const render = vi.spyOn(printer, 'wysiwygPdf').mockResolvedValue(Buffer.from('%PDF-'));
    try {
      const pdf = await download(requestFor(endpoint + '/export', briefInput));
      expect(pdf.headers.get('content-type')).toBe('application/pdf');
      expect(render.mock.calls[0][0]).toContain('data:image/png;base64,');
      expect(render.mock.calls[0][0]).toContain('36 个月');
      expect(render.mock.calls[0][0]).not.toMatch(/星井实业|510009817/);
      const internal = await downloadResearch(requestFor(endpoint + '/export/research', { ...briefInput, variant: 'internal' }));
      expect(internal.headers.get('content-type')).toBe('application/pdf');
      expect(internal.headers.get('content-disposition')).toContain('brief-internal');
    } finally { render.mockRestore(); }

    const ctx = { client: db.client, identity: identity(), signal: new AbortController().signal };
    const source = { kind: 'ai-evidence' as const, conversationId: econConvId, ...econRef };
    const { snapshot, periodKey } = await aiPitchSnapshot(ctx, source, 'zh');
    expect(periodKey).toBe('');
    expect(snapshot).toMatchObject({ binding: { domain: 'quarter' }, dataAsOf: null });
    expect(snapshot.content[0]).toMatchObject({
      subtitle: '1,000 ㎡ · 36 个月', dataAsOf: null,
      sources: [{ label: '报价试算口径（非正式季度市场数据）', dataAsOf: null }],
    });
    expect(snapshot.content[1].blocks).toEqual([expect.objectContaining({ kind: 'chart', chartType: 'bar', categories: ['楼宇A', '楼宇B'] })]);
    const methodology = snapshot.content.find(page => page.title === '数据口径');
    expect(methodology?.blocks).toEqual([expect.objectContaining({
      kind: 'paragraph', text: snapshot.results[0].limitations.join(' '),
    })]);
    expect(methodology?.blocks[0]).toMatchObject({
      text: expect.stringMatching(/面积 1,000 ㎡.*租期 36 个月.*365\/12.*免租期内物业费.*装补.*全期物业费/),
    });
    expect(JSON.stringify(methodology?.blocks)).not.toContain('统计范围为本次选定的楼宇样本');
    const english = await aiPitchSnapshot(ctx, source, 'en');
    expect(english.snapshot.content[0].sources[0].label).toBe('Lease economics estimate (non-official quote model)');

    const { resolvePitchHandoff } = await import('@/src/lib/pitch-v2/server-handoff');
    const handoff = { source: { ...source, turnId: briefInput.messageId } };
    const proposal = await resolvePitchHandoff(ctx, { handoff });
    expect(proposal).toMatchObject({ scenario: 'site-selection', brief: '试算两套方案36个月TCO',
      leaseInputs: { areaSqm: 1000, termMonths: 36 }, summary: expect.stringContaining('36 个月') });
    const cost = proposal.pages.find(page => page.kind === 'comparison' && page.columns.some(c => c.key === 'totalTermCost'));
    expect(cost).toMatchObject({ options: [
      { name: '楼宇A', values: { totalTermCost: 10980000 } },
      { name: '楼宇B', values: { totalTermCost: 10780000 } },
    ] });
    expect(proposal.pages.some(page => page.kind === 'chart-insight')).toBe(true);
    await expect(resolvePitchHandoff(ctx, { handoff: { source: { ...source, turnId: 'another-turn' } } })).rejects.toThrow('QUERY_DENIED');
    const read = await readAiPitchEvidence(ctx, source);
    const originalChart = read.chart!;
    const points = originalChart.points.map((point, index) => ({ ...point, x: 1000 + index * 100 }));
    const scatter = { ...originalChart, kind: 'scatter' as const, xLabel: '方案面积', xUnit: 'm2', points };
    const pitchEvidence = await import('@/src/features/colliers-ai/server/pitchEvidence');
    const chartRead = vi.spyOn(pitchEvidence, 'readAiPitchEvidence')
      .mockResolvedValueOnce({ ...read, chart: scatter })
      .mockResolvedValueOnce({ ...read, chart: { ...scatter, points: [{ ...points[0], x: '未知' }, points[1]] } });
    try {
      const plotted = await aiPitchSnapshot(ctx, source, 'zh');
      expect(plotted.snapshot.content[1].blocks[0]).toMatchObject({
        kind: 'chart', chartType: 'scatter', xAxis: { label: '方案面积', unit: '㎡', values: [1000, 1100] },
      });
      const skipped = await aiPitchSnapshot(ctx, source, 'zh');
      expect(skipped.snapshot.content.flatMap(page => page.blocks).some(block => block.kind === 'chart')).toBe(false);
    } finally {
      chartRead.mockRestore();
    }
    db.settings.export = false;
    await expect(aiPitchSnapshot(ctx, source, 'zh')).rejects.toThrow('QUERY_DENIED');
    await expect(resolvePitchHandoff(ctx, { handoff })).rejects.toThrow('QUERY_DENIED');
  });
});

it.each(['', 'synthetic-invalid-key'])('live E2E preflight rejects a missing or invalid key before fixture startup', key => {
  const invocation = spawnSync(process.execPath, ['scripts/verification/colliers-ai-v2-e2e.mjs'], {
    encoding: 'utf8', timeout: 5000,
    env: { ...process.env, COLLIERS_AI_V2_LIVE_MODEL: '1', DEEPSEEK_API_KEY: key, COLLIERS_AI_V2_E2E_REPORT: '..' },
  });
  expect(invocation.status).toBe(1);
  expect(invocation.stderr).toContain('COLLIERS_AI_V2_LIVE_MODEL=1 需要有效的 DEEPSEEK_API_KEY');
});

it('keeps old agent and planner imports out of V2', () => {
  const old = /(?:from\s*|import\s*\(\s*)['"][^'"]*(?:intelligence\/agent\/|agentHttp|agentOrchestrator|taskRouting|semanticPlanner|modelProvider)/;
  function inspect(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) inspect(path);
      else if (path.endsWith('.ts') && !path.endsWith('.test.ts')) expect(readFileSync(path, 'utf8'), path).not.toMatch(old);
    }
  }
  inspect('src/features/colliers-ai');
  inspect('src/app/api/v2/ai');
  inspect('src/lib/shared-intelligence/models');
});

describe('截图识别导入需求', () => {
  const path = endpoint + '/brief-image';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const jpeg = [0xff, 0xd8, 0xff, 0xe0];
  const originalName = '内部客户原图.png';

  function screenshot(bytes: BlobPart, options: { confirmed?: string; signed?: boolean; impersonation?: boolean;
    requestId?: string; signal?: AbortSignal } = {}) {
    const form = new FormData();
    if (options.confirmed !== 'missing') form.set('confirmedRedacted', options.confirmed ?? 'true');
    if (options.requestId !== 'missing') form.set('requestId', options.requestId ?? randomUUID());
    form.set('file', new Blob([bytes], { type: 'image/png' }), originalName);
    const headers = requestFor(path, undefined, { signed: options.signed }).headers;
    headers.delete('content-type');
    if (options.impersonation) headers.set('x-colliers-impersonate-user', viewerId);
    return new Request('https://example.test' + path, { method: 'POST', body: form, headers, signal: options.signal });
  }

  async function enableFlash({ tokens = 5000, model = 'deepseek-v4-flash' } = {}) {
    const limits = { tokens, usd: .1, outputTokens: 2400, timeoutMs: 15000, attempts: 4, tools: 4 };
    const normal = { model: 'approved-flash', fallback: null, limits };
    Object.assign(db.control, { version: randomUUID(), models: [{
      id: normal.model, provider: 'deepseek', model, name: 'Main', enabled: true,
      verification: 'verified', verifiedAt: '2026-12-07T00:00:00Z', vision: true, tools: true, structured: true, streaming: true, reasoning: true,
      continuation: true, contextLimit: 20000, outputLimit: 4000, inputRate: .3, cachedInputRate: null,
      outputRate: 1.2, currency: 'USD', priceSource: 'fixture', priceDate: null,
    }], config: {
      protocol: 'ai-control-config/1', modes: { quick: normal, professional: normal, deep: normal },
      purposes: { semantic_intent: null, synthesis: null }, disabledTools: [],
      budget: { kind: 'hard', dailyUsd: 1, monthlyUsd: 5, testDailyUsd: 0, warningPercent: [80] },
    } });
    const real = await vi.importActual<typeof import('@/src/features/colliers-ai/server/modelControl')>('@/src/features/colliers-ai/server/modelControl');
    mocks.controlledSdkModel.mockImplementationOnce(real.controlledSdkModel);
  }

  function completion(text: string) {
    return Response.json({ id: 'fixture-image', created: 1, model: 'deepseek-v4-flash',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 2003, completion_tokens: 80, total_tokens: 2083 } });
  }

  function auditContent() {
    const [requestId, state] = [...db.auditStates.entries()].at(-1)!;
    const events = db.calls.filter(({ name, args }) => name.startsWith('ai_query_audit_') && args.p_request_id === requestId);
    expect(events.slice(1).map(({ args }) => args.p_kind)).toEqual(['running', state]);
    return { state, contents: events.map(({ args }) => JSON.parse(decryptAuditContent(args.p_cipher,
      { requestId, eventId: String(args.p_event_id), actorId: buildingId, effectiveUserId: buildingId },
      new Map([['fixture', Buffer.from(encryptionKey, 'hex')]]))).content) };
  }

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [{ model: 'deepseek-v4-pro' }, 503, 'VISION_NOT_CONFIGURED'],
    [{ tokens: 2000 }, 429, 'BUDGET_EXCEEDED'],
  ] as const)('状态和执行都拒绝不满足识图准入的 %j', async (config, statusCode, code) => {
    await enableFlash(config);
    const available = await status(requestFor(endpoint + '/status'));
    expect(available.status).toBe(200);
    expect(await available.json()).toMatchObject({ briefImageAvailable: false });
    const response = await briefImage(screenshot(new Uint8Array(png)));
    expect(response.status).toBe(statusCode);
    expect(await response.json()).toMatchObject({ error: { code } });
    expect(db.calls.some(call => call.name === 'ai_model_budget')).toBe(false);
  });

  it.each([
    ['PNG', new Uint8Array(png), 'image/png'], ['JPEG', new Uint8Array(jpeg), 'image/jpeg'],
    ['GIF', new TextEncoder().encode('GIF89a'), 'image/gif'],
    ['WebP', new TextEncoder().encode('RIFF0000WEBPVP8X'), 'image/webp'],
  ] as const)('以 %s 魔数选择 MIME，经 Flash 计费后返回脱敏结构化草稿', async (_format, magic, mimeType) => {
    await enableFlash();
    // Exercise actual SDK serialization and the real guarded fetch with a multi-MB upload.
    const bytes = new Uint8Array(3 * 1024 * 1024);
    bytes.set(magic);
    const encoded = Buffer.from(bytes).toString('base64');
    const provider = vi.fn<typeof fetch>(async (_url, init) => {
      expect(db.calls.filter(call => call.name === 'ai_query_authority')).toHaveLength(2);
      expect(db.calls.filter(call => call.name === 'ai_model_budget').map(({ args }) => args.p_action)).toEqual(['reserve']);
      const payload = JSON.parse(String(init?.body));
      expect(payload).toMatchObject({ model: 'deepseek-v4-flash', max_tokens: 1200, thinking: { type: 'disabled' } });
      expect(payload.messages[1].content[0].image_url.url === 'data:' + mimeType + ';base64,' + encoded).toBe(true);
      return completion('目标片区：金融街\n需求面积：800平方米\n租期：3年\n月预算：20万元\n' +
        '候选楼宇：合成大厦；租金 8元/平方米/天；物业费 20元/平方米/月；免租期 2个月\n' +
        '入住时间：次年二月\n硬件要求：独立空调，联系人 138 0013 8000、010-12345678、person@fixture.test\n' +
        '客户公司：合成隐私主体\n微信号：fixture_wx\n银行账号：1234567890123456\n内部备注：内部底价 100 元');
    });
    vi.stubGlobal('fetch', provider);
    const response = await briefImage(screenshot(bytes));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const result = await response.json();
    expect(result).toMatchObject({ status: 'recognized', material: { markets: ['金融街'], areaSqm: 800, termMonths: 36, monthlyBudget: 200000,
      quotes: [{ name: '合成大厦', dailyRent: 8, managementFee: 20, rentFreeMonths: 2 }] },
      warnings: [expect.stringContaining('截图识别内容请先核对')] });
    expect(result.prompt).toContain('入住时间：次年二月');
    expect(result.prompt).toContain('[电话已遮挡]');
    expect(result.prompt).toContain('[邮箱已遮挡]');
    expect(JSON.stringify(result)).not.toMatch(/138|0013|12345678|person@fixture|合成隐私主体|fixture_wx|内部底价/);
    expect(provider).toHaveBeenCalledOnce();
    expect(db.calls.filter(call => call.name === 'ai_query_authority')).toHaveLength(3);
    expect(db.calls.filter(call => call.name === 'ai_model_budget').map(({ args }) => [args.p_action, args.p_input])).toEqual([
      ['reserve', expect.objectContaining({ attempt: 1, modelId: 'approved-flash', provider: 'deepseek' })],
      ['settle', expect.objectContaining({ attempt: 1, usageStatus: 'provider_reported' })],
    ]);
    expect(auditContent()).toMatchObject({ state: 'succeeded', contents: [
      { submittedText: '', plan: { operation: 'brief_image' }, metadata: { mimeType, byteLength: bytes.byteLength } },
      { executionRoute: 'bounded_agent' }, { status: 'completed' },
    ] });
    expect(JSON.stringify(auditContent())).not.toMatch(/base64|内部客户原图|合成大厦|person@fixture/);
    expect(db.files.size).toBe(0);
  });

  it.each([
    ['伪装 SVG', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'true', 'PNG'],
    ['伪装文本', 'not an image', 'true', 'PNG'],
    ['伪装 PDF', '%PDF-1.4', 'true', 'PNG'],
    ['空文件', '', 'true', '非空'],
    ['超出 4 MB', new Uint8Array(4 * 1024 * 1024 + 1), 'true', '4 MB'],
    ['未确认', new Uint8Array(png), 'missing', '敏感信息已遮挡'],
    ['错误确认值', new Uint8Array(png), 'false', '敏感信息已遮挡'],
  ] as const)('拒绝%s并写入无原件信息的失败审计', async (_scenario, bytes, confirmed, hint) => {
    const response = await briefImage(screenshot(bytes, { confirmed }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_INPUT', message: expect.stringContaining(hint) } });
    expect(auditContent()).toMatchObject({ state: 'failed', contents: [
      { submittedText: '', plan: { operation: 'brief_image' } },
      { executionRoute: 'bounded_agent' }, { failureCode: 'INVALID_INPUT' },
    ] });
    expect(db.calls.some(call => call.name === 'ai_model_budget')).toBe(false);
    expect(db.files.size).toBe(0);
  });

  it('按登录、代操作、目录权限和灰度开关拒绝访问', async () => {
    expect((await briefImage(screenshot(new Uint8Array(png), { signed: false }))).status).toBe(401);
    const impersonation = await briefImage(screenshot(new Uint8Array(png), { impersonation: true }));
    expect(impersonation.status).toBe(403);
    expect(await impersonation.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    db.settings.catalog = false;
    expect((await briefImage(screenshot(new Uint8Array(png)))).status).toBe(403);
    db.settings.catalog = true;
    vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'true');
    const disabled = await briefImage(screenshot(new Uint8Array(png)));
    expect(disabled.status).toBe(403);
    expect(await disabled.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(db.auditStates.size).toBe(0);
  });

  it('服务中途撤权时仍结算并写失败审计，不返回识别结果', async () => {
    await enableFlash();
    vi.stubGlobal('fetch', vi.fn(async () => {
      db.settings.revoke = true;
      return completion('需求面积：800平方米');
    }));
    const response = await briefImage(screenshot(new Uint8Array(png)));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code: 'FORBIDDEN', message: '当前账号无权执行此操作。' } });
    expect(db.calls.filter(call => call.name === 'ai_model_budget').map(({ args }) => args.p_action)).toEqual(['reserve', 'settle']);
    expect(auditContent()).toMatchObject({ state: 'failed', contents: [expect.anything(), expect.anything(), { failureCode: 'FORBIDDEN' }] });
  });

  it('先按内部标题截断整段，再筛除公开正文里剩余的敏感行', async () => {
    await enableFlash();
    vi.stubGlobal('fetch', vi.fn(async () => completion(
      '需求面积：800平方米\n客户名称：公开段落里的私名\n### 内部备注及客户名称\n月预算：97万元\n'
      + '候选楼宇：隐私大厦\n对外报价：楼宇名称：华贸 1 号楼；租金 8元/平方米/天；物业费 20元/平方米/月；免租期 2个月'
      + '\n### 内部备注及客户名称\n总预算：778万元',
    )));
    const response = await briefImage(screenshot(new Uint8Array(png)));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ status: 'recognized', material: { areaSqm: 800, review: ['private-boundary'],
      quotes: [{ name: '华贸 1 号楼', dailyRent: 8, managementFee: 20, rentFreeMonths: 2 }] } });
    expect(result.material.monthlyBudget).toBeUndefined();
    expect(result.material.budgetInput).toBeUndefined();
    expect(result.material.termMonths).toBeUndefined();
    expect(result.prompt).not.toMatch(/私名|97万|778万|隐私大厦/);
  });

  it('保留没有结构化字段的公开入住和硬件需求', async () => {
    await enableFlash();
    vi.stubGlobal('fetch', vi.fn(async () => completion('入住时间：次年二月\n硬件要求：独立空调')));
    const result = await (await briefImage(screenshot(new Uint8Array(png)))).json();
    expect(result).toMatchObject({ status: 'recognized', material: { markets: [], quotes: [] }, prompt: expect.stringContaining('独立空调') });
  });

  it.each(['missing', 'not-a-uuid'])('拒绝请求标识 %s', async requestId => {
    const response = await briefImage(screenshot(new Uint8Array(png), { requestId }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_INPUT', message: expect.stringContaining('请求标识') } });
    expect(auditContent().state).toBe('failed');
    expect(db.calls.some(call => call.name === 'ai_model_budget')).toBe(false);
  });

  it('相同截图的并发确认和完成后重试同用审计与预算标识，只计费一次', async () => {
    await enableFlash();
    const requestId = randomUUID();
    const send = () => briefImage(screenshot(new Uint8Array(png), { requestId }));
    let arrived!: () => void;
    let complete!: () => void;
    const started = new Promise<void>(resolve => { arrived = resolve; });
    const completeProvider = new Promise<void>(resolve => { complete = resolve; });
    const provider = vi.fn(async () => {
      arrived();
      await completeProvider;
      return completion('需求面积：800平方米');
    });
    vi.stubGlobal('fetch', provider);
    const first = send();
    await Promise.race([started, first.then(response => { throw new Error(`未进入模型调用，状态码 ${response.status}`); })]);
    try {
      const retry = await send();
      expect(retry.status).toBe(409);
      expect(await retry.json()).toMatchObject({ error: { code: 'CONFLICT', message: expect.stringContaining('不会再次计费') } });
    } finally { complete(); }
    expect((await first).status).toBe(200);
    expect((await send()).status).toBe(409);
    expect(provider).toHaveBeenCalledOnce();
    const [auditId] = db.auditStates.keys();
    expect(db.auditStates.size).toBe(1);
    expect(auditId).not.toBe(requestId);
    const budget = db.calls.filter(call => call.name === 'ai_model_budget');
    expect(budget.map(({ args }) => [args.p_request_id, args.p_action])).toEqual([[auditId, 'reserve'], [auditId, 'settle']]);
    expect(db.calls.filter(call => call.name.startsWith('ai_query_audit_receive')).map(({ args }) => args.p_request_id))
      .toEqual([auditId, auditId, auditId]);
    expect(db.files.size).toBe(0);
  });

  it('只为截图函数启用请求取消，取消后记录已发出的模型用量', async () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8'));
    expect(vercel.functions).toMatchObject({ 'src/app/api/v2/ai/brief-image/route.ts': { supportsCancellation: true } });
    await enableFlash();
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_target, init) => {
      controller.abort();
      init?.signal?.throwIfAborted();
      throw new Error('abort should reach the provider');
    }));
    const response = await briefImage(screenshot(new Uint8Array(png), { signal: controller.signal }));
    expect(response.status).toBe(499);
    expect(auditContent()).toMatchObject({ state: 'cancelled', contents: [expect.anything(), expect.anything(), { failureCode: 'ABORTED' }] });
    expect(db.calls.find(({ args }) => args.p_action === 'settle')?.args.p_input)
      .toMatchObject({ usageStatus: 'unknown_reserved' });
  });

  it.each([
    ['UNREADABLE', 'unreadable', '截图看不清'],
    ['NO_BRIEF', 'no_brief', '未识别到可用'],
    ['客户名称：合成租户', 'no_brief', '未识别到可用'],
  ])('返回 %s 对应的状态和提示，草稿为空', async (answer, expected, hint) => {
    await enableFlash();
    vi.stubGlobal('fetch', vi.fn(async () => completion(answer)));
    const response = await briefImage(screenshot(new Uint8Array(png)));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ status: expected, prompt: '', material: { markets: [], quotes: [] }, message: expect.stringContaining(hint) });
  });
});

it('carries the English request through answer streaming, saved history and client PDF and Excel exports', async () => {
  const print = vi.spyOn(await import('@/src/lib/pdf/wysiwygPdf'), 'wysiwygPdf')
    .mockResolvedValue(Buffer.from('%PDF-1.7'));
  try {
    const economics = {
      areaSqm: 1200, termMonths: 36,
      options: [
        { label: '国贸三期', monthlyRentPerSqm: 288, managementFeePerSqmMonth: 35, rentFreeMonths: 3, fitoutMonths: 1,
          annualEscalationPct: 3, fitoutCostTotal: 480000, fitoutAllowanceTotal: 180000 },
        { label: '北京银泰中心', dailyRentPerSqm: 8.6, managementFeePerSqmMonth: 39, rentFreeMonths: 2.5,
          annualEscalationPct: 4, fitoutCostTotal: 580000, fitoutAllowanceTotal: 90000 },
      ],
    };
    const lead = 'Sources 〔Lease Cost Estimate〕\n\nSubject: Beijing CBD shortlist\n\nDear Alex,\n';
    const email = 'I recommend Beijing Yintai Centre, with CNY 99,687.60 in savings over 36 months.';
    const provider = new MockLanguageModelV3({ doStream: [
      firstStep('calculate_lease_economics', economics, 'english-economics'),
      { stream: simulateReadableStream({ chunks: [
        { type: 'stream-start', warnings: [] },
        { type: 'text-start', id: 'answer' },
        ...[lead + '<!', '-- 〔租期成本试算〕 --', '>' + email].map(delta => ({ type: 'text-delta' as const, id: 'answer', delta })),
        { type: 'text-end', id: 'answer' },
        { type: 'finish', usage, finishReason: { unified: 'stop', raw: 'stop' } },
      ] }) },
    ] });
    installMockModel(provider);
    const response = await chat(requestFor(endpoint + '/chat', {
      message: userMessage('english-delivery', 'In English only, compare the lease costs and draft a ready-to-send email.'),
    }));
    expect(response.status).toBe(200);
    const wire = await response.text();
    expect(wire).toContain('data-turn-persisted');
    const chunks = wire.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.delta).join('')).toBe(lead + email);
    expect(chunks).toContainEqual(expect.objectContaining({
      type: 'tool-output-available', output: expect.objectContaining({
        chartLanguage: 'en', chart: expect.objectContaining({ points: expect.arrayContaining([
          expect.objectContaining({ label: 'China World Tower A', y: 13248180.48 }),
          expect.objectContaining({ label: 'Beijing Yintai Centre', y: 13148492.88 }),
        ]) }),
      }),
    }));
    expect(JSON.stringify(provider.doStreamCalls[1].prompt)).toContain('Lease Cost Estimate');

    const conversationId = response.headers.get('x-colliers-conversation-id')!;
    const store = privateConversationStore(db.client, identity(), Buffer.from(encryptionKey, 'hex'));
    const [turn] = (await store.read(conversationId)).turns;
    expect(turn.assistant.parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('')).toBe(lead + email);
    const [{ evidenceId, digest }] = turn.evidence[0].evidence;
    const exportRequest = { conversationId, evidence: { evidenceId, digest }, variant: 'client' };
    const pdf = await download(requestFor(endpoint + '/export', { ...exportRequest, format: 'pdf', messageId: turn.assistant.id }));
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(print).toHaveBeenCalledOnce();
    const [html] = print.mock.calls[0];
    expect(html).not.toMatch(/\p{Script=Han}|Dear Alex|Subject:/u);
    for (const token of ['China World Tower A', 'Beijing Yintai Centre', '13,248,180.48', '13,148,492.88', '99,687.60', 'Net Effective Rent', 'CNY/m²/mo']) {
      expect(html).toContain(token);
    }

    const excel = await download(requestFor(endpoint + '/export', { ...exportRequest, format: 'xlsx' }));
    expect(excel.status).toBe(200);
    const workbook = await excel.arrayBuffer();
    const book = XLSX.read(workbook, { type: 'array' });
    expect(book.SheetNames).toEqual(['Data', 'Basis and Summary']);
    const files = await JSZip.loadAsync(workbook);
    // Office's standard theme contains font family names for many scripts.
    const workbookText = (await Promise.all(Object.values(files.files)
      .filter(file => !file.dir && !file.name.startsWith('xl/theme/') && file.name.endsWith('.xml'))
      .map(file => file.async('string')))).join('\n');
    expect(workbookText).not.toMatch(/\p{Script=Han}/u);
    for (const token of ['365/12', 'Rent-free period 2.5 mo', 'Difference vs. Option 1 (Negative = Savings)', '13248180.48', '13148492.88', '-99687.6']) {
      expect(workbookText).toContain(token);
    }
    expect(workbookText).not.toMatch(/#REF!|#DIV\/0!|#VALUE!|#N\/A|#NAME\?/u);
  } finally {
    print.mockRestore();
  }
});
