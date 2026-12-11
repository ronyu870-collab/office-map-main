import { LATEST_RESEARCH_EDITION, researchEditions } from '@/src/config/quarterlyResearch';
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

/**
 * 统一构造研究报告中心的正式出版刊物目录。
 * 后续新增行业白皮书、产业园专题、年度展望或数据库动态发布研报时，
 * 只需向此数组追加条目，页面无需修改版式结构即可自动承接展示、筛选与检索。
 */
export function buildResearchPublications(options: {
  canAccessQuarterly: boolean;
  quarterlyEditions?: QuarterlyEditionSummary[];
}): ResearchPublicationItem[] {
  const { canAccessQuarterly, quarterlyEditions = [] } = options;
  const items: ResearchPublicationItem[] = [];

  if (canAccessQuarterly) {
    const editionMap = new Map(quarterlyEditions.map(item => [item.edition, item]));
    const latestId = LATEST_RESEARCH_EDITION;
    const latest = editionMap.get(latestId);

    items.push({
      id: 'beijing-office-quarterly',
      category: 'quarterly',
      categoryLabel: '季度研究',
      title: '北京写字楼市场季度研究',
      summary: latest
        ? `${latest.headline}。${latest.summary}`
        : '覆盖北京甲级、乙级、产业园及核心子市场的季度租金、空置率与供需表现。',
      href: '/quarterly-research/v2',
      periodLabel: formatEditionShort(latestId),
      featured: true,
      heroImage: '/occupier-insights/office-district.webp',
      heroImageAlt: '北京商务区写字楼建筑群',
      metrics: latest?.metrics.slice(0, 3) ?? [],
      editions: researchEditions.map(ed => {
        const found = editionMap.get(ed);
        return {
          id: ed,
          label: formatEditionShort(ed),
          periodLabel: found?.periodLabel || formatEditionShort(ed),
          headline: found?.headline || '北京写字楼市场季度研究',
          summary: found
            ? `${found.headline}。${found.summary}`
            : '覆盖北京甲级、乙级、产业园及核心子市场的季度租金、空置率与供需表现。',
          href: buildQuarterlyHref(ed),
          compareHref: `/quarterly-research/compare?edition=${encodeURIComponent(ed)}`,
          metrics: found?.metrics.slice(0, 3) ?? [],
        };
      }),
      archiveLinks: researchEditions.map(ed => ({
        label: `${formatEditionShort(ed)} 老版演示稿`,
        href: `/quarterly-research?edition=${encodeURIComponent(ed)}`,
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
    featured: !canAccessQuarterly,
    heroImage: '/occupier-insights/office-workplace-panorama.webp',
    heroImageAlt: '企业办公空间场景',
    metrics: [
      { label: '空间优化', value: '45.7%' },
      { label: '办公整合', value: '25.9%' },
      { label: '行业看楼清单', value: '3 类行业' },
    ],
    secondaryLink: {
      label: '旧版对照',
      href: '/occupier-insights',
    },
  });

  return items;
}
