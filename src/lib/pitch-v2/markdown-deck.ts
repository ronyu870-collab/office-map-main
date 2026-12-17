import { editorialVisual, decisionTopic } from './editorial-visuals';
import { cleanPitchText, isPitchContactResidue } from './intake';
import { createDocumentPage } from './document-page';
import { balancedTableRows } from './commercial-table';
import { documentVisuals } from './document-visuals';
import { compactDocumentText, documentSectionTopics, markdownBlockText, pitchDatePrefix, pitchDocumentPair, pitchMetricHeading, pitchRosterHeading, pitchSectionTitle, pitchTimelineHeading, pitchTimelineKey, visiblePitchCopy } from './document-copy';
import { hasDocumentRule, pitchModelInstruction } from './copy-guard';
import { MAX_PITCH_AGENDA_ITEMS, MAX_PITCH_COMPARISON_COLUMNS, type PitchSlide, type PitchThemeId } from './types';
import type { PitchLanguage } from './locale';
import { hasStructuredMarkdown, heading, markdownListMarker, pageBreak, readMarkdown, splitPages } from './markdown-structure';

export { hasStructuredMarkdown } from './markdown-structure';

const han = /\p{Script=Han}/gu;
const tableRowsPerPage = 4;
const emojiHeading = /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{Variation_Selector}]|\s)+$/u;

type MarkdownMaterial = { text: string; name?: string };

function promptDocument(prompt: string) {
  const lines = prompt.replace(/\r\n?/g, '\n').split('\n');
  const directives: string[] = [];
  while (lines.length) {
    const line = lines[0].trim();
    if (!line) { lines.shift(); continue; }
    if (!/^(?:请|帮我|麻烦|输出|生成|翻译|转换|做成|转成|使用|采用|套用|控制|限制|please\b|(?:output|generate|translate|use|make|create|produce|limit)\b)/i.test(line)
      || !(languageInstruction.test(line) || pageCountInstruction.test(line) || documentTheme(line))) break;
    directives.push(line);
    lines.shift();
  }
  const text = directives.length ? lines.join('\n').trimStart() : prompt;
  return { text, instructions: directives.join('\n') };
}

const pageCountInstruction = /(?:\d{1,2}|[一二两三四五六七八九十])\s*(?:页|slides?\b|pages?\b)/i;
const languageInstruction = /双语|英文|英语|中文|汉语|\b(?:bilingual|in English|English version|in Chinese|Chinese version)\b/i;

// Recognize paragraphs from rich-text paste without rewriting or discarding any body lines.
function plainDocument(text: string, name?: string) {
  const { lines, metadataTitle } = readMarkdown(text);
  const first = lines.findIndex(line => line.trim());
  const label = (line: string) => {
    const value = line.trim();
    return value.length <= 56 && /\p{L}/u.test(value) && !/[。！？!?；;|：:]/.test(value)
      && !/[.,，]$/.test(value) && !markdownListMarker.test(value) && !/^\s*>/.test(value);
  };
  const last = lines.findLastIndex(line => line.trim());
  const sections = lines.flatMap((line, index) => {
    if (index <= first || index >= last || !label(line)) return [];
    const next = lines[index + 1];
    const opensList = /^\s*\|/.test(next) || markdownListMarker.test(next);
    return opensList || !next.trim() && !lines[index - 1]?.trim() ? [index] : [];
  });
  const blocks = parseDocumentBlocks(lines);
  const fullText = lines.join('\n').trim();
  const request = /^(?:请|帮我|做[一份个]|生成|制作|想做|prepare|make\b|create\b|generate\b)/i;
  const longBody = fullText.length >= 160 && (!request.test(fullText) || blocks.length > 1);
  const attachedBody = name && blocks.some(block => block.kind === 'table' || block.kind === 'bullet'
    || block.text.length >= 40 || /[。！？!?；;]|[:：]\s*\S/.test(block.text));
  if (!(sections.length && blocks.length >= 3) && !longBody && !attachedBody
    && !blocks.some(block => block.kind === 'table') && blocks.length < 3) return;
  const hasTitle = first >= 0 && label(lines[first]) && blocks.length > 1
    && (!lines[first + 1]?.trim() || sections.length > 0);
  const sourceTitle = metadataTitle || name?.replace(/\.[^.]+$/, '');
  const sectionLines = new Set(sections);
  return [
    ...(!hasTitle && sourceTitle ? [`# ${sourceTitle}`, ''] : []),
    ...lines.map((line, index) => hasTitle && index === first ? `# ${line.trim()}`
      : sectionLines.has(index) ? `## ${line.trim()}` : line),
  ].join('\n');
}

function recognizeDocument(text: string, name?: string) {
  if (hasStructuredMarkdown(text)) {
    const blocks = parseDocumentBlocks(readMarkdown(text).lines);
    return blocks.some(block => block.kind !== 'heading') ? { text, format: 'markdown' as const } : undefined;
  }
  const normalized = plainDocument(text, name);
  return normalized && { text: normalized, format: 'text' as const };
}

