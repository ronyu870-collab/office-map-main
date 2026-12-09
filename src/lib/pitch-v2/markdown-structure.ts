export const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/;
export const pageBreak = /^ {0,3}(?:---|\*\*\*)[ \t]*$/;
export const markdownListMarker = /^\s*(?:[-+*]|\d{1,9}[.)])\s+/;
const frontmatterField = /^([\w-][\w -]*):(?:[ \t]+(.*)|[ \t]*)$/;

export function readMarkdown(text: string) {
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
  // Keep triple-dash page breaks in ATX-authored slide decks. In a
  // Setext document an adjacent underline belongs to the preceding heading.
  const setext = !visible.some(line => heading.test(line)) || visible.some(line => /^ {0,3}=+ *$/.test(line));
  const normalized: string[] = [];
  for (const line of visible) {
    const previous = normalized.at(-1);
    const underline = /^ {0,3}(=+|-{2,})[ \t]*$/.exec(line);
    if (underline && (setext || underline[1][0] === '=') && previous?.trim()
      && !/^\s{4}|^\t|^\s*[#>|]/.test(previous) && !markdownListMarker.test(previous)
      && !pageBreak.test(previous)) {
      normalized[normalized.length - 1] = (underline[1][0] === '=' ? '# ' : '## ') + previous.trim();
    } else normalized.push(line);
  }
  return { lines: normalized, metadataTitle };
}

export function splitPages(lines: string[]) {
  const pages: string[][] = [[]];
  for (const line of lines) {
    if (pageBreak.test(line)) pages.push([]);
    else pages.at(-1)!.push(line);
  }
  return pages.filter(page => page.some(line => line.trim()));
}

function listOnly(lines: string[]) {
  const items = lines.filter(line => markdownListMarker.test(line)).length;
  return items >= 2 && lines.every(line => !line.trim() || markdownListMarker.test(line) || /^\s{2,}\S/.test(line));
}

export function hasStructuredMarkdown(text: string) {
  // Ordinary one-line briefs are by far the common case.
  if (!/[#*+\n\r-]/.test(text)) return false;
  const { lines } = readMarkdown(text);
  return lines.some(line => heading.test(line)) || splitPages(lines).length >= 2 || listOnly(lines);
}

export function markdownOpening(text: string) {
  if (!/[#*\n\r-]/.test(text)) return;
  const { lines, metadataTitle } = readMarkdown(text);
  const first = lines.findIndex(line => heading.test(line));
  const firstItem = first < 0 ? lines.findIndex(line => markdownListMarker.test(line)) : -1;
  const listStart = firstItem >= 0 && listOnly(lines.slice(firstItem)) ? firstItem : -1;
  if (first < 0 && listStart < 0 && splitPages(lines).length < 2) return;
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
    core: [paragraph(lines.slice(0, first >= 0 ? first : Math.max(0, listStart))), head?.[1] === '#' ? head[2] : metadataTitle ?? head?.[2]]
      .filter(Boolean).join('\n'),
    opening: paragraph(lines.slice(first >= 0 ? first + 1 : Math.max(0, listStart))),
  };
}
