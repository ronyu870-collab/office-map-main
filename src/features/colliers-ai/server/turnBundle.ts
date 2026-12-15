import 'server-only';
import JSZip from 'jszip';
import { isTextUIPart, type UIMessage } from 'ai';
import type { BusinessQueryContext, QueryResult } from '@/src/lib/business-core';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { renderChartPng } from './chartExport';
import { buildXlsx } from '@/src/lib/shared-intelligence/delivery/query-results/exports';
import { TOOL_LABELS } from '../tool-labels';
import { clientDeliveryChart } from './briefPdfHtml';
import { isEnglishRequest, weekendHvacOnly } from './deliveryLanguage';
import { commercialData, commercialExcel, commercialNotes, deliverable } from './commercialExcel';
import { clientEvidenceAllowed, confirmStackingDelivery } from './deliveryPolicy';
import type { Turn } from './conversations';
import { conversationDisclosureMode } from './disclosurePolicy';
import { ColliersError, errorDetails } from './errors';
import { refreshReceipt, validateStoredReceipt } from './history';
import type { ToolReceipt } from './tools';
import { brochureMatrixToQueryResult, buildBrochureMatrix, canExportBrochureMatrix, resolveBrochureBuildingNames } from './tools/brochureClauses';
import { restoreKnowledgeCitations } from './tools/knowledge';
import { isKnowledgeTool } from './tools/schemas';

type KnowledgeRead = Awaited<ReturnType<typeof restoreKnowledgeCitations>>;
type SkipReason = 'controlled' | 'client' | 'forbidden' | 'changed';
const skipNotes: Record<SkipReason, string> = {
  controlled: '受控资料仅限系统内查阅，不随文件包导出。',
  client: '内部受限明细不纳入客户纯净版。',
  forbidden: '来源当前不可导出，请在系统中核对权限。',
  changed: '来源已变化或不可用，请重新查询。',
};
const messageText = (message: UIMessage) => message.parts.filter(isTextUIPart).map(part => part.text).join('\n\n');

async function recheckKnowledge(context: BusinessQueryContext, receipts: ToolReceipt[]) {
  const reads = new Map<ToolReceipt, KnowledgeRead>();
  const mode = conversationDisclosureMode();
  for (let offset = 0; offset < receipts.length; offset += 4) {
    await Promise.all(receipts.slice(offset, offset + 4).map(async receipt => {
      validateStoredReceipt(context, receipt);
      const read = await restoreKnowledgeCitations(context, receipt.evidence, receipt.knowledgeRevision, { mode, historical: true });
      reads.set(receipt, read);
    }));
  }
  return reads;
}

async function verifyIncludedKnowledge(context: BusinessQueryContext, included: Map<ToolReceipt, KnowledgeRead>, clientReady: boolean) {
  const latest = await recheckKnowledge(context, [...included.keys()]);
  for (const [receipt, read] of latest) {
    const previous = included.get(receipt)!;
    const { liveEvidence, citations, unavailable } = read;
    if (unavailable) throw new ColliersError('CONFLICT');
    if (liveEvidence.some(item => item.accessPolicy.classification === 'restricted') ||
      (clientReady && !clientEvidenceAllowed(receipt.name, [...receipt.evidence, ...liveEvidence]))) throw new ColliersError('FORBIDDEN');
    // Each digest binds the live document version, content and access policy used to build the ZIP.
    if (liveEvidence.length !== previous.liveEvidence.length
      || liveEvidence.some(({ digest }, index) => digest !== previous.liveEvidence[index].digest)) throw new ColliersError('CONFLICT');
    if (receipt.name === 'compare_brochure_clauses' && !canExportBrochureMatrix(liveEvidence, citations, true, unavailable)) {
      throw new ColliersError('FORBIDDEN');
    }
  }
}

function isReadOnlySource(receipt: ToolReceipt) {
  return receipt.name === 'query_lease_expiry_leads' || receipt.name === 'search_knowledge_base' || receipt.name === 'read_knowledge_passage'
    || receipt.evidence.some(item => (receipt.name !== 'compare_brochure_clauses' || item.sourceType !== 'compare_brochure_clauses')
      && item.accessPolicy.exportAllowedAtRead !== true);
}

