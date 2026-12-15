import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai';
import { MAX_PITCH_BUILDINGS, PitchHandoffLink } from '@/src/components/pitch-shared/PitchHandoffLink';
import { mapBuildingHref } from '@/src/lib/broker/links';
import { MAX_COMPARE_SELECTION } from '@/src/lib/compareReadContract';
import { aiConversationHref } from '../conversation-link';
import { pitchEvidenceDomain } from '@/src/lib/pitch-shared/contracts/ai-evidence';
import { resultContext } from '../result-context';
import { brochureCitationLocation } from '../brochureCitationLocation';
import { ArrowDown, ArrowUp, ChevronDown, Copy, Download, FileSpreadsheet, FileText } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { documentUnavailableMessage, downloadEvidenceExcel, downloadBriefPdf, downloadEvidenceChartPng, downloadKnowledgeDocument, downloadTurnBundle, errorCode, friendlyError } from './api';
import { INTERNAL_ONLY_EXPORT_TOOLS } from '../tool-labels';
import { EvidenceDownload, evidenceExportError } from './EvidenceDownload';
import { LeaseExpirySummaryCard } from './LeaseExpirySummaryCard';
import { ColliersAiChart } from './ColliersAiChart';
import { splitAnswer } from '../answerText';
import { TurnFeedback } from './TurnFeedback';
import {
  formatPeriodLabel, formatToolCell, formatUnitLabel, TOOL_LABELS, toolExportReference, canExportToolForClient,
  type BrochureMatrix, type KnowledgeCitation, type ToolOutputPayload, type ToolTablePayload,
} from './types';
import styles from './workspace.module.css';

export const RESULT_TABLE_PAGE_SIZE = 20;
const toolLabel = (name: string) => name === 'building_delivery' ? '交付条件' : name === 'calculate_lease_economics' ? '全租期成本' : TOOL_LABELS[name] ?? '相关资料';
const preparingDocuments = '部分资料正在整理中，稍后再试。';
const COMPARABILITY = { no_formal_sample: '缺少正式样本', paired_sample_only: '仅配对样本可比', unverified: '跨期可比性待核验' };

function asToolOutput(value: unknown): ToolOutputPayload | undefined {
  if (!value || typeof value !== 'object' || !('status' in value)) return;
  if (value.status === 'clarification') return value as ToolOutputPayload;
  if ((value.status === 'ok' || value.status === 'no_data' || value.status === 'error') && 'evidence' in value && Array.isArray(value.evidence)) {
    return value as ToolOutputPayload;
  }
}

const progressGroups = [
  ['检索楼宇与空置房源', 'find_buildings_and_vacancies', 'search_buildings', 'search_vacant_units', 'query_map_selection', 'query_inventory', 'query_floor_info', 'building_delivery'],
  ['核对楼宇档案与对比参数', 'building_profile_and_compare', 'compare_buildings', 'resolve_entities', 'get_building_profile', 'get_building_assets', 'rank_buildings'],
  ['精算租金与全租期总成本', 'calculate_lease_economics'],
  ['核对市场走势与新增供应', 'market_trends_and_supply', 'query_market_metrics', 'query_market_trend', 'query_future_supply', 'query_submarket_profile', 'check_period_coverage', 'query_building_distribution', 'query_rent_vacancy_relationship'],
  ['汇总租赁成交与到期情况', 'lease_deals_and_expiry', 'query_transaction_records', 'query_transaction_summary', 'query_lease_expiry_leads'],
  ['检索楼书条款与研究报告', 'brochure_and_research_kb', 'search_research_reports', 'read_knowledge_passage', 'search_knowledge_base', 'compare_brochure_clauses'],
];
const progressLabel = (tool: string) => progressGroups.find(group => group.includes(tool))?.[0] ?? '核对相关资料';

export function toolProgress(message: UIMessage) {
  const running = message.parts.filter(isToolUIPart).filter(part => part.state === 'input-streaming' || part.state === 'input-available');
  if (running.length) return '正在' + [...new Set(running.map(part => progressLabel(getToolName(part))))].join('、') + '…';
  if (message.parts.some(isTextUIPart)) return message.role === 'assistant' ? '正在生成回答…' : '正在处理问题…';
  return '正在整理查询结果…';
}

type Result = { id: string; name: string; label: string; input: unknown; output: ToolOutputPayload };

type CitationAccess = {
  revokedDocuments: ReadonlySet<string>;
  revokeDocument: (documentId: string) => void;
  onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
};

