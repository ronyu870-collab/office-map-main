import { cleanPitchText, isPitchContactResidue, type PitchIntake } from './intake';
import { pitchDatePrefix, pitchDocumentPair, pitchTimelineHeading, visiblePitchCopy } from './document-copy';
import { pitchModelInstruction } from './copy-guard';
import { MAX_PITCH_COMPARISON_COLUMNS, type PitchThemeId } from './types';
import type { PitchLanguage } from './locale';

const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/;
const pageBreak = /^ {0,3}(?:---|\*\*\*)[ \t]*$/;
const listMarker = /^\s*(?:[-+*]|\d{1,9}[.)])\s+/;
const han = /\p{Script=Han}/gu;
const frontmatterField = /^([\w-][\w -]*):(?:[ \t]+(.*)|[ \t]*)$/;
const tableRowsPerPage = 4;
const emojiHeading = /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{Variation_Selector}]|\s)+$/u;

function readMarkdown(text: string) {
  let lines = text.replace(/\r\n?/g, '\n').split('\n');
  let metadataTitle: string | undefined;
  if (lines[0]?.trimEnd() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---');
    const metadata = lines.slice(1, end);
    const fields = metadata.map(line => frontmatterField.exec(line)).filter(field => field !== null);
    if (end > 1 && fields.length && metadata.every(line => frontmatterField.test(line)
      || /^(?:[ \t]|#(?:[ \t]|$)|-\s|$)/.test(line))) {
      const title = fields.find(field => field[1] === 'title')?.[2]?.trim();
      metadataTitle = title?.match(/^(["'])(.*)\1(?:\s+#.*)?$/)?.[2] ?? title?.replace(/\s+#.*$/, '');
      lines = lines.slice(end + 1);
    }
  }
  let fence = '';
  let comment = false;
  const visible = lines.map(line => {
    if (comment) {
      const end = line.indexOf('-->');
      if (end < 0) return '';
      line = line.slice(end + 3);
      comment = false;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = '';
      return '';
    }
    if (marker && (marker[1][0] === '~' || !marker[2].includes('`'))) {
      fence = marker[1];
      return '';
    }
    const withoutInlineComments = line.replace(/<!--.*?-->/g, '');
    const start = withoutInlineComments.indexOf('<!--');
    comment = start >= 0;
    return comment ? withoutInlineComments.slice(0, start) : withoutInlineComments;
  });
  return { lines: visible, metadataTitle };
}

function splitPages(lines: string[]) {
  const pages: string[][] = [[]];
  for (const line of lines) {
    if (pageBreak.test(line)) pages.push([]);
    else pages.at(-1)!.push(line);
  }
  return pages.filter(page => page.some(line => line.trim()));
}

export function hasStructuredMarkdown(text: string) {
  // Ordinary one-line briefs are by far the common case.
  if (!/[#*\n\r-]/.test(text)) return false;
  const { lines } = readMarkdown(text);
  return lines.some(line => heading.test(line)) || splitPages(lines).length >= 2;
}

export function markdownOpening(text: string) {
  if (!/[#*\n\r-]/.test(text)) return;
  const { lines, metadataTitle } = readMarkdown(text);
  const first = lines.findIndex(line => heading.test(line));
  if (first < 0 && splitPages(lines).length < 2) return;
  const head = first < 0 ? undefined : heading.exec(lines[first]);
  const paragraph = (lines: string[]) => {
    const start = lines.findIndex(line => line.trim());
    if (start < 0) return '';
    const prose: string[] = [];
    for (const line of lines.slice(start)) {
      if (!line.trim() || heading.test(line) || pageBreak.test(line)) break;
      prose.push(line.trim());
    }
    return prose.join(' ');
  };
  return {
    core: [first < 0 ? '' : paragraph(lines.slice(0, first)), head?.[1] === '#' ? head[2] : metadataTitle ?? head?.[2]]
      .filter(Boolean).join('\n'),
    opening: paragraph(lines.slice(first + 1)),
  };
}

export function markdownSource(prompt: string, materials: Pick<PitchIntake['materials'][number], 'text'>[] = []) {
  if (hasStructuredMarkdown(prompt)) return prompt;
  return materials.find(({ text }) => hasStructuredMarkdown(text))?.text;
}

export function documentLanguage(prompt: string, source?: string): PitchLanguage | undefined {
  const instructions = source === prompt ? '' : prompt;
  if (/双语|\bbilingual\b/i.test(instructions)) return 'bilingual';
  if (/英文|英语|\b(?:in English|English version)\b/i.test(instructions)) return 'en';
  if (/中文|汉语|\b(?:in Chinese|Chinese version)\b/i.test(instructions)) return 'zh';
  const material = source ? readMarkdown(source).lines.join('\n') : prompt;
  if (/[a-z]{2}/i.test(material) && !/\p{Script=Han}/u.test(material)) return 'en';
}

export function documentTheme(instructions: string): PitchThemeId | undefined {
  const styles: readonly [RegExp, PitchThemeId][] = [
    [/高力(?:官方)?|Colliers/i, 'colliers-official'],
    [/暖石金|warm atelier/i, 'warm-atelier'],
    [/国际咨询墨翠|pine editorial/i, 'pine-editorial'],
    [/投行黑曜陶土|obsidian bronze/i, 'obsidian-bronze'],
    [/瑞士石板|swiss slate/i, 'swiss-slate'],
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

export function compactDocumentText(text: string, limit: number) {
  const weight = (character: string) => /[^\u0000-\u00ff]/.test(character) ? 2 : 1;
  let width = 0;
  let end = 0;
  for (const character of text) {
    width += weight(character);
    if (width > limit) {
      const prefix = text.slice(0, end).trimEnd();
      const boundary = prefix.lastIndexOf(' ');
      return (boundary > prefix.length * .75 ? prefix.slice(0, boundary) : prefix) + '…';
    }
    end += character.length;
  }
  return text;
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
  itemOffset?: number;
};

export type MarkdownTranslationSource = { title: string; body: string };

function cells(line: string) {
  const value = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return value.split(/(?<!\\)\|/).map(cell => cell.trim());
}

function parseBlocks(lines: string[], language?: PitchLanguage): MarkdownBlock[] {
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
    const marker = listMarker.exec(line);
    const kind = title ? 'heading' : quote ? 'quote' : marker ? 'bullet' : 'text';
    const text = clean(title?.[2] ?? line.slice((quote ?? marker)?.[0].length ?? 0));
    if (text) result.push({ kind, text, order: marker?.[0].match(/\d+/)?.[0] });
  }
  return result;
}

export function markdownBlockText(block: MarkdownBlock) {
  return block.kind === 'table' ? [block.headers, ...block.rows].map(row => row.join(' | ')).join('\n')
    : block.order ? `${block.order}. ${block.text}` : block.text;
}

function dense(blocks: MarkdownBlock[]) {
  const prose = blocks.filter(block => block.kind !== 'table');
  const text = prose.map(markdownBlockText).join(' ');
  const chinese = text.match(han)?.length ?? 0;
  return chinese > 320 || text.length - chinese > 650
    || prose.filter(block => block.kind === 'bullet' && compactDocumentText(block.text, 75) !== block.text).length > 6
    || blocks.some(block => block.kind === 'table') && (chinese > 100 || text.length > 210);
}

function subsections(blocks: MarkdownBlock[]) {
  const groups: { title?: string; blocks: MarkdownBlock[] }[] = [{ blocks: [] }];
  for (const block of blocks) {
    if (block.kind === 'heading') groups.push({ title: block.text, blocks: [] });
    else groups.at(-1)!.blocks.push(block);
  }
  return groups.filter(group => group.title || group.blocks.length);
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
      if (current.length >= (short ? 3 : 5) || current.length && dense([...current, piece])) flush();
      current.push(piece);
    }
  }
  flush();
  return groups;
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

function parseSourceMarkdownDeck(raw: string, language: PitchLanguage, pageCount?: number, keepEmptySections = false) {
  const source = cleanPitchText(raw).text;
  const { lines, metadataTitle } = readMarkdown(source);
  const explicit = splitPages(lines);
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
  const append = (title: string, blocks: MarkdownBlock[], sectionTitle: string, divider?: true, itemOffset?: number) => {
    pages.push({ id: `markdown-${pages.length + 1}`, title, blocks, sectionTitle, divider, itemOffset });
  };
  const push = (title: string, blocks: MarkdownBlock[], sectionTitle = title, divider?: true) => {
    if (divider) return append(title, blocks, sectionTitle, true);
    const tables = blocks.filter(block => block.kind === 'table');
    if (!tables.length) {
      const capacity = listCapacity(title, blocks);
      const chunks = capacity && blocks.length > capacity ? paginateItems(blocks, capacity)
        : blocks.length > 6 ? balanced(blocks, false) : [blocks];
      let itemOffset = 0;
      chunks.forEach((chunk, index) => {
        const suffix = language === 'en' ? ` (${index + 1}/${chunks.length})` : `（${index + 1}/${chunks.length}）`;
        if (chunk.length || keepEmptySections) append(chunks.length === 1 ? title : title + suffix, chunk, sectionTitle, undefined, itemOffset);
        itemOffset += chunk.length;
      });
      return;
    }
    const chunks: MarkdownBlock[] = [];
    const dataColumns = MAX_PITCH_COMPARISON_COLUMNS - 1;
    for (const table of tables) {
      for (let row = 0; row < table.rows.length; row += tableRowsPerPage) {
        for (let col = 1; col < Math.max(2, table.headers.length); col += dataColumns) {
          const pick = (cells: string[]) => [cells[0], ...cells.slice(col, col + dataColumns)];
          chunks.push({ kind: 'table', headers: pick(table.headers), rows: table.rows.slice(row, row + tableRowsPerPage).map(pick) });
        }
      }
    }
    chunks.forEach((chunk, index) => {
      const suffix = language === 'en' ? ` (${index + 1}/${chunks.length})` : `（${index + 1}/${chunks.length}）`;
      append(chunks.length > 1 ? compactDocumentText(title, 125 - suffix.length * 2) + suffix : title,
        index === 0 ? [...blocks.filter(block => block.kind !== 'table'), chunk] : [chunk], sectionTitle);
    });
  };
  let intro: MarkdownBlock[] = [];
  const displayTitle = (value: string) => readableHeading(value) || fallback;
  if (explicit.length >= 2) {
    explicit.forEach((section, index) => {
      const first = section.findIndex(line => line.trim());
      const head = heading.exec(section[first]);
      const blocks = parseBlocks(section.slice(head ? first + 1 : first), sourceLanguage);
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
  const sections: { title: string; lines: string[]; introductory: boolean }[] = [{ title, lines: [], introductory: true }];
  lines.forEach((line, index) => {
    if (index === firstH1) return;
    const head = heading.exec(line);
    if (head && (head[1].length === sectionDepth || head[1] === '#')) {
      sections.push({ title: displayTitle(head[2]), lines: [], introductory: false });
    } else sections.at(-1)!.lines.push(line);
  });
  const shortPages = Boolean(pageCount && pageCount > sections.length + 2);
  for (const section of sections) {
    const blocks = parseBlocks(section.lines, sourceLanguage);
    if (section.introductory && (firstH1 >= 0 || metadataTitle) && blocks[0]?.kind === 'text') intro = [blocks.shift()!];
    if (!blocks.length && (section.introductory || !keepEmptySections)) continue;
    if (listCapacity(section.title, blocks)) {
      push(section.title, blocks);
      continue;
    }
    const sub = subsections(blocks);
    const split = dense(blocks) || blocks.filter(block => block.kind === 'heading').length > 3;
    if (split) push(section.title, blocks, section.title, true);
    if (split || shortPages && blocks.length > 3 && blocks.every(block => block.kind !== 'table')) {
      for (const group of sub) {
        const chunks = balanced(group.blocks, shortPages);
        for (const chunk of chunks.length ? chunks : [[]]) push(group.title ?? section.title, chunk, section.title);
      }
    } else push(section.title, blocks);
  }
  return { title, intro, pages, explicit: false };
}

export function parseMarkdownDeck(raw: string, language: PitchLanguage, pageCount?: number, keepEmptySections = false) {
  const parsed = parseSourceMarkdownDeck(raw, language, pageCount, keepEmptySections);
  const translationSources = new Map<string, MarkdownTranslationSource>();
  if (language !== 'en') return { ...parsed, translationSources };

  const containsHan = (text: string) => /\p{Script=Han}/u.test(text);
  const sectionLabels = new Map<string, string>();
  let sectionNumber = 0;
  const pages = parsed.pages.map(page => {
    const body = page.blocks.map(markdownBlockText).join('\n');
    const section = page.sectionTitle ?? page.title;
    if (containsHan(section) && !sectionLabels.has(section)) sectionLabels.set(section, `Section ${sectionNumber + 1}`);
    const sectionTitle = sectionLabels.get(section) ?? section;
    if (!containsHan(page.title) && !containsHan(body)) {
      if (!page.divider) sectionNumber++;
      return { ...page, sectionTitle };
    }
    const title = page.divider ? sectionTitle : `Section ${++sectionNumber}`;
    if (!page.divider) translationSources.set(page.id, { title: page.title, body });
    return { ...page, title, sectionTitle, blocks: [{ kind: 'text' as const, text: 'To translate from Chinese source' }] };
  });
  return {
    ...parsed, pages, translationSources,
    title: containsHan(parsed.title) ? 'Presentation' : parsed.title,
    intro: parsed.intro.filter(block => !containsHan(markdownBlockText(block))),
  };
}
