import { publicPitchModelText } from './model-input';
import { directorHeading } from './document-copy';
import { documentText, markdownSource, parseDocumentBlocks } from './markdown-deck';
import { heading, readMarkdown } from './markdown-structure';

export function directorDocuments(prompt: string, materials: readonly { text: string; name?: string }[]) {
  return markdownSource(prompt, materials)?.documents ?? [{ text: prompt }, ...materials];
}

export function directorSourceSections(sources: readonly { text: string; name?: string }[]) {
  const seen = new Set<string>();
  return sources.flatMap(({ text, name }, sourceIndex) => {
    const sections: { heading: string; lines: string[]; intro: boolean }[] = [{ heading: '', lines: [], intro: true }];
    let cover = '';
    for (const line of readMarkdown(text).lines) {
      const match = heading.exec(line);
      if (!match) {
        sections.at(-1)!.lines.push(line);
        continue;
      }
      const title = directorHeading(documentText(match[2]));
      if (!cover && match[1].length === 1 && sections.length === 1 && !sections[0].lines.some(line => line.trim())) {
        cover = title;
        continue;
      }
      const restatesCover = title && title === cover;
      sections.push({ heading: restatesCover ? '' : title, lines: [], intro: Boolean(restatesCover) });
    }
    return sections.flatMap((section, sectionIndex) => {
      const body = section.lines.join('\n').trim();
      const key = [section.heading, body].join('\n').normalize('NFKC').replace(/\s+/g, ' ');
      if (!body || seen.has(key)) return [];
      seen.add(key);
      const title = section.heading || (section.intro && cover ? '项目背景与硬约束' : name?.replace(/\.[^.]+$/, '') || '讨论与依据');
      return [{ id: `source-${sourceIndex + 1}-${sectionIndex + 1}`, title, text: body,
        blocks: parseDocumentBlocks(section.lines) }];
    });
  });
}

export function directorSourceDigest(sections: ReturnType<typeof directorSourceSections>) {
  // Reserve room for every chapter, including the end of long source documents.
  const limit = Math.min(480, Math.floor(14_000 / Math.max(1, sections.length)));
  return sections.slice(0, 140).map(({ id, title, text }) => {
    const excerpt = text.length <= limit ? text
      : [text.slice(0, Math.floor(limit * 0.65)), text.slice(-Math.floor(limit * 0.35))].join('\n…\n');
    return { id, title: title.slice(0, 70), excerpt };
  });
}

export function publicDirectorSection(section: { title: string; text: string }) {
  return publicPitchModelText(section.text, false, section.title);
}
