import 'server-only';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import type { QueryResult } from '@/src/lib/business-core';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { sanitizeForClientEdition } from '@/src/lib/shared-intelligence/delivery';
import { isStandaloneRestrictedAmount, removeReferencedQuoteAntecedents } from '@/src/lib/shared-intelligence/delivery/desensitization';
import { configuredPdfAdapter, wysiwygPdf } from '@/src/lib/pdf/wysiwygPdf';
import { briefCell, briefInsights, briefKpis, type BriefKpi } from './briefInsights';
import { commercialColumnLabel, commercialReportTitle, commercialUnitLabel } from './commercialLocale';
import { cleanEnglishAnswer } from './deliveryConsistency';
import { splitAnswer } from '../answerText';
import { renderChartPng } from './chartExport';
import { clientText, commercialData, commercialNotes, deliverable, type Edition } from './commercialExcel';

let cachedLogoBytes: Promise<Uint8Array | null> | undefined;
function loadColliersLogo() {
  cachedLogoBytes ??= readFile(path.join(process.cwd(), 'public/colliers-logo.png'))
    .then(buf => new Uint8Array(buf))
    .catch(() => null);
  return cachedLogoBytes;
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const plain = (s: string) => s.replace(/^#{1,6}\s+|[*\x60]/gm, '').trim();
const paragraph = (s: string) => escape(plain(s)).replaceAll('\n', '<br>');
const css = [
  '@page{size:A4;margin:13mm 14mm}html{background:#ffffff;color:#1b2c38}body{margin:0;font:13px/1.64 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",Calibri,sans-serif;overflow-wrap:anywhere}',
  '.brandbar{height:4px;background:linear-gradient(90deg,#1b3f8b 0%,#1b3f8b 78%,#f6c400 78%,#f6c400 86%,#1ca7e1 86%,#1ca7e1 93%,#e52528 93%,#e52528 100%);margin-bottom:10px}',
  'header{display:flex;justify-content:space-between;align-items:center;padding-bottom:10px;border-bottom:1px solid #d4e0e7;margin-bottom:14px}.brand{display:flex;align-items:center;gap:10px}.brand img{height:24px;width:auto;display:block;border-radius:3px}.brand-sub{font-size:12px;color:#4d6272;border-left:1px solid #d3dfe6;padding-left:10px;font-weight:500}.meta{font-size:11.5px;color:#5d7282;text-align:right}',
  'h1{font-size:20px;line-height:1.3;color:#102940;margin:0 0 12px}',
  '.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin:0 0 12px}.kpi{background:#f5f8fa;border:1px solid #dfe8ee;border-radius:7px;padding:8px 10px}.kpi-l{font-size:10.5px;color:#5a7080}.kpi-v{font-size:14px;font-weight:700;color:#143651;margin:2px 0}.kpi-s{font-size:10px;color:#667d8e}',
  '.lead{background:#f2f6fb;border:1px solid #d4e1ee;border-left:3.5px solid #1b3f8b;border-radius:6px;padding:11px 14px;margin:0 0 14px;color:#1b2e3d}',
  '.advisory-sec{margin:12px 0;break-inside:avoid}.advisory-h{display:flex;align-items:center;gap:8px;margin:0 0 7px;font-size:13.5px;font-weight:700;color:#102940}.advisory-h i{width:3.5px;height:13px;background:#1b3f8b;display:inline-block;border-radius:1px}.advisory-list{margin:0;padding:0;list-style:none;display:grid;gap:6px}.advisory-item{position:relative;padding-left:13px;color:#223442;font-size:12.5px;line-height:1.62}.advisory-item::before{content:"•";position:absolute;left:2px;color:#1b3f8b;font-weight:700}.advisory-p{margin:0 0 6px;color:#223442;font-size:12.5px;line-height:1.62}.advisory-item b,.advisory-p b{color:#102940;font-weight:600}',
  'table{border-collapse:collapse;table-layout:fixed;width:100%;font-variant-numeric:tabular-nums;font-size:12px;margin:10px 0}',
  'td,th{padding:6.5px 7px;vertical-align:top;text-align:left;border-bottom:1px solid #d8e3e9}table.compact{font-size:11.2px;margin:8px 0}table.compact td,table.compact th{padding:4.5px 6px}th{background:#ebf2f6;color:#143247;font-weight:600;border-bottom:1.5px solid #446478;text-wrap:balance;word-break:keep-all}tbody tr:nth-child(even) td{background:#f9fcfd}.n{text-align:right}th{overflow-wrap:normal}th span{white-space:nowrap}footer div+div{margin-top:3px}section{break-inside:avoid}',
  'thead { display: table-header-group; } tr,figure,.short,.kpis{break-inside: avoid}figure{margin:12px 0;padding:10px;border:1px solid #dce6ec;border-radius:8px;background:#fff}figure img{width:100%;max-height:300px;object-fit:contain;display:block}.charts-pair{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0;break-inside:avoid}.charts-pair figure{margin:0;padding:8px}.charts-pair figure img{max-height:220px}',
  'p{orphans:3;widows:3}section{background:#eef6f1;border:1px solid #cde0d5;border-left:3.5px solid #2b6e57;border-radius:6px;padding:11px 14px;margin:12px 0;color:#1b3d30}footer{margin-top:14px;border-top:1px solid #cbd8e0;padding-top:9px;color:#526977;font-size:11px;line-height:1.5}',
].join('');

type NarrativeSection = { heading: string; items: { text: string; bullet: boolean }[] };

function isEngineeringPdfColumn(key: string): boolean {
  return key === 'linkedBuilding'
    || key === 'usedCount' || key.endsWith('_usedCount')
    || key === 'validCount' || key.endsWith('_validCount')
    || key === 'availableCount' || key.endsWith('_availableCount')
    || key === 'denominator' || key.endsWith('_denominator')
    || key === 'coverage' || key.endsWith('_coverage');
}

function parseAdvisorySections(rawMarkdown: string, docTitle = ''): { lead: string; sections: NarrativeSection[]; tail: string } {
  const cleaned = rawMarkdown
    .replace(/\r\n?/g, '\n')
    .replace(/〔[^〔〕\n]+〕/g, '')
    .trim();
  if (!cleaned) return { lead: '', sections: [], tail: '' };
  const lines = cleaned.split('\n');
  const filtered: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[i + 1] ?? '')) {
      while (i + 1 < lines.length && lines[i + 1].includes('|')) i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) continue;
    if (/^\s*[-*_]{3,}\s*$/.test(line)) continue;
    if (/^\s*[*_]*※/.test(line) && line.length < 60) continue;
    filtered.push(line);
  }
  const hasAtxHeadings = filtered.some(line => /^\s*#{1,4}\s+\S/.test(line));
  const atxHeadingRe = /^\s*(#{1,4})\s+(.+?)\s*$/;
  const boldHeadingRe = /^\s*\*\*([^*\n]{2,26})\*\*[：:]?\s*$/;
  const stripOutlineNum = (s: string) => s
    .replace(/^(?:[一二三四五六七八九十]+[、.．]\s*|\d+[.、．]\s*)/, '')
    .replace(/[（(](?:顾问备忘录|简报|精简版|正式版|对客版)[）)]\s*$/, '')
    .trim();
  const normalizedDocTitle = stripOutlineNum(docTitle);
  const summaryHeadingRe = /^(?:核心结论|结论摘要|执行摘要|Executive\s+Summary|Summary|Key\s+Takeaways?)$/i;
  const tableHeadingRe = /(?:速览|数据对比表|方案速览|走势速览|租金锚定|成本试算|Summary\s+Table)/i;
  const tailHeadingRe = /^(?:下一步|下一步建议|行动建议|落地建议|Next\s+Steps?)/i;

  const blocks: { heading: string; level: number; lines: string[] }[] = [{ heading: '', level: 0, lines: [] }];
  for (const line of filtered) {
    const atx = line.match(atxHeadingRe);
    if (atx) {
      const title = atx[2].replace(/\*\*/g, '').replace(/[：:]\s*$/, '').trim();
      if (title) {
        blocks.push({ heading: title, level: atx[1].length, lines: [] });
        continue;
      }
    } else if (!hasAtxHeadings) {
      const bold = line.match(boldHeadingRe);
      if (bold) {
        const title = bold[1].replace(/\*\*/g, '').replace(/[：:]\s*$/, '').trim();
        if (title && !/[。！？.!?]$/.test(title)) {
          blocks.push({ heading: title, level: 2, lines: [] });
          continue;
        }
      }
    }
    blocks[blocks.length - 1].lines.push(line);
  }

  const nonEmptyBlocks = blocks
    .map(b => ({ heading: b.heading, level: b.level, lines: b.lines.map(l => l.trim()).filter(Boolean) }))
    .filter(b => b.lines.length > 0);

  const leadParts: string[] = [];
  const sections: NarrativeSection[] = [];
  const tailParts: string[] = [];

  for (const [idx, block] of nonEmptyBlocks.entries()) {
    const coreHeading = stripOutlineNum(block.heading);
    const isDocTitleBlock = idx === 0 && (
      !block.heading
      || block.level === 1
      || (normalizedDocTitle.length >= 6 && (coreHeading === normalizedDocTitle || coreHeading.includes(normalizedDocTitle) || normalizedDocTitle.includes(coreHeading)))
      || /^核心结论[：:]/.test(plain(block.lines[0] ?? ''))
    );
    if (tableHeadingRe.test(coreHeading)) {
      // Skip stripped table headings when only a short footnote/口径提示 remains.
      const substantive = block.lines.filter(l => !/^[*_]*(?:口径提示|注[：:]|说明[：:])/.test(plain(l)));
      if (substantive.length === 0) continue;
    }
    if (tailHeadingRe.test(coreHeading)) {
      tailParts.push(...block.lines.map(l => plain(l)));
      continue;
    }
    if ((isDocTitleBlock || summaryHeadingRe.test(coreHeading)) && leadParts.length === 0) {
      leadParts.push(...block.lines.map(l => plain(l)));
      continue;
    }
    const items = block.lines.map(line => {
      const bulletMatch = line.match(/^(?:[-*+•]\s+|\d+[.、]\s+)(.+)$/);
      return {
        text: plain(bulletMatch ? bulletMatch[1] : line),
        bullet: Boolean(bulletMatch) || block.lines.length >= 2,
      };
    }).filter(item => item.text.length > 0);
    if (items.length) {
      sections.push({ heading: block.heading || '核心研判', items });
    }
  }
  return {
    lead: leadParts.join('\n'),
    sections,
    tail: tailParts.join('\n'),
  };
}

function formatAdvisoryLineHtml(text: string): string {
  const escaped = escape(text);
  const split = escaped.match(/^([^：:—–]{2,26}(?:——[^：:—–]{1,16})?[：:])\s*(.+)$/)
    ?? escaped.match(/^([^：:]{2,18}——[^。；;]{2,16}[。；;]?)\s*(.*)$/);
  if (split && split[1]) {
    return `<b>${split[1]}</b>${split[2] ? ' ' + split[2] : ''}`;
  }
  return escaped;
}

export function publicNarrative(raw: string) {
  const lines = removeReferencedQuoteAntecedents(raw.replace(/\r\n?/g, '\n'), text => !deliverable(text, 'client')).split('\n');
  const visible: string[] = [];
  let blockedLevel: number | undefined;
  let fence: string | undefined;
  let hiddenContinuation = -1;
  for (const [index, line] of lines.entries()) {
    if (index === hiddenContinuation) continue;
    const trimmed = line.trim().replace(/^(?:>\s*)+/, '');
    const marker = trimmed.match(/^(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined;
      continue;
    }
    if (fence || isSetext(trimmed)) continue;
    const atx = /^(#{1,6})(?:\s+|$)(.*)$/.exec(trimmed);
    const setext = trimmed && isSetext(lines[index + 1]);
    const bold = /^(?:\*\*|__)(.+?)(?:\*\*|__)[:：]?$/.exec(trimmed);
    const colonLabel = /^(?:[-*+]\s+)?([^：:。；;！？!?]{1,70})[:：]/.exec(trimmed)?.[1];
    const restrictedLabel = colonLabel && !deliverable(colonLabel, 'client');
    const effectiveLevel = atx ? atx[1].length : setext ? (lines[index + 1].trim().startsWith('=') ? 1 : 2)
      : bold || restrictedLabel ? 7 : undefined;
    if (effectiveLevel !== undefined && blockedLevel !== undefined && effectiveLevel <= blockedLevel) blockedLevel = undefined;
    const label = (atx?.[2] ?? bold?.[1] ?? trimmed).replace(/\s+#+$/, '');
    const restricted = !deliverable(label, 'client');
    const nextLine = lines[index + 1]?.trim();
    if (effectiveLevel === undefined && trimmed && nextLine && !/^[#|]/.test(nextLine) && deliverable(nextLine, 'client')) {
      // A soft line break can divide the clause or leave a bare amount on the next line.
      const wrapped = !restricted && !deliverable(label + '\n' + nextLine, 'client');
      const amountOnly = restricted && isStandaloneRestrictedAmount(nextLine);
      if (wrapped || amountOnly) {
        hiddenContinuation = index + 1;
        continue;
      }
    }
    if (effectiveLevel !== undefined && (restrictedLabel || restricted)) {
      blockedLevel ??= effectiveLevel;
      continue;
    }
    if (blockedLevel === undefined && !trimmed.includes('|')) {
      const safe = restricted ? clientText(line) : line;
      if (safe || !restricted) visible.push(safe);
    }
  }
  return visible.join('\n').trim();
}

function isSetext(line?: string) {
  return Boolean(line && /^\s*(?:={2,}|-{2,})\s*$/.test(line));
}

// Rebuild from the approved table after dropping all fields and rows outside the client edition.
export function clientComparisonChart({ columns, rows }: ReturnType<typeof commercialData>, english: boolean, preferredField?: string): ResultChart | undefined {
  if (rows.length < 2) return;
  const name = columns.findIndex((_, i) => rows.every(row => typeof row[i] === 'string'));
  const metric = columns.findIndex((c, i) => (!preferredField || c.key === preferredField) && !!c.unit &&
    rows.filter(row => typeof row[i] === 'number').length >= 2);
  if (name < 0 || metric < 0 || new Set(rows.map(row => row[name])).size !== rows.length) return;
  const column = columns[metric];
  const unit = column.unit!;
  const gradeCol = columns.findIndex(c => c.key === 'grade');
  const gradeRank = (row: (typeof rows)[number]) => {
    if (gradeCol < 0) return 1;
    const g = String(row[gradeCol] ?? '').trim().toUpperCase();
    if (g === 'A' || g === '甲级' || g === 'GRADE A') return 0;
    if (g === 'B' || g === '乙级' || g === 'GRADE B') return 1;
    return 2;
  };
  const chosenRows = rows.length > 10
    ? [...rows]
        .filter(row => typeof row[metric] === 'number')
        .sort((a, b) => gradeRank(a) - gradeRank(b) || Number(b[metric]) - Number(a[metric]))
        .slice(0, 10)
    : rows;
  const gradeShort = (raw: unknown) => {
    const g = String(raw ?? '').trim().toUpperCase();
    if (g === 'A' || g === '甲级' || g === 'GRADE A') return english ? 'Grade A' : '甲级';
    if (g === 'B' || g === '乙级' || g === 'GRADE B') return english ? 'Grade B' : '乙级';
    if (g === 'BP' || g === '产业园' || g === 'BUSINESS PARK') return english ? 'BP' : '产业园';
    return '';
  };
  const points: ResultChart['points'] = chosenRows.flatMap((row, i) => {
    const value = row[metric];
    if (typeof value !== 'number') return [];
    const baseName = briefCell(row[name], columns[name], english, i);
    const gradeTag = rows.length > 10 && gradeCol >= 0 ? gradeShort(row[gradeCol]) : '';
    const label = gradeTag ? `${baseName}（${gradeTag}）` : baseName;
    return [{ label, x: label, xText: label, y: value * (unit === 'ratio' ? 100 : 1),
      yText: value.toLocaleString('en-US', { style: unit === 'ratio' ? 'percent' : 'decimal', maximumFractionDigits: 2 }),
      xCell: null, yCell: { entityId: String(i), key: column.key, sourceIds: [] }, state: 'valid' as const }];
  });
  const baseLabel = commercialColumnLabel(column, english);
  const title = rows.length > 10
    ? (english ? `${baseLabel} (Top ${points.length} Highlighted)` : `重点候选${baseLabel}对照（前 ${points.length} 栋）`)
    : baseLabel;
  return { version: 'result-chart/1', resultId: 'brief', tableId: 'comparison', request: { kind: 'bar', field: column.key },
    kind: 'bar', ...(rows.length > 6 && { orientation: 'horizontal' as const }),
    title, xLabel: commercialColumnLabel(columns[name], english),
    xUnit: null, yLabel: baseLabel, yUnit: unit,
    points, summary: [], limitations: [], renderedCount: points.length, unknownCount: chosenRows.length - points.length,
    connectNulls: false, zeroBaseline: true };
}

export function clientDeliveryChart(result: QueryResult, chart: ResultChart, english = false) {
  const data = commercialData(result, 'client');
  const { columns, allowedSources, projectionChanged } = data;
  const fields = new Set(columns.map(column => column.key));
  const points = [...chart.points, ...(chart.series ?? []).flatMap(series => series.points),
    ...(chart.facets ?? []).flatMap(facet => facet.points)];
  const chartSources = new Set([...(chart.distribution?.sourceIds ?? []),
    ...points.flatMap(point => [...point.yCell.sourceIds, ...(point.xCell?.sourceIds ?? [])])]);
  const chartCopy = { ...chart, summary: [], limitations: [] };
  if (!projectionChanged
    && [...chartSources].every(id => allowedSources.has(id))
    && points.every(point => fields.has(point.yCell.key) && (!point.xCell || fields.has(point.xCell.key)))
    && deliverable(JSON.stringify(chartCopy), 'client')
    && JSON.stringify(sanitizeForClientEdition(chartCopy)) === JSON.stringify(chartCopy)) return chartCopy;
  const field = points[0]?.yCell.key;
  return field && fields.has(field) ? clientComparisonChart(data, english, field) : undefined;
}

export type BriefPdfOptions = {
  includeNarrative?: boolean;
  extraCharts?: ResultChart[];
};

export async function briefPdfHtml(result: QueryResult, heading: string, narrative: string, chart?: ResultChart,
  edition: Edition = 'client', requestedEnglish?: boolean, weekendOnly = false, options?: BriefPdfOptions) {
  const data = commercialData(result, edition, weekendOnly);
  const { columns, rows } = data;
  const client = edition === 'client';
  const han = /\p{Script=Han}/u;
  const english = requestedEnglish ?? !han.test(cleanEnglishAnswer(narrative).trim() || heading);
  // Explicit API client exports stay strictly structured unless the caller opts into sanitized advisory narrative.
  const allowNarrative = !client || requestedEnglish === undefined || options?.includeNarrative === true;
  const source = !client ? narrative : allowNarrative ? publicNarrative(narrative) : '';
  const prose = splitAnswer(english ? cleanEnglishAnswer(source).split('\n').filter(line => !han.test(line)).join('\n') : source);
  const safeHeading = client ? clientText(heading) : heading;
  const title = safeHeading && !(english && han.test(safeHeading)) ? safeHeading : commercialReportTitle(result, english);
  const insight = briefInsights(data, result.table.id, english);
  const kpis = briefKpis(data, result.table.id, english);
  const parsedNarrative = parseAdvisorySections(prose.client || [prose.lead, prose.tail].filter(Boolean).join('\n\n'), title);
  const hasRichNarrative = parsedNarrative.sections.length > 0;
  const lead = (hasRichNarrative ? parsedNarrative.lead : prose.lead.replace(/^\s*\|.*\|\s*$/gm, '').trim()) || insight.lead;
  const advisorySections = hasRichNarrative ? parsedNarrative.sections : [];
  const tail = (hasRichNarrative ? parsedNarrative.tail : prose.tail) || insight.tail;
  const rawFoot = [...new Set([...commercialNotes(data, english), ...(!client && prose.notes ? [plain(prose.notes).replace(/\n+/g, ' ')] : [])])];
  const isShortScopeTag = (s: string) => /^\d{4}Q[1-4]$/.test(s) || (s.length <= 16 && !/[：:。；;.]/.test(s));
  const scopeTags = rawFoot.filter(isShortScopeTag);
  const detailFoot = rawFoot.filter(item => !isShortScopeTag(item));

  // Filter out engineering sample-count columns and 0-sample ghost rows for clean executive PDF tables.
  const businessColumns = columns.filter(c => !isEngineeringPdfColumn(c.key));
  const usableColumns = businessColumns.length > 0 ? businessColumns : columns;
  const prioritize = insight.keys?.flatMap(key => usableColumns.filter(c => c.key === key)) ?? [];
  const selected = [...new Set([...prioritize, ...usableColumns])].slice(0, 5);
  const indexes = selected.map(c => columns.indexOf(c));
  const metricColIndexes = selected
    .map((c, j) => (c.unit && c.unit !== 'building_count' ? indexes[j] : -1))
    .filter(i => i >= 0);
  const nonGhostRows = metricColIndexes.length > 0
    ? rows.filter(row => metricColIndexes.some(i => row[i] != null))
    : rows;
  const displayRows = nonGhostRows.length > 0 ? nonGhostRows : rows;

  const numeric = indexes.map(i => displayRows.some(row => typeof row[i] === 'number'));
  const header = selected.map(c => {
    const unit = commercialUnitLabel(c.unit, english);
    return commercialColumnLabel(c, english) + (unit ? ' (' + unit + ')' : '');
  });
  const body = displayRows.map((row, r) => indexes.map((i, j) => briefCell(row[i], selected[j], english, r, edition)));
  const cells = (tag: string, values: string[]) => '<tr>' + values.map((s, j) => {
    const value = tag === 'th' && selected[j].unit && result.table.id === 'calculate_lease_economics'
      ? escape(s).replace(/ (\([^()]+\))$/, ' <span>$1</span>') : escape(s);
    return '<' + tag + (numeric[j] ? ' class="n"' : '') + '>' + value + '</' + tag + '>';
  }).join('') + '</tr>';
  const colWeights = header.map((head, idx) => {
    if (idx === 0) return header.length <= 3 ? 2.2 : 3.2;
    if (numeric[idx]) return Math.max(1.45, Math.min(1.9, head.length / 7.5));
    const sampleLen = Math.max(head.length, ...body.slice(0, 8).map(r => (r[idx] ?? '').length));
    if (sampleLen <= 3) return 0.62;
    return Math.min(1.6, Math.max(1.15, sampleLen / 5.2));
  });
  const colWeightSum = colWeights.reduce((a, b) => a + b, 0);
  const widths = result.table.id === 'compare_brochure_clauses' && selected.length === 3
    ? '<colgroup><col style="width:21%"><col style="width:39%"><col style="width:40%"></colgroup>'
    : '<colgroup>' + colWeights.map(w => '<col style="width:' + (w * 100 / colWeightSum).toFixed(1) + '%">').join('') + '</colgroup>';

  const chartFits = (c: ResultChart) => c.kind === 'line' || c.kind === 'faceted_line'
    ? c.renderedCount <= 80
    : c.renderedCount <= 12;
  const supplied = chart && chartFits(chart) ? (client ? clientDeliveryChart(result, chart, english) : chart) : undefined;
  const visibleChart = supplied ?? clientComparisonChart(data, english, insight.chartKey);
  const allCharts: ResultChart[] = [];
  if (visibleChart) allCharts.push(visibleChart);
  for (const extra of options?.extraCharts ?? []) {
    if (allCharts.length >= 2 || !chartFits(extra)) continue;
    if (allCharts.some(existing => existing.title === extra.title && existing.yLabel === extra.yLabel)) continue;
    allCharts.push(extra);
  }
  const dualCharts = allCharts.length >= 2;
  const [renderedCharts, logoBytes] = await Promise.all([
    Promise.all(allCharts.map(c => renderChartPng(c, { english, compact: dualCharts }).catch(() => null))),
    loadColliersLogo(),
  ]);
  const chartImages = renderedCharts.filter((img): img is NonNullable<typeof img> => Boolean(img)).map(img => img.bytes);
  const brand = english ? 'Colliers   /   Beijing' : 'Colliers   /   高力国际北京';
  const brandSub = english ? 'Colliers   /   Beijing · Advisory Brief' : '高力国际北京 · 商办顾问简报';
  const dateStamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const editionLabel = english
    ? (hasRichNarrative ? 'Advisory Brief' : client ? 'Client Brief' : 'Internal Brief')
    : (hasRichNarrative ? '顾问简报' : client ? '客户简报' : '内部简报');
  const metaRight = [dateStamp, ...scopeTags.slice(0, 2), editionLabel].filter(Boolean).join(' · ');
  const logoImgHtml = logoBytes
    ? '<img alt="Colliers" src="data:image/png;base64,' + Buffer.from(logoBytes).toString('base64') + '">'
    : '<strong style="color:#1b3f8b;font-size:15px">Colliers</strong>';
  const kpiHtml = kpis.length
    ? '<div class="kpis">' + kpis.map(k => '<div class="kpi"><div class="kpi-l">' + escape(k.label) + '</div><div class="kpi-v">' + escape(k.value) + '</div>' + (k.sub ? '<div class="kpi-s">' + escape(k.sub) + '</div>' : '') + '</div>').join('') + '</div>'
    : '';
  const htmlFootBrand = english
    ? `Colliers Beijing Advisory${scopeTags.length ? ' · ' + scopeTags.join(' · ') : ''} · Figures subject to landlord written confirmation`
    : `Colliers Beijing · 高力国际北京商办顾问${scopeTags.length ? ' · ' + scopeTags.join(' · ') : ''} · 具体实盘以业主书面确认为准`;
  const longLayout = !hasRichNarrative && displayRows.length > 8 && chartImages.length > 0;
  const chartsHtml = chartImages.length >= 2
    ? '<div class="charts-pair">' + chartImages.map(bytes => '<figure><img alt="" src="data:image/png;base64,' + Buffer.from(bytes).toString('base64') + '"></figure>').join('') + '</div>'
    : chartImages.length === 1
      ? '<figure><img alt="" src="data:image/png;base64,' + Buffer.from(chartImages[0]).toString('base64') + '"></figure>'
      : '';
  const advisoryHtml = advisorySections.map(sec => '<div class="advisory-sec"><div class="advisory-h"><i></i>' + escape(sec.heading) + '</div>'
    + (sec.items.some(i => i.bullet)
      ? '<ul class="advisory-list">' + sec.items.map(i => '<li class="advisory-item">' + formatAdvisoryLineHtml(i.text) + '</li>').join('') + '</ul>'
      : sec.items.map(i => '<p class="advisory-p">' + formatAdvisoryLineHtml(i.text) + '</p>').join(''))
    + '</div>').join('');
  const tableClass = displayRows.length <= 6 ? 'short' : displayRows.length > 10 ? 'compact' : '';
  const tableHtml = '<table class="' + tableClass + '">' + widths + '<thead>'
    + cells('th', header) + '</thead><tbody>' + body.map(row => cells('td', row)).join('') + '</tbody></table>';
  const sectionHead = (text: string, pageBreak = false) =>
    '<div style="' + (pageBreak ? 'break-before:page;page-break-before:always;' : '') + 'display:flex;align-items:center;gap:8px;margin:14px 0 8px;font-size:13.5px;font-weight:700;color:#12293b"><span style="width:3.5px;height:13px;background:#1b3f8b;display:inline-block;border-radius:1px"></span>' + escape(text) + '</div>';
  const footerLines = [htmlFootBrand, ...detailFoot];
  const html = '<meta charset="utf-8"><style>' + css + '</style><div class="brandbar"></div>'
    + '<header><div class="brand">' + logoImgHtml + '<span class="brand-sub">' + escape(brandSub) + '</span></div><div class="meta">' + escape(metaRight) + '</div></header>'
    + '<h1>' + escape(title) + '</h1>' + kpiHtml
    + '<p class="lead">' + paragraph(lead) + '</p>'
    + (hasRichNarrative
      ? chartsHtml
        + advisoryHtml
        + (tail ? '<section>' + paragraph(tail) + '</section>' : '')
        + sectionHead(english ? `Supporting Market Data (${displayRows.length})` : `核心数据明细（共 ${displayRows.length} 条）`, displayRows.length > 6)
        + tableHtml
      : longLayout
        ? sectionHead(english ? 'Highlighted Market Comparison' : '重点标的横向对照')
          + chartsHtml
          + '<section>' + paragraph(tail) + '</section>'
          + sectionHead(english ? `Complete Candidate Schedule (${displayRows.length})` : `完整候选楼宇明细（共 ${displayRows.length} 栋）`, true)
          + tableHtml
        : tableHtml + chartsHtml + '<section>' + paragraph(tail) + '</section>')
    + '<footer>' + footerLines.map(line => '<div>' + paragraph(line) + '</div>').join('') + '</footer>';
  if (client && english && han.test(html)) throw new Error('BRIEF_LANGUAGE_MISMATCH');
  return {
    html,
    text: [brand, title, lead, ...advisorySections.flatMap(s => [s.heading, ...s.items.map(i => i.text)]), ...[header, ...body].map(r => r.join('    ')), tail, ...rawFoot],
    layout: {
      brand, brandSub, dateStamp, metaRight, scopeTags, title, kpis, lead: plain(lead),
      advisorySections, header, body, numeric, tail: plain(tail), foot: detailFoot.map(plain),
      chartImages, logoBytes, english,
    },
  };
}

type BriefPdfLayout = {
  brand: string; brandSub: string; dateStamp: string; metaRight: string; scopeTags: string[];
  title: string; kpis: BriefKpi[]; lead: string; advisorySections: NarrativeSection[];
  header: string[]; body: string[][]; numeric: boolean[]; tail: string; foot: string[];
  chartImages: Uint8Array[]; logoBytes: Uint8Array | null; english: boolean;
};

async function renderBuiltInBriefPdf(layout: BriefPdfLayout) {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const { randomInt } = await import('node:crypto');
  const rawFontkit = (await import('@pdf-lib/fontkit')).default;
  const paddedFontkit = {
    create(bytes: Uint8Array, postscriptName?: string) {
      const font = rawFontkit.create(bytes, postscriptName);
      const createSubset = font.createSubset.bind(font);
      font.createSubset = () => {
        const subset = createSubset() as ReturnType<typeof createSubset> & {
          offset: number;
          glyf: (Uint8Array & { constructor: { alloc(length: number): Uint8Array } })[];
          _addGlyph(id: number): number;
        };
        const addGlyph = subset._addGlyph;
        // Pad odd-length glyph outlines so fontkit 1.1.1's 2-byte short loca offsets stay aligned.
        subset._addGlyph = function (id: number) {
          const index = addGlyph.call(this, id);
          if (this.offset % 2) {
            const unpadded = this.glyf[index];
            const padded = unpadded.constructor.alloc(unpadded.length + 1);
            padded.set(unpadded);
            this.glyf[index] = padded as typeof unpadded;
            this.offset++;
          }
          return index;
        };
        return subset;
      };
      return font;
    },
  };
  const doc = await PDFDocument.create();
  doc.registerFontkit(paddedFontkit);
  const prefix = Array.from({ length: 6 }, () => String.fromCharCode(65 + randomInt(26))).join('');
  const fontBytes = await readFile(path.join(process.cwd(), 'private/chart-fonts/NotoSansSC-PdfRegular.ttf'));
  const font = await doc.embedFont(fontBytes, { subset: true, customName: `${prefix}+NotoSansSC-Regular` });
  const logoImage = layout.logoBytes ? await doc.embedPng(layout.logoBytes).catch(() => null) : null;

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 38;
  const marginTop = 34;
  const footerHeight = 42;
  const contentWidth = pageWidth - marginX * 2;
  const minY = footerHeight + 12;

  const cColliersBlue = rgb(27 / 255, 63 / 255, 139 / 255);
  const cRibbonGold = rgb(246 / 255, 196 / 255, 0);
  const cRibbonCyan = rgb(28 / 255, 167 / 255, 225 / 255);
  const cRibbonRed = rgb(229 / 255, 37 / 255, 40 / 255);
  const cNavy = rgb(18 / 255, 41 / 255, 59 / 255);
  const cBrand = rgb(27 / 255, 82 / 255, 117 / 255);
  const cInk = rgb(27 / 255, 44 / 255, 56 / 255);
  const cMuted = rgb(88 / 255, 110 / 255, 126 / 255);
  const cLine = rgb(210 / 255, 222 / 255, 230 / 255);
  const cHeaderRule = rgb(68 / 255, 100 / 255, 120 / 255);
  const cKpiBg = rgb(245 / 255, 248 / 255, 250 / 255);
  const cLeadBg = rgb(241 / 255, 246 / 255, 249 / 255);
  const cThBg = rgb(235 / 255, 242 / 255, 246 / 255);
  const cRowAlt = rgb(249 / 255, 252 / 255, 253 / 255);
  const cTailBg = rgb(238 / 255, 245 / 255, 241 / 255);
  const cTailBorder = rgb(204 / 255, 222 / 255, 213 / 255);
  const cTailInk = rgb(26 / 255, 62 / 255, 49 / 255);
  const cWhite = rgb(1, 1, 1);

  const measure = (text: string, size: number) => {
    try { return font.widthOfTextAtSize(text, size); }
    catch { return text.length * size * 0.6; }
  };
  const safeText = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\t/g, '  ');
  const noLineStart = /^[\])）】》」』、，。；：！？.,;:!?%]$/;
  const wrap = (raw: string, maxWidth: number, size: number) => {
    const out: string[] = [];
    for (const para of safeText(raw).split('\n')) {
      const trimmed = para.trim();
      if (!trimmed) { out.push(''); continue; }
      // Keep ASCII word/number runs and compound units (e.g. 2026Q2, 138–140, 356.17, 9.1%, 元/㎡/月, (元)) intact on wrap.
      const tokens = trimmed.match(/(?:元\/㎡\/[月天]|[（(](?:元\/㎡\/[月天]|元|%|㎡|TCO)[）)]|[A-Za-z0-9]+(?:[.,:/–—\-+%][A-Za-z0-9]+)*%?)|./gu) ?? [];
      let line = '';
      for (const tok of tokens) {
        if (line && measure(line + tok, size) > maxWidth) {
          if (noLineStart.test(tok) && line.length > 1) {
            const carry = line.slice(-1);
            out.push(line.slice(0, -1).trimEnd());
            line = carry + tok;
          } else {
            out.push(line.trimEnd());
            line = tok.trimStart();
          }
        } else {
          line += tok;
        }
      }
      if (line.trim()) out.push(line.trimEnd());
    }
    return out.length ? out : [''];
  };

  const pages: ReturnType<typeof doc.addPage>[] = [];
  let page!: ReturnType<typeof doc.addPage>;
  let y = pageHeight - marginTop;

  const startPage = (first: boolean) => {
    page = doc.addPage([pageWidth, pageHeight]);
    pages.push(page);
    y = pageHeight - marginTop;
    // Signature Colliers 4-color top accent stripe across full width
    const stripeY = pageHeight - 4;
    page.drawRectangle({ x: 0, y: stripeY, width: pageWidth * 0.78, height: 4, color: cColliersBlue });
    page.drawRectangle({ x: pageWidth * 0.78, y: stripeY, width: pageWidth * 0.08, height: 4, color: cRibbonGold });
    page.drawRectangle({ x: pageWidth * 0.86, y: stripeY, width: pageWidth * 0.07, height: 4, color: cRibbonCyan });
    page.drawRectangle({ x: pageWidth * 0.93, y: stripeY, width: pageWidth * 0.07, height: 4, color: cRibbonRed });

    // Brand header row with authentic Colliers PNG logo
    const logoH = first ? 22 : 18;
    let textX = marginX;
    if (logoImage) {
      const logoW = (logoImage.width / logoImage.height) * logoH;
      page.drawImage(logoImage, { x: marginX, y: y - logoH + 6, width: logoW, height: logoH });
      textX = marginX + logoW + 10;
      page.drawLine({ start: { x: textX - 5, y: y - logoH + 9 }, end: { x: textX - 5, y: y + 3 }, thickness: 0.75, color: cLine });
      page.drawText(safeText(layout.brandSub), { x: textX, y: y - logoH + 12, size: 8.8, font, color: cMuted });
    } else {
      page.drawText(safeText(layout.brand), { x: marginX, y: y - 8, size: 9.5, font, color: cBrand });
    }
    const metaRight = safeText(layout.metaRight);
    const metaWidth = measure(metaRight, 8.2);
    page.drawText(metaRight, { x: pageWidth - marginX - metaWidth, y: y - logoH + 12, size: 8.2, font, color: cMuted });
    const ruleY = y - logoH - 2;
    page.drawLine({ start: { x: marginX, y: ruleY }, end: { x: pageWidth - marginX, y: ruleY }, thickness: 0.75, color: cLine });
    y = ruleY - (first ? 20 : 16);
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < minY) startPage(false);
  };

  const drawSectionHeading = (label: string) => {
    ensureSpace(24);
    page.drawRectangle({ x: marginX, y: y - 9, width: 3.5, height: 10, color: cColliersBlue });
    page.drawText(safeText(label), { x: marginX + 9, y: y - 8.5, size: 10.5, font, color: cNavy });
    y -= 18;
  };

  const drawChartsBlock = async (maxChartH: number) => {
    if (!layout.chartImages.length) return;
    if (layout.chartImages.length >= 2) {
      try {
        const [pngA, pngB] = await Promise.all([doc.embedPng(layout.chartImages[0]), doc.embedPng(layout.chartImages[1])]);
        const gap = 10;
        const boxW = (contentWidth - gap) / 2;
        const innerW = boxW - 12;
        const capH = Math.min(maxChartH, 175);
        const scaleA = Math.min(innerW / pngA.width, capH / pngA.height, 1);
        const scaleB = Math.min(innerW / pngB.width, capH / pngB.height, 1);
        const drawH = Math.max(pngA.height * scaleA, pngB.height * scaleB);
        const frameH = drawH + 14;
        ensureSpace(frameH + 10);
        [
          { png: pngA, scale: scaleA, x: marginX },
          { png: pngB, scale: scaleB, x: marginX + boxW + gap },
        ].forEach(({ png, scale, x }) => {
          const w = png.width * scale;
          const h = png.height * scale;
          page.drawRectangle({ x, y: y - frameH, width: boxW, height: frameH, color: cWhite, borderColor: cLine, borderWidth: 0.75 });
          page.drawImage(png, { x: x + (boxW - w) / 2, y: y - frameH + (frameH - h) / 2, width: w, height: h });
        });
        y -= frameH + 12;
        return;
      } catch {
        // Fall through to single-chart drawing if one image fails.
      }
    }
    try {
      const png = await doc.embedPng(layout.chartImages[0]);
      const maxChartW = contentWidth - 16;
      const scale = Math.min(maxChartW / png.width, maxChartH / png.height, 1);
      const drawW = png.width * scale;
      const drawH = png.height * scale;
      const frameH = drawH + 16;
      ensureSpace(frameH + 10);
      page.drawRectangle({ x: marginX, y: y - frameH, width: contentWidth, height: frameH, color: cWhite, borderColor: cLine, borderWidth: 0.75 });
      page.drawImage(png, { x: marginX + (contentWidth - drawW) / 2, y: y - frameH + 8, width: drawW, height: drawH });
      y -= frameH + 12;
    } catch {
      // Skip malformed image bytes while keeping the rest of the brief intact.
    }
  };

  const drawAdvisorySections = () => {
    for (const sec of layout.advisorySections) {
      const firstLines = sec.items[0] ? wrap(sec.items[0].text, contentWidth - 14, 9.0) : [];
      ensureSpace(22 + firstLines.length * 13.8);
      drawSectionHeading(sec.heading);
      for (const item of sec.items) {
        const textMaxW = item.bullet ? contentWidth - 14 : contentWidth;
        const lines = wrap(item.text, textMaxW, 9.0);
        const needed = lines.length * 13.6 + 5;
        ensureSpace(needed);
        if (item.bullet) {
          page.drawCircle({ x: marginX + 4, y: y - 5.5, size: 1.8, color: cColliersBlue });
        }
        for (const line of lines) {
          if (line) page.drawText(line, { x: item.bullet ? marginX + 12 : marginX, y: y - 9, size: 9.0, font, color: cInk });
          y -= 13.6;
        }
        y -= 3.5;
      }
      y -= 5;
    }
  };

  const drawTableBlock = () => {
    if (!layout.header.length || !layout.body.length) return;
    const colCount = layout.header.length;
    const weights = layout.header.map((head, idx) => {
      if (idx === 0) return colCount <= 3 ? 2.2 : 2.9;
      if (layout.numeric[idx]) return Math.max(1.35, Math.min(1.85, head.length / 8));
      const sampleLen = Math.max(head.length, ...layout.body.slice(0, 8).map(r => (r[idx] ?? '').length));
      return Math.min(1.6, Math.max(0.85, sampleLen / 7.5));
    });
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const colWidths = weights.map(w => (contentWidth * w) / weightSum);
    const compact = layout.body.length > 10;
    const cellPadX = 5.5;
    const cellPadY = compact ? 4.8 : 6;
    const thSize = 8.3;
    const tdSize = compact ? 8.3 : 8.8;
    const lineH = compact ? 11.8 : 12.8;

    const measureRow = (cells: string[], size: number) => {
      const wrapped = cells.map((cell, i) => wrap(cell || '—', Math.max(24, colWidths[i] - cellPadX * 2), size));
      const maxLines = Math.max(1, ...wrapped.map(lines => lines.length));
      return { wrapped, height: maxLines * lineH + cellPadY * 2 };
    };

    const headerMeasured = measureRow(layout.header, thSize);
    const drawTableHeader = () => {
      ensureSpace(headerMeasured.height + 24);
      page.drawRectangle({ x: marginX, y: y - headerMeasured.height, width: contentWidth, height: headerMeasured.height, color: cThBg });
      let x = marginX;
      headerMeasured.wrapped.forEach((lines, i) => {
        let ty = y - cellPadY - thSize - 0.5;
        for (const line of lines) {
          const w = measure(line, thSize);
          const tx = layout.numeric[i] ? x + colWidths[i] - cellPadX - w : x + cellPadX;
          page.drawText(line, { x: Math.max(x + 2, tx), y: ty, size: thSize, font, color: cNavy });
          ty -= lineH;
        }
        x += colWidths[i];
      });
      page.drawLine({ start: { x: marginX, y: y - headerMeasured.height }, end: { x: pageWidth - marginX, y: y - headerMeasured.height }, thickness: 1.1, color: cHeaderRule });
      y -= headerMeasured.height;
    };

    drawTableHeader();

    layout.body.forEach((rowCells, rowIdx) => {
      const measured = measureRow(rowCells, tdSize);
      if (y - measured.height < minY) {
        startPage(false);
        drawTableHeader();
      }
      page.drawRectangle({ x: marginX, y: y - measured.height, width: contentWidth, height: measured.height, color: rowIdx % 2 === 1 ? cRowAlt : cWhite });
      let x = marginX;
      measured.wrapped.forEach((lines, i) => {
        let ty = y - cellPadY - tdSize - 0.5;
        for (const line of lines) {
          const w = measure(line, tdSize);
          const tx = layout.numeric[i] ? x + colWidths[i] - cellPadX - w : x + cellPadX;
          page.drawText(line, { x: Math.max(x + 2, tx), y: ty, size: tdSize, font, color: cInk });
          ty -= lineH;
        }
        x += colWidths[i];
      });
      page.drawLine({ start: { x: marginX, y: y - measured.height }, end: { x: pageWidth - marginX, y: y - measured.height }, thickness: 0.45, color: cLine });
      y -= measured.height;
    });
    y -= 12;
  };

  const drawTakeaway = () => {
    if (!layout.tail) return;
    const tailLines = wrap(layout.tail, contentWidth - 28, 9.2);
    const boxH = tailLines.length * 14.2 + 18;
    ensureSpace(boxH + 8);
    page.drawRectangle({ x: marginX, y: y - boxH, width: contentWidth, height: boxH, color: cTailBg, borderColor: cTailBorder, borderWidth: 0.75 });
    let ty = y - 17;
    for (const line of tailLines) {
      if (line) page.drawText(line, { x: marginX + 14, y: ty, size: 9.2, font, color: cTailInk });
      ty -= 14.2;
    }
    y -= boxH + 10;
  };

  startPage(true);

  // Report title
  const titleLines = wrap(layout.title, contentWidth, 16.5);
  for (const line of titleLines) {
    ensureSpace(24);
    page.drawText(line, { x: marginX, y: y - 14, size: 16.5, font, color: cNavy });
    y -= 22;
  }
  y -= 4;

  // Executive KPI Strip (up to 4 institutional summary cards)
  if (layout.kpis.length >= 2) {
    const gap = 8;
    const cardW = (contentWidth - gap * (layout.kpis.length - 1)) / layout.kpis.length;
    const cardH = 52;
    ensureSpace(cardH + 10);
    layout.kpis.forEach((kpi, idx) => {
      const cx = marginX + idx * (cardW + gap);
      page.drawRectangle({ x: cx, y: y - cardH, width: cardW, height: cardH, color: cKpiBg, borderColor: cLine, borderWidth: 0.75 });
      page.drawText(safeText(kpi.label), { x: cx + 9, y: y - 14, size: 7.8, font, color: cMuted });
      page.drawText(safeText(kpi.value), { x: cx + 9, y: y - 31, size: 12, font, color: cNavy });
      if (kpi.sub) {
        const subText = wrap(kpi.sub, cardW - 16, 7.2)[0] ?? '';
        page.drawText(subText, { x: cx + 9, y: y - 44, size: 7.2, font, color: cMuted });
      }
    });
    y -= cardH + 12;
  }

  // Executive lead callout (with signature Colliers navy left accent bar)
  if (layout.lead) {
    const leadLines = wrap(layout.lead, contentWidth - 30, 9.4);
    const boxHeight = leadLines.length * 14.4 + 18;
    ensureSpace(boxHeight + 8);
    page.drawRectangle({ x: marginX, y: y - boxHeight, width: contentWidth, height: boxHeight, color: cLeadBg, borderColor: cLine, borderWidth: 0.75 });
    page.drawRectangle({ x: marginX, y: y - boxHeight, width: 3.5, height: boxHeight, color: cColliersBlue });
    let ty = y - 17;
    for (const line of leadLines) {
      if (line) page.drawText(line, { x: marginX + 15, y: ty, size: 9.4, font, color: cInk });
      ty -= 14.4;
    }
    y -= boxHeight + 12;
  }

  // Layout strategy:
  // 1) Rich advisory brief (viewpoints + charts + clean schedule)
  // 2) Long data-only shortlist (> 8 rows + chart): Page 1 overview + chart + takeaway; Page 2 full table
  // 3) Compact 1-page comparison brief (<= 8 rows)
  if (layout.advisorySections.length > 0) {
    await drawChartsBlock(235);
    drawAdvisorySections();
    drawTakeaway();
    if (layout.body.length > 6 && y < pageHeight * 0.48) startPage(false);
    drawSectionHeading(layout.english ? `Supporting Market Data (${layout.body.length})` : `核心数据明细（共 ${layout.body.length} 条）`);
    drawTableBlock();
  } else if (layout.body.length > 8 && layout.chartImages.length > 0) {
    drawSectionHeading(layout.english ? 'Highlighted Market Comparison' : '重点标的横向对照');
    await drawChartsBlock(285);
    drawTakeaway();
    startPage(false);
    drawSectionHeading(layout.english ? `Complete Candidate Schedule (${layout.body.length})` : `完整候选楼宇明细（共 ${layout.body.length} 栋）`);
    drawTableBlock();
  } else {
    drawTableBlock();
    await drawChartsBlock(215);
    drawTakeaway();
  }

  // Remaining detailed footnotes (only when non-empty; short period/scope tags already live in header & footer)
  if (layout.foot.length) {
    const footLines = layout.foot.flatMap(item => wrap(item, contentWidth, 8));
    const needed = footLines.length * 11.5 + 6;
    ensureSpace(needed);
    for (const line of footLines) {
      if (line) page.drawText(line, { x: marginX, y: y - 8.5, size: 8, font, color: cMuted });
      y -= 11.5;
    }
  }

  // Footer with scope metadata & page numbers across all pages
  const totalPages = pages.length;
  const scopeText = layout.scopeTags.length ? layout.scopeTags.join(' · ') + ' · ' : '';
  const footLeft = safeText(layout.english
    ? `Colliers Beijing Advisory · ${scopeText}Figures subject to landlord written confirmation`
    : `Colliers Beijing · 高力国际北京商办顾问 · ${scopeText}具体实盘以业主书面确认为准`);
  pages.forEach((p, idx) => {
    p.drawLine({ start: { x: marginX, y: footerHeight }, end: { x: pageWidth - marginX, y: footerHeight }, thickness: 0.6, color: cLine });
    p.drawText(footLeft, { x: marginX, y: footerHeight - 13, size: 7.8, font, color: cMuted });
    const pageLabel = layout.english ? `Page ${idx + 1} / ${totalPages}` : `第 ${idx + 1} / ${totalPages} 页`;
    const lw = measure(pageLabel, 7.8);
    p.drawText(pageLabel, { x: pageWidth - marginX - lw, y: footerHeight - 13, size: 7.8, font, color: cMuted });
  });

  return doc.save();
}

function canFallbackToBuiltInPdf(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (error.message === 'CHROME_NOT_INSTALLED') return true;
  if (error.message === 'PDF_INVALID_OUTPUT' || error.message.includes('DISCLOSURE_DENIED')) return false;
  return configuredPdfAdapter() === 'trigger_headless_chromium';
}

export async function briefPdf(result: QueryResult, heading: string, narrative: string, chart?: ResultChart,
  edition: Edition = 'client', publicEvidence = false, english?: boolean, weekendOnly = false, options?: BriefPdfOptions) {
  const { html, layout } = await briefPdfHtml(result, heading, narrative, chart, edition, english, weekendOnly, options);
  const vendor = process.env.WYSIWYG_PDF_CLOUD_VENDOR;
  // A client-approved file can still be private. Free-form assistant text has no public classification.
  const cloud = edition === 'client' && publicEvidence && !narrative.trim() && !options?.includeNarrative && (vendor === 'cloudflare' || vendor === 'browserless')
    ? { vendor, classification: 'public', redacted: true } as const : undefined;
  try { return await wysiwygPdf(html, { cloud }); }
  catch (error) {
    if (!canFallbackToBuiltInPdf(error)) throw error;
    return renderBuiltInBriefPdf(layout);
  }
}
