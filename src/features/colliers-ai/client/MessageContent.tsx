import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai';
import { PitchHandoffLink } from '@/src/components/pitch/PitchHandoffLink';
import { pitchEvidenceDomain } from '@/src/lib/pitch/contracts/ai-evidence';
import { Download } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { documentUnavailableMessage, downloadEvidenceExcel, downloadKnowledgeDocument, errorCode, friendlyError } from './api';
import { ColliersAiChart } from './ColliersAiChart';
import {
  formatPeriodLabel, formatToolCell, formatUnitLabel, TOOL_LABELS,
  type KnowledgeCitation, type EvidenceReference, type EvidenceSummaryItem, type ToolOutputPayload, type ToolTablePayload,
} from './types';
import styles from './workspace.module.css';

const toolLabel = (name: string) => TOOL_LABELS[name] ?? '业务查询';
const PAGE_SIZE = 20;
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

type Result = { id: string; name: string; label: string; output: ToolOutputPayload };

type CitationAccess = {
  revokedDocuments: ReadonlySet<string>;
  revokeDocument: (documentId: string) => void;
  onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
};

export function MessageContent({ message, conversationId, streaming, onAccessError, revokedDocuments, revokeDocument }: CitationAccess & {
  message: UIMessage; conversationId: string; streaming: boolean;
}) {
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
    if (output) results.push({ id: part.toolCallId, name: getToolName(part), label, output });
    else failed.push(label);
  }
  const hasRevokedCitation = results.some(({ output }) => (output.status === 'ok' || output.status === 'no_data')
    && output.citations?.some(citation => revokedDocuments.has(citation.documentId)));
  const withEvidence = results.filter(({ output }) => output.status !== 'clarification' && output.evidence.length > 0
    && !(output.status === 'ok' && output.citations?.some(citation => revokedDocuments.has(citation.documentId))));
  const evidenceCount = new Set(withEvidence.flatMap(({ output }) => output.status === 'clarification' ? [] : output.evidence.map(item => item.evidenceId))).size;
  const canExport = !streaming && withEvidence.some(({ output }) => exportRef(output));
  return <article className={styles.answer} aria-label="Colliers AI 回答">
    {text && !hasRevokedCitation && <div className={styles.markdown}>
      <ReactMarkdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm]} components={{
        table: ({ children }) => <div className={styles.tableScroll} role="region" aria-label="回答中的表格" tabIndex={0}><table>{children}</table></div>,
      }}>{text}</ReactMarkdown>
    </div>}
    {results.map(({ id, name, label, output }) => {
      const reference = !streaming && pitchEvidenceDomain(name) ? exportRef(output) : undefined;
      const action = reference && <PitchHandoffLink className={styles.pitchLink} label={label + ' · 加入提案'} text="加入提案"
        source={{ kind: 'ai-evidence', conversationId, evidenceId: reference.evidenceId, digest: reference.digest }} />;
      return <ToolResult key={id} label={label} output={output} action={action}
        revokedDocuments={revokedDocuments} revokeDocument={revokeDocument} onAccessError={onAccessError} />;
    })}
    {failed.length > 0 && <p className={styles.muted}>部分工具没有返回结果（{[...new Set(failed)].join('、')}），可缩小查询范围后再试。</p>}
    {evidenceCount > 0 && <details className={styles.evidence}>
      <summary>{evidenceCount} 条来源{canExport ? ' · 查看依据与导出' : ' · 查看依据'}</summary>
      {withEvidence.map(result => <EvidenceDetails key={result.id} result={result} conversationId={conversationId}
        streaming={streaming} onAccessError={onAccessError} />)}
    </details>}
  </article>;
}

