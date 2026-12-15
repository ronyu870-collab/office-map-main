export type BrochureLocation = {
  locator?: string | null;
  pageNumber?: number | null;
  sectionLabel?: string | null;
  lineStart?: number | null;
  lineEnd?: number | null;
};

function withoutDocumentTitle(value: string | null | undefined, title?: string) {
  let label = value?.trim() ?? '';
  const document = title?.trim();
  if (!document) return label;
  while (label.startsWith(document)) {
    const tail = label.slice(document.length);
    if (!tail) return '';
    if (!/^\s*[/·|｜:：–—-]\s*/u.test(tail)) break;
    label = tail.replace(/^\s*[/·|｜:：–—-]\s*/u, '');
  }
  return label;
}

export function brochureCitationLocation(source: BrochureLocation, title?: string) {
  const locator = withoutDocumentTitle(source.locator, title);
  const section = withoutDocumentTitle(source.sectionLabel, title);
  const page = source.pageNumber && '第 ' + source.pageNumber + ' 页';
  const lines = source.lineStart && (source.lineEnd && source.lineEnd !== source.lineStart
    ? '第 ' + source.lineStart + '–' + source.lineEnd + ' 行' : '第 ' + source.lineStart + ' 行');
  const positionalLocator = locator.replace(/(?:^| · )行 (\d+(?:[–-]\d+)?)(?=$| · )/g, ' · 第 $1 行');
  return [...new Set([locator, ...[page, section, lines].filter(piece => typeof piece === 'string'
    && piece && !positionalLocator.includes(piece))].filter(Boolean))].join(' · ');
}

export function trimBrochureCitationLocation(source: BrochureLocation, title: string) {
  return {
    locator: withoutDocumentTitle(source.locator, title),
    sectionLabel: withoutDocumentTitle(source.sectionLabel, title) || null,
  };
}
