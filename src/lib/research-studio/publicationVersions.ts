import 'server-only';
import { researchEditions, type ResearchEdition } from '@/src/config/quarterlyResearch';

export type PublicationVersion = 'classic' | 'current' | 'reading';
export type PublicationSeries = 'quarterly-research' | 'occupier-insights';
export type PublicationState = 'review' | 'published' | 'rollback';

type EditionBySeries = {
  'quarterly-research': ResearchEdition;
  'occupier-insights': '2026-11';
};

export type PublicationRollout = {
  readonly [S in PublicationSeries]: Readonly<Record<EditionBySeries[S], PublicationState>>;
};

// 仅由服务端按期切换。审核期的普通入口与回退时都保留现有网页。
const rollout: PublicationRollout = {
  'quarterly-research': { '2026Q3': 'published', '2026Q2': 'published' },
  'occupier-insights': { '2026-11': 'published' },
};

const labels: Record<PublicationVersion, string> = {
  classic: '传统演示稿',
  current: '历史阅读版',
  reading: '最新阅读版',
};

type PublicationRequest = Readonly<{
  series: string;
  edition?: string;
  version?: string;
}>;

/** 权限取自已完成身份校验的服务端上下文，不能从查询参数取得。 */
export function resolvePublicationVersion(
  request: PublicationRequest,
  access: Readonly<{ canRead: boolean; canReview: boolean }>,
  states: PublicationRollout = rollout,
) {
  if (!access.canRead) return null;
  const { series, version: requested } = request;
  if (series !== 'quarterly-research' && series !== 'occupier-insights') return null;

  const edition = request.edition ?? (series === 'quarterly-research' ? researchEditions[0] : '2026-11');
  const editions: Readonly<Record<string, PublicationState>> = states[series];
  if (!Object.hasOwn(editions, edition)) return null;
  const state = editions[edition];
  const version = requested ?? (state === 'published' ? 'reading' : 'current');
  if (version !== 'classic' && version !== 'current' && version !== 'reading') return null;
  if (version === 'classic' && series !== 'quarterly-research') return null;
  if (version === 'reading' && state !== 'published' && !(state === 'review' && access.canReview)) {
    return null;
  }

  const path = version === 'classic' ? 'compare' : version === 'reading' ? 'v3' : 'v2';
  const query = new URLSearchParams();
  if (version === 'classic') query.set('reader', 'classic');
  if (series === 'quarterly-research') query.set('edition', edition);
  const href = `/${series}/${path}${query.size ? '?' + query : ''}`;
  const label = state !== 'published' && version === 'current' ? '现有网页版' : labels[version];
  return { series, edition, version, label, href } as const;
}
