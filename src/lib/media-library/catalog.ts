import { z } from 'zod';
import snapshot from './manifest.snapshot.json';
import { readBoundedBody } from './bounded-body';
import { configuredMediaPrefix, isMediaImagePath, isMediaImageUrl, snapshotMediaPrefix } from './urls';

export const mediaCategories = {
  'cover-hero': '封面主图',
  'chapter-divider': '章节过渡',
  'beijing-submarkets': '北京商圈',
  'architecture-details': '建筑细节',
  'workplace-interior': '办公空间',
  'industry-finance-law': '金融与法律',
  'industry-tech-ai': '科技与人工智能',
  'industry-life-consumer': '生命科学与消费',
  'esg-sustainability': '绿色与可持续',
  'corporate-business': '企业商务',
  'functional-general': '通用功能',
  'urban-transit-macro': '城市与交通',
} as const;

export type MediaCategory = keyof typeof mediaCategories;
export const mediaCategoryIds = Object.keys(mediaCategories) as MediaCategory[];
const labelList = z.array(z.string().trim().min(1).max(80)).max(30);
const publicAssetSchema = z.object({
  id: z.string().regex(/^[a-z\d-]+$/).max(100),
  category: z.enum(mediaCategoryIds),
  path: z.string().max(240).refine(isMediaImagePath),
  publicUrl: z.string().max(400),
  width: z.number().int().min(1).max(8192),
  height: z.number().int().min(1).max(8192),
  aspect: z.enum(['16:9', '4:3', '3:4', '21:9']),
  altZh: z.string().trim().min(1).max(200),
  altEn: z.string().trim().min(1).max(240),
  tone: z.enum(['dark', 'light', 'warm', 'neutral']),
  safeZone: z.enum(['left', 'right', 'bottom', 'center', 'none']),
  focalX: z.number().min(0).max(100),
  focalY: z.number().min(0).max(100),
  modules: labelList,
  scenarios: labelList,
  slideUses: labelList,
  submarkets: labelList,
  industries: labelList,
  tags: labelList,
});
const assetSchema = publicAssetSchema.extend({
  bytes: z.number().int().positive().optional(),
  sha256: z.string().regex(/^[a-f\d]{64}$/i).optional(),
}).strict().pipe(publicAssetSchema);

const manifestSchema = z.strictObject({
  version: z.string().regex(/^1\.\d+\.\d+$/),
  bucket: z.literal('colliers-media-library'),
  generatedAt: z.iso.datetime(),
  totalCount: z.number().int().positive(),
  assets: z.array(assetSchema).min(1).max(2000),
});

export type MediaAsset = z.output<typeof assetSchema>;

export function parseMediaManifest(input: unknown, prefix = configuredMediaPrefix() ?? snapshotMediaPrefix) {
  const parsed = manifestSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const { assets, totalCount } = parsed.data;
  if (totalCount !== assets.length || new Set(assets.map(asset => asset.id)).size !== totalCount
    || new Set(assets.map(asset => asset.path)).size !== totalCount
    || assets.some(asset => !asset.path.startsWith(asset.category + '/') || asset.publicUrl !== prefix + asset.path
      || !isMediaImageUrl(asset.publicUrl, prefix))) return undefined;
  return assets;
}

export const mediaSnapshot: readonly MediaAsset[] = parseMediaManifest(snapshot, snapshotMediaPrefix) ?? [];
const successTtlMs = 5 * 60 * 1000;
const failureTtlMs = 30 * 1000;
let cached: { prefix: string; expires: number; assets: readonly MediaAsset[] } | undefined;
let pending: { prefix: string; result: Promise<readonly MediaAsset[]> } | undefined;

export async function loadMediaCatalog(): Promise<readonly MediaAsset[]> {
  const prefix = configuredMediaPrefix();
  if (!prefix) return mediaSnapshot;
  if (cached?.prefix === prefix && Date.now() < cached.expires) return cached.assets;
  if (pending?.prefix === prefix) return pending.result;
  const result = (async () => {
    try {
      const response = await fetch(prefix + 'manifest.json', {
        signal: AbortSignal.timeout(2500), redirect: 'error', credentials: 'omit', cache: 'no-store',
      });
      if (response.ok && !response.redirected) {
        const bytes = await readBoundedBody(response, 2 * 1024 * 1024);
        return parseMediaManifest(JSON.parse(new TextDecoder().decode(bytes)), prefix);
      } else await response.body?.cancel();
    } catch {
      // The public snapshot works while Storage is offline or the manifest is being published.
    }
    return undefined;
  })().then(assets => {
    const resolved = assets ?? mediaSnapshot;
    if (pending?.result === result) {
      cached = { prefix, assets: resolved, expires: Date.now() + (assets ? successTtlMs : failureTtlMs) };
      pending = undefined;
    }
    return resolved;
  });
  pending = { prefix, result };
  return result;
}

