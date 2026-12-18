import type { VisionReadiness } from '@/src/lib/intelligence/control/visionReadiness';
import type { UIMessage } from 'ai';
import { INTERNAL_ONLY_EXPORT_TOOLS } from '../tool-labels';
import type { Evidence } from '@/src/lib/business-core';
import type { assessPeriodCoverage } from '@/src/lib/business-core/semantics';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { cellText, units, type QueryResultView } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import type { ConversationSummary } from '../server/conversations';
import type { BrochureMatrix } from '../server/tools/brochureClauses';
import type { KnowledgeCitation } from '../server/tools/knowledge';
import type { BusinessState } from '../server/memory';

export type { BrochureMatrix, ConversationSummary, KnowledgeCitation };

export type ColliersAiStatus = ({ enabled: false; rollout: 'off' } | { enabled: true; rollout: 'global' }) & {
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
  priorityCount: number | null;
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
    chartLanguage?: 'en';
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
    if (cell.reason === 'disclosure_threshold') return '—';
    if (cell.reason === 'no_valid_sample') return '—';
    if (cell.reason === 'no_common_valid_sample') return '—';
    return { missing: '—', invalid: '数据无效', conflict: '来源冲突', unverified: '未核验' }[cell.state];
  }
  return cellText(cell, unit) || '—';
}

export function formatUnitLabel(unit?: string | null): string {
  if (unit === 'CNY/m2/day') return '元/㎡/天';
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

export const STARTER_PROMPT_LABELS = ['片区选址推荐', '全租期方案比价', '核心商圈走势研判', '标杆楼宇客户建议'] as const;
export const STARTER_PROMPTS = [
  '在望京—酒仙桥和亚奥片区，找可租面积 2,000㎡ 以上、预算 6 元/平/天以内的写字楼，精选 3 栋对比优劣势并给出首推建议',
  '承租 2,000㎡、租期 3 年：方案 A 月租 180 元免租 4 个月，方案 B 月租 168 元免租 1 个月（物业费均为 28 元/㎡/月），算清总成本与谈判抓手',
  '对比 2025 年 Q4 到 2026 年 Q3 北京 CBD、金融街、中关村和丽泽四个核心片区的甲级写字楼租金与空置率走势，判断哪个最抗跌、哪个最适合租户谈价',
  '在金融街目前有 1,000㎡ 以上可租面积的甲级写字楼里，精选 3 栋对比租金、空置和核心硬件，写一段可直接发给客户行政负责人的微信建议',
] as const;
