import type { VisionReadiness } from '@/src/lib/intelligence/control/visionReadiness';
import type { UIMessage } from 'ai';
import { INTERNAL_ONLY_EXPORT_TOOLS } from '../tool-labels';
import type { Evidence } from '@/src/lib/business-core';
import type { assessPeriodCoverage } from '@/src/lib/business-core/semantics';
import type { ResultChart } from '@/src/lib/intelligence/query/charts';
import { cellText, units, type QueryResultView } from '@/src/lib/intelligence/query/presentation';
import type { ConversationSummary } from '../server/conversations';
import type { BrochureMatrix } from '../server/tools/brochureClauses';
import type { KnowledgeCitation } from '../server/tools/knowledge';
import type { BusinessState } from '../server/memory';

export type { BrochureMatrix, ConversationSummary, KnowledgeCitation };

export type ColliersAiStatus = ({ enabled: false; rollout: 'off' } | { enabled: true; rollout: 'actor' | 'cohort' | 'global' }) & {
  model: { role: string } & ({ available: true; provider: string } | { available: false; reason: string });
  briefImageAvailable: boolean;
  briefImageStatus?: VisionReadiness;
};

export type RestoredConversation = {
  conversation: ConversationSummary;
  messages: UIMessage[];
  confirmedMessageIds: string[];
  businessState?: BusinessState;
  evidence: Array<EvidenceReference & { permissionRevision: string }>;
};

export type EvidenceReference = Pick<Evidence, 'evidenceId' | 'digest'>;
export type EvidenceSummaryItem = Pick<Evidence, 'evidenceId' | 'digest' | 'sourceVersion' | 'period' | 'quality'>;
export type ToolTablePayload = QueryResultView['table'];

export type LeaseExpiryCount = { label: string; count: number };

export type LeaseExpirySummary = {
  total: number;
  truncated?: boolean;
  disclosedAreaSqm: number | null;
  peakMonth: LeaseExpiryCount | null;
  submarkets: LeaseExpiryCount[];
  industries: LeaseExpiryCount[];
  priorityCount: number;
  followUps: { label: string; question: string }[];
};

export type ToolOutputPayload =
  | { status: 'clarification'; reason: string; detail?: unknown }
  | { status: 'error'; code: string; message: string; evidence: EvidenceSummaryItem[] }
  | {
    status: 'ok' | 'no_data';
    evidence: EvidenceSummaryItem[];
    unindexedAuthorizedCount?: number;
    unavailableCitationCount?: number;
    citations?: KnowledgeCitation[];
    matrix?: BrochureMatrix;
    table?: ToolTablePayload;
    coverage?: ReturnType<typeof assessPeriodCoverage>;
    buildings?: { buildingId: string; name: string | null }[];
    chart?: ResultChart;
    charts?: ResultChart[];
    chartUnavailable?: string;
    leaseExpirySummary?: LeaseExpirySummary;
    context?: ReturnType<typeof import('../result-context').resultContext>;
    exportableRows?: string[];
    clientExportable?: boolean;
    limitations?: string[];
    modelAllowed: boolean;
  };

export function toolExportReference(output: ToolOutputPayload): EvidenceReference | undefined {
  const primary = output.status === 'ok' && output.exportableRows?.length && output.evidence[0];
  return primary ? { evidenceId: primary.evidenceId, digest: primary.digest } : undefined;
}

export function canExportToolForClient(name: string, output: ToolOutputPayload) {
  return output.status === 'ok' && (output.clientExportable === true
    || (output.clientExportable === undefined && !INTERNAL_ONLY_EXPORT_TOOLS.has(name)));
}

export type Draft = { text: string };
export const EMPTY_DRAFT: Draft = { text: '' };

export { TOOL_LABELS } from '../tool-labels';

export function formatToolCell(cell: ToolTablePayload['rows'][number]['cells'][string] | undefined, unit: string | null) {
  if (!cell) return '—';
  if (cell.kind === 'unknown') {
    if (cell.reason === 'disclosure_threshold') return '受控不披露';
    if (cell.reason === 'no_valid_sample') return '无有效样本';
    if (cell.reason === 'no_common_valid_sample') return '无共同有效样本';
    return { missing: '—', invalid: '数据无效', conflict: '来源冲突', unverified: '未核验' }[cell.state];
  }
  return cellText(cell, unit) || '—';
}

export function formatUnitLabel(unit?: string | null): string {
  return unit ? units[unit] ?? unit : '';
}

export function formatPeriodLabel(period: Evidence['period']): string {
  if (typeof period === 'string') return period;
  if (Array.isArray(period)) return period.map(formatPeriodLabel).join('、');
  if (period && typeof period === 'object') {
    if ('year' in period && 'quarter' in period) return `${period.year}Q${period.quarter}`;
    if ('from' in period && 'to' in period) return `${period.from} 至 ${period.to}`;
    if ('start' in period && 'end' in period) return `${formatPeriodLabel(period.start)} 至 ${formatPeriodLabel(period.end)}`;
  }
  return '—';
}

export const STARTER_PROMPT_LABELS = ['楼宇排行', '子市场对比', '样本核查', '成交追踪'] as const;
export const STARTER_PROMPTS = [
  '筛选 CBD 甲级写字楼，按净有效租金列出前 10 栋',
  '比较 CBD 与金融街最新正式季度的净有效租金和空置率',
  '核查最新已发布季度的正式样本覆盖，判断能否与上一季比较',
  '查询 2026 年上半年北京面积最大的 10 笔写字楼租赁成交',
] as const;