function policySkip(receipt: ToolReceipt, clientReady: boolean): SkipReason | undefined {
  // Only the matrix wrapper authorizes a derived export. Raw knowledge passages are read-only.
  const exportEvidence = receipt.name === 'compare_brochure_clauses'
    ? receipt.evidence.filter(item => item.sourceType === 'compare_brochure_clauses') : receipt.evidence;
  if (receipt.name === 'query_lease_expiry_leads' || !exportEvidence.length
    || exportEvidence.some(item => item.accessPolicy.exportAllowedAtRead !== true)) return 'controlled';
  if (clientReady && !clientEvidenceAllowed(receipt.name, receipt.evidence, receipt.result)) return 'client';
}

export async function buildTurnBundle(context: BusinessQueryContext, turn: Turn, history: Turn[], variant: 'internal' | 'client', permissionRevision: string) {
  const clientReady = variant === 'client';
  const english = isEnglishRequest(messageText(turn.user), history.filter(t => t.user.id !== turn.user.id).map(t => messageText(t.user)));
  const weekendOnly = weekendHvacOnly(messageText(turn.user));
  const manifestPath = english ? '00-Contents-and-methodology.md' : '00-打包清单与口径说明.md';
  const chartFooter = english ? 'See ' + manifestPath + ' for sources and methodology.' : `${clientReady ? '客户参考' : '内部使用'}。数据来源与统计口径见同包 ${manifestPath}。`;
  const zip = new JSZip();
  const files: { path: string; limitations: readonly string[] }[] = [];
  const skipped = new Set<SkipReason>();
  const evidenceIds = new Set<string>();
  const includedKnowledge = new Map<ToolReceipt, KnowledgeRead>();
  const includedResults = new Map<ToolReceipt, QueryResult>();
  const addFile = (path: string, bytes: Uint8Array, limitations: readonly string[]) => {
    zip.file(path, bytes);
    files.push({ path, limitations: clientReady ? limitations.filter(line => deliverable(line, 'client')) : limitations });
  };

  async function addReceipt(receipt: ToolReceipt, index: number, knowledge?: KnowledgeRead) {
    context.request.signal.throwIfAborted();
    const policy = policySkip(receipt, clientReady);
    if (policy) { skipped.add(policy); return; }
    if (knowledge?.unavailable) { skipped.add('changed'); return; }
    const slug = receipt.name.replace(/[^a-z0-9_-]+/gi, '-');
    const stem = `${String(index + 1).padStart(2, '0')}-${slug}`;
    const fileCount = files.length;
    try {
      await confirmStackingDelivery(context, receipt.name, receipt.result, permissionRevision);
      let result: QueryResult | undefined;
      let charts: ResultChart[] = [];
      if (receipt.name === 'compare_brochure_clauses' && knowledge) {
        const { liveEvidence, citations, unavailable } = knowledge;
        if (clientReady && !clientEvidenceAllowed(receipt.name, [...receipt.evidence, ...liveEvidence])) {
          skipped.add('client');
          return;
        }
        if (!canExportBrochureMatrix(liveEvidence, citations, true, unavailable)) throw new ColliersError('FORBIDDEN');
        const buildingNames = await resolveBrochureBuildingNames(context, receipt.input, citations);
        result = brochureMatrixToQueryResult(receipt.input, buildBrochureMatrix(receipt.input, citations, buildingNames), citations, liveEvidence);
      } else if (receipt.result) {
        validateStoredReceipt(context, receipt, true);
        const current = await refreshReceipt(context, receipt, true);
        if (clientReady && !clientEvidenceAllowed(receipt.name, current.evidence, current.result)) {
          skipped.add('client');
          return;
        }
        result = current.result;
        charts = current.charts?.length ? current.charts.slice(0, 6) : current.chart ? [current.chart] : [];
      }
      if (!result) return;
      const clientData = clientReady ? commercialData(result, 'client', weekendOnly) : undefined;
      const notes = clientData && commercialNotes(clientData, english);
      if (clientData ? clientData.rows.length : result.table.rows.length) {
        const bytes = clientReady ? await commercialExcel(result, 'client', TOOL_LABELS[receipt.name], english, weekendOnly)
          : await buildXlsx(result);
        addFile('tables/' + stem + '.xlsx', bytes, notes ?? result.limitations);
      }
      for (const [chartIndex, chart] of charts.entries()) {
        context.request.signal.throwIfAborted();
        const visible = clientReady ? clientDeliveryChart(result, chart, english) : chart;
        if (!visible) continue;
        const { bytes } = await renderChartPng(visible, { footer: chartFooter, english });
        addFile('charts/' + stem + '-chart-' + (chartIndex + 1) + '.png', bytes,
          notes ?? [...new Set([...result.limitations, ...chart.limitations])]);
      }
      if (files.length > fileCount) includedResults.set(receipt, result);
    } catch (error) {
      const { code } = errorDetails(error).error;
      if (code === 'FORBIDDEN') skipped.add('forbidden');
      else if (code === 'CONFLICT' || code === 'NO_DATA' || code === 'DOCUMENT_UNAVAILABLE') skipped.add('changed');
      else throw error;
    }
    if (files.length > fileCount) {
      for (const item of receipt.evidence) evidenceIds.add(item.evidenceId);
      if (knowledge) includedKnowledge.set(receipt, knowledge);
    }
  }

  // Finish the slower business renders before checking the passages used in the answer.
  const indexed = [...turn.evidence.entries()];
  for (const [index, receipt] of indexed) {
    if (!isKnowledgeTool(receipt.name)) await addReceipt(receipt, index);
  }
  const historyReceipts = history.flatMap(item => item.evidence);
  const knowledgeReads = await recheckKnowledge(context, (clientReady ? turn.evidence : historyReceipts)
    .filter(receipt => isKnowledgeTool(receipt.name) && (!clientReady || !policySkip(receipt, true))));
  for (const [index, receipt] of indexed) {
    if (isKnowledgeTool(receipt.name)) await addReceipt(receipt, index, knowledgeReads.get(receipt));
  }
  if (!files.length) throw new ColliersError(skipped.has('changed') ? 'CONFLICT' : 'FORBIDDEN');

  const knowledgeUnavailable = [...knowledgeReads.values()].some(read => read.unavailable > 0);
  const readOnly = skipped.has('controlled') || historyReceipts.some(isReadOnlySource);
  const sourcesChanged = skipped.has('forbidden') || skipped.has('changed');
  const hideAnswer = knowledgeUnavailable || readOnly || sourcesChanged;
  const answer = clientReady || hideAnswer ? '' : messageText(turn.assistant).trim();
  if (answer) {
    for (const [receipt, read] of knowledgeReads) {
      if (!read.liveEvidence.length) continue;
      includedKnowledge.set(receipt, read);
      for (const item of read.accessibleEvidence) evidenceIds.add(item.evidenceId);
    }
  }
  const now = new Date();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  zip.file(manifestPath, [
    english ? '# Contents and methodology' : '# 打包清单与口径说明', '',
    english ? '- Exported ' + now.toISOString() : `- 导出时间：${now.toISOString()}`,
    english ? (clientReady ? '- Client edition' : '- Internal edition') : `- 版本：${clientReady ? '客户版' : '内部版'}`, '',
    ...(clientReady ? [] : [english ? '## Question' : '## 提问', '', messageText(turn.user), '']),
    english ? '## Files' : '## 已导出文件', '',
    ...files.flatMap(({ path, limitations }) => [`- \`${path}\``, ...limitations.map(line => `  - ${line}`)]), '',
    ...(!clientReady && skipped.size ? ['## 跳过项', '', ...[...skipped].map(reason => '- ' + skipNotes[reason]), ''] : []),
    ...(!clientReady && hideAnswer ? ['## 回答', '',
      ...(knowledgeUnavailable ? ['因引用资料已撤权或不可用，回答正文未随包导出。'] : []),
      ...(readOnly ? ['因引用系统内只读资料，回答正文未随包导出。']
          : knowledgeUnavailable ? [] : ['因来源权限或数据已变化，回答正文未随包导出。'])]
      : answer ? [english ? '## Answer' : '## 回答', '', answer] : []),
  ].join('\n') + '\n');
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await verifyIncludedKnowledge(context, includedKnowledge, clientReady);
  for (const [receipt, result] of includedResults) await confirmStackingDelivery(context, receipt.name, result, permissionRevision);
  return { bytes, filename: `colliers-ai-bundle${clientReady ? '-client' : ''}-${date}.zip`, artifactCount: files.length, evidenceIds: [...evidenceIds] };
}
