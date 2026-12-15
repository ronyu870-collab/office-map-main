import 'server-only';
import type { QueryResult } from '@/src/lib/business-core';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { sanitizeForClientEdition } from '@/src/lib/shared-intelligence/delivery';
import { isStandaloneRestrictedAmount, removeReferencedQuoteAntecedents } from '@/src/lib/shared-intelligence/delivery/desensitization';
import { wysiwygPdf } from '@/src/lib/pdf/wysiwygPdf';
import { briefCell, briefInsights } from './briefInsights';
import { commercialColumnLabel, commercialReportTitle, commercialUnitLabel } from './commercialLocale';
import { cleanEnglishAnswer } from './deliveryConsistency';
import { splitAnswer } from '../answerText';
import { renderChartPng } from './chartExport';
import { clientText, commercialData, commercialNotes, deliverable, type Edition } from './commercialExcel';

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const plain = (s: string) => s.replace(/^#{1,6}\s+|[*\x60]/gm, '').trim();
const paragraph = (s: string) => escape(plain(s)).replaceAll('\n', '<br>');
const css = [
  '@page{size:A4;margin:15mm}html{background:#f7f9f8;color:#22343e}body{margin:0;font:15px/1.65 Calibri,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;overflow-wrap:anywhere}',
  'header{color:#276187;font-weight:600;padding-bottom:12px;border-bottom:2px solid #598999}h1{font-size:25px;margin:19px 0 10px}',
  'table{border-collapse:collapse;table-layout:fixed;width:100%;font-variant-numeric:tabular-nums;font-size:14px;margin:14px 0}',
  'td,th{padding:7px 6px;vertical-align:top;text-align:left;border-bottom:1px solid #d3dfe0}th{background:#e2ecef;text-wrap:balance}.n{text-align:right}th{overflow-wrap:normal}th span{white-space:nowrap}footer div+div{margin-top:3px}section{break-inside:avoid}',
  'thead { display: table-header-group; } tr,figure,.short{break-inside: avoid}figure{margin:18px 0}img{width:100%;max-height:420px;object-fit:contain}',
  'p{orphans:3;widows:3}section{background:#e9f1ee;padding:12px 16px;margin:16px 0}footer{margin-top:22px;border-top:1px solid #b8cbcc;padding-top:12px;color:#435c66;font-size:13px;line-height:1.5}',
].join('');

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
  if (rows.length < 2 || rows.length > 12) return;
  const name = columns.findIndex((_, i) => rows.every(row => typeof row[i] === 'string'));
  const metric = columns.findIndex((c, i) => (!preferredField || c.key === preferredField) && !!c.unit &&
    rows.filter(row => typeof row[i] === 'number').length >= 2);
  if (name < 0 || metric < 0 || new Set(rows.map(row => row[name])).size !== rows.length) return;
  const column = columns[metric];
  const unit = column.unit!;
  const points: ResultChart['points'] = rows.flatMap((row, i) => {
    const value = row[metric];
    if (typeof value !== 'number') return [];
    const label = briefCell(row[name], columns[name], english, i);
    return [{ label, x: label, xText: label, y: value * (unit === 'ratio' ? 100 : 1),
      yText: value.toLocaleString('en-US', { style: unit === 'ratio' ? 'percent' : 'decimal', maximumFractionDigits: 2 }),
      xCell: null, yCell: { entityId: String(i), key: column.key, sourceIds: [] }, state: 'valid' as const }];
  });
  return { version: 'result-chart/1', resultId: 'brief', tableId: 'comparison', request: { kind: 'bar', field: column.key },
    kind: 'bar', title: commercialColumnLabel(column, english), xLabel: commercialColumnLabel(columns[name], english),
    xUnit: null, yLabel: commercialColumnLabel(column, english), yUnit: unit,
    points, summary: [], limitations: [], renderedCount: points.length, unknownCount: rows.length - points.length,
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

export async function briefPdfHtml(result: QueryResult, heading: string, narrative: string, chart?: ResultChart,
  edition: Edition = 'client', requestedEnglish?: boolean, weekendOnly = false) {
  const data = commercialData(result, edition, weekendOnly);
  const { columns, rows } = data;
  const client = edition === 'client';
  const han = /\p{Script=Han}/u;
  const english = requestedEnglish ?? !han.test(cleanEnglishAnswer(narrative).trim() || heading);
  // Explicit client exports must stay structured even if a future caller supplies assistant text.
  // The legacy local preview also supports separately sanitized copy.
  const source = !client ? narrative : requestedEnglish === undefined ? publicNarrative(narrative) : '';
  const prose = splitAnswer(english ? cleanEnglishAnswer(source).split('\n').filter(line => !han.test(line)).join('\n') : source);
  const safeHeading = client ? clientText(heading) : heading;
  const title = safeHeading && !(english && han.test(safeHeading)) ? safeHeading : commercialReportTitle(result, english);
  const insight = briefInsights(data, result.table.id, english);
  const lead = prose.lead.replace(/^\s*\|.*\|\s*$/gm, '').trim() || insight.lead;
  const tail = prose.tail || insight.tail;
  const foot = [...new Set([...commercialNotes(data, english), ...(!client && prose.notes ? [plain(prose.notes).replace(/\n+/g, ' ')] : [])])];
  const prioritize = insight.keys?.flatMap(key => columns.filter(c => c.key === key)) ?? [];
  const selected = [...new Set([...prioritize, ...columns])].slice(0, 5);
  const indexes = selected.map(c => columns.indexOf(c));
  const numeric = indexes.map(i => rows.some(row => typeof row[i] === 'number'));
  const header = selected.map(c => {
    const unit = commercialUnitLabel(c.unit, english);
    return commercialColumnLabel(c, english) + (unit ? ' (' + unit + ')' : '');
  });
  const body = rows.map((row, r) => indexes.map((i, j) => briefCell(row[i], selected[j], english, r, edition)));
  const cells = (tag: string, values: string[]) => '<tr>' + values.map((s, j) => {
    const value = tag === 'th' && selected[j].unit && result.table.id === 'calculate_lease_economics'
      ? escape(s).replace(/ (\([^()]+\))$/, ' <span>$1</span>') : escape(s);
    return '<' + tag + (numeric[j] ? ' class="n"' : '') + '>' + value + '</' + tag + '>';
  }).join('') + '</tr>';
  const widths = result.table.id === 'compare_brochure_clauses' && selected.length === 3
    ? '<colgroup><col style="width:21%"><col style="width:39%"><col style="width:40%"></colgroup>' : '';
  const supplied = chart && chart.renderedCount <= 12 ? client ? clientDeliveryChart(result, chart, english) : chart : undefined;
  const visibleChart = supplied ?? clientComparisonChart(data, english, insight.chartKey);
  const image = visibleChart ? await renderChartPng(visibleChart, { english }) : null;
  const brand = english ? 'Colliers   /   Beijing' : 'Colliers   /   高力国际北京';
  const html = '<meta charset="utf-8"><style>' + css + '</style><header>' + brand + '</header><h1>' + escape(title)
    + '</h1><p>' + paragraph(lead) + '</p><table class="' + (rows.length <= 6 ? 'short' : '') + '">' + widths + '<thead>'
    + cells('th', header) + '</thead><tbody>' + body.map(row => cells('td', row)).join('') + '</tbody></table>'
    + (image ? '<figure><img alt="" src="data:image/png;base64,' + Buffer.from(image.bytes).toString('base64') + '"></figure>' : '')
    + '<section>' + paragraph(tail) + '</section>' + (foot.length ? '<footer>' + foot.map(line => '<div>' + paragraph(line) + '</div>').join('') + '</footer>' : '');
  if (client && english && han.test(html)) throw new Error('BRIEF_LANGUAGE_MISMATCH');
  return { html, text: [brand, title, lead, ...[header, ...body].map(r => r.join('    ')), tail, ...foot] };
}

export async function briefPdf(result: QueryResult, heading: string, narrative: string, chart?: ResultChart,
  edition: Edition = 'client', publicEvidence = false, english?: boolean, weekendOnly = false) {
  const { html, text } = await briefPdfHtml(result, heading, narrative, chart, edition, english, weekendOnly);
  const vendor = process.env.WYSIWYG_PDF_CLOUD_VENDOR;
  // A client-approved file can still be private. Free-form assistant text has no public classification.
  const cloud = edition === 'client' && publicEvidence && !narrative.trim() && (vendor === 'cloudflare' || vendor === 'browserless')
    ? { vendor, classification: 'public', redacted: true } as const : undefined;
  try { return await wysiwygPdf(html, { cloud }); }
  catch (error) {
    if (!(error instanceof Error && error.message === 'CHROME_NOT_INSTALLED')) throw error;
    const { PDFDocument } = await import('pdf-lib');
    const { readFile } = await import('node:fs/promises');
    const doc = await PDFDocument.create();
    doc.registerFontkit((await import('@pdf-lib/fontkit')).default);
    const font = await doc.embedFont(await readFile('private/chart-fonts/NotoSansSC-PdfRegular.ttf'), { subset: true });
    let page = doc.addPage([595, 842]), y = 790;
    for (const paragraph of text) {
      for (const line of plain(paragraph).split('\n')) {
        let run = '';
        const draw = () => {
          if (y < 48) { page = doc.addPage([595, 842]); y = 790; }
          page.drawText(run, { x: 42, y, size: 11, font }); y -= 18;
          run = '';
        };
        for (const char of line) {
          if (font.widthOfTextAtSize(run + char, 11) > 510) draw();
          run += char;
        }
        draw();
      }
      y -= 6;
    }
    return doc.save();
  }
}
