import 'server-only';
import JSZip from 'jszip';
import { isTextUIPart, type UIMessage } from 'ai';
import type { BusinessQueryContext, QueryResult } from '@/src/lib/business-core';
import type { ResultChart } from '@/src/lib/intelligence/query/charts';
import { renderChartPng } from '@/src/lib/intelligence/query/chartPng';
import { buildXlsx } from '@/src/lib/intelligence/query/exports';
import { INTERNAL_ONLY_EXPORT_TOOLS } from '../tool-labels';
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
const manifestPath = '00-打包清单与口径说明.md';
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

async function verifyIncludedKnowledge(context: BusinessQueryContext, included: Map<ToolReceipt, KnowledgeRead>) {
  const latest = await recheckKnowledge(context, [...included.keys()]);
  for (const [receipt, read] of latest) {
    const previous = included.get(receipt)!;
    const { liveEvidence, citations, unavailable } = read;
    if (unavailable) throw new ColliersError('CONFLICT');
    if (liveEvidence.some(item => item.accessPolicy.classification === 'restricted')) throw new ColliersError('FORBIDDEN');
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
  if (clientReady && (INTERNAL_ONLY_EXPORT_TOOLS.has(receipt.name)
    || receipt.evidence.some(item => item.accessPolicy.classification === 'restricted'))) return 'client';
}

export async function buildTurnBundle(context: BusinessQueryContext, turn: Turn, history: Turn[], variant: 'internal' | 'client') {
  const clientReady = variant === 'client';
  const chartFooter = `${clientReady ? '客户参考' : '内部使用'}。数据来源与统计口径见同包 ${manifestPath}。`;
  const zip = new JSZip();
  const files: { path: string; limitations: readonly string[] }[] = [];
  const skipped = new Set<SkipReason>();
  const evidenceIds = new Set<string>();
  const includedKnowledge = new Map<ToolReceipt, KnowledgeRead>();
  const addFile = (path: string, bytes: Uint8Array, limitations: readonly string[]) => {
    zip.file(path, bytes);
    files.push({ path, limitations });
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
      let result: QueryResult | undefined;
      let charts: ResultChart[] = [];
      if (receipt.name === 'compare_brochure_clauses' && knowledge) {
        const { liveEvidence, citations, unavailable } = knowledge;
        if (!canExportBrochureMatrix(liveEvidence, citations, true, unavailable)) throw new ColliersError('FORBIDDEN');
        const buildingNames = await resolveBrochureBuildingNames(context, receipt.input, citations);
        result = brochureMatrixToQueryResult(receipt.input, buildBrochureMatrix(receipt.input, citations, buildingNames), citations, liveEvidence);
      } else if (receipt.result) {
        validateStoredReceipt(context, receipt, true);
        const current = await refreshReceipt(context, receipt, true);
        if (clientReady && current.evidence.some(item => item.accessPolicy.classification === 'restricted')) {
          skipped.add('client');
          return;
        }
        result = current.result;
        charts = current.charts?.length ? current.charts.slice(0, 6) : current.chart ? [current.chart] : [];
      }
      if (result?.table.rows.length) addFile(`tables/${stem}.xlsx`, await buildXlsx(result, { clientReady }), result.limitations);
      for (const [chartIndex, chart] of charts.entries()) {
        context.request.signal.throwIfAborted();
        const { bytes } = await renderChartPng(chart, { footer: chartFooter });
        addFile(`charts/${stem}-chart-${chartIndex + 1}.png`, bytes,
          [...new Set([...result?.limitations ?? [], ...chart.limitations])]);
      }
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
  const knowledgeReads = await recheckKnowledge(context, historyReceipts.filter(receipt => isKnowledgeTool(receipt.name)));
  for (const [index, receipt] of indexed) {
    if (isKnowledgeTool(receipt.name)) await addReceipt(receipt, index, knowledgeReads.get(receipt));
  }
  if (!files.length) throw new ColliersError(skipped.has('changed') ? 'CONFLICT' : 'FORBIDDEN');

  const knowledgeUnavailable = [...knowledgeReads.values()].some(read => read.unavailable > 0);
  const readOnly = skipped.has('controlled') || historyReceipts.some(isReadOnlySource);
  const sourcesChanged = skipped.has('forbidden') || skipped.has('changed');
  const restrictedKnowledge = [...knowledgeReads.values()].some(read =>
    read.liveEvidence.some(item => item.accessPolicy.classification === 'restricted'));
  const clientRestricted = clientReady && (readOnly || skipped.size > 0 || restrictedKnowledge
    || historyReceipts.some(receipt => !!policySkip(receipt, true)));
  const hideAnswer = knowledgeUnavailable || readOnly || sourcesChanged || clientRestricted;
  const answer = hideAnswer ? '' : messageText(turn.assistant).trim();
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
    '# 打包清单与口径说明', '',
    `- 导出时间：${now.toISOString()}`,
    `- 版本：${clientReady ? '客户版' : '内部版'}`, '',
    ...(clientReady ? [] : ['## 提问', '', messageText(turn.user), '']),
    '## 已导出文件', '',
    ...files.flatMap(({ path, limitations }) => [`- \`${path}\``, ...limitations.map(line => `  - ${line}`)]), '',
    ...(skipped.size ? ['## 跳过项', '', ...[...skipped].map(reason => `- ${skipNotes[reason]}`), ''] : []),
    ...(hideAnswer ? ['## 回答', '',
      ...(knowledgeUnavailable ? ['因引用资料已撤权或不可用，回答正文未随包导出。'] : []),
      ...(clientReady ? ['因含内部受限内容，客户版仅提供已脱敏的图表与表格。']
        : readOnly ? ['因引用系统内只读资料，回答正文未随包导出。']
          : knowledgeUnavailable ? [] : ['因来源权限或数据已变化，回答正文未随包导出。'])]
      : answer ? ['## 回答', '', answer] : []),
  ].join('\n') + '\n');
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await verifyIncludedKnowledge(context, includedKnowledge);
  return { bytes, filename: `colliers-ai-bundle${clientReady ? '-client' : ''}-${date}.zip`, artifactCount: files.length, evidenceIds: [...evidenceIds] };
}