const aliases = [
  ['cbd', '国贸', '建国门', '中央商务区'],
  ['金融街', 'financial street'],
  ['中关村', 'zhongguancun'],
  ['望京', '酒仙桥', 'wangjing', 'jiuxianqiao'],
  ['丽泽', 'lize'],
  ['燕莎', 'yansha'],
  ['东城', '东城区', '东城商务区', '东二环', '东直门', 'dongcheng', 'dongzhimen'],
  ['esg', '低碳', '可持续', '绿色', 'sustainable', 'sustainability'],
  ['tech', 'technology', '科技', '人工智能', '研发', '互联网'],
  ['finance', 'financial', '金融', '投资'],
  ['law', 'legal', '律所', '法律', '律师'],
  ['life-science', 'life science', '生命科学', '医药', '生物制药'],
  ['consumer', '消费', '零售', 'retail'],
  ['workplace', '办公空间', '办公区', '协作', 'collaboration', '未来办公'],
  ['交通', '地铁', '通勤', 'transit', 'metro'],
  ['甲级', 'grade a', '总部', 'headquarters'],
] as const;

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().trim();
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
function terms(text: string) {
  const normalized = normalize(text);
  return [...new Set([normalized, ...Array.from(segmenter.segment(normalized))
    .filter(({ segment, isWordLike }) => isWordLike && segment.length >= 2).map(({ segment }) => segment)])]
    .filter(Boolean);
}
const matches = (text: string, needle: string) => /\p{Script=Han}/u.test(needle)
  ? text.includes(needle)
  : ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${needle.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `);

export function mediaTermsMatch(value: string, candidate: string) {
  const search = normalize(value);
  const target = normalize(candidate);
  return Boolean(search && target && (matches(target, search) || matches(search, target)
    || aliases.some(group => group.some(term => matches(search, term)) && group.some(term => matches(target, term)))));
}

type Preference<T> = T | readonly T[];
export type MediaSearch = {
  category?: Preference<MediaCategory>;
  module?: string;
  scenario?: string;
  slideUse?: string;
  submarket?: string;
  industry?: string;
  tone?: Preference<MediaAsset['tone']>;
  safeZone?: Preference<MediaAsset['safeZone']>;
  aspect?: MediaAsset['aspect'];
  keywords?: string;
  matchKeywords?: boolean;
  excludeUrls?: Iterable<string>;
  limit?: number;
};

function includes<T>(values: Preference<T> | undefined, value: T) {
  return Array.isArray(values) ? values.includes(value) : values === value;
}

export function searchMediaCatalog(assets: readonly MediaAsset[], query: MediaSearch = {}): MediaAsset[] {
  const exclude = new Set(query.excludeUrls);
  const keywords = terms(query.keywords ?? '');
  return assets.flatMap(asset => {
    if (exclude.has(asset.publicUrl) || query.category && !includes(query.category, asset.category)) return [];
    const fields = [asset.altZh, asset.altEn, mediaCategories[asset.category], asset.category, ...asset.tags,
      ...asset.submarkets, ...asset.industries];
    const keywordHits = keywords.filter(term => fields.some(field => mediaTermsMatch(term, field))).length;
    if (query.matchKeywords && keywords.length && !keywordHits) return [];
    const score = keywordHits * 3
      + (query.submarket && asset.submarkets.some(value => mediaTermsMatch(query.submarket!, value)) ? 30 : 0)
      + (query.industry && asset.industries.some(value => mediaTermsMatch(query.industry!, value)) ? 22 : 0)
      + (query.scenario && asset.scenarios.includes(query.scenario) ? 10 : 0)
      + (query.slideUse && asset.slideUses.includes(query.slideUse) ? 18 : 0)
      + (query.module && asset.modules.includes(query.module) ? 12 : 0)
      + (includes(query.tone, asset.tone) ? 14 : 0)
      + (includes(query.safeZone, asset.safeZone) ? 16 : 0)
      + (query.aspect === asset.aspect ? 9 : 0);
    return [{ asset, score }];
  }).sort((a, b) => b.score - a.score || a.asset.id.localeCompare(b.asset.id))
    .slice(0, query.limit ?? 12).map(({ asset }) => asset);
}

export function mediaAssetAlt(asset: MediaAsset, language?: string) {
  return language === 'en' ? asset.altEn : asset.altZh;
}