export function MessageContent({ message, suggestions, conversationId, streaming, confirmed, unconfirmed, onAskFollowUp, onAccessError, revokedDocuments, revokeDocument }: CitationAccess & {
  suggestions?: ReactNode;
  message: UIMessage; conversationId: string; streaming: boolean; confirmed?: boolean; unconfirmed?: boolean;
  onAskFollowUp?: (question: string) => void;
}) {
  const [edition, setEdition] = useState<'client' | 'internal'>('client');
  const answerText = useRef<HTMLDivElement>(null);
  const [selectedResultTab, setSelectedResultTab] = useState<string | null>(null);
  const text = message.parts.filter(isTextUIPart).map(part => part.text).join('\n\n');
  if (message.role === 'user') return <article className={styles.question} aria-label="你的提问">{text}</article>;
  if (message.role !== 'assistant') return null;
  const results: Result[] = [];
  const failed: string[] = [];
  for (const part of message.parts.filter(isToolUIPart)) {
    const label = toolLabel(getToolName(part));
    if (part.state === 'output-error' || part.state === 'output-denied') failed.push(label);
    if (part.state !== 'output-available' || part.preliminary) continue;
    const output = asToolOutput(part.output);
    if (output) results.push({ id: part.toolCallId, name: getToolName(part), label, input: part.input, output });
    else failed.push(label);
  }
  const hasRevokedCitation = results.some(({ output }) => (output.status === 'ok' || output.status === 'no_data')
    && output.citations?.some(citation => revokedDocuments.has(citation.documentId)));
  const hasUnavailableCitation = results.some(({ output }) => (output.status === 'ok' || output.status === 'no_data')
    && !!output.unavailableCitationCount);
  let bundleArtifacts = 0;
  let clientBundleArtifacts = 0;
  if (!streaming && !unconfirmed && confirmed && !hasRevokedCitation) {
    for (const { name, output } of results) {
      if (output.status !== 'ok' || !toolExportReference(output)) continue;
      const chartCount = output.matrix ? 0 : Math.min(6, output.charts?.length || (output.chart ? 1 : 0));
      const count = 1 + chartCount;
      bundleArtifacts += count;
      if (canExportToolForClient(name, output)) clientBundleArtifacts += count;
    }
  }
  const methodology = results.flatMap(({ id, label, input, output }) => {
    if (output.status !== 'ok' && output.status !== 'no_data') return [];
    if (output.citations?.some(citation => revokedDocuments.has(citation.documentId))) return [];
    const { coverage } = output;
    const lines = new Set([...output.limitations ?? [], ...output.chart?.limitations ?? []]);
    if (coverage) {
      lines.add(`${formatPeriodLabel(coverage.period)} 正式样本 ${coverage.formalBuildings} / ${coverage.catalogBuildings} 栋`
        + (coverage.formalStatus === 'insufficient_coverage' ? ' · 覆盖不完整' : '') + ` · ${COMPARABILITY[coverage.comparability]}`);
      lines.add(`提交参考 ${coverage.reference.buildings} 栋（字段齐全 ${coverage.reference.latestFieldComplete} 栋） · 记录冲突 ${coverage.conflictingBuildings} 栋 · 最新正式期 ${formatPeriodLabel(coverage.latestFormal)}`);
    }
    for (const chart of output.charts ?? []) for (const note of chart.limitations ?? []) lines.add(note);
    if (!lines.size) return [];
    const { metric, scope } = output.context ?? resultContext(input);
    const sampled = output.evidence.flatMap(({ quality }) =>
      quality && typeof quality === 'object' && 'sampledFields' in quality && Array.isArray(quality.sampledFields) ? quality.sampledFields : []);
    const coverageMetric = coverage && (sampled.includes('vacantArea') ? '空置率'
      : sampled.includes('netEffectiveRent') ? '净有效租金' : sampled.includes('totalArea') ? '季度总面积' : undefined);
    const heading = [...new Set([label, metric || output.chart?.yLabel || coverageMetric, scope].filter(Boolean))].join(' · ');
    return [{ id, heading, lines: [...lines] }];
  });
  const visualResults = results.filter(({ output }) => output.status === 'ok'
    && (!!output.table?.rows.length || !!output.matrix || !!output.chart || !!output.charts?.length));
  const visualIds = new Set(visualResults.map(item => item.id));
  const hasDirectDelivery = visualResults.some(({ name, output }) =>
    INTERNAL_ONLY_EXPORT_TOOLS.has(name) || (output.status === 'ok' && output.modelAllowed === false));
  const useResultTabs = visualResults.length >= 3 && !hasDirectDelivery;
  const defaultResultId = (() => {
    const preferred = visualResults.findLast(({ name }) => name === 'compare_brochure_clauses' || name === 'compare_buildings');
    if (preferred) return preferred.id;
    const charted = visualResults.findLast(({ output }) => output.status === 'ok' && (!!output.chart || !!output.charts?.length));
    if (charted) return charted.id;
    return visualResults.at(-1)?.id;
  })();
  const activeResultId = selectedResultTab && visualIds.has(selectedResultTab) ? selectedResultTab : defaultResultId;

  const prose = splitAnswer(text.replaceAll('部分获权资料尚未完成知识库索引同步。', preparingDocuments));
  const usable = !streaming && !hasRevokedCitation && !hasUnavailableCitation;
  const primary = visualResults.find(item => item.id === activeResultId);
  const reference = usable && !unconfirmed && primary ? toolExportReference(primary.output) : undefined;
  const pitchSource = usable && !unconfirmed && [primary, ...visualResults].flatMap(item => {
    if (!item || !pitchEvidenceDomain(item.name)) return [];
    const ref = toolExportReference(item.output);
    return ref ? [{ kind: 'ai-evidence' as const, conversationId, turnId: message.id, ...ref }] : [];
  })[0];
  const clientAllowed = !!primary && canExportToolForClient(primary.name, primary.output);
  const blocked = !reference || (edition === 'client' && !clientAllowed);
  const hasSources = suggestions || methodology.length || prose.notes || bundleArtifacts >= 2 || confirmed && text.trim()
    || results.some(({ output }) => output.status !== 'clarification' && output.evidence.length);
  function markdown(content: string) {
    return <ReactMarkdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm]} components={{
      table: ({ children }) => <div className={styles.tableScroll} role="region" aria-label="回答中的表格" tabIndex={0}><table>{children}</table></div>,
    }}>{content}</ReactMarkdown>;
  }
  return <article className={styles.answer} aria-label="Colliers AI 回答">
    {prose.lead && !hasRevokedCitation && <div ref={answerText} className={styles.markdown}>{markdown(prose.lead)}</div>}
    {useResultTabs && <div className={styles.resultTabs} role="tablist" aria-label="本轮数据视图">
      {visualResults.map((item, index) => {
        const count = item.output.status === 'ok' ? item.output.table?.rows.length ?? item.output.matrix?.buildings.length : undefined;
        const tabLabel = count ? `${item.label}（${count}）` : item.label;
        const selected = item.id === activeResultId;
        return <button key={item.id} type="button" role="tab" aria-selected={selected}
          className={selected ? styles.resultTabActive : styles.resultTab}
          onClick={() => { setSelectedResultTab(item.id); setEdition('client'); }}>
          {visualResults.filter(r => r.label === item.label).length > 1 ? `${tabLabel} #${index + 1}` : tabLabel}
        </button>;
      })}
    </div>}
    {results.map(item => {
      const tabbed = useResultTabs && visualIds.has(item.id);
      const visible = !tabbed || item.id === activeResultId;
      const panel = <ToolResultPanel key={item.id} item={item} conversationId={conversationId}
        streaming={streaming} unconfirmed={unconfirmed} visible={visible} revokedDocuments={revokedDocuments}
        revokeDocument={revokeDocument} onAccessError={onAccessError} onAskFollowUp={onAskFollowUp} />;
      return tabbed ? <div key={item.id} role="tabpanel" hidden={!visible}>{panel}</div> : panel;
    })}
    {hasUnavailableCitation && <p className={styles.muted} role="status">{documentUnavailableMessage}</p>}
    {failed.length > 0 && <p className={styles.muted}>{[...new Set(failed)].join('、')}暂未返回结果，请缩小查询范围后再试。</p>}
    {prose.tail && !hasRevokedCitation && <div className={styles.markdown}>{markdown(prose.tail)}</div>}
    {!!hasSources && !hasRevokedCitation && <details className={styles.methodology}>
      <summary>口径与数据来源</summary>
      <section className={styles.methodologyContent} aria-label="统计口径">
        {prose.notes && <div className={styles.markdown}>{markdown(prose.notes)}</div>}
        {methodology.map(({ id, heading, lines }) => <div key={id}>
          <h3>{heading}</h3>
          {lines.map(line => <p key={line}>{line}</p>)}
        </div>)}
        {!unconfirmed && results.map(({ output, label, id, name }) => output.status !== 'clarification' && output.evidence.length > 0
          ? <EvidenceActions key={id} output={output} label={label} clientExportable={canExportToolForClient(name, output)}
              conversationId={conversationId} streaming={streaming} onAccessError={onAccessError} /> : null)}
        {bundleArtifacts >= 2 && <TurnBundleActions key={conversationId + message.id} conversationId={conversationId}
          messageId={message.id} clientExportable={clientBundleArtifacts >= 2} onAccessError={onAccessError} />}
        {suggestions}
        {usable && text.trim() && confirmed && <TurnFeedback conversationId={conversationId} messageId={message.id} />}
      </section>
    </details>}
    {usable && (prose.client || primary) && <>
      <div className={styles.answerActions} role="group" aria-label="交付回答">
        {reference && <select aria-label="导出版本" value={edition} onChange={e => setEdition(e.target.value === 'internal' ? 'internal' : 'client')}>
          <option value="client">客户版</option><option value="internal">内部版</option>
        </select>}
        <CopyAnswer content={answerText} client={prose.client} rich={prose.lead === prose.client && !prose.tail} />
        <FileAction format="pdf" disabled={blocked}
          onAccessError={onAccessError} run={signal => downloadBriefPdf(conversationId, reference!, message.id, signal, edition)} />
        <FileAction format="xlsx" disabled={blocked} onAccessError={onAccessError}
          run={signal => downloadEvidenceExcel(conversationId, reference!, signal, edition)} />
        {pitchSource
          ? <PitchHandoffLink className={styles.pitchLink} label="一键带入 PPT Studio 做提案" text="带入 PPT Studio"
              source={pitchSource} />
          : <button type="button" disabled title="这条回答没有可带入提案的数据">带入 PPT Studio</button>}
      </div>
    </>}
  </article>;
}

