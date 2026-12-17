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
  '@page{size:A4;margin:13mm 14mm}html{background:#ffffff;color:#1b2c38}body{margin:0;font:13.5px/1.62 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",Calibri,sans-serif;overflow-wrap:anywhere}',
  '.brandbar{height:4px;background:linear-gradient(90deg,#1b3f8b 0%,#1b3f8b 78%,#f6c400 78%,#f6c400 86%,#1ca7e1 86%,#1ca7e1 93%,#e52528 93%,#e52528 100%);margin-bottom:10px}',
  'header{display:flex;justify-content:space-between;align-items:center;padding-bottom:10px;border-bottom:1px solid #d4e0e7;margin-bottom:14px}.brand{display:flex;align-items:center;gap:10px}.brand img{height:24px;width:auto;display:block;border-radius:3px}.brand-sub{font-size:12px;color:#4d6272;border-left:1px solid #d3dfe6;padding-left:10px;font-weight:500}.meta{font-size:11.5px;color:#5d7282;text-align:right}',
  'h1{font-size:21px;line-height:1.28;color:#12293b;margin:0 0 12px}',
  '.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin:0 0 12px}.kpi{background:#f5f8fa;border:1px solid #dfe8ee;border-radius:7px;padding:8px 10px}.kpi-l{font-size:10.5px;color:#5a7080}.kpi-v{font-size:14.5px;font-weight:700;color:#143651;margin:2px 0}.kpi-s{font-size:10px;color:#667d8e}',
  '.lead{background:#f2f6f9;border:1px solid #d6e3ec;border-radius:8px;padding:11px 14px;margin:0 0 14px;color:#1f313e}',
  'table{border-collapse:collapse;table-layout:fixed;width:100%;font-variant-numeric:tabular-nums;font-size:12.5px;margin:12px 0}',
  'td,th{padding:7px 7px;vertical-align:top;text-align:left;border-bottom:1px solid #d8e3e9}table.compact{font-size:11.5px;margin:8px 0}table.compact td,table.compact th{padding:4.5px 6px}th{background:#ebf2f6;color:#143247;font-weight:600;border-bottom:1.5px solid #446478;text-wrap:balance}tbody tr:nth-child(even) td{background:#f9fcfd}.n{text-align:right}th{overflow-wrap:normal}th span{white-space:nowrap}footer div+div{margin-top:3px}section{break-inside:avoid}',
  'thead { display: table-header-group; } tr,figure,.short,.kpis{break-inside: avoid}figure{margin:14px 0;padding:10px;border:1px solid #dce6ec;border-radius:8px;background:#fff}figure img{width:100%;max-height:340px;object-fit:contain;display:block}',
  'p{orphans:3;widows:3}section{background:#eef5f1;border:1px solid #cfe0d7;border-radius:8px;padding:11px 14px;margin:14px 0;color:#1c3d31}footer{margin-top:16px;border-top:1px solid #cbd8e0;padding-top:9px;color:#526977;font-size:11.5px;line-height:1.5}',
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
  const kpis = briefKpis(data, result.table.id, english);
  const lead = prose.lead.replace(/^\s*\|.*\|\s*$/gm, '').trim() || insight.lead;
  const tail = prose.tail || insight.tail;
  const rawFoot = [...new Set([...commercialNotes(data, english), ...(!client && prose.notes ? [plain(prose.notes).replace(/\n+/g, ' ')] : [])])];
  const isShortScopeTag = (s: string) => /^\d{4}Q[1-4]$/.test(s) || (s.length <= 16 && !/[：:。；;.]/.test(s));
  const scopeTags = rawFoot.filter(isShortScopeTag);
  const detailFoot = rawFoot.filter(item => !isShortScopeTag(item));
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
  const supplied = chart && chart.renderedCount <= 12 ? client ? clientDeliveryChart(result, chart, english) : chart : undefined;
  const visibleChart = supplied ?? clientComparisonChart(data, english, insight.chartKey);
  const [image, logoBytes] = await Promise.all([
    visibleChart ? renderChartPng(visibleChart, { english }) : Promise.resolve(null),
    loadColliersLogo(),
  ]);
  const brand = english ? 'Colliers   /   Beijing' : 'Colliers   /   高力国际北京';
  const brandSub = english ? 'Colliers   /   Beijing · Advisory Brief' : '高力国际北京 · 商办顾问简报';
  const dateStamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const editionLabel = english ? (client ? 'Client Brief' : 'Internal Brief') : (client ? '客户简报' : '内部简报');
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
  const longLayout = rows.length > 8 && Boolean(image);
  const chartHtml = image ? '<figure><img alt="" src="data:image/png;base64,' + Buffer.from(image.bytes).toString('base64') + '"></figure>' : '';
  const tableClass = rows.length <= 6 ? 'short' : rows.length > 10 ? 'compact' : '';
  const tableHtml = '<table class="' + tableClass + '">' + widths + '<thead>'
    + cells('th', header) + '</thead><tbody>' + body.map(row => cells('td', row)).join('') + '</tbody></table>';
  const sectionHead = (text: string, pageBreak = false) =>
    '<div style="' + (pageBreak ? 'break-before:page;page-break-before:always;' : '') + 'display:flex;align-items:center;gap:8px;margin:14px 0 8px;font-size:13.5px;font-weight:700;color:#12293b"><span style="width:3.5px;height:13px;background:#1b3f8b;display:inline-block;border-radius:1px"></span>' + escape(text) + '</div>';
  const footerLines = [htmlFootBrand, ...detailFoot];
  const html = '<meta charset="utf-8"><style>' + css + '</style><div class="brandbar"></div>'
    + '<header><div class="brand">' + logoImgHtml + '<span class="brand-sub">' + escape(brandSub) + '</span></div><div class="meta">' + escape(metaRight) + '</div></header>'
    + '<h1>' + escape(title) + '</h1>' + kpiHtml
    + '<p class="lead">' + paragraph(lead) + '</p>'
    + (longLayout
      ? sectionHead(english ? 'Highlighted Market Comparison' : '重点标的横向对照')
        + chartHtml
        + '<section>' + paragraph(tail) + '</section>'
        + sectionHead(english ? `Complete Candidate Schedule (${rows.length})` : `完整候选楼宇明细（共 ${rows.length} 栋）`, true)
        + tableHtml
      : tableHtml + chartHtml + '<section>' + paragraph(tail) + '</section>')
    + '<footer>' + footerLines.map(line => '<div>' + paragraph(line) + '</div>').join('') + '</footer>';
  if (client && english && han.test(html)) throw new Error('BRIEF_LANGUAGE_MISMATCH');
  return {
    html,
    text: [brand, title, lead, ...[header, ...body].map(r => r.join('    ')), tail, ...rawFoot],
    layout: {
      brand, brandSub, dateStamp, metaRight, scopeTags, title, kpis, lead: plain(lead),
      header, body, numeric, tail: plain(tail), foot: detailFoot.map(plain),
      chartBytes: image?.bytes, logoBytes, english,
    },
  };
}