export function markdownSource(prompt: string, materials: readonly MarkdownMaterial[] = []) {
  const { text, instructions } = promptDocument(prompt);
  const recognized = recognizeDocument(text);
  const fromPrompt = Boolean(recognized);
  const seen = new Set<string>();
  const documents = [...(fromPrompt ? [{ text }] : []), ...materials].flatMap(({ text, name }: MarkdownMaterial) => {
    const key = text.trim();
    if (!key || seen.has(key)) return [];
    seen.add(key);
    const source = recognizeDocument(text, name);
    return [{ text: source ? source.text : text, name, format: source ? source.format : undefined }];
  });
  const structured = documents.findIndex(document => document.format === 'markdown');
  const primary = structured >= 0 ? structured : documents.findIndex(document => document.format === 'text');
  if (primary >= 0) return { documents, primary, fromPrompt, instructions: fromPrompt ? instructions : prompt };
}

export function documentIntakeSummary(source: ReturnType<typeof markdownSource>) {
  if (!source) return;
  const sections = source.documents.flatMap(({ text, name }) => {
    const labels = readMarkdown(text).lines.flatMap(line => {
      const head = heading.exec(line);
      const title = head && documentText(head[2]);
      return head && title ? [{ depth: head[1].length, title }] : [];
    });
    const sectionDepth = Math.min(...labels.filter(label => label.depth > 1).map(label => label.depth));
    const chapters = labels.filter(label => label.depth === sectionDepth).map(label => label.title);
    if (!chapters.length) chapters.push(...labels.filter(label => label.depth === 1).slice(1).map(label => label.title));
    const title = labels.find(label => label.depth === 1)?.title ?? name;
    return [{ title, chapters }];
  });
  return {
    sections,
    chapterCount: sections.reduce((total, { chapters }) => total + chapters.length, 0),
    format: source.documents.some(document => document.format === 'text') ? 'text' as const : 'markdown' as const,
  };
}

type MarkdownSource = NonNullable<ReturnType<typeof markdownSource>>;

export function documentLanguage(prompt: string, source?: MarkdownSource): PitchLanguage | undefined {
  const instructions = source?.instructions ?? prompt;
  if (/双语|\bbilingual\b/i.test(instructions)) return 'bilingual';
  if (/英文|英语|\b(?:in English|English version)\b/i.test(instructions)) return 'en';
  if (/中文|汉语|\b(?:in Chinese|Chinese version)\b/i.test(instructions)) return 'zh';
  const material = source ? source.documents.flatMap(({ text }) => readMarkdown(text).lines).join('\n') : prompt;
  if (/[a-z]{2}/i.test(material) && !/\p{Script=Han}/u.test(material)) return 'en';
}

export function documentTheme(instructions: string): PitchThemeId | undefined {
  const styles: readonly [RegExp, PitchThemeId][] = [
    [/高力(?:官方深蓝|浅雾|官方)|Colliers/i, 'colliers-official'],
    [/暖砂古铜|暖雅米白|暖石金|warm atelier/i, 'warm-atelier'],
    [/雅致墨翠|浅青石韵|国际咨询墨翠|pine editorial/i, 'pine-editorial'],
    [/投行黑曜陶土|obsidian bronze/i, 'obsidian-bronze'],
    [/瑞士石板|柔沙画册|swiss slate/i, 'swiss-slate'],
    [/城市暮色深蓝|executive navy/i, 'executive-navy'],
    [/科技浅银蓝|沉稳商务蓝灰|modern slate/i, 'modern-slate'],
    [/律所大理石|建筑暖石|architectural stone/i, 'architectural-stone'],
    [/洁净生命绿|高力墨蓝|colliers ink/i, 'colliers-ink'],
    [/现代人才暖杏|暖纸咨询风|warm editorial/i, 'warm-editorial'],
  ];
  const matches = styles.flatMap(([pattern, theme]) => {
    const index = instructions.search(pattern);
    return index < 0 ? [] : [{ index, theme }];
  });
  return matches.sort((a, b) => b.index - a.index)[0]?.theme;
}

