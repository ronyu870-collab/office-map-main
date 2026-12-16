import { chunkSchema, type DocumentChunk } from './protocol';

const maxLength = 1120;
function splitAt(text: string, size: number) {
  if (size < 2) throw Error('KNOWLEDGE_DOCUMENT_LIMIT');
  const end = /[\uD800-\uDBFF]/.test(text.charAt(size - 1)) ? size - 1 : size;
  return [text.slice(0, end), text.slice(end)];
}

/** Keep heading ancestry and table headers in every independently searchable fragment. */
export function chunkMarkdown(text: string): DocumentChunk[] {
  if (text.length > 4_000_000) throw Error('KNOWLEDGE_DOCUMENT_LIMIT');
  const lines = text.replace(/\0/g, '').split(/\r\n?|\n/);
  const chunks: DocumentChunk[] = [], titles: string[] = [];
  let body = '', start = 1;
  const heading = () => titles.filter(Boolean).join(' / ');
  const prefix = () => heading() ? heading() + '\n' : '';
  function flush() {
    if (!body.trim()) return;
    if (chunks.length >= 2000) throw Error('KNOWLEDGE_DOCUMENT_LIMIT');
    chunks.push(chunkSchema.parse({ ordinal: chunks.length, page: null, text: prefix() + body,
      location: (heading() || 'Markdown').slice(0, 130).toWellFormed() + ' · 行 ' + start }));
    body = '';
  }
  function append(line: string, n: number, header = '') {
    const capacity = maxLength - prefix().length - header.length;
    if (capacity < 2) throw Error('KNOWLEDGE_DOCUMENT_LIMIT');
    if (body && prefix().length + body.length + 1 + line.length > maxLength) flush();
    while (line.length > capacity) {
      start = n;
      [body, line] = splitAt(line, capacity);
      body = header + body;
      flush();
    }
    if (!body) { start = n; body = header + line; }
    else body += '\n' + line;
  }
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const marker = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line) fence = '';
      append(line, i + 1);
      continue;
    }
    if (marker) fence = marker;
    const title = /^(#{1,6})\s+(.+)$/.exec(line);
    if (title) {
      flush();
      titles.length = title[1].length - 1;
      titles.push(title[2].slice(0, 80).toWellFormed());
      if (title[2].length > 80) append(title[2], i + 1);
      continue;
    }
    const rule = lines[i + 1]?.trim();
    if (line.includes('|') && rule?.includes('|') && /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(rule)) {
      flush();
      const header = line + '\n' + rule + '\n';
      i++;
      while (lines[i + 1]?.includes('|') && !/^#{1,6}\s/.test(lines[i + 1])) {
        i++;
        append(lines[i].trim(), i + 1, header);
      }
      if (!body) append(header.trim(), i);
      flush();
    } else append(line, i + 1);
  }
  flush();
  return chunks;
}