function FileAction({ format, disabled, run, onAccessError }: Pick<CitationAccess, 'onAccessError'> & {
  format: 'pdf' | 'xlsx'; disabled: boolean; run: (signal: AbortSignal) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  async function saveFile() {
    if (disabled || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setError('');
    try { await run(controller.signal); }
    catch (error) {
      if (!controller.signal.aborted && !onAccessError(error)) setError(evidenceExportError(error));
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }
  const pdf = format === 'pdf';
  return <>
    <button type="button" disabled={disabled || pending} onClick={() => void saveFile()}
      title={disabled ? '这条回答没有可导出的数据' : undefined}>
      {pdf ? <FileText aria-hidden /> : <FileSpreadsheet aria-hidden />}
      {pending ? '正在导出…' : pdf ? '导出精美 PDF 简报' : '导出商业 Excel'}
    </button>
    {error && <p className={styles.fileError} role="alert">{error}</p>}
  </>;
}

function TurnBundleActions({ conversationId, messageId, clientExportable, onAccessError }: Pick<CitationAccess, 'onAccessError'> & {
  conversationId: string; messageId: string; clientExportable: boolean;
}) {
  const operation = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState<'internal' | 'client' | null>(null);
  const [error, setError] = useState('');
  useEffect(() => () => operation.current?.abort(), []);

  async function download(variant: 'internal' | 'client') {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setLoading(variant);
    setError('');
    try {
      await downloadTurnBundle(conversationId, messageId, variant, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted && !onAccessError(error)) setError(evidenceExportError(error));
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  return <div className={styles.downloadGroup}>
    <div className={styles.actions}>
      <button type="button" className={styles.control} disabled={loading !== null} onClick={() => void download('internal')}>
        <Download aria-hidden />{loading === 'internal' ? '正在打包…' : '打包本轮成果'}
      </button>
      {clientExportable && <button type="button" className={styles.control} disabled={loading !== null} onClick={() => void download('client')}>
        <Download aria-hidden />{loading === 'client' ? '正在打包客户版…' : '客户版打包'}
      </button>}
    </div>
    {error && <p className={styles.muted} role="alert">{error}</p>}
  </div>;
}

function ToolResultPanel({ item, conversationId, streaming, unconfirmed, visible = true, revokedDocuments, revokeDocument, onAccessError, onAskFollowUp }: CitationAccess & {
  item: Result; conversationId: string; streaming: boolean; unconfirmed?: boolean; visible?: boolean;
  onAskFollowUp?: (question: string) => void;
}) {
  const { label, output } = item;
  const [selectedBuildingIds, setSelectedBuildingIds] = useState<string[]>([]);
  const hasRevokedCitation = (output.status === 'ok' || output.status === 'no_data')
    && output.citations?.some(citation => revokedDocuments.has(citation.documentId));
  const exportReference = !streaming && !unconfirmed && !hasRevokedCitation ? toolExportReference(output) : undefined;
  const allBuildingIds = (output.status === 'ok' || output.status === 'no_data') && output.buildings?.length
    ? output.buildings.map(building => building.buildingId) : [];
  const activeBuildingIds = selectedBuildingIds.length > 0 ? selectedBuildingIds : allBuildingIds;
  const navigation = !streaming && activeBuildingIds.length > 0
    ? <BuildingLinks ids={activeBuildingIds} conversationId={conversationId} customSelection={selectedBuildingIds.length > 0}
        canHandoffBuildings={!!exportReference} /> : undefined;
  const onDownloadPng = exportReference && output.status === 'ok' && (output.chart || output.charts?.length)
    ? async (chartIndex: number, signal: AbortSignal) => {
        try {
          await downloadEvidenceChartPng(conversationId, exportReference, chartIndex, signal);
        } catch (error) {
          if (signal.aborted || onAccessError(error)) return;
          throw new Error(evidenceExportError(error));
        }
      }
    : undefined;
  return <ToolResult label={label} output={output} actions={navigation && <div className={styles.actions}>{navigation}</div>}
    buildingIds={allBuildingIds} selectedBuildingIds={selectedBuildingIds} onSelectedBuildingIdsChange={setSelectedBuildingIds}
    onDownloadPng={onDownloadPng} onAskFollowUp={onAskFollowUp} visible={visible} revokedDocuments={revokedDocuments} revokeDocument={revokeDocument} onAccessError={onAccessError} />;
}

const MAX_MAP_CANDIDATES = 20;

function BuildingLinks({ ids, conversationId, customSelection, canHandoffBuildings }: {
  ids: string[]; conversationId: string; customSelection: boolean; canHandoffBuildings: boolean;
}) {
  const mapParams = new URLSearchParams({ source: 'intelligence', v: '1' });
  ids.slice(0, MAX_MAP_CANDIDATES).forEach(id => mapParams.append('candidate', id));
  const compareParams = new URLSearchParams({ buildingId: ids[0], back: aiConversationHref(conversationId) });
  compareParams.set('competitors', ids.slice(1, MAX_COMPARE_SELECTION).join(','));
  const mapLabel = customSelection
    ? `在地图查看所选 ${Math.min(ids.length, MAX_MAP_CANDIDATES)} 栋`
    : ids.length > MAX_MAP_CANDIDATES ? `在地图查看前 ${MAX_MAP_CANDIDATES} 栋` : '在地图查看';
  const compareLabel = customSelection
    ? `对比所选 ${Math.min(ids.length, MAX_COMPARE_SELECTION)} 栋`
    : ids.length > MAX_COMPARE_SELECTION ? `对比前 ${MAX_COMPARE_SELECTION} 栋` : '楼宇对比';
  return <>
    <Link className={styles.pitchLink} prefetch={false} href={ids.length === 1 ? mapBuildingHref(ids[0]) : `/map?${mapParams}`}>
      {mapLabel}
    </Link>
    {ids.length >= 2 && <Link className={styles.pitchLink} prefetch={false} href={`/compare?${compareParams}`}>
      {compareLabel}
    </Link>}
    {customSelection && canHandoffBuildings && ids.length >= 1 && ids.length <= MAX_PITCH_BUILDINGS
      && <PitchHandoffLink className={styles.pitchLink} label={`所选 ${ids.length} 栋加入提案`} text={`所选 ${ids.length} 栋加入提案`}
        source={{ kind: 'buildings', buildingIds: ids.slice(0, MAX_PITCH_BUILDINGS) }} />}
  </>;
}

function copyWithSelection(text: string) {
  const active = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.className = styles.clipboardBuffer;
  document.body.append(field);
  try {
    field.select();
    return document.execCommand?.('copy') ?? false;
  } catch {
    return false;
  } finally {
    field.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
  }
}

function buildStyledClipboardHtml(container: HTMLDivElement) {
  const clone = container.cloneNode(true) as HTMLDivElement;
  for (const table of clone.querySelectorAll('table')) {
    table.setAttribute('style', 'border-collapse:collapse;width:100%;font-size:13px;margin:8px 0;');
  }
  for (const th of clone.querySelectorAll('th')) {
    th.setAttribute('style', 'border:1px solid #d0d7de;padding:6px 10px;background:#f3f6fa;text-align:left;font-weight:600;');
  }
  for (const td of clone.querySelectorAll('td')) {
    td.setAttribute('style', 'border:1px solid #d0d7de;padding:6px 10px;text-align:left;');
  }
  return clone.innerHTML;
}

function CopyAnswer({ content, client, rich }: { client: string; rich: boolean; content: RefObject<HTMLDivElement | null> }) {
  const [feedback, setFeedback] = useState('');
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);
  async function copy() {
    const node = rich ? content.current : null;
    const text = node ? Array.from(node.children).map(child => {
      const table = child.querySelector('table');
      if (table) return Array.from(table.rows, row => Array.from(row.cells, cell => cell.textContent).join('\t')).join('\n');
      return (child as HTMLElement).innerText || child.textContent;
    }).join('\n\n').trim() : client.replace(/^#{1,6}\s+|^\s*>\s?/gm, '').replace(/\*\*|\x60/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    if (!text) return;
    let copied = false;
    try {
      if (node && node.querySelector('table') && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const html = buildStyledClipboardHtml(node);
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        })]);
        copied = true;
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch {
        // Older browsers and restricted contexts can still support copying a selection.
      }
    }
    if (!copied) copied = copyWithSelection(text);
    setFeedback(copied ? '已复制' : '复制失败');
    clearTimeout(reset.current);
    reset.current = setTimeout(() => setFeedback(''), 2000);
  }
  return <button type="button" className={styles.copyAnswer} disabled={!client} onClick={() => void copy()}>
    <Copy aria-hidden /><span aria-live="polite">{feedback || '复制发客户'}</span>
  </button>;
}

function ToolResult({ label, output, actions, buildingIds = [], selectedBuildingIds = [], onSelectedBuildingIdsChange, onDownloadPng, onAskFollowUp, visible = true, revokedDocuments, revokeDocument, onAccessError }: CitationAccess & {
  label: string; output: ToolOutputPayload; actions?: ReactNode;
  buildingIds?: string[]; selectedBuildingIds?: string[]; onSelectedBuildingIdsChange?: (ids: string[]) => void;
  onDownloadPng?: (chartIndex: number, signal: AbortSignal) => Promise<void>;
  onAskFollowUp?: (question: string) => void;
  visible?: boolean;
}) {
  if (output.status === 'error') return <section className={styles.result} aria-label={label}><p className={styles.muted}>{label} · {output.message}</p>{actions}</section>;
  if (output.status === 'clarification') return <p className={styles.muted}>{label}需要补充查询条件，请根据回答继续说明。</p>;
  const { table, charts, chartUnavailable, status, matrix, leaseExpirySummary } = output;
  const chart = output.chart ?? charts?.[0];
  const hasRevoked = !!output.citations?.some(citation => revokedDocuments.has(citation.documentId));
  const showMatrix = !!matrix && !hasRevoked && matrix.buildings.length > 0 && matrix.topics.length > 0;
  const citationNodes = output.citations?.map(citation => revokedDocuments.has(citation.documentId)
    ? <p key={citation.documentId} className={styles.muted} role="alert">{documentUnavailableMessage}</p>
    : <Citation key={citation.documentId} citation={citation} revokeDocument={revokeDocument} onAccessError={onAccessError} />);
  return <section className={styles.result} aria-label={label}>
    {showMatrix && <BrochureMatrixTable matrix={matrix} title={label} />}
    {showMatrix && citationNodes && citationNodes.length > 0 ? (
      <details className={styles.citationGroup}>
        <summary>查看引用的原件（{output.citations!.length} 份）</summary>
        <div className={styles.citationList}>{citationNodes}</div>
      </details>
    ) : citationNodes}
    {leaseExpirySummary && <LeaseExpirySummaryCard summary={leaseExpirySummary} onAskFollowUp={onAskFollowUp} />}
    {table?.rows.length ? <ResultTable table={table} title={label} buildingIds={buildingIds}
      selectedIds={selectedBuildingIds} onSelectedIdsChange={onSelectedBuildingIdsChange} /> : null}
    {chart && <ColliersAiChart chart={chart} charts={charts} onDownloadPng={onDownloadPng} visible={visible}
      english={output.chartLanguage === 'en'} />}
    {chartUnavailable && <p className={styles.muted}>{chartUnavailable}</p>}
    {status === 'no_data' && !output.unavailableCitationCount && <p className={styles.muted}>{output.unindexedAuthorizedCount ? preparingDocuments : '暂无匹配记录。'}</p>}
    {actions}
  </section>;
}

function formatClauseLocation(source: { locator?: string; pageNumber?: number | null; sectionLabel?: string | null; lineStart?: number | null; lineEnd?: number | null }) {
  const position = [source.pageNumber && `第 ${source.pageNumber} 页`, source.sectionLabel,
    source.lineStart && (source.lineEnd && source.lineEnd !== source.lineStart ? `第 ${source.lineStart}–${source.lineEnd} 行` : `第 ${source.lineStart} 行`)]
    .filter((value): value is string => typeof value === 'string' && value.length > 0 && !source.locator?.includes(value));
  return [...new Set([source.locator, ...position].filter((value): value is string => Boolean(value)))].join(' · ');
}

export function BrochureMatrixTable({ matrix, title }: { matrix: BrochureMatrix; title: string }) {
  return <div className={styles.result}>
    <h3>{title}</h3>
    <div className={`${styles.tableScroll} ${styles.matrixScroll}`} role="region" aria-label={`${title}对比表`} tabIndex={0}>
      <table aria-label={title}>
        <thead>
          <tr>
            <th scope="col" className={styles.stickyCol}>楼宇</th>
            {matrix.topics.map(topic => <th key={topic.id} scope="col">{topic.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {matrix.buildings.map((building, index) => <tr key={building.buildingId}>
            <th scope="row" className={styles.stickyCol}>{building.buildingName || `楼宇 ${index + 1}`}</th>
            {matrix.topics.map(topic => {
              const clause = building.clauses.find(item => item.topic === topic.id);
              if (!clause || clause.status === 'undisclosed' || !clause.summary) {
                return <td key={topic.id} className={styles.matrixUndisclosed}>未披露</td>;
              }
              return <td key={topic.id} className={clause.status === 'conflict' ? styles.matrixConflict : undefined}>
                <div className={styles.matrixCell}>
                  {clause.status === 'conflict' && <span className={styles.matrixBadgeConflict}>版本冲突 · 待核</span>}
                  <p>{clause.summary}</p>
                  {clause.sources.length > 0 && <ul className={styles.matrixSources}>
                    {clause.sources.map(source => {
                      const loc = formatClauseLocation(source);
                      return <li key={`${source.documentId}:${source.chunkId}`}>{[source.title, loc].filter(Boolean).join(' · ')}</li>;
                    })}
                  </ul>}
                </div>
              </td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}

function Citation({ citation, revokeDocument, onAccessError }: Pick<CitationAccess, 'revokeDocument' | 'onAccessError'> & { citation: KnowledgeCitation }) {
  const operation = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => operation.current?.abort(), []);
  async function download() {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setLoading(true);
    setError('');
    try {
      await downloadKnowledgeDocument(citation.documentId, citation.sourceSha256, citation.passages[0].chunkId, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = errorCode(error);
      if (code === 'DOCUMENT_UNAVAILABLE' || code === 'NOT_FOUND') revokeDocument(citation.documentId);
      else if (!onAccessError(error, true)) setError(friendlyError(error));
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  return <section className={styles.citation} aria-label={citation.title}>
    <h3>{citation.title}</h3>
    {citation.passages.map(({ chunkId, pageNumber, sectionLabel, lineStart, lineEnd, locator, excerpt }) => {
      const location = brochureCitationLocation({ pageNumber, sectionLabel, lineStart, lineEnd, locator }, citation.title);
      return <div className={styles.passage} key={chunkId}>
        {location && <p className={styles.citationLocation}>{location}</p>}
        <blockquote>{excerpt}</blockquote>
      </div>;
    })}
    <button className={styles.control} type="button" disabled={loading} onClick={() => void download()}>
      <Download aria-hidden />{loading ? '正在读取原件…' : '查看原件'}
    </button>
    {error && <p role="alert" className={styles.muted}>{error}</p>}
  </section>;
}

export function ResultTable({ table, title, buildingIds = [], selectedIds = [], onSelectedIdsChange }: {
  table: ToolTablePayload; title: string;
  buildingIds?: string[]; selectedIds?: string[]; onSelectedIdsChange?: (ids: string[]) => void;
}) {
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const costTable = table.id === 'calculate_lease_economics';
  const summaryKeys = ['name', 'totalTermCost', 'faceMonthlyRent', 'managementFee', 'rentFreeMonths'];
  const columns = costTable && !showAll ? summaryKeys.flatMap(key => table.columns.filter(c => c.key === key)) : table.columns;
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [filter, setFilter] = useState('');
  const numericColumns = new Set(table.columns.filter(column =>
    table.rows.some(row => row.cells[column.key]?.kind === 'number')).map(column => column.key));
  const buildingSet = new Set(buildingIds.map(id => id.toLowerCase()));
  const rowBuildingId = (row: ToolTablePayload['rows'][number]) => (row.buildingId ?? row.entityId).toLowerCase();
  const selectableBuildings = new Set(table.rows.map(rowBuildingId).filter(id => buildingSet.has(id)));
  const showCheckboxes = !!onSelectedIdsChange && selectableBuildings.size >= 2;
  const stickyFirst = showCheckboxes || columns.length >= 4;
  const scrollClasses = [styles.tableScroll, stickyFirst && styles.matrixScroll, showCheckboxes && styles.withSelection]
    .filter(Boolean).join(' ');
  const selectedSet = new Set(selectedIds);
  const query = filter.trim().toLowerCase();

  const filteredRows = query
    ? table.rows.filter(row => table.columns.some(column => formatToolCell(row.cells[column.key], column.unit).toLowerCase().includes(query)))
    : table.rows;

  const sortedRows = sort ? [...filteredRows].sort((left, right) => {
    const a = left.cells[sort.key];
    const b = right.cells[sort.key];
    const aKnown = a && a.kind !== 'unknown';
    const bKnown = b && b.kind !== 'unknown';
    if (!aKnown && !bKnown) return 0;
    if (!aKnown) return 1;
    if (!bKnown) return -1;
    let cmp = 0;
    if (a.kind === 'number' && b.kind === 'number') cmp = a.value.numeric - b.value.numeric;
    else cmp = String(a.kind === 'text' ? a.value : a.value.numeric).localeCompare(String(b.kind === 'text' ? b.value : b.value.numeric), 'zh-CN');
    return sort.dir === 'asc' ? cmp : -cmp;
  }) : filteredRows;

  function toggleSort(key: string) {
    setPage(0);
    setSort(current => current?.key !== key ? { key, dir: numericColumns.has(key) ? 'desc' : 'asc' }
      : current.dir === 'desc' ? { key, dir: 'asc' } : null);
  }

  function toggleRow(entityId: string) {
    if (!onSelectedIdsChange) return;
    const next = selectedSet.has(entityId) ? selectedIds.filter(id => id !== entityId) : [...selectedIds, entityId];
    onSelectedIdsChange(next);
  }

  return <div className={styles.result}>
    <div className={styles.tableHeader}>
      <h3>{title}</h3>
      <div className={styles.tableTools}>
        {costTable && <button type="button" aria-expanded={showAll} onClick={() => { setShowAll(value => !value); setSort(null); }}>
          {showAll ? '收起明细' : '费用明细'}<ChevronDown aria-hidden />
        </button>}
        {showCheckboxes && selectedIds.length > 0 && <span className={styles.selectionHint}>
          已选 {selectedIds.length} 栋
          <button type="button" onClick={() => onSelectedIdsChange?.([])}>清空</button>
        </span>}
        {table.rows.length > 8 && <input type="search" className={styles.tableFilter} aria-label={`筛选${title}`}
          placeholder="表内筛选…" value={filter} onChange={event => { setFilter(event.target.value); setPage(0); }} />}
      </div>
    </div>
    <div className={scrollClasses} role="region" aria-label={`${title}数据表`} tabIndex={0}>
      <table aria-label={title} data-cost-summary={costTable && !showAll && !showCheckboxes || undefined}>
        <thead><tr>
          {showCheckboxes && <th scope="col" className={styles.checkboxCol}><span className={styles.srOnly}>选择楼宇</span></th>}
          {columns.map((column, colIndex) => {
            const active = sort?.key === column.key;
            const classes = [
              numericColumns.has(column.key) ? styles.numeric : '',
              stickyFirst && colIndex === 0 ? styles.stickyCol : '',
            ].filter(Boolean).join(' ') || undefined;
            return <th key={column.key} scope="col" className={classes}
              aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
              <button type="button" className={styles.sortHeader} onClick={() => toggleSort(column.key)}>
                <span>{costTable && !showAll && column.key === 'totalTermCost' ? '全期总成本' : column.label}{column.unit && `（${formatUnitLabel(column.unit)}）`}</span>
                {active && (sort.dir === 'asc' ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />)}
              </button>
            </th>;
          })}
        </tr></thead>
        <tbody>{sortedRows.slice(page * RESULT_TABLE_PAGE_SIZE, (page + 1) * RESULT_TABLE_PAGE_SIZE).map(row => {
          const buildingId = rowBuildingId(row);
          const isBuildingRow = buildingSet.has(buildingId);
          const building = row.cells.name ?? row.cells.building;
          const rowName = building?.kind === 'text' ? building.value : buildingId;
          const optionLabel = row.buildingId && row.cells.unit?.kind === 'text' ? `${rowName}（${row.cells.unit.value}）` : rowName;
          return <tr key={row.entityId}>
            {showCheckboxes && <td className={styles.checkboxCol}>
              {isBuildingRow && <label className={styles.checkboxTarget}>
                <input type="checkbox" aria-label={`选择 ${optionLabel}`}
                  checked={selectedSet.has(buildingId)} onChange={() => toggleRow(buildingId)} />
              </label>}
            </td>}
            {columns.map((column, colIndex) => {
              const cell = row.cells[column.key];
              const formatted = formatToolCell(cell, column.unit);
              const classes = [
                numericColumns.has(column.key) ? styles.numeric : '',
                stickyFirst && colIndex === 0 ? styles.stickyCol : '',
              ].filter(Boolean).join(' ') || undefined;
              return <td key={column.key} className={classes}>
                {colIndex === 0 && (column.key === 'name' || column.key === 'building') && isBuildingRow && cell?.kind === 'text'
                  ? <Link className={styles.tableBuildingLink} href={mapBuildingHref(buildingId)} target="_blank" rel="noopener noreferrer" prefetch={false}>{formatted}</Link>
                  : formatted}
              </td>;
            })}
          </tr>;
        })}</tbody>
      </table>
    </div>
    {query && sortedRows.length === 0 && <p className={styles.muted}>当前筛选无匹配记录。</p>}
    <PageControls count={sortedRows.length} page={page} onPage={setPage} />
  </div>;
}

function PageControls({ count, page, onPage }: { count: number; page: number; onPage: (page: number) => void }) {
  if (count <= RESULT_TABLE_PAGE_SIZE) return null;
  const pages = Math.ceil(count / RESULT_TABLE_PAGE_SIZE);
  return <div className={styles.actions}>
    <span className={styles.muted}>{page + 1} / {pages} 页</span>
    <button type="button" disabled={!page} onClick={() => onPage(page - 1)}>上一页</button>
    <button type="button" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>下一页</button>
  </div>;
}

function EvidenceActions({ output, label, clientExportable, conversationId, streaming, onAccessError }: {
  output: Exclude<ToolOutputPayload, { status: 'clarification' }>; label: string;
  clientExportable?: boolean; conversationId: string; streaming: boolean; onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const reference = toolExportReference(output);
  const periods = [...new Set(output.evidence.flatMap(item => item.period ? [formatPeriodLabel(item.period)] : []))];
  const table = output.status !== 'error' ? output.table : undefined;
  const sourceCount = new Set(output.evidence.map(item => item.evidenceId)).size;
  return <div className={styles.evidence}>
    <div className={styles.actions}>
      <button type="button" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(value => !value)}>
        <ChevronDown aria-hidden />查看依据
      </button>
      {reference && <EvidenceDownload conversationId={conversationId} reference={reference} clientExportable={clientExportable} disabled={streaming} onAccessError={onAccessError} />}
    </div>
    <section id={panelId} aria-label={label + '依据'} className={styles.evidenceBlock} hidden={!expanded}>
      <dl className={styles.metadata}>
        <dt>数据范围</dt><dd>{label}</dd>
        {periods.length > 0 && <><dt>数据期间</dt><dd>{periods.join('、')}</dd></>}
        <dt>来源摘要</dt><dd>{sourceCount} 条来源{table?.rows.length ? `，涉及 ${table.rows.length} 条结果` : ''}</dd>
      </dl>
      {!!table?.rows.length && <RowEvidence table={table} />}
    </section>
  </div>;
}

function RowEvidence({ table }: { table: ToolTablePayload }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>条目依据</summary>
    {open && <>
      <ol className={styles.rowEvidence}>
        {table.rows.slice(page * RESULT_TABLE_PAGE_SIZE, (page + 1) * RESULT_TABLE_PAGE_SIZE).map((row, index) => {
          const title = table.columns.map(column => row.cells[column.key]).find(cell => cell?.kind === 'text' && cell.value);
          return <li key={row.entityId}>
            <details>
              <summary>{page * RESULT_TABLE_PAGE_SIZE + index + 1}. {title?.kind === 'text' ? title.value : '记录'}</summary>
              <dl className={styles.metadata}>{table.columns.filter(column => row.cells[column.key]?.sourceIds.length).map(column => <div key={column.key}>
                <dt>{column.label}</dt><dd>{formatToolCell(row.cells[column.key], column.unit)}</dd>
              </div>)}</dl>
            </details>
          </li>;
        })}
      </ol>
      <PageControls count={table.rows.length} page={page} onPage={setPage} />
    </>}
  </details>;
}
