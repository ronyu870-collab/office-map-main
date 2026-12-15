import { markdownBlockText, pitchDocumentPair, pitchSectionTitle } from './document-copy';
import type { MarkdownBlock } from './markdown-deck';
import { pitchPhotos } from './media-catalog';
import type { PitchSlide } from './types';

export const decisionTopic = /一句话(?:结论|决策)|决策建议|(?:核心|首期|本次|本轮)决策|最终建议|投资主张|decision headline|bottom line|recommendation/i;
const galleryTopic = /触点|空间改造|空间体验|产品线|产品矩阵|业务场景|展陈空间|touchpoints?|product (?:lines?|portfolio)|space gallery/i;
const comparisonTopic = /对标|深度比选|供应商比选|产品对比|方案对比|benchmark|vendor comparison/i;
const metric = /[+−-]?\d[\d,]*(?:\.\d+)?\s*(?:亿元|万元|万平方米|平方米|个月|小时|公里|百分点|[%％㎡]|元|天|万|亿|人|组|km\b)/iu;

// Only promote explicit quantities and operating cadences, never ordinals or inferred ratios.
const duration = /(?:[零一二两三四五六七八九十百千]+|\d+)\s*(?:个(?:园区|团队|项目|月)|周|天|小时|家|组|人|次)(?:后|内)?/u;
const cadence = /(?:每|按)(?:季度|月度|周度|年度|天|日|周|月|季|年)/u;
function columnEvidence(sentences: string[]) {
  const seen = new Set<string>();
  const evidence = sentences.flatMap((sentence, index) => {
    const matches = [metric, cadence, duration].map(pattern => sentence.match(pattern));
    const rank = matches.findIndex(match => match && !seen.has(match[0]));
    if (rank < 0) return [];
    const heading = matches[rank]![0];
    seen.add(heading);
    return [{ sentence, heading, rank, index }];
  });
  return evidence.sort((a, b) => a.rank - b.rank).slice(0, 3).sort((a, b) => a.index - b.index);
}

export function isBuildingProfile(name: string, context: string) {
  if (/楼宇档案|楼盘档案|单楼介绍|楼宇介绍|单楼档案|building (?:profile|dossier)/i.test(context)) return true;
  if (/策略|方法论|支柱|如何|行业|strategy|methodology/i.test(name)) return false;
  return /(?:大厦|商务楼|广场|产业园|写字楼|商务中心|金融中心|Tower|Plaza|Building)\s*(?:项目亮点|亮点|介绍|档案|概况|概览|profile|highlights)?$/i.test(name.trim());
}

export function comparisonBuilding(name: string) {
  return isBuildingProfile(name.replace(/[(（][^()（）]*[)）]/g, '').trim(), '');
}

export function recommendedColumn(sections: readonly { heading: string; body: string }[]) {
  return sections.findIndex(section => /首选|首推|优先推荐|推荐方案|preferred|recommended/i.test((section.heading + '\n' + section.body).replace(/非首选|不推荐|not recommended|not preferred/gi, '')));
}

export const monetaryLine = /(?:万元|亿元|人民币|元[／/]|\b(?:CNY|RMB|USD)\b|[¥￥$])/i;

/** Older Markdown drafts duplicated their strategy headings into empty property specifications. */
export function restoreStrategyLayout(page: PitchSlide): PitchSlide {
  if (page.kind !== 'project-highlights' || page.locked || page.projectName !== page.title
    || isBuildingProfile(page.projectName, page.title) || page.specs.some(spec => !/^[-—–]$/.test(spec.value))
    || !page.specs.every(spec => page.highlights.some(point => point.heading === spec.label))) return page;
  const { id, title, subtitle, speakerNotes, sourceNote, sourceRecordId, sourcePageIds, highlights } = page;
  return { id, title, subtitle, sourceNote, speakerNotes, sourcePageIds, sourceRecordId, kind: 'key-points', variant: 'structured-grid',
    points: highlights.map(point => ({ heading: point.heading, body: [point.metric, point.body].filter(Boolean).join(' · ') })) };
}

