import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai';
import { PitchHandoffLink } from '@/src/components/pitch/PitchHandoffLink';
import { mapBuildingHref } from '@/src/lib/broker/links';
import { MAX_COMPARE_SELECTION } from '@/src/lib/compareReadContract';
import { aiConversationHref } from '../conversation-link';
import { pitchEvidenceDomain } from '@/src/lib/pitch/contracts/ai-evidence';
import { resultContext } from '../result-context';
import { ChevronDown, Download } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { documentUnavailableMessage, downloadEvidenceExcel, downloadKnowledgeDocument, errorCode, friendlyError } from './api';
import { ColliersAiChart } from './ColliersAiChart';
import { TurnFeedback } from './TurnFeedback';
import {
  formatPeriodLabel, formatToolCell, formatUnitLabel, TOOL_LABELS,
  type BrochureMatrix, type KnowledgeCitation, type EvidenceReference, type ToolOutputPayload, type ToolTablePayload,
} from './types';
import styles from './workspace.module.css';

const toolLabel = (name: string) => TOOL_LABELS[name] ?? '业务查询';
const PAGE_SIZE = 20;
const preparingDocuments = '部分资料正在整理中，稍后再试。';
const COMPARABILITY = { no_formal_sample: '缺少正式样本', paired_sample_only: '仅配对样本可比', unverified: '跨期可比性待核验' };

function asToolOutput(value: unknown): ToolOutputPayload | undefined {
  if (!value || typeof value !== 'object' || !('status' in value)) return;
  if (value.status === 'clarification') return value as ToolOutputPayload;
  if ((value.status === 'ok' || value.status === 'no_data' || value.status === 'error') && 'evidence' in value && Array.isArray(value.evidence)) {
    return value as ToolOutputPayload;
  }
}

export function toolProgress(message: UIMessage) {
  const tool = message.parts.filter(isToolUIPart).findLast(part => part.state === 'input-streaming' || part.state === 'input-available');
  if (tool) return `正在查询 · ${toolLabel(getToolName(tool))}`;
  if (message.parts.some(isTextUIPart)) return message.role === 'assistant' ? '正在生成回答…' : '正在处理问题…';
  return '正在整理查询结果…';
}

type Result = { id: string; name: string; label: string; input: unknown; output: ToolOutputPayload };

type CitationAccess = {
  revokedDocuments: ReadonlySet<string>;
  revokeDocument: (documentId: string) => void;
  onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
};

export function MessageContent({ message, conversationId, streaming, confirmed, unconfirmed, onAccessError, revokedDocuments, revokeDocument }: CitationAccess & {
  message: UIMessage; conversationId: string; streaming: boolean; confirmed?: boolean; unconfirmed?: boolean;
}) {
  const answerText = useRef<HTMLDivElement>(null);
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
    if (!lines.size) return [];
    const { metric, scope } = output.context ?? resultContext(input);
    const sampled = output.evidence.flatMap(({ quality }) =>
      quality && typeof quality === 'object' && 'sampledFields' in quality && Array.isArray(quality.sampledFields) ? quality.sampledFields : []);
    const coverageMetric = coverage && (sampled.includes('vacantArea') ? '空置率'
      : sampled.includes('netEffectiveRent') ? '净有效租金' : sampled.includes('totalArea') ? '季度总面积' : undefined);
    const heading = [...new Set([label, metric || output.chart?.yLabel || coverageMetric, scope].filter(Boolean))].join(' · ');
    return [{ id, heading, lines: [...lines] }];
  });
  return <article className={styles.answer} aria-label="Colliers AI 回答">
    {text && !hasRevokedCitation && <div ref={answerText} className={styles.markdown}>
      <ReactMarkdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm]} components={{
        table: ({ children }) => <div className={styles.tableScroll} role="region" aria-label="回答中的表格" tabIndex={0}><table>{children}</table></div>,
      }}>{text.replaceAll('部分获权资料尚未完成知识库索引同步。', preparingDocuments)}</ReactMarkdown>
    </div>}
    {results.map(({ id, name, label, output }) => {
      const reference = !streaming && !unconfirmed && pitchEvidenceDomain(name) ? exportRef(output) : undefined;
      const handoff = reference && <PitchHandoffLink className={styles.pitchLink} label={label + ' · 加入提案'} text="加入提案"
        source={{ kind: 'ai-evidence', conversationId, evidenceId: reference.evidenceId, digest: reference.digest }} />;
      const showEvidence = !unconfirmed && output.status !== 'clarification' && output.evidence.length > 0
        && !(output.status === 'ok' && output.citations?.some(citation => revokedDocuments.has(citation.documentId)));
      const navigation = !streaming && (output.status === 'ok' || output.status === 'no_data') && !!output.buildings?.length
        ? <BuildingLinks ids={output.buildings.map(building => building.buildingId)} conversationId={conversationId} /> : undefined;
      const actions = showEvidence && <EvidenceActions output={output} label={label} handoff={handoff} navigation={navigation}
        conversationId={conversationId} streaming={streaming} onAccessError={onAccessError} />;
      return <ToolResult key={id} label={label} output={output} actions={actions || (navigation && <div className={styles.actions}>{navigation}</div>)}
        revokedDocuments={revokedDocuments} revokeDocument={revokeDocument} onAccessError={onAccessError} />;
    })}
    {hasUnavailableCitation && <p className={styles.muted} role="status">{documentUnavailableMessage}</p>}
    {failed.length > 0 && <p className={styles.muted}>{[...new Set(failed)].join('、')}暂未返回结果，请缩小查询范围后再试。</p>}
    {methodology.length > 0 && <details className={styles.methodology}>
      <summary>查看口径</summary>
      <section className={styles.methodologyContent} aria-label="统计口径">
        {methodology.map(({ id, heading, lines }) => <div key={id}>
          <h3>{heading}</h3>
          {lines.map(line => <p key={line}>{line}</p>)}
        </div>)}
      </section>
    </details>}
    {!streaming && text.trim() && !hasRevokedCitation && <div className={styles.answerActions}>
      <CopyAnswer content={answerText} />
      {confirmed && <TurnFeedback conversationId={conversationId} messageId={message.id} />}
    </div>}
  </article>;
}