function ToolResult({ label, output, action, revokedDocuments, revokeDocument, onAccessError }: CitationAccess & { label: string; output: ToolOutputPayload; action?: ReactNode }) {
  if (output.status === 'error') return <p className={styles.muted}>{label} · {output.message}</p>;
  if (output.status === 'clarification') return <p className={styles.muted}>{label}需要补充查询条件，请根据回答继续说明。</p>;
  const { table, chart, chartUnavailable, coverage, status } = output;
  const limitations = [...new Set([...output.limitations ?? [], ...chart?.limitations ?? []])];
  return <section className={styles.result} aria-label={label}>
    {output.citations?.map(citation => revokedDocuments.has(citation.documentId)
      ? <p key={citation.documentId} className={styles.muted} role="alert">{documentUnavailableMessage}</p>
      : <Citation key={citation.documentId} citation={citation} revokeDocument={revokeDocument} onAccessError={onAccessError} />)}
    {table?.rows.length ? <ResultTable table={table} title={label} action={action} /> : null}
    {status === 'no_data' && <p className={styles.muted}>{label} · {output.unindexedAuthorizedCount ? '部分获权资料尚未完成知识库索引同步。' : '获权范围内暂无匹配记录。'}</p>}
    {coverage && <p className={styles.muted}>
      {formatPeriodLabel(coverage.period)} 正式样本 {coverage.formalBuildings} / {coverage.catalogBuildings} 栋
      {coverage.formalStatus === 'insufficient_coverage' && ' · 覆盖不完整'} · {COMPARABILITY[coverage.comparability]}
    </p>}
    {limitations.length === 1 ? <p className={styles.muted}>{limitations[0]}</p> : limitations.length > 1 &&
      <ul className={`${styles.limitations} ${styles.muted}`}>{limitations.map(line => <li key={line}>{line}</li>)}</ul>}
    {chart && <ColliersAiChart chart={chart} />}
    {chartUnavailable && <p className={styles.muted}>{chartUnavailable}</p>}
  </section>;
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
    <p className={styles.muted}>{[citation.buildingName, citation.submarket].filter(Boolean).join(' · ')}</p>
    <p className={styles.muted}>源版本 {citation.sourceVersion.slice(0, 12)} · SHA-256 {citation.sourceSha256.slice(0, 12)}</p>
    {citation.passages.map(({ chunkId, pageNumber, sectionLabel, lineStart, lineEnd, locator, excerpt }) => {
      const positions = [pageNumber && `第 ${pageNumber} 页`, sectionLabel,
        lineStart && (lineEnd === lineStart ? `第 ${lineStart} 行` : `第 ${lineStart}–${lineEnd} 行`)]
        .filter((value): value is string => typeof value === 'string' && !locator.includes(value));
      return <div className={styles.passage} key={chunkId}>
        <p className={styles.muted}>{[...positions, locator].join(' · ')}</p>
        <blockquote>{excerpt}</blockquote>
      </div>;
    })}
    <button className={styles.control} type="button" disabled={loading} onClick={() => void download()}>
      <Download aria-hidden />{loading ? '正在读取原件…' : '查看原件'}
    </button>
    {error && <p role="alert" className={styles.muted}>{error}</p>}
  </section>;
}

function ResultTable({ table, title, action }: { table: ToolTablePayload; title: string; action?: ReactNode }) {
  const [page, setPage] = useState(0);
  return <div className={styles.result}>
    <div className={styles.resultHeading}><h3>{title}</h3>{action}</div>
    <div className={styles.tableScroll} role="region" aria-label={`${title}数据表`} tabIndex={0}>
      <table aria-label={title}>
        <thead><tr>{table.columns.map(column => <th key={column.key} scope="col">
          {column.label}{column.unit && `（${formatUnitLabel(column.unit)}）`}
        </th>)}</tr></thead>
        <tbody>{table.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(row => <tr key={row.entityId}>
          {table.columns.map(column => {
            const cell = row.cells[column.key];
            return <td key={column.key} className={cell?.kind === 'number' ? styles.numeric : undefined}>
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

function EvidenceDetails({ result, conversationId, streaming, onAccessError }: {
  result: Result; conversationId: string; streaming: boolean; onAccessError: (error: unknown, workspaceAccess?: boolean) => boolean;
}) {
  const { label, output } = result;
  if (output.status === 'clarification') return null;
  const reference = exportRef(output);
  const coverage = output.status !== 'error' ? output.coverage : undefined;
  const table = output.status !== 'error' ? output.table : undefined;
  return <section className={styles.evidenceBlock}>
    <h3>{label}</h3>
    {coverage && <p>提交参考 {coverage.reference.buildings} 栋，其中字段齐全 {coverage.reference.latestFieldComplete} 栋。冲突 {coverage.conflictingBuildings} 栋，最新正式期 {formatPeriodLabel(coverage.latestFormal)}。</p>}
    <ul className={styles.evidenceList}>{output.evidence.map(item => <li key={item.evidenceId}><EvidenceMetadata item={item} /></li>)}</ul>
    {!!table?.rows.length && <RowEvidence table={table} />}
    {reference && <EvidenceDownload conversationId={conversationId} reference={reference} disabled={streaming} onAccessError={onAccessError} />}
  </section>;
}

function EvidenceMetadata({ item }: { item: EvidenceSummaryItem }) {
  const quality = item.quality;
  return <dl className={styles.metadata}>
    <dt>数据期间</dt><dd>{formatPeriodLabel(item.period)}</dd>
    <dt>来源版本</dt><dd>{item.sourceVersion}</dd>
    {quality && typeof quality === 'object' && 'registryVersion' in quality && typeof quality.registryVersion === 'string'
      && <><dt>指标口径版本</dt><dd>{quality.registryVersion}</dd></>}
    <dt>证据编号</dt><dd>{item.evidenceId}</dd>
    <dt>完整性摘要</dt><dd>{item.digest}</dd>
  </dl>;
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
              <summary>{page * PAGE_SIZE + index + 1}. {title?.kind === 'text' ? title.value : row.entityId}</summary>
              <dl className={styles.metadata}>{table.columns.map(column => <div key={column.key}>
                <dt>{column.label}</dt><dd>{row.cells[column.key]?.sourceIds.join('、') || '—'}</dd>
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