type BriefPdfLayout = {
  brand: string; brandSub: string; dateStamp: string; metaRight: string; scopeTags: string[];
  title: string; kpis: BriefKpi[]; lead: string; header: string[]; body: string[][];
  numeric: boolean[]; tail: string; foot: string[];
  chartBytes?: Uint8Array; logoBytes: Uint8Array | null; english: boolean;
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
      let line = '';
      for (const ch of trimmed) {
        if (line && measure(line + ch, size) > maxWidth) {
          if (noLineStart.test(ch) && line.length > 1) {
            const carry = line.slice(-1);
            out.push(line.slice(0, -1));
            line = carry + ch;
          } else {
            out.push(line);
            line = ch;
          }
        } else {
          line += ch;
        }
      }
      if (line) out.push(line);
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

  const drawChartBlock = async (maxChartH: number) => {
    if (!layout.chartBytes || layout.chartBytes.length === 0) return;
    try {
      const png = await doc.embedPng(layout.chartBytes);
      const maxChartW = contentWidth - 16;
      const scale = Math.min(maxChartW / png.width, maxChartH / png.height, 1);
      const drawW = png.width * scale;
      const drawH = png.height * scale;
      const frameH = drawH + 16;
      ensureSpace(frameH + 10);
      page.drawRectangle({ x: marginX, y: y - frameH, width: contentWidth, height: frameH, color: cWhite, borderColor: cLine, borderWidth: 0.75 });
      page.drawImage(png, { x: marginX + (contentWidth - drawW) / 2, y: y - frameH + 8, width: drawW, height: drawH });
      y -= frameH + 14;
    } catch {
      // Skip malformed image bytes while keeping the rest of the brief intact.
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

  // Executive lead callout
  if (layout.lead) {
    const leadLines = wrap(layout.lead, contentWidth - 28, 9.6);
    const boxHeight = leadLines.length * 14.8 + 18;
    ensureSpace(boxHeight + 8);
    page.drawRectangle({ x: marginX, y: y - boxHeight, width: contentWidth, height: boxHeight, color: cLeadBg, borderColor: cLine, borderWidth: 0.75 });
    let ty = y - 17.5;
    for (const line of leadLines) {
      if (line) page.drawText(line, { x: marginX + 14, y: ty, size: 9.6, font, color: cInk });
      ty -= 14.8;
    }
    y -= boxHeight + 14;
  }

  // Long shortlist (> 8 rows): Page 1 = Executive Overview + Chart + Takeaway; Page 2 = Full Schedule Table
  if (layout.body.length > 8 && layout.chartBytes && layout.chartBytes.length > 0) {
    drawSectionHeading(layout.english ? 'Highlighted Market Comparison' : '重点标的横向对照');
    await drawChartBlock(290);
    drawTakeaway();
    startPage(false);
    drawSectionHeading(layout.english ? `Complete Candidate Schedule (${layout.body.length})` : `完整候选楼宇明细（共 ${layout.body.length} 栋）`);
    drawTableBlock();
  } else {
    drawTableBlock();
    await drawChartBlock(215);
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
  edition: Edition = 'client', publicEvidence = false, english?: boolean, weekendOnly = false) {
  const { html, layout } = await briefPdfHtml(result, heading, narrative, chart, edition, english, weekendOnly);
  const vendor = process.env.WYSIWYG_PDF_CLOUD_VENDOR;
  // A client-approved file can still be private. Free-form assistant text has no public classification.
  const cloud = edition === 'client' && publicEvidence && !narrative.trim() && (vendor === 'cloudflare' || vendor === 'browserless')
    ? { vendor, classification: 'public', redacted: true } as const : undefined;
  try { return await wysiwygPdf(html, { cloud }); }
  catch (error) {
    if (!canFallbackToBuiltInPdf(error)) throw error;
    return renderBuiltInBriefPdf(layout);
  }
}