const MAX_MAP_CANDIDATES = 20;

function BuildingLinks({ ids, conversationId }: { ids: string[]; conversationId: string }) {
  const mapParams = new URLSearchParams({ source: 'intelligence', v: '1' });
  ids.slice(0, MAX_MAP_CANDIDATES).forEach(id => mapParams.append('candidate', id));
  const compareParams = new URLSearchParams({ buildingId: ids[0], back: aiConversationHref(conversationId) });
  compareParams.set('competitors', ids.slice(1, MAX_COMPARE_SELECTION).join(','));
  return <>
    <Link className={styles.pitchLink} prefetch={false} href={ids.length === 1 ? mapBuildingHref(ids[0]) : `/map?${mapParams}`}>
      {ids.length > MAX_MAP_CANDIDATES ? `在地图查看前 ${MAX_MAP_CANDIDATES} 栋` : '在地图查看'}
    </Link>
    {ids.length >= 2 && <Link className={styles.pitchLink} prefetch={false} href={`/compare?${compareParams}`}>
      {ids.length > MAX_COMPARE_SELECTION ? `对比前 ${MAX_COMPARE_SELECTION} 栋` : '楼宇对比'}
    </Link>}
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

function CopyAnswer({ content }: { content: RefObject<HTMLDivElement | null> }) {
  const [feedback, setFeedback] = useState('');
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);
  async function copy() {
    const text = (content.current?.innerText || content.current?.textContent)?.trim();
    if (!text) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      // Older browsers and restricted contexts can still support copying a selection.
    }
    if (!copied) copied = copyWithSelection(text);
    setFeedback(copied ? '已复制' : '复制失败');
    clearTimeout(reset.current);
    reset.current = setTimeout(() => setFeedback(''), 2000);
  }
  return <button type="button" className={styles.copyAnswer} onClick={() => void copy()}>
    <span aria-live="polite">{feedback || '复制回答'}</span>
  </button>;
}

function ToolResult({ label, output, actions, revokedDocuments, revokeDocument, onAccessError }: CitationAccess & { label: string; output: ToolOutputPayload; actions?: ReactNode }) {
  if (output.status === 'error') return <section className={styles.result} aria-label={label}><p className={styles.muted}>{label} · {output.message}</p>{actions}</section>;
  if (output.status === 'clarification') return <p className={styles.muted}>{label}需要补充查询条件，请根据回答继续说明。</p>;
  const { table, chart, chartUnavailable, status, matrix } = output;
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
    {table?.rows.length ? <ResultTable table={table} title={label} /> : null}
    {status === 'no_data' && !output.unavailableCitationCount && <p className={styles.muted}>{output.unindexedAuthorizedCount ? preparingDocuments : '暂无匹配记录。'}</p>}
    {chart && <ColliersAiChart chart={chart} />}
    {chartUnavailable && <p className={styles.muted}>{chartUnavailable}</p>}
    {actions}
  </section>;
}