export function documentText(raw: string, language?: PitchLanguage) {
  const text = cleanPitchText(raw).text;
  if (!visiblePitchCopy(text) || isPitchContactResidue(text) || pitchModelInstruction.test(text)) return '';
  const display = text.replace(/!?\[([^\]]*)\]\([^\n)]*\)/g, '$1')
    .replace(/<(?:https?:\/\/[^>]+|\/?[a-z][^>]*?)>/gi, '')
    .replace(/(\*\*|__|~~|`)(.*?)\1/g, '$2')
    .replace(/(?<!\w)([*_])([^*_\n]+)\1/g, '$2')
    .replace(/\\([|*#_])/g, '$1').replace(/[ \t]+/g, ' ').trim();
  return language === 'en' ? display.replace(han, '').replace(/[，。；：、！？]+/g, ' ').trim() : display;
}

export type MarkdownBlock =
  | { kind: 'text' | 'bullet' | 'quote' | 'heading'; text: string; order?: string }
  | { kind: 'table'; headers: string[]; rows: string[][] };

export type MarkdownPage = {
  id: string;
  title: string;
  blocks: MarkdownBlock[];
  sectionTitle?: string;
  divider?: true;
  grouped?: 'adjacent' | 'subsections';
  itemOffset?: number;
  completeNotes?: MarkdownBlock[];
  amountUnit?: string;
  prose?: true;
  visual?: PitchSlide;
};

export type MarkdownTranslationSource = { title: string; body: string; target?: 'en' | 'zh' };

function cells(line: string) {
  const value = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return value.split(/(?<!\\)\|/).map(cell => cell.trim());
}

export function parseDocumentBlocks(lines: string[], language?: PitchLanguage): MarkdownBlock[] {
  const result: MarkdownBlock[] = [];
  const clean = (line: string) => documentText(line, language);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const headers = cells(line);
    if (line.includes('|') && cells(lines[i + 1] ?? '').length === headers.length
      && cells(lines[i + 1] ?? '').every(cell => /^:?-{3,}:?$/.test(cell))) {
      const rows: string[][] = [];
      i++;
      while (lines[i + 1]?.includes('|') && !heading.test(lines[i + 1])) {
        const values = cells(lines[++i]);
        const row = headers.map((_, index) => clean(values[index] ?? ''));
        if (row.some(Boolean) && !isPitchContactResidue(row.join(' | '))) rows.push(row);
      }
      if (rows.length) result.push({ kind: 'table', headers: headers.map(clean), rows });
      continue;
    }
    const title = heading.exec(line);
    const quote = /^\s*>+\s*/.exec(line);
    const marker = markdownListMarker.exec(line);
    const kind = title ? 'heading' : quote ? 'quote' : marker ? 'bullet' : 'text';
    const text = clean(title?.[2] ?? line.slice((quote ?? marker)?.[0].length ?? 0));
    if (/^〔已遮蔽〕[。.!！；;]?$/u.test(text)) continue;
    if (text) result.push({ kind, text, order: marker?.[0].match(/\d+/)?.[0] });
  }
  return result;
}

function copyDensity(text: string) {
  const chinese = text.match(han)?.length ?? 0;
  return chinese + (text.length - chinese) * 110 / 240;
}

const proseDensity = (blocks: MarkdownBlock[]) => blocks.reduce((total, block) =>
  total + (block.kind === 'table' || block.kind === 'heading' ? 0 : copyDensity(block.text)), 0);

function subsections(blocks: MarkdownBlock[], visual = false) {
  const groups: { title?: string; blocks: MarkdownBlock[] }[] = [{ blocks: [] }];
  for (const block of blocks) {
    if (block.kind === 'heading' || visual && block.kind === 'bullet' && block.order && block.text.length <= 55
      && !pitchDocumentPair.test(block.text) && /流程|阶段|计划|架构|治理|象限|矩阵|漏斗|评分|飞轮|方法论|roadmap|architecture|quadrant|process|matrix/i.test(block.text)) groups.push({ title: block.text, blocks: [] });
    else groups.at(-1)!.blocks.push(block);
  }
  return groups.filter(group => group.title || group.blocks.length);
}

function needsDivider(blocks: MarkdownBlock[], groups: ReturnType<typeof subsections>) {
  const text = proseDensity(blocks);
  const named = groups.filter(group => group.title);
  const largeTable = blocks.some(block => block.kind === 'table' && (block.rows.length > tableRowsPerPage || block.headers.length > 5));
  return named.length > 4 || text > 450 || largeTable && text > 110
    || named.length >= 2 && text > 320 && named.filter(group => proseDensity(group.blocks) > 110).length >= 2
    || blocks.filter(block => block.kind === 'bullet' && copyDensity(block.text) > 38).length > 6;
}

function shortStandalone(title: string, blocks: MarkdownBlock[]) {
  if (!blocks.length || blocks.length > 2 || proseDensity(blocks) > 115
    || pitchTimelineHeading.test(title) || pitchRosterHeading.test(title) || pitchMetricHeading.test(title)
    || /金句|引用|对照|矩阵|备选|执行摘要|quote|comparison|matrix|options|executive summary/i.test(title)) return false;
  return blocks.every(block => (block.kind === 'text' || block.kind === 'bullet') && !pitchDatePrefix.test(block.text))
    && blocks.flatMap(block => markdownBlockText(block).split(/(?<=[。！？!?])\s*|(?<=\.)\s+(?=[A-Z])/u).filter(Boolean)).length <= 2
    && ['freeform', 'key-points'].includes(createDocumentPage({ id: 'section', title, blocks }).kind);
}

function prosePieces(text: string) {
  const pieces: string[] = [];
  let line = '';
  for (const token of text.match(/\p{Script=Han}|[^\p{Script=Han}\s]+|\s+/gu) ?? []) {
    if (line.trim() && compactDocumentText(line + token, 220) !== line + token) {
      pieces.push(line.trim());
      line = '';
    }
    line += token;
  }
  if (line.trim()) pieces.push(line.trim());
  return pieces;
}

function balanced(blocks: MarkdownBlock[], short: boolean) {
  const groups: MarkdownBlock[][] = [];
  let current: MarkdownBlock[] = [];
  const flush = () => { if (current.length) groups.push(current); current = []; };
  for (const block of blocks) {
    if (block.kind === 'table') {
      flush();
      groups.push([block]);
      continue;
    }
    const pieces: MarkdownBlock[] = block.text.split(/(?<=[。！？!?])\s*|(?<=\.)\s+(?=[A-Z])/u)
      .reduce<string[]>((parts, sentence) => {
        const last = parts.at(-1) ?? '';
        const joined = last + (/[.!?]$/.test(last) ? ' ' : '') + sentence;
        if (last && compactDocumentText(joined, 220) === joined) parts[parts.length - 1] = joined;
        else if (sentence.trim()) parts.push(sentence.trim());
        return parts;
      }, []).flatMap(prosePieces).map(text => ({ ...block, text }));
    for (const piece of pieces) {
      if (current.length >= (short ? 3 : 5) || current.length && proseDensity([...current, piece]) > 275) flush();
      current.push(piece);
    }
  }
  flush();
  return groups;
}

function balanceSubsections(groups: ReturnType<typeof subsections>) {
  const chunks: { title?: string; blocks: MarkdownBlock[]; grouped?: 'subsections' }[] = [];
  let shortGroups: typeof groups = [];
  const flush = () => {
    if (shortGroups.length === 1) chunks.push(shortGroups[0]);
    else if (shortGroups.length > 1) chunks.push({
      grouped: 'subsections',
      blocks: shortGroups.flatMap(group => [{ kind: 'heading', text: group.title! }, ...group.blocks]),
    });
    shortGroups = [];
  };
  for (const group of groups) {
    if (group.title && group.blocks.length && group.blocks.every(block => block.kind !== 'table' && block.kind !== 'quote')
      && proseDensity(group.blocks) <= 90) {
      if (shortGroups.length === 4 || proseDensity([...shortGroups.flatMap(item => item.blocks), ...group.blocks]) > 420) {
        const carry = shortGroups.length >= 3 ? shortGroups.pop() : undefined;
        flush();
        if (carry) shortGroups.push(carry);
      }
      shortGroups.push(group);
    } else {
      flush();
      chunks.push(...balanced(group.blocks, false).map(blocks => ({ title: group.title, blocks })));
    }
  }
  flush();
  return chunks;
}

function listCapacity(title: string, blocks: MarkdownBlock[]) {
  if (!blocks.length || blocks.some(block => block.kind === 'table' || block.kind === 'heading' || block.kind === 'quote')) return;
  const pairs = blocks.map(block => block.kind === 'table' ? null : pitchDocumentPair.exec(block.text));
  const dated = blocks.filter(block => block.kind !== 'table' && pitchDatePrefix.test(block.text)).length;
  if (dated >= 2 || pitchTimelineHeading.test(title) && (dated || pairs.some(Boolean) || blocks.some(block => block.kind === 'bullet'))) return 5;
  if (pairs.every(Boolean)) return 4;
}

function paginateItems(blocks: MarkdownBlock[], capacity: number) {
  const pages: MarkdownBlock[][] = [];
  const count = Math.ceil(blocks.length / capacity);
  const size = Math.ceil(blocks.length / count);
  for (let start = 0; start < blocks.length; start += size) pages.push(blocks.slice(start, start + size));
  return pages;
}

function parseSourceMarkdownDeck(raw: string, language: PitchLanguage, pageCount?: number, keepEmptySections = false, enrich = false) {
  const source = cleanPitchText(raw).text;
  const { lines, metadataTitle } = readMarkdown(source);
  const amountUnits = new Set(lines.flatMap(line => [...line.matchAll(
    /(?:金额|费用|租金|成本)(?:的)?(?:单位|计量单位)\s*(?:为|是|[:：=]|采用|：用)\s*(万元人民币|亿元人民币|人民币万元|人民币元|[$￥¥€£]|万元|亿元|元|美元|欧元|港元|RMB|CNY|USD|EUR|HKD)/gi,
  )].map(([, unit]) => unit)));
  const amountUnit = amountUnits.size === 1 ? amountUnits.values().next().value : undefined;
  const explicit = splitPages(lines);
  const manualPages = lines.some(line => pageBreak.test(line));
  const fallback = language === 'en' ? 'Presentation' : '演示文档';
  const sourceLanguage = language === 'en' ? undefined : language;
  const firstH1 = lines.findIndex(line => heading.exec(line)?.[1] === '#');
  const readableHeading = (value: string) => {
    const text = documentText(value, sourceLanguage);
    // The PDF font has no emoji glyphs. Prefer a meaningful document heading in both formats.
    return emojiHeading.test(text) ? '' : text;
  };
  const candidate = firstH1 >= 0 ? heading.exec(lines[firstH1])![2] : metadataTitle;
  const title = (candidate && readableHeading(candidate)) || lines
    .map(line => heading.exec(line)?.[2]).filter(text => text !== undefined).map(readableHeading).find(Boolean) || fallback;
  const pages: MarkdownPage[] = [];
  const timelines = new Set<string>();
  const append = (title: string, blocks: MarkdownBlock[], sectionTitle: string, divider?: true, itemOffset?: number, grouped?: MarkdownPage['grouped']) => {
    const page: MarkdownPage = { id: `markdown-${pages.length + 1}`, title, blocks, sectionTitle, divider, itemOffset, grouped, amountUnit };
    if (!divider && listCapacity(title, blocks) === 5) {
      const slide = createDocumentPage(page, sourceLanguage);
      if (slide.kind === 'timeline') {
        const key = pitchTimelineKey(title, slide.milestones);
        if (timelines.has(key)) return;
        timelines.add(key);
      }
    }
    pages.push(page);
    return page;
  };
  const appendVisual = (visual: PitchSlide, blocks: MarkdownBlock[], sectionTitle: string) => {
    const page = append(visual.title, blocks, sectionTitle);
    if (page) page.visual = visual;
  };
  const appendVisuals = (title: string, blocks: MarkdownBlock[], sectionTitle: string) => {
    if (!enrich || language === 'en' && /\p{Script=Han}/u.test([title, ...blocks.map(markdownBlockText)].join(' '))) return false;
    const editorial = editorialVisual(title, blocks);
    if (editorial) { appendVisual(editorial, blocks, sectionTitle); return true; }
    const tableIndex = blocks.findIndex(block => block.kind === 'table');
    if (tableIndex >= 0 && !blocks.some(block => block.kind === 'heading')) {
      const following = blocks.slice(tableIndex + 1);
      const quadrant = following.length >= 4 ? documentVisuals(title, following, language).find(page => page.kind === 'matrix-2x2') : undefined;
      if (quadrant) {
        push(title, blocks.slice(0, tableIndex + 1), sectionTitle);
        appendVisual(quadrant, following, sectionTitle);
        return true;
      }
    }
    const visuals = documentVisuals(title, blocks, language);
    for (const visual of visuals) appendVisual(visual, blocks, sectionTitle);
    return visuals.length > 0;
  };
  const push = (title: string, blocks: MarkdownBlock[], sectionTitle = title, divider?: true) => {
    if (divider) return append(title, blocks, sectionTitle, true);
    if (appendVisuals(title, blocks, sectionTitle)) return;
    const tables = blocks.filter(block => block.kind === 'table');
    if (enrich && tables.length > 1 && !blocks.some(block => block.kind === 'heading')) {
      let start = 0;
      for (const table of tables) {
        const index = blocks.indexOf(table, start);
        const caption = index > start ? blocks[index - 1] : undefined;
        const localTitle = caption?.kind === 'text' && caption.text.length <= 55
          ? pitchSectionTitle(caption.text) || title : title;
        const end = table === tables.at(-1) ? blocks.length : index + 1;
        push(localTitle, blocks.slice(start, end), sectionTitle);
        start = end;
      }
      return;
    }
    if (!tables.length) {
      if (pitchRosterHeading.test(title)) {
        const role = (block: MarkdownBlock) => block.kind === 'bullet' && pitchDocumentPair.test(block.text);
        const roles = blocks.filter(role);
        const instructions = blocks.filter(block => !role(block));
        if (roles.length && instructions.length && instructions.every(block => block.kind === 'text' || block.kind === 'quote')) {
          push(title, roles, sectionTitle);
          const followUp = append(title + (language === 'en' ? ' · Follow-up' : ' · 执行说明'), instructions, sectionTitle);
          if (followUp) followUp.prose = true;
          return;
        }
      }
      const capacity = listCapacity(title, blocks);
      const chunks = capacity && blocks.length > capacity ? paginateItems(blocks, capacity)
        : !capacity && blocks.length > 6 && !blocks.some(block => block.kind === 'heading') ? balanced(blocks, false) : [blocks];
      let itemOffset = 0;
      chunks.forEach((chunk, index) => {
        const suffix = language === 'en' ? ` (${index + 1}/${chunks.length})` : `（${index + 1}/${chunks.length}）`;
        if (chunk.length || keepEmptySections) append(chunks.length === 1 ? title : title + suffix, chunk, sectionTitle, undefined, itemOffset);
        itemOffset += chunk.length;
      });
      return;
    }
    const prose = blocks.filter(block => block.kind !== 'table');
    const hasHeadings = prose.some(block => block.kind === 'heading');
    // Keep authored subsections visible beside the matrix without forcing a chapter break.
    const separateProse = !manualPages && prose.length && (hasHeadings || proseDensity(prose) > 110);
    if (separateProse) {
      if (hasHeadings) {
        for (const chunk of balanceSubsections(subsections(prose))) {
          if (chunk.grouped) append(title, chunk.blocks, sectionTitle, undefined, undefined, chunk.grouped);
          else push(chunk.title ?? title, chunk.blocks, sectionTitle);
        }
      } else {
        for (const chunk of balanced(prose, false)) {
          const label = pageCount && pageCount >= 12 ? detailTitle(chunk[0], title) : title;
          push(label, chunk, sectionTitle);
        }
      }
    }
    const chunks: MarkdownBlock[] = [];
    const dataColumns = MAX_PITCH_COMPARISON_COLUMNS - 1;
    for (const table of tables) {
      const rowChunks = enrich ? balancedTableRows(table.rows) : Array.from({ length: Math.ceil(table.rows.length / tableRowsPerPage) },
        (_, index) => table.rows.slice(index * tableRowsPerPage, (index + 1) * tableRowsPerPage));
      for (const rows of rowChunks) {
        for (let col = 1; col < Math.max(2, table.headers.length); col += dataColumns) {
          const pick = (cells: string[]) => [cells[0], ...cells.slice(col, col + dataColumns)];
          chunks.push({ kind: 'table', headers: pick(table.headers), rows: rows.map(pick) });
        }
      }
    }
    chunks.forEach((chunk, index) => {
      const suffix = language === 'en' ? ` (${index + 1}/${chunks.length})` : `（${index + 1}/${chunks.length}）`;
      append(chunks.length > 1 ? title + suffix : title,
        index === 0 && !separateProse ? [...prose, chunk] : [chunk], sectionTitle);
    });
  };
  let intro: MarkdownBlock[] = [];
  const displayTitle = (value: string) => readableHeading(value) || fallback;
  if (manualPages) {
    explicit.forEach((section, index) => {
      const first = section.findIndex(line => line.trim());
      const head = heading.exec(section[first]);
      const blocks = parseDocumentBlocks(section.slice(head ? first + 1 : first), sourceLanguage);
      if (index === 0 && head?.[1] === '#' && blocks.length <= 1 && blocks.every(block => block.kind === 'text')) {
        intro = blocks;
      } else {
        const label = head?.[2] ?? (blocks[0]?.kind === 'text' ? compactDocumentText(blocks[0].text, 90) : title);
        push(displayTitle(label), blocks);
      }
    });
    return { title, intro, pages, explicit: true };
  }

  const sectionDepth = Math.min(...lines.flatMap(line => {
    const head = heading.exec(line);
    return head && head[1] !== '#' ? [head[1].length] : [];
  }));
  const sections: { title: string; lines: string[]; depth: number; introductory: boolean }[] = [{ title, lines: [], depth: 1, introductory: true }];
  lines.forEach((line, index) => {
    if (index === firstH1) return;
    const head = heading.exec(line);
    if (head && (head[1].length === sectionDepth || head[1] === '#')) {
      sections.push({ title: displayTitle(head[2]), lines: [], depth: head[1].length, introductory: false });
    } else sections.at(-1)!.lines.push(line);
  });
  const shortPages = Boolean(pageCount && pageCount > sections.length + 2);
  const content = sections.flatMap(section => {
    const blocks = parseDocumentBlocks(section.lines, sourceLanguage);
    if (section.introductory && (firstH1 >= 0 || metadataTitle) && blocks[0]?.kind === 'text') intro = [blocks.shift()!];
    return !blocks.length && (section.introductory || !keepEmptySections) ? [] : [{ ...section, blocks }];
  });
  const canGroup = (item?: (typeof content)[number]) => Boolean(item && !keepEmptySections && item.depth === 2 && !(pageCount && pageCount >= 12)
    && !(language === 'en' && /\p{Script=Han}/u.test([item.title, ...item.blocks.map(markdownBlockText)].join(' ')))
    && !(enrich && decisionTopic.test(item.title)) && shortStandalone(item.title, item.blocks));
  for (let index = 0; index < content.length; index++) {
    const section = content[index];
    const { blocks } = section;
    const adjacent: typeof content = [];
    for (const item of content.slice(index, index + 3)) {
      if (!canGroup(item)
        || proseDensity([...adjacent.flatMap(({ blocks }) => blocks), ...item.blocks]) > 240) break;
      adjacent.push(item);
    }
    if (adjacent.length === 3 && canGroup(content[index + 3]) && !canGroup(content[index + 4])) adjacent.pop();
    if (adjacent.length >= 2) {
      const labels = adjacent.map(({ title }) => pitchSectionTitle(title));
      const title = labels.join(' · ');
      append(title, adjacent.flatMap((item, i) => [{ kind: 'heading', text: labels[i] }, ...item.blocks]), title, undefined, undefined, 'adjacent');
      index += adjacent.length - 1;
      continue;
    }
    if (enrich && section.introductory && language !== 'en' && sections.length > 1
      && blocks.some(block => block.kind !== 'table' && /^项目背景[：:]/u.test(block.text))) {
      push('项目背景与决策约束', blocks, section.title);
      continue;
    }
    if (enrich && !(language === 'en' && /\p{Script=Han}/u.test(section.title + blocks.map(markdownBlockText).join(' ')))) {
      const editorial = editorialVisual(section.title, blocks);
      if (editorial) { appendVisual(editorial, blocks, section.title); continue; }
    }
    const sub = subsections(blocks, enrich);
    const groups = enrich && sub.length > 1 && !(language === 'en' && /\p{Script=Han}/u.test(section.title + blocks.map(markdownBlockText).join(' '))) ? sub.map(group => ({
      ...group, visuals: group.title ? documentVisuals(group.title, group.blocks, language) : [],
    })) : [];
    if (groups.some(group => group.visuals.length)) {
      for (const group of groups) {
        if (!group.blocks.length) continue;
        if (group.visuals.length) {
          for (const visual of group.visuals) appendVisual(visual, group.blocks, section.title);
        } else push(group.title ?? section.title, group.blocks, section.title);
      }
      continue;
    }
    if (appendVisuals(section.title, blocks, section.title)) continue;
    const split = needsDivider(blocks, sub);
    if (listCapacity(section.title, blocks)) {
      if (split) push(section.title, blocks, section.title, true);
      push(section.title, blocks);
      continue;
    }
    const grouped = sub.filter(item => item.title && item.blocks.length);
    const fitsGrid = grouped.length >= 2 && grouped.length <= 4 && proseDensity(blocks) <= 420
      && grouped.every(item => proseDensity(item.blocks) <= 110) && !blocks.some(block => block.kind === 'table' || block.kind === 'quote');
    if (split) push(section.title, blocks, section.title, true);
    if (split) {
      const containsTable = blocks.some(block => block.kind === 'table');
      for (const chunk of balanceSubsections(sub)) {
        const title = chunk.title ?? (containsTable && chunk.blocks.length ? detailTitle(chunk.blocks[0], section.title) : section.title);
        if (chunk.grouped) append(title, chunk.blocks, section.title, undefined, undefined, chunk.grouped);
        else push(title, chunk.blocks, section.title);
      }
    } else if (fitsGrid) {
      append(section.title, blocks, section.title, undefined, undefined, 'subsections');
    } else if (shortPages && sub.length === 1 && blocks.length > 6 && blocks.every(block => block.kind !== 'table')) {
      for (const group of sub) {
        const chunks = balanced(group.blocks, shortPages);
        for (const chunk of chunks.length ? chunks : [[]]) push(group.title ?? section.title, chunk, section.title);
      }
    } else push(section.title, blocks);
  }
  return { title, intro, pages, explicit: false };
}

function detailTitle(block: MarkdownBlock, fallback: string) {
  if (block.kind === 'table') return fallback;
  const label = /^([^　]{2,14})　/.exec(block.text)?.[1];
  const pair = pitchDocumentPair.exec(block.text);
  const readable = pair && /^[0-9]/.test(pair[1]) ? pair[3] : pair?.[1] ?? block.text;
  const sentence = readable.split(/[。！？；;!?]/, 1)[0].trim();
  const clause = sentence.split(/[，,]/, 1)[0].trim();
  return label || (sentence.length <= 53 ? sentence : clause.length >= 10 && clause.length <= 48 ? clause : fallback) || fallback;
}

function distributeDocumentPages(parsed: ReturnType<typeof parseSourceMarkdownDeck>, count: number, agendas: number) {
  const pages = [...parsed.pages];
  const capacity = count - agendas - 2;
  const length = (blocks: MarkdownBlock[]) => copyDensity(blocks.map(markdownBlockText).join(' '));
  while (pages.length < capacity) {
    const candidates = pages.flatMap((page, index) => {
      if (page.divider || page.visual || page.completeNotes || page.blocks.some(block => block.kind === 'table' || block.kind === 'heading')) return [];
      const content = page.blocks.length > 1 ? page.blocks : page.blocks.flatMap(block => {
        if (block.kind !== 'text' || hasDocumentRule(block.text)) return [block];
        return (block.text.match(/[^。！？]+[。！？]*|[。！？]+/g) ?? [block.text])
          .map(text => ({ ...block, text: text.trim() })).filter(item => item.text);
      });
      const boundaries = content.slice(1).flatMap((_, i) => {
        const before = content.slice(0, i + 1), after = content.slice(i + 1);
        const a = length(before), b = length(after);
        return a >= 23 && b >= 23 ? [{ before, after, score: Math.min(a, b) + Math.max(a, b) / 4 }] : [];
      });
      const best = boundaries.sort((a, b) => b.score - a.score)[0];
      return best ? [{ page, index, ...best }] : [];
    });
    const best = candidates.sort((a, b) => b.score - a.score)[0];
    if (!best) break;
    const { page, index, before, after } = best;
    const continuation = `${page.id}-detail`;
    let id = continuation;
    for (let n = 2; pages.some(item => item.id === id); n++) id = `${continuation}-${n}`;
    const sectionTitle = page.sectionTitle ?? page.title;
    const title = before.every(block => block.kind === 'bullet' && pitchDocumentPair.test(block.text))
      && pitchRosterHeading.test(sectionTitle) && before.length > 1
      ? before.map(block => detailTitle(block, page.title)).join(' · ')
      : detailTitle(before[0], page.title);
    const afterTitle = after.every(block => block.kind === 'bullet' && pitchDocumentPair.test(block.text))
      && pitchRosterHeading.test(sectionTitle) && after.length > 1
      ? after.map(block => detailTitle(block, sectionTitle)).join(' · ')
      : detailTitle(after[0], sectionTitle);
    pages.splice(index, 1,
      { ...page, title, blocks: before, sectionTitle },
      { ...page, id, title: afterTitle === title ? sectionTitle : afterTitle, blocks: after, sectionTitle });
  }
  return { ...parsed, pages };
}

function honorMarkdownPageBudget(parsed: ReturnType<typeof parseSourceMarkdownDeck>, pageCount?: number) {
  if (!pageCount || parsed.explicit) return parsed;
  const topics = documentSectionTopics(parsed.title, parsed.pages.map(page => page.sectionTitle ?? page.title));
  const longFormat = pageCount >= 12;
  const hasAgenda = topics.length >= 2 && (longFormat || parsed.pages.filter(page => !page.divider).length >= 4);
  const agendas = hasAgenda ? Math.ceil(topics.length / MAX_PITCH_AGENDA_ITEMS) : 0;
  const budget = Math.max(1, pageCount - 2 - agendas);
  if (parsed.pages.length <= budget) {
    // A detailed outline has room to separate available evidence, without adding filler.
    const expanded = longFormat ? distributeDocumentPages(parsed, pageCount, agendas) : parsed;
    return longFormat && hasAgenda && expanded.pages.filter(page => !page.divider).length < 4
      ? distributeDocumentPages(expanded, pageCount, 0) : expanded;
  }
  const groups: { section: string; source: string; pages: MarkdownPage[]; compact: boolean; count: number }[] = [];
  for (const page of parsed.pages) {
    const section = page.sectionTitle ?? page.title;
    const source = /^markdown-source-\d+/.exec(page.id)?.[0] ?? 'primary';
    const group = groups.at(-1);
    const compact = page.visual || page.id.endsWith('-opening') ? false : (Boolean(page.divider)
      || page.blocks.length > 0 && page.blocks.every(block => block.kind === 'text' || block.kind === 'bullet')
      && !pitchTimelineHeading.test(section) && !pitchRosterHeading.test(section) && !pitchMetricHeading.test(section)
      && !hasDocumentRule(page.blocks.map(markdownBlockText).join(' ')));
    if (group?.compact && compact && group.section === section && group.source === source) {
      group.pages.push(page);
      group.count++;
    } else groups.push({ section, source, pages: [page], compact, count: 1 });
  }
  let pagesLeft = parsed.pages.length;
  while (pagesLeft > budget) {
    const group = groups.filter(group => group.compact && group.count > 1 && group.pages.some(page => !page.divider))
      .reduce<(typeof groups)[number] | undefined>((largest, current) => !largest || current.count > largest.count ? current : largest, undefined);
    if (!group) break;
    group.count--;
    pagesLeft--;
  }
  return { ...parsed, pages: groups.flatMap(group => {
    if (group.count === group.pages.length) return group.pages;
    const source = group.pages.filter(page => !page.divider);
    const blocks = source.flatMap(page => page.blocks);
    return Array.from({ length: group.count }, (_, index) => {
      const details = blocks.slice(Math.floor(index * blocks.length / group.count), Math.floor((index + 1) * blocks.length / group.count));
      const suffix = group.count > 1 ? `（${index + 1}/${group.count}）` : '';
      return { ...group.pages[index], title: group.section + suffix, sectionTitle: group.section, divider: undefined,
        blocks: details.slice(0, 3), completeNotes: details };
    });
  }) };
}

export function parseMarkdownDeck(raw: string, language: PitchLanguage, pageCount?: number, keepEmptySections = false, enrich = false) {
  const parsed = parseSourceMarkdownDeck(raw, language, pageCount, keepEmptySections, enrich);
  return prepareMarkdownTranslation(honorMarkdownPageBudget(parsed, pageCount), language);
}

export function parseMarkdownDocuments(source: MarkdownSource, language: PitchLanguage, pageCount?: number, enrich = false) {
  const { documents, primary } = source;
  if (documents.length === 1) {
    const text = documents[0].text;
    return { text, parsed: parseMarkdownDeck(text, language, pageCount, false, enrich) };
  }

  // Parse each attachment on its own. An open fence, front matter or manual
  // page break in one document must not affect the next document.
  const parts = documents.map(({ text, name }) => {
    const { lines, metadataTitle } = readMarkdown(text);
    const hasTitle = lines.some(line => heading.exec(line)?.[1] === '#');
    const suppliedTitle = !hasTitle && (metadataTitle || name?.replace(/\.[^.]+$/, ''));
    const standalone = suppliedTitle && !hasStructuredMarkdown(text)
      ? [`# ${suppliedTitle}`, ...lines].join('\n') : text;
    const parsed = parseSourceMarkdownDeck(standalone, language, undefined, false, enrich);
    const modelText = (hasTitle ? lines : [`# ${parsed.title}`, ...lines]).join('\n');
    return { parsed, modelText };
  });
  const lead = parts[primary].parsed;
  const pages = parts.flatMap(({ parsed }, index): MarkdownPage[] => {
    if (index === primary) return parsed.pages;
    const prefix = `markdown-source-${index + 1}`;
    return [
      { id: `${prefix}-opening`, title: parsed.title, sectionTitle: parsed.title, blocks: parsed.intro,
        divider: parsed.intro.length ? undefined : true },
      ...parsed.pages.map(page => ({ ...page, id: `${prefix}-${page.id}` })),
    ];
  });
  return {
    text: parts.map(({ modelText }) => modelText).join('\n\n'),
    parsed: prepareMarkdownTranslation(honorMarkdownPageBudget({ ...lead, pages, explicit: parts.some(part => part.parsed.explicit) }, pageCount), language),
  };
}

