// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { after } from 'next/server';
import { GET, POST } from '@/src/app/api/intelligence/pitch/route';
import { POST as businessPost } from '@/src/app/api/intelligence/pitch/business/route';
import { verifyQueryIdentity } from '@/src/lib/intelligence/query/serverAuthority';
import { pitchDependencies } from '../pitch-shared/data/store';
import { STUDIO_THEME } from './design/theme';
import { MIME } from './render/format';
import { STUDIO_TEMPLATE } from './templates/registry';

vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('@/src/lib/intelligence/query/serverAuthority', async original => ({
  ...await original<typeof import('@/src/lib/intelligence/query/serverAuthority')>(),
  verifyQueryIdentity: vi.fn(),
}));
vi.mock('../pitch-shared/data/store', async original => ({
  ...await original<typeof import('../pitch-shared/data/store')>(),
  pitchDependencies: vi.fn(),
}));

const url = 'http://localhost/api/intelligence/pitch';
const post = (path: string, input: unknown) => new Request(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
});

function fixture(format: 'pptx' | 'pdf') {
  const parentId = randomUUID(), childId = randomUUID(), exportId = randomUUID(), sourceId = randomUUID();
  const pin = { id: randomUUID(), version: 1, sha256: 'a'.repeat(64) };
  const title = '经核验的对客服务范围';
  const content = {
    protocol: 'colliers-pitch/1', locale: 'zh', title, disclosure: 'client_approved', isTestData: false,
    dataAsOf: '2026-09-30', sources: [{ id: sourceId, kind: 'record', label: '审批记录', locator: '1', version: '1', dataAsOf: '2026-09-30' }],
    blocks: [{ kind: 'paragraph', text: '已经审批的办公楼顾问服务说明。', sourceIds: [sourceId] }],
  };
  const scope = { organizationId: 'test', region: 'test-region', city: 'test-city', businessLine: 'test-line' };
  const actorId = randomUUID(), sessionId = randomUUID();
  const path = `exports/${actorId}/${childId}/${exportId}.${format}`;
  const artifact = { state: 'pending', stage: 'queued', format, audience: 'client', storage_path: path, render_options: {} };
  const operations: string[] = [];
  const audits: Record<string, unknown>[] = [];
  let slides: unknown[] = [], bytes = new ArrayBuffer(0), workerToken: unknown;
  const client = createClient('http://supabase.local', 'test-service-role', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      if (String(input).endsWith('/rest/v1/audit_logs')) {
        audits.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 201 });
      }
      if (String(input).includes('/storage/v1/object/')) {
        if (init?.method === 'POST') {
          bytes = await new Response(init.body).arrayBuffer();
          return Response.json({ Id: exportId, Key: 'pitch-studio-private/' + path });
        }
        return new Response(bytes, { headers: { 'Content-Type': MIME[format] } });
      }
      const { p_input: command } = JSON.parse(String(init?.body));
      operations.push(command.action);
      switch (command.action) {
        case 'client_proposal_lookup': return Response.json(null);
        case 'client_proposal_asset': return Response.json({
          content, scope, projectVersion: 1, themeId: STUDIO_THEME.id, themeVersion: STUDIO_THEME.version, caseProfile: null, media: [],
        });
        case 'registry': return Response.json({ template: { config: STUDIO_TEMPLATE }, theme: { definition: STUDIO_THEME } });
        case 'business_generate_commit':
          expect(command).toMatchObject({ projectId: childId, parentProjectId: parentId, bindings: [pin] });
          slides = command.slides.map((slide: { slideId: string }) => ({ ...slide, id: slide.slideId }));
          return Response.json({ projectId: childId });
        case 'get_project':
          expect(command.projectId).toBe(childId);
          return Response.json({ project: { title } });
        case 'export_prepare':
          expect(command).toMatchObject({ projectId: childId, exportId, audience: 'client', format });
          return Response.json({ exportId, state: artifact.state });
        case 'export_status': return Response.json({ id: exportId, state: artifact.state, stage: artifact.stage, format });
        case 'export_claim':
          workerToken = command.workerToken;
          artifact.stage = 'rendering';
          return Response.json({ claimed: true });
        case 'export_context': return Response.json({
          selected: true, export: artifact, project: { title }, slides, themes: [{ definition: STUDIO_THEME }], media: [],
        });
        case 'export_progress':
        case 'export_verify': return Response.json({});
        case 'export_complete':
          expect(command.workerToken).toBe(workerToken);
          expect(command.size).toBe(bytes.byteLength);
          Object.assign(artifact, { sha256: command.sha256, size_bytes: command.size, state: 'ready', stage: 'succeeded' });
          return Response.json({ state: 'ready' });
        case 'export_download': return Response.json(artifact);
        default: throw new Error(`Unexpected RPC ${command.action}`);
      }
    } },
  });
  const tasks: (() => Promise<void>)[] = [];
  vi.mocked(after).mockImplementation(task => { if (typeof task === 'function') tasks.push(async () => { await task(); }); });
  vi.mocked(pitchDependencies).mockReturnValue({ client, enabled: true });
  vi.mocked(verifyQueryIdentity).mockResolvedValue({ actorId, effectiveUserId: actorId, sessionId, expiresAt: Date.now() + 60_000 });
  return { parentId, childId, exportId, pin, title, tasks, operations, actorId, sessionId, audits };
}

