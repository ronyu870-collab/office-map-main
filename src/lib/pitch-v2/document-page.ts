import { isBuildingProfile } from './editorial-visuals';
import {
  compactDocumentText, markdownBlockText, pitchDatePrefix as datePrefix, pitchDocumentPair as detailPair,
  pitchMetricHeading, pitchNoteCopy, pitchRosterHeading, pitchTimelineCopy, pitchTimelineHeading, visiblePitchCopy,
} from './document-copy';
import { matchingPitchText } from './intake';
import { pitchCopy, type PitchLanguage } from './locale';
import type { MarkdownBlock, MarkdownPage } from './markdown-deck';
import type { PitchSlide } from './types';

const currency = '(?:[￥¥$€£]|人民币|美元|美金|港元|港币|欧元|英镑|日元|(?:CNY|RMB|USD|HKD|EUR|GBP|JPY|AUD|CAD|SGD|CHF)\\b)';
const metricNumber = '[+−-]?(?:[0-9０-９]{1,3}(?:[,， ][0-9０-９]{3})+|[0-9０-９]+)(?:[.．][0-9０-９]+)?';
const metricUnit = '(?:[万亿](?:元|美元|人民币)?|元|[%％‰]|人|个|名|席|场|份|条|项|m2|平方米|FTEs?\\b|hires?\\b|positions?\\b|people\\b|employees?\\b|roles?\\b|million\\b|billion\\b)';
const metricValue = new RegExp(`^((?:${currency}\\s*)?${metricNumber}(?:\\s*${metricUnit})?(?:\\s*${currency})?)(?=$|[\\s，,。；;（(—])([\\s\\S]*)$`, 'iu');

function metricDetail(text: string) {
  const value = text.trim().replace(/^[，,。；;—]\s*/u, '');
  const copy = matchingPitchText(value);
  const parentheses = /\((?:[^()]|\([^()]*\))*\)/gu;
  if (copy.normalized.replace(parentheses, '').trim()) return value;
  return [...copy.normalized.matchAll(parentheses)].map(match => copy.source(match.index + 1, match.index + match[0].length - 1).trim())
    .filter(Boolean).join(' · ') || undefined;
}

function documentItems(blocks: MarkdownBlock[]) {
  const items: { name: string; body: string; order?: string; pipe?: boolean; bullet?: boolean }[] = [];
  let active: (typeof items)[number] | undefined;
  for (const block of blocks) {
    if (block.kind === 'table' || block.kind === 'quote') continue;
    const pair = detailPair.exec(block.text);
    if (block.kind === 'heading') {
      active = { name: block.text, body: '' };
      items.push(active);
    } else if (active) {
      active.body = [active.body, block.text].filter(Boolean).join('\n');
    } else {
      items.push({ name: pair?.[1].trim() ?? '', body: pair?.[3] ?? block.text, order: block.order, bullet: block.kind === 'bullet', pipe: /[|｜]/.test(pair?.[2] ?? '') });
    }
  }
  return items;
}

function documentNote(item: ReturnType<typeof documentItems>[number]) {
  return item.name ? { heading: item.name, body: item.body || '—' } : pitchNoteCopy(item.body);
}

const sentences = new Intl.Segmenter(['zh-CN', 'en'], { granularity: 'sentence' });
function keySentences(paragraphs: string[]) {
  const groups = paragraphs.map(text => [...sentences.segment(text)].map(item => item.segment.trim()).filter(Boolean));
  // Keep qualifications next to the claim they constrain, even when they
  // contain no digits themselves. Keep the complete source in speaker notes.
  const selected = groups.flatMap(group => {
    const points: string[] = [];
    for (const sentence of group) {
      if (points.length && /只计算|仅计算|另列|不计入|不包括|不纳入|统计范围|分母限定|\b(?:excludes?|excluding|denominator)\b/i.test(sentence)) {
        points[points.length - 1] += ' ' + sentence;
      } else if (!points.length || /\d|不得|严禁|仅当|除非|未达|不增加|\b(?:unless|must|only if)\b/i.test(sentence)) {
        points.push(sentence);
      }
    }
    return points;
  });
  if (selected.length === 1 && groups.length === 1) return groups[0].slice(0, 3);
  return selected.length <= 3 ? selected : undefined;
}

function documentTable(page: MarkdownPage, table: Extract<MarkdownBlock, { kind: 'table' }>, base: DocumentSlideBase, language?: PitchLanguage): PitchSlide {
  const header = (text: string) => text || '—';
  const columns = table.headers.slice(1).map((label, index) => ({
    key: `column-${index}`, label: header(label),
    numeric: table.rows.every(row => /^[+$¥€£-]?\d[\d,.]*(?:%|‰)?$/.test(row[index + 1] ?? '')),
  }));
  const monetary = columns.some(({ label }) => /费用|金额|租金|物业费|合计|成本|一次性投入|月固定费|\b(?:cost|fees?|rent|amount)\b/i.test(label));
  const sourceNote = monetary && page.amountUnit
    ? pitchCopy(language, `金额单位：${page.amountUnit}`, `Currency unit: ${page.amountUnit}`) : undefined;
  const paragraphs = page.blocks.filter(block => block.kind !== 'table').map(markdownBlockText).filter(visiblePitchCopy);
  const description = (keySentences(paragraphs) ?? paragraphs).join(' ');
  return {
    ...base, kind: 'comparison', variant: 'matrix-table', rowHeading: header(table.headers[0]),
    columns: columns.length ? columns : [{ key: 'column-0', label: pitchCopy(language, '内容', 'Details') }],
    options: table.rows.map(([name, ...values]) => ({
      name: header(name),
      values: Object.fromEntries(columns.flatMap(({ key }, index) => values[index] ? [[key, values[index]]] : [])),
    })),
    subtitle: description || undefined, sourceNote,
  };
}

