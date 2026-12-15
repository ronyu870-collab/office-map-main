// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { delivery, type QueryResult } from '@/src/lib/business-core';
import * as printer from '@/src/lib/pdf/wysiwygPdf';
import { resolvePitchHandoff } from '@/src/lib/pitch-v2/server-handoff';
import { privateConversationStore } from './conversations';
import { refreshReceipt } from './history';
import { exportEvidence } from './http';
import { readAiPitchEvidence } from './pitchEvidence';
import { fixture, identity, requestFor, revision } from './testFixture';
import { calculateLeaseEconomics } from './tools/economics';
import type { ToolReceipt } from './tools';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const oldLabel = '较首方案多支出';
const newLabel = '较首方案差额（负为节省）';
const name = 'calculate_lease_economics';
const messageId = 'historical-economics';
const input = {
  areaSqm: 1000, termMonths: 12,
  options: [
    { label: '国贸三期', monthlyRentPerSqm: 300 },
    { label: '北京银泰中心', monthlyRentPerSqm: 290 },
  ],
};
const encryptionKey = 'a'.repeat(64);
const changeDeltaColumn = (result: QueryResult, patch: Partial<QueryResult['table']['columns'][number]>): QueryResult => ({
  ...result,
  table: { ...result.table, columns: result.table.columns.map(column =>
    column.key === 'deltaVsFirst' ? { ...column, ...patch } : column) },
});

async function savedReceipt(label = oldLabel, edit?: (result: QueryResult) => QueryResult) {
  const db = fixture();
  createClient.mockReturnValue(db.client);
  const actor = identity();
  const request = requestFor('/api/v2/ai/export');
  const context = { client: db.client, request, actor };
  const current = await calculateLeaseEconomics(context, input);
  const stored = changeDeltaColumn(current.result, { label });
  const { result, evidence } = delivery(edit?.(stored) ?? stored, current.evidence.evidence[0].accessPolicy,
    { sourceType: name, observedAt: null, period: null, metric: name });
  const receipt: ToolReceipt = { name, input, result, evidence: [...evidence.evidence] };
  const store = privateConversationStore(db.client, actor, Buffer.from(encryptionKey, 'hex'));
  const conversation = await store.create(revision);
  await store.append(conversation.id, 0, {
    user: { role: 'user', id: 'economics-scope', parts: [{ type: 'text', text: '比较两栋楼的租期成本' }] },
    assistant: { role: 'assistant', id: messageId, parts: [{ type: 'text', text: '完成租期成本试算。' }] },
    evidence: [receipt],
  });
  const [{ evidenceId, digest }] = receipt.evidence;
  const proof = { evidenceId, digest };
  const ref = { kind: 'ai-evidence' as const, conversationId: conversation.id, turnId: messageId, ...proof };
  const pitchContext = { client: db.client, identity: actor, signal: request.signal };
  const download = (format: 'xlsx' | 'pdf') => exportEvidence(requestFor('/api/v2/ai/export', {
    conversationId: conversation.id, evidence: proof, variant: 'client', format, ...(format === 'pdf' && { messageId }),
  }));
  return { db, context, pitchContext, receipt, ref, download };
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.test');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture-key');
  vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'false');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'lease-economics-replay');
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'b'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', encryptionKey);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('exports a historical lease receipt with the current delta heading and the same signed savings', async () => {
  const { download } = await savedReceipt();
  const print = vi.spyOn(printer, 'wysiwygPdf').mockResolvedValue(Buffer.from('%PDF-1.7'));
  const xlsx = await download('xlsx');
  expect(xlsx.status).toBe(200);
  const workbook = await JSZip.loadAsync(await xlsx.arrayBuffer());
  const xml = (await Promise.all(workbook.file(/^xl\/(?:worksheets\/sheet\d+|sharedStrings)\.xml$/)
    .map(file => file.async('string')))).join('');
  expect(xml).toContain(newLabel);
  expect(xml).toContain('>-120000<');
  expect(xml).not.toContain(oldLabel);

  const pdf = await download('pdf');
  expect(pdf.status).toBe(200);
  expect(print.mock.calls[0][0]).toContain(newLabel);
  expect(print.mock.calls[0][0]).toContain('120,000.00');
  expect(print.mock.calls[0][0]).not.toContain(oldLabel);
});

it.each([oldLabel, newLabel])('preserves the signed Pitch projection for the stored heading %s', async label => {
  const { db, pitchContext, ref } = await savedReceipt(label);
  const read = await readAiPitchEvidence(pitchContext, ref);
  expect(read.result.table.columns).toContainEqual({ key: 'deltaVsFirst', unit: 'CNY', label });
  expect(read.result.table.rows[1].cells.deltaVsFirst).toMatchObject({ kind: 'number', value: { numeric: -120_000 } });
  const handoff = await resolvePitchHandoff(pitchContext, { handoff: { source: ref } });
  expect(handoff.pages.flatMap(page => page.kind === 'comparison' ? page.columns : []))
    .toContainEqual({ key: 'deltaVsFirst', label: label + '（元）' });
  expect((await resolvePitchHandoff(pitchContext, { handoff: { source: ref }, handoffFingerprint: handoff.fingerprint })).fingerprint)
    .toBe(handoff.fingerprint);
  db.settings.export = false;
  await expect(readAiPitchEvidence(pitchContext, ref)).rejects.toThrow('QUERY_DENIED');
});

it.each([
  ['unknown delta label', (result: QueryResult) => changeDeltaColumn(result, { label: '假定租赁节省' })],
  ['unit change', (result: QueryResult) => changeDeltaColumn(result, { unit: 'CNY/month' })],
  ['numeric change', (result: QueryResult): QueryResult => ({
    ...result,
    table: { ...result.table, rows: result.table.rows.map(row => ({
      ...row, cells: { ...row.cells, deltaVsFirst: {
        kind: 'number', value: { numeric: 1000, exact: { numerator: '1000', denominator: '1' } },
        sourceIds: row.cells.deltaVsFirst.sourceIds,
      } },
    })) },
  })],
] as const)('rejects a stored %s even with a valid receipt digest', async (_, edit) => {
  const { context, pitchContext, receipt, ref } = await savedReceipt(oldLabel, edit);
  await expect(refreshReceipt(context, receipt, true)).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(readAiPitchEvidence(pitchContext, ref)).rejects.toThrow('PITCH_HANDOFF_CHANGED');
});
