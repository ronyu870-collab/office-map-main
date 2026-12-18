import { publicPhotoUrl } from './model';

export type PhotoCreditInput = {
  attribution_text?: string | null;
  source_name?: string | null;
  source_url?: string | null;
  license_url?: string | null;
};

export type CompactPhotoCredit = {
  author: string;
  authorUrl: string | null;
  licenseLabel: string | null;
  licenseUrl: string | null;
};

const PLATFORM_SEGMENT = /^(?:wikimedia\s*commons|wikipedia|commons|维基共享资源|维基百科)$/i;
const LICENSE_SEGMENT = /^(?:cc\s*(?:by(?:-[a-z]+)*|0)(?:\s*\d+(?:\.\d+)?)?|public\s*domain|pd|gfdl|mit|apache(?:\s*\d+(?:\.\d+)?)?|all\s*rights\s*reserved)(?:\b.*)?$/i;
const LEADING_PREFIX = /^(?:(?:摄影|作者|来源|图源|图片来自|供图)\s*[:：]\s*|(?:photo(?:\s+by)?|by|credit)\s*[:：]?\s*|©\s*)+/i;
const TRAILING_BOILERPLATE = /(?:官方租赁平台|招商信息平台|供稿)$/;

function cleanAuthorSegment(raw: string): string {
  let value = raw.trim().replace(LEADING_PREFIX, '').trim();
  if (!value) return '';
  const withoutParens = value.replace(/[（(][^）)]*[）)]/g, '').trim();
  if (withoutParens) value = withoutParens;
  const withoutSuffix = value.replace(TRAILING_BOILERPLATE, '').trim();
  if (withoutSuffix) value = withoutSuffix;
  return value.replace(/\s+/g, ' ').trim();
}

function pickAuthor(raw: string | null | undefined): string {
  if (!raw) return '';
  const primaryClause = raw.split(/[；;]/)[0] ?? '';
  const segments = primaryClause
    .split(/\s+[/|｜]\s+|\s*／\s*/)
    .map(part => part.trim())
    .filter(Boolean);
  for (const segment of segments) {
    if (PLATFORM_SEGMENT.test(segment) || LICENSE_SEGMENT.test(segment)) continue;
    const cleaned = cleanAuthorSegment(segment);
    if (!cleaned || PLATFORM_SEGMENT.test(cleaned) || LICENSE_SEGMENT.test(cleaned)) continue;
    return cleaned;
  }
  return '';
}

export function extractCompactAuthor(
  attributionText?: string | null,
  sourceName?: string | null,
): string {
  return pickAuthor(attributionText) || pickAuthor(sourceName);
}

export function extractCompactLicenseLabel(
  licenseUrl: string | null | undefined,
  attributionText?: string | null,
): string | null {
  if (!licenseUrl) return null;
  try {
    const parsed = new URL(licenseUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (host === 'creativecommons.org' || host.endsWith('.creativecommons.org')) {
      const ccMatch = path.match(/^\/licenses\/([a-z-]+)(?:\/(\d+\.\d+))?/);
      if (ccMatch) {
        const code = ccMatch[1].toUpperCase();
        return ccMatch[2] ? `CC ${code} ${ccMatch[2]}` : `CC ${code}`;
      }
      if (path.startsWith('/publicdomain/zero')) return 'CC0';
      if (path.startsWith('/publicdomain/mark')) return 'Public Domain';
    }
  } catch {
    // Fall through to text inspection.
  }
  const ccInText = attributionText?.match(/\bCC\s*(?:BY(?:-[A-Z]+)*|0)(?:\s*\d+\.\d+)?/i)?.[0];
  if (ccInText) return ccInText.replace(/\s+/g, ' ').toUpperCase();
  return '许可';
}

export function resolvePhotoCredit(
  input: PhotoCreditInput,
  options?: { includeUnattributedSource?: boolean },
): CompactPhotoCredit | null {
  const authorUrl = publicPhotoUrl(input.source_url, true);
  const licenseUrl = publicPhotoUrl(input.license_url);
  if (!licenseUrl && !options?.includeUnattributedSource) return null;

  const author = extractCompactAuthor(input.attribution_text, input.source_name);
  const licenseLabel = licenseUrl ? extractCompactLicenseLabel(licenseUrl, input.attribution_text) : null;
  if (!author && !licenseLabel) return null;

  return {
    author: author || (authorUrl ? '来源' : ''),
    authorUrl,
    licenseLabel,
    licenseUrl,
  };
}