function formatClauseLocation(source: { locator?: string; pageNumber?: number | null; sectionLabel?: string | null; lineStart?: number | null; lineEnd?: number | null }) {
  const position = [source.pageNumber && `第 ${source.pageNumber} 页`, source.sectionLabel,
    source.lineStart && (source.lineEnd && source.lineEnd !== source.lineStart ? `第 ${source.lineStart}–${source.lineEnd} 行` : `第 ${source.lineStart} 行`)]
    .filter((value): value is string => typeof value === 'string' && value.length > 0 && !source.locator?.includes(value));
  return [...new Set([source.locator, ...position].filter((value): value is string => Boolean(value)))].join(' · ');
}

function BrochureMatrixTable({ matrix, title }: { matrix: BrochureMatrix; title: string }) {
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
      const position = [pageNumber && `第 ${pageNumber} 页`, sectionLabel,
        lineStart && (lineEnd && lineEnd !== lineStart ? `第 ${lineStart}–${lineEnd} 行` : `第 ${lineStart} 行`)]
        .filter(value => value && !locator?.includes(value));
      const location = [...new Set([locator, ...position].filter(Boolean))].join(' · ');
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

function ResultTable({ table, title }: { table: ToolTablePayload; title: string }) {
  const [page, setPage] = useState(0);
  const numericColumns = new Set(table.columns.filter(column =>
    table.rows.some(row => row.cells[column.key]?.kind === 'number')).map(column => column.key));
  return <div className={styles.result}>
    <h3>{title}</h3>
    <div className={styles.tableScroll} role="region" aria-label={`${title}数据表`} tabIndex={0}>
      <table aria-label={title}>
        <thead><tr>{table.columns.map(column => <th key={column.key} scope="col" className={numericColumns.has(column.key) ? styles.numeric : undefined}>
          {column.label}{column.unit && `（${formatUnitLabel(column.unit)}）`}
        </th>)}</tr></thead>
        <tbody>{table.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(row => <tr key={row.entityId}>
          {table.columns.map(column => {
            const cell = row.cells[column.key];
            return <td key={column.key} className={numericColumns.has(column.key) ? styles.numeric : undefined}>
              {formatToolCell(cell, column.unit)}
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
    <PageControls count={table.rows.length} page={page} onPage={setPage} />
  </div>;
}

function PageControls({ count, page, onPage }: { count: number; page: number; onPage: (page: number) => void }) {
  if (count <= PAGE_SIZE) return null;
  const pages = Math.ceil(count / PAGE_SIZE);
  return <div className={styles.actions}>
    <span className={styles.muted}>{page + 1} / {pages} 页</span>
    <button type="button" disabled={!page} onClick={() => onPage(page - 1)}>上一页</button>
    <button type="button" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>下一页</button>
  </div>;
}

function exportRef(output: ToolOutputPayload): EvidenceReference | undefined {
  return output.status === 'ok' && output.exportableRows?.length ? output.evidence[0] : undefined;
}

function EvidenceActions({ output, label, handoff, navigation, conversationId, streaming, onAccessError }: {
  output: Exclude<ToolOutputPayload, { status: 'clarification' }>; label: string; handoff?: ReactNode; navigation?: ReactNode;
  conversationId: string; streaming: boolean; onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const reference = exportRef(output);
  const periods = [...new Set(output.evidence.flatMap(item => item.period ? [formatPeriodLabel(item.period)] : []))];
  const table = output.status !== 'error' ? output.table : undefined;
  const sourceCount = new Set(output.evidence.map(item => item.evidenceId)).size;
  return <div className={styles.evidence}>
    <div className={styles.actions}>
      <button type="button" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(value => !value)}>
        <ChevronDown aria-hidden />查看依据
      </button>
      {reference && <EvidenceDownload conversationId={conversationId} reference={reference} disabled={streaming} onAccessError={onAccessError} />}
      {handoff}
      {navigation}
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
        {table.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row, index) => {
          const title = table.columns.map(column => row.cells[column.key]).find(cell => cell?.kind === 'text' && cell.value);
          return <li key={row.entityId}>
            <details>
              <summary>{page * PAGE_SIZE + index + 1}. {title?.kind === 'text' ? title.value : '记录'}</summary>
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

function EvidenceDownload({ conversationId, reference, disabled, onAccessError }: {
  conversationId: string; reference: EvidenceReference; disabled: boolean; onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
}) {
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
      await downloadEvidenceExcel(conversationId, reference, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted && !onAccessError(error)) {
        const code = errorCode(error);
        setError(code === 'FORBIDDEN' ? '当前账号没有导出权限，或来源权限已变化。'
          : code === 'CONFLICT' ? '来源数据已变化，请重新查询后导出。' : friendlyError(error));
      }
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  return <div>
    <button type="button" className={styles.control} disabled={disabled || loading} onClick={() => void download()}>
      <Download aria-hidden />{loading ? '正在准备 Excel…' : '导出 Excel'}
    </button>
    {error && <p className={styles.muted} role="alert">{error}</p>}
  </div>;
}
