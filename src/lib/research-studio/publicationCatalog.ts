import { isResearchEdition, isResearchEditionId, LATEST_RESEARCH_EDITION, researchEditions } from '@/src/config/quarterlyResearch';
import type {
  QuarterlyEditionSummary,
  ResearchPublicationItem,
} from './aiReportTypes';

function formatEditionShort(edition: string) {
  return edition.replace('Q', ' Q');
}

function buildQuarterlyHref(edition: string) {
  return edition === LATEST_RESEARCH_EDITION
    ? '/quarterly-research/v2'
    : `/quarterly-research/v2?edition=${encodeURIComponent(edition)}`;
}

const defaultTitle = '北京写字楼市场季度研究';
const defaultSummary = '覆盖北京甲级、乙级、产业园及核心子市场的季度租金、空置率与供需表现。';

export function buildResearchPublications(options: {
  canAccessQuarterly: boolean;
  canAccessStaticQuarterly?: boolean;
  quarterlyEditions?: QuarterlyEditionSummary[];
}): ResearchPublicationItem[] {
  const { canAccessQuarterly, canAccessStaticQuarterly = canAccessQuarterly, quarterlyEditions = [] } = options;
  const items: ResearchPublicationItem[] = [];
  const staticIds = canAccessStaticQuarterly ? researchEditions : [];
  const editionMap = new Map(quarterlyEditions.filter(item =>
    isResearchEditionId(item.edition) && (isResearchEdition(item.edition)
      ? canAccessStaticQuarterly && !item.publicationSource
      : item.publicationSource === 'dynamic'),
  ).map(item => [item.edition, item]));
  const editionIds = [...new Set([...staticIds, ...editionMap.keys()])].sort().reverse();

  if (canAccessQuarterly && editionIds.length) {
    const editions = editionIds.map(id => {
      const found = editionMap.get(id);
      const label = formatEditionShort(id);
      return {
        id, label,
        periodLabel: found?.periodLabel || label,
        title: found?.title || defaultTitle,
        headline: found?.headline || defaultTitle,
        summary: !found ? defaultSummary : found.publicationSource === 'dynamic'
          ? found.summary : `${found.headline}。${found.summary}`,
        href: buildQuarterlyHref(id),
        coverImageUrl: found?.coverImageUrl,
        compareHref: isResearchEdition(id) ? `/quarterly-research/compare?edition=${id}` : undefined,
        metrics: found?.metrics.slice(0, 3) ?? [],
      };
    });
    const latest = editions[0];
    items.push({
      id: 'beijing-office-quarterly',
      category: 'quarterly',
      categoryLabel: '季度研究',
      title: latest.title,
      summary: latest.summary,
      href: latest.href,
      periodLabel: latest.label,
      featured: true,
      heroImage: latest.coverImageUrl || '/occupier-insights/office-district.webp',
      heroImageAlt: latest.coverImageUrl ? latest.title : '北京商务区写字楼建筑群',
      metrics: latest.metrics,
      editions,
      archiveLinks: staticIds.map(ed => ({
        label: `${formatEditionShort(ed)} 老版演示稿`,
        href: `/quarterly-research?edition=${ed}`,
      })),
    });
  }

  items.push({
    id: 'occupier-insights',
    category: 'insights',
    categoryLabel: '专题洞察',
    title: '中国企业办公需求洞察报告',
    summary: '71.6% 的中国大陆受访企业处于空间优化或办公整合阶段，按三类行业梳理北京选址看楼核验清单。',
    href: '/occupier-insights/v2',
    periodLabel: '2026 专题',
    featured: items.length === 0,
    heroImage: '/occupier-insights/office-workplace-panorama.webp',
    heroImageAlt: '企业办公空间场景',
    metrics: [
      { label: '空间优化', value: '45.7%' },
      { label: '办公整合', value: '25.9%' },
      { label: '行业看楼清单', value: '3 类行业' },
    ],
  });

  return items;
}