function prepareMarkdownTranslation(parsed: ReturnType<typeof parseSourceMarkdownDeck>, language: PitchLanguage) {
  const translationSources = new Map<string, MarkdownTranslationSource>();
  const containsHan = (text: string) => /\p{Script=Han}/u.test(text);
  if (language === 'bilingual') {
    const add = (id: string, title: string, body: string) => {
      if (!/\p{L}/u.test(title + body)) return;
      const target = containsHan(body || title) ? 'en' : 'zh';
      translationSources.set(id, { title, body: body || title, target });
    };
    add('document-cover', parsed.title, parsed.intro.map(markdownBlockText).join('\n'));
    for (const page of parsed.pages) add(page.id, page.title, (page.completeNotes ?? page.blocks).map(markdownBlockText).join('\n'));
    return { ...parsed, translationSources };
  }
  if (language !== 'en') return { ...parsed, translationSources };

  const sectionLabels = new Map<string, string>();
  let sectionNumber = 0;
  const pages = parsed.pages.map(page => {
    const body = (page.completeNotes ?? page.blocks).map(markdownBlockText).join('\n');
    const section = page.sectionTitle ?? page.title;
    if (containsHan(section) && !sectionLabels.has(section)) sectionLabels.set(section, `Section ${sectionNumber + 1}`);
    const sectionTitle = sectionLabels.get(section) ?? section;
    if (!containsHan(page.title) && !containsHan(body)) {
      if (!page.divider) sectionNumber++;
      return { ...page, sectionTitle };
    }
    const title = page.divider ? sectionTitle : `Section ${++sectionNumber}`;
    if (!page.divider) translationSources.set(page.id, { title: page.title, body });
    return { ...page, visual: undefined, title, sectionTitle, completeNotes: undefined, blocks: [{ kind: 'text' as const, text: 'To translate from Chinese source' }] };
  });
  const introduction = parsed.intro.map(markdownBlockText).join('\n');
  if (containsHan(parsed.title) || containsHan(introduction)) {
    translationSources.set('document-cover', { title: parsed.title, body: introduction || parsed.title });
  }
  return {
    ...parsed, pages, translationSources,
    title: containsHan(parsed.title) ? 'Presentation' : parsed.title,
    intro: parsed.intro.filter(block => !containsHan(markdownBlockText(block))),
  };
}