afterEach(() => vi.resetAllMocks());

describe('client copy export HTTP handlers', () => {
  it.each([['pptx', false], ['pdf', true]] as const)('delivers a generated client copy as %s', async (format, recover) => {
    const { parentId, childId, exportId, pin, title, tasks, operations, actorId, sessionId, audits } = fixture(format);
    const generated = await businessPost(post(url + '/business', {
      action: 'client_generate', projectId: parentId, childId, expectedVersion: 1, materials: [pin],
    }));
    expect(generated.status).toBe(200);
    expect(await generated.json()).toEqual({ projectId: childId });

    const receipt = { projectId: childId, exportId };
    const started = await POST(post(url, { action: 'export_start', ...receipt, audience: 'client', format }));
    expect(started.status).toBe(202);
    expect(await started.json()).toEqual({ exportId, state: 'pending' });
    expect(tasks).toHaveLength(1);
    const statusUrl = url + '?' + new URLSearchParams({ action: 'export_status', ...receipt });
    const oldPoll = await GET(new Request(statusUrl + '&audience=client'));
    expect(oldPoll.status).toBe(400);
    expect(operations).not.toContain('export_status');
    expect(operations).not.toContain('export_claim');

    if (recover) {
      tasks.shift();
      const queued = await GET(new Request(statusUrl));
      expect(queued.status).toBe(200);
      expect(await queued.json()).toMatchObject({ state: 'pending', stage: 'queued' });
      expect(tasks).toHaveLength(1);
    }
    await tasks[0]();
    const finished = await GET(new Request(statusUrl));
    expect(finished.status).toBe(200);
    expect(await finished.json()).toMatchObject({ id: exportId, state: 'ready', format });
    const downloadUrl = url + '?' + new URLSearchParams({ action: 'download', ...receipt, audience: 'client' });
    const file = await GET(new Request(downloadUrl));
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe(MIME[format]);
    const bytes = await file.arrayBuffer();
    if (format === 'pptx') {
      const deck = await JSZip.loadAsync(bytes);
      expect(await deck.file('ppt/slides/slide1.xml')?.async('string')).toContain(title);
    } else {
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    }
    expect(operations.filter(action => action === 'export_claim')).toHaveLength(1);
    expect(audits).toEqual([expect.objectContaining({
      action_type: 'PITCH_EXPORT', user_id: actorId, auth_session_id: sessionId, module: 'pitch',
      target_id: childId, target_name: '提案文件',
      details: expect.objectContaining({ operation: 'download', outcome: 'success', format }),
    })]);
    vi.mocked(verifyQueryIdentity).mockResolvedValueOnce({ actorId, effectiveUserId: actorId, sessionId, expiresAt: Date.now() - 1 });
    const denied = await GET(new Request(downloadUrl));
    expect(denied.status).toBe(403);
    expect(denied.headers.has('Content-Disposition')).toBe(false);
    expect(audits.at(-1)).toMatchObject({
      action_type: 'PITCH_EXPORT', user_id: actorId, auth_session_id: sessionId, module: 'pitch',
      target_name: '提案文件', details: { operation: 'download', outcome: 'denied' },
    });
    expect(audits.at(-1)).not.toHaveProperty('target_id');
  });
});