type DocumentSlideBase = { id: string; title: string; speakerNotes?: string };
export function createDocumentPage(page: MarkdownPage, language?: PitchLanguage): PitchSlide {
  const { id, title, blocks } = page;
  if (page.visual) return { ...page.visual, id, title };
  const shortTitle = title.replace(/https?:\/\/\S{50,}/gi, value => compactDocumentText(value, 46));
  const base: DocumentSlideBase & { subtitle?: string } = { id, title: shortTitle,
    subtitle: page.completeNotes ? pitchCopy(language, '完整条目见演讲备注', 'See speaker notes for all items') : undefined,
    speakerNotes: [...(title === shortTitle ? [] : [title]), ...(page.completeNotes ?? blocks).map(markdownBlockText)].join('\n\n') || undefined };
  const firstHeading = page.grouped ? blocks.findIndex(block => block.kind === 'heading') : -1;
  const introduction = firstHeading > 0 ? blocks.slice(0, firstHeading).map(markdownBlockText).filter(visiblePitchCopy).join(' · ') : '';
  const items = page.prose
    ? blocks.flatMap(block => block.kind === 'text' ? [{ name: '', body: block.text, order: undefined, pipe: false, bullet: false }] : [])
    : documentItems(firstHeading > 0 ? blocks.slice(firstHeading) : blocks);
  const notes = items.map(item => documentNote(item));
  const named = items.filter(item => item.name && item.body);
  if (page.completeNotes) return { ...base, kind: 'key-points', variant: 'anchor-split', points: notes };
  const is = (pattern: RegExp) => pattern.test(title);
  const rolePage = !page.prose && pitchRosterHeading.test(page.sectionTitle ?? title);
  const table = blocks.find(block => block.kind === 'table');
  if (table) return documentTable(page, table, base, language);
  const quote = blocks.find(block => block.kind === 'quote');
  if (quote?.kind === 'quote') return {
    ...base, kind: 'freeform', variant: 'dark-quote-split',
    sections: [{ heading: '—', body: quote.text }, ...notes.slice(0, 3)],
  };
  const milestones = items.map(({ name, body, order }) => {
    const date = datePrefix.exec(name ? `${name}: ${body}` : body);
    if (date) {
      const [, when, detail] = date;
      const label = detailPair.exec(detail);
      return { period: compactDocumentText(when, 34), ...(label
        ? { heading: label[1], body: label[3] } : pitchTimelineCopy(detail, when)) };
    }
    if (order || name && is(pitchTimelineHeading)) {
      const period = order ?? name;
      return { period, ...(order && name ? documentNote({ name, body }) : pitchTimelineCopy(body, period)) };
    }
  });
  const streams = named.map(({ name, body }) => {
    const lines = body.split('\n');
    const tasks = lines.flatMap(line => {
      const date = datePrefix.exec(line);
      return date ? [{ period: date[1], label: date[2] }] : [];
    });
    return { name, tasks, complete: tasks.length === lines.length };
  });
  const periods = [...new Set(streams.flatMap(stream => stream.tasks.map(task => task.period)))];
  if (streams.length >= 2 && streams.length === items.length && streams.length <= 4
    && streams.every(({ complete, tasks }) => complete && tasks.length <= 3) && periods.length >= 3 && periods.length <= 6) return {
    ...base, kind: 'workstream-roadmap', variant: 'swimlane-gantt', periods,
    streams: streams.map(({ name, tasks }) => ({
      name: compactDocumentText(name, 42), tasks: tasks.map(({ period, label }) => ({
        label: compactDocumentText(label, 58), start: periods.indexOf(period), span: 1,
      })),
    })),
  };
  const recognized = milestones.filter(item => item !== undefined);
  if ((is(pitchTimelineHeading) && (recognized.length || blocks.some(block => block.kind === 'bullet')))
    || (recognized.length >= 2 && recognized.every(item => /\D/.test(item.period)))) {
    const context: string[] = [];
    let stage = page.itemOffset ?? 0;
    const allMilestones = milestones.flatMap((milestone, index) => {
      if (milestone) { stage++; return [milestone]; }
      if (!items[index].bullet) {
        const { name, body } = items[index];
        context.push(name ? name + '：' + body : body);
        return [];
      }
      stage++;
      return [{ period: pitchCopy(language, `阶段 ${stage}`, `Stage ${stage}`), ...documentNote(items[index]) }];
    });
    if (allMilestones.length) return { ...base, kind: 'timeline', variant: 'milestone-track',
      subtitle: (keySentences(context) ?? context).join(' ') || undefined, milestones: allMilestones };
  }
  const roster = () => ({
    ...base, kind: 'team-roster' as const, variant: 'advisory-grid' as const,
    sourceNote: pitchCopy(language, '职责分工', 'Roles and responsibilities'),
    members: named.slice(0, 4).map(({ name, body }) => ({ name, title: '—', roleTag: '—', experience: body, credentials: ['—'] })),
  });
  const metricHeading = is(pitchMetricHeading);
  if (named.length && rolePage
    && (is(/分工|职责|responsibilit/i) || !metricHeading && named.some(item => item.pipe))) return roster();
  const metrics = named.flatMap(({ name, body }) => {
    const copy = matchingPitchText(body);
    if (/^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/]\d{1,2})(?=$|[\s:(])/u.test(copy.normalized)) return [];
    const parsed = metricValue.exec(copy.normalized);
    if (!parsed) return [];
    const beforeDetail = parsed[1].length;
    return [{ label: name, value: copy.source(0, beforeDetail).trim(), detail: metricDetail(copy.source(beforeDetail, parsed[0].length)) }];
  });
  if (metrics.length && metricHeading || metrics.length >= 2 && (!page.grouped || metrics.length === named.length)) {
    const labels = new Set(metrics.map(({ label }) => label));
    const conclusion = [introduction, ...items.filter(item => !labels.has(item.name)).map(item =>
      item.name ? `${item.name}：${item.body}` : item.body)].filter(visiblePitchCopy).join('\n');
    return { ...base, kind: 'kpi-showcase', variant: metrics.length >= 3 ? 'hero-four-up' : 'featured-metric',
      metrics: metrics.slice(0, 4), conclusion: conclusion || '—' };
  }
  if (named.length && (rolePage || named.every(item => item.pipe))) return roster();
  if (page.grouped && named.length >= 2 && named.length <= 4) {
    const variant = named.length === 4 ? 'structured-grid' : page.grouped === 'adjacent' ? 'numbered-cards' : 'anchor-split';
    return { ...base, kind: 'key-points', variant, points: named.map(documentNote), subtitle: introduction || undefined };
  }
  const options = named.map(({ name, body }) => {
    const lines = body.split('\n');
    const benefits = lines.flatMap(line => /^(?:核心)?(?:优势|优点|benefits?|pros?)[：:]/i.test(line)
      ? [line.replace(detailPair, '$3')] : []);
    const considerations = lines.flatMap(line => /^(?:主要|核心)?(?:限制|劣势|缺点|风险|局限|取舍|cons?|risks?|considerations?)[^：:]*[：:]/i.test(line)
      ? [line.replace(detailPair, '$3')] : []);
    return { name, headline: lines.find(line => !line.includes('：') && !line.includes(':')) ?? '—', metric: '—', benefits, considerations };
  });
  const explicitOptions = options.every(option => /^(?:方案|option|alternative)/i.test(option.name));
  const detailedOptions = options.every(option => option.benefits.length && option.benefits.length <= 2
    && option.considerations.length && option.considerations.length <= 2);
  if (items.length === named.length && options.length >= 2 && options.length <= 3
    && is(/方案|情景|备选|option|alternative|scenario/i)
    && (detailedOptions || explicitOptions && named.every(item => !item.body.includes('\n')))) return {
    ...base, kind: 'scenario-options', variant: 'three-columns',
    scenarios: detailedOptions ? options : named.map(({ name, body }) => ({
      name, headline: body, metric: '—', benefits: ['—'], considerations: ['—'],
    })),
  };
  if (named.length >= 3 && named.length <= 4 && isBuildingProfile(title, page.sectionTitle ?? title) && is(/亮点|支柱|原则|pillars|principles|highlights/i)) return {
    ...base, kind: 'project-highlights', variant: 'hero-pillars', projectName: base.title, positioning: '—',
    specs: named.map(item => ({ label: compactDocumentText(item.name, 36), value: '—' })),
    highlights: named.map(item => documentNote(item)),
    sourceNote: pitchCopy(language, '核心要点', 'Key points'),
  };
  if (blocks.length && blocks.every(block => block.kind === 'text')) {
    const paragraphs = blocks.map(markdownBlockText);
    const points = keySentences(paragraphs);
    if (points && points.length >= 2 && paragraphs.join('').length >= 90) {
      return { ...base, kind: 'key-points', variant: 'numbered-cards',
        points: points.map(body => ({ heading: '—', body })) };
    }
  }
  if (notes.length <= 2) return {
    ...base, kind: 'freeform', variant: 'two-column-story',
    sections: notes.length ? notes.map((note, index) => ({ heading: items[index]?.name ? note.heading : '—', body: items[index].body || '—' }))
      : [{ heading: base.title, body: '—' }],
  };
  return { ...base, kind: 'key-points', variant: notes.length === 4 ? 'structured-grid' : notes.length < 4 ? 'anchor-split' : 'numbered-cards', points: notes.slice(0, 6) };
}
