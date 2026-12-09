import { cleanPitchText, type PitchIntake } from './intake';
import { pitchModelInstruction } from './copy-guard';
import { MAX_PITCH_COMPARISON_COLUMNS, type PitchThemeId } from './types';
import type { PitchLanguage } from './locale';

const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/;
const pageBreak = /^ {0,3}(?:---|\*\*\*)[ \t]*$/;
const listMarker = /^\s*(?:[-+*]|\d{1,9}[.)])\s+/;
const han = /\p{Script=Han}/gu;
const frontmatterField = /^([\w-][\w -]*):(?:[ \t]+(.*)|[ \t]*)$/;
const tableRowsPerPage = 4;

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
  return lines.some(line => [1, 2].includes(heading.exec(line)?.[1].length ?? 0)) || splitPages(lines).length >= 2;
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
  if (pitchModelInstruction.test(text)) return '';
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
  divider?: true;
};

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
        rows.push(headers.map((_, index) => clean(values[index] ?? '')));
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
        const joined = [last, sentence.trim()].filter(Boolean).join(' ');
        if (last && compactDocumentText(joined, 220) === joined) parts[parts.length - 1] = joined;
        else parts.push(sentence.trim());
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

export function parseMarkdownDeck(raw: string, language: PitchLanguage, pageCount?: number, keepEmptySections = false) {
  const source = cleanPitchText(raw).text;
  const { lines, metadataTitle } = readMarkdown(source);
  const explicit = splitPages(lines);
  const fallback = language === 'en' ? 'Presentation' : '演示文档';
  const firstH1 = lines.findIndex(line => heading.exec(line)?.[1] === '#');
  const title = (firstH1 >= 0 && documentText(heading.exec(lines[firstH1])![2], language))
    || (firstH1 < 0 && metadataTitle && documentText(metadataTitle, language))
    || documentText(heading.exec(lines.find(line => Boolean(heading.exec(line))) ?? '')?.[2] ?? '', language) || fallback;
  const pages: MarkdownPage[] = [];
  const append = (title: string, blocks: MarkdownBlock[], divider?: true) => {
    pages.push({ id: `markdown-${pages.length + 1}`, title, blocks, divider });
  };
  const push = (title: string, blocks: MarkdownBlock[], divider?: true) => {
    if (divider) return append(title, blocks, true);
    const tables = blocks.filter(block => block.kind === 'table');
    if (!tables.length) {
      if (blocks.length || keepEmptySections) append(title, blocks);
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
        index === 0 ? [...blocks.filter(block => block.kind !== 'table'), chunk] : [chunk]);
    });
  };
  let intro: MarkdownBlock[] = [];
  const displayTitle = (value: string) => documentText(value, language) || fallback;
  if (explicit.length >= 2) {
    explicit.forEach((section, index) => {
      const first = section.findIndex(line => line.trim());
      const head = heading.exec(section[first]);
      const blocks = parseBlocks(section.slice(head ? first + 1 : first), language);
      if (index === 0 && head?.[1] === '#' && blocks.length <= 1 && blocks.every(block => block.kind === 'text')) {
        intro = blocks;
      } else {
        const label = head?.[2] ?? (blocks[0]?.kind === 'text' ? compactDocumentText(blocks[0].text, 90) : title);
        push(displayTitle(label), blocks);
      }
    });
    return { title, intro, pages, explicit: true };
  }

  const sectionDepth = lines.some(line => heading.exec(line)?.[1] === '##') ? '##' : '###';
  const sections: { title: string; lines: string[]; introductory: boolean }[] = [{ title, lines: [], introductory: true }];
  lines.forEach((line, index) => {
    if (index === firstH1) return;
    const head = heading.exec(line);
    if (head && (head[1] === sectionDepth || head[1] === '#')) {
      sections.push({ title: displayTitle(head[2]), lines: [], introductory: false });
    } else sections.at(-1)!.lines.push(line);
  });
  const shortPages = Boolean(pageCount && pageCount > sections.length + 2);
  for (const section of sections) {
    const blocks = parseBlocks(section.lines, language);
    if (section.introductory && (firstH1 >= 0 || metadataTitle) && blocks[0]?.kind === 'text') intro = [blocks.shift()!];
    if (!blocks.length && (section.introductory || !keepEmptySections)) continue;
    const sub = subsections(blocks);
    const split = dense(blocks) || blocks.filter(block => block.kind === 'heading').length > 3;
    if (split) push(section.title, blocks, true);
    if (split || shortPages && blocks.length > 3 && blocks.every(block => block.kind !== 'table')) {
      for (const group of sub) {
        const chunks = balanced(group.blocks, shortPages);
        for (const chunk of chunks.length ? chunks : [[]]) push(group.title ?? section.title, chunk);
      }
    } else push(section.title, blocks);
  }
  return { title, intro, pages, explicit: false };
}