export function editorialVisual(title: string, blocks: MarkdownBlock[]): PitchSlide | undefined {
  const source = blocks.map(markdownBlockText).join('\n\n');
  const base = { id: 'editorial', title: pitchSectionTitle(title), speakerNotes: source };
  const table = blocks.length === 1 && blocks[0].kind === 'table' ? blocks[0] : undefined;
  if (table && comparisonTopic.test(title) && table.rows.length >= 2 && table.rows.length <= 3 && table.headers.length >= 2 && table.headers.length <= 5) {
    return { ...base, kind: 'freeform', variant: 'photo-comparison', sections: table.rows.map(([heading, ...cells]) => ({
      heading, body: cells.map((value, i) => table.headers[i + 1] + ' · ' + value).join('\n'),
    })) };
  }
  if (galleryTopic.test(title)) {
    const sections: { heading: string; body: string }[] = [];
    let current: (typeof sections)[number] | undefined;
    for (const block of blocks) {
      if (block.kind === 'table') return;
      if (block.kind === 'heading') { current = { heading: block.text, body: '' }; sections.push(current); }
      else if (current) current.body = [current.body, block.text].filter(Boolean).join(' ');
      else {
        const pair = pitchDocumentPair.exec(block.text);
        if (!pair) return;
        sections.push({ heading: pair[1], body: pair[3] });
      }
    }
    if (sections.length >= 3 && sections.length <= 4 && sections.every(item => item.body))
      return { ...base, kind: 'freeform', variant: 'photo-essay', sections };
  }
  if (!blocks.length || !blocks.every(b => b.kind === 'text' || b.kind === 'quote')) return;
  const sentences = source.split(/(?<=[。！？!?])\s*|(?<=\.)\s+(?=[A-Z])|\n+/u).filter(Boolean);
  if (sentences.length <= 2 && source.length <= 120 && (decisionTopic.test(title) || /建议|优先|应当|放弃|recommend|prioriti[sz]e/i.test(source))) {
    const delta = source.match(/(?:节省|节约|降低|减少|释放|新增|提升|增长|差额|savings? of|saved)\s*(?:约|近|达|为)?\s*/i);
    const change = delta && source.slice(delta.index! + delta[0].length).match(metric);
    const figure = change?.index === 0 ? change[0] : source.match(metric)?.[0];
    return { ...base, title: (!figure || decisionTopic.test(base.title)) && source.length <= 78 ? source : base.title,
      kind: 'freeform', variant: 'decision-hero',
      sections: [{ heading: figure ?? '—', body: source }] };
  }
  if (source.length < 160 || blocks.length > 2) return;
  const observed = sentences.filter(s => !/^(?:建议|我们建议|recommend)/i.test(s));
  let units = observed.length >= 3 ? observed : source.split(/(?<=[。！？；;!?])\s*|(?<=\.)\s+|[，、]\s*|,\s+/u).filter(Boolean);
  if (units.length < 3) {
    const words = Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(source), part => part.segment);
    if (words.length < 3) return;
    units = Array.from({ length: 3 }, (_, i) => words.slice(Math.floor(words.length * i / 3), Math.floor(words.length * (i + 1) / 3)).join('').trim());
  }
  const evidence = columnEvidence(observed);
  const points = Array.from({ length: 3 }, (_, i) => {
    const group = units.slice(Math.floor(i * units.length / 3), Math.floor((i + 1) * units.length / 3));
    const fact = evidence.length === 3 ? evidence[i] : undefined;
    const sentence = fact?.sentence ?? group.find(s => metric.test(s)) ?? group[0];
    const clauses = sentence.replace(/^.{2,18}(?:显示|反馈|指出|提出)[，：]/u, '').split(/[，；;]/u);
    const salient = clauses.findIndex(s => metric.test(s) || /被|难以|冲突|缺乏|占用|需要|缺少|不足|重复|集中|分散|延误|瓶颈|导致|成本|交接|测试|缺失/.test(s));
    const firstMeasure = clauses.findIndex(s => fact ? s.includes(fact.heading) : metric.test(s));
    const start = firstMeasure >= 0 ? firstMeasure : Math.max(salient, 0);
    const body = clauses.slice(start, start + 2).join('，').replace(/[。；;]$/u, '');
    const heading = fact && body.includes(fact.heading) ? fact.heading : body.match(metric)?.[0];
    return { heading: heading ?? String(i + 1).padStart(2, '0'), body };
  });
  const conclusion = sentences.findLast(s => s.length <= (/\p{Script=Han}/u.test(s) ? 26 : 72)
    && /建议|应当|优先|必须|应在|recommend|should/i.test(s));
  return { ...base, title: conclusion?.replace(/[。.]$/u, '') ?? base.title, kind: 'key-points', variant: 'open-columns', points };
}

export function editorialPhotos(count: number, nonOffice = false) {
  if (nonOffice) return [pitchPhotos.colliersRings, pitchPhotos.colliers3dBlue, pitchPhotos.colliersWaves, pitchPhotos.colliersRings].slice(0, count);
  return [pitchPhotos.lobby, pitchPhotos.boardroom, pitchPhotos.terrace, pitchPhotos.lounge].slice(0, count);
}

/** Add a photo slot without changing the authored sections or their order. */
export function scheduleVisualAnchors(slides: PitchSlide[], protectedIds: ReadonlySet<string> = new Set()): PitchSlide[] {
  let textRun = 0;
  return slides.map(page => {
    if (page.kind !== 'key-points' && page.kind !== 'freeform') { textRun = 0; return page; }
    if (page.variant === 'open-columns') { textRun++; return page; }
    if (page.variant.startsWith('dark-quote') || page.kind === 'freeform' && (page.images?.length || ['decision-hero', 'photo-essay', 'photo-comparison'].includes(page.variant))
      || page.kind === 'key-points' && page.image) { textRun = 0; return page; }
    textRun++;
    if (page.locked || protectedIds.has(page.id) || textRun < 2) return page;
    if (page.kind === 'key-points' && page.points.length <= 4 && page.points.every(note => note.body.length + note.heading.length <= 84)) {
      textRun = 0;
      return { ...page, variant: 'photo-points', image: pitchPhotos.boardroom };
    }
    if (page.kind === 'freeform' && page.sections.length <= 3 && page.sections.every(note => note.heading.length + note.body.length <= 90)) {
      textRun = 0;
      return { ...page, variant: 'photo-notes', images: [pitchPhotos.boardroom] };
    }
    return page;
  });
}
