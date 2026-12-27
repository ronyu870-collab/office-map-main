import { isResearchEdition, isResearchEditionId, LATEST_RESEARCH_EDITION } from '@/src/config/quarterlyResearch';
import { editorialContent } from '@/src/app/occupier-insights/v3/editorialContent';
import { surveyModel } from '@/src/app/occupier-insights/v3/surveyModel';
import { quadrantAreas } from '@/src/lib/quarterly-research/readingView';
import { readingHref } from './readingState';
import type { PublicationSeries, resolvePublicationVersion } from './publicationVersions';
import type {
  PublicationMetric,
  QuarterlyEditionSummary,
  ResearchPublicationEdition,
  ResearchPublicationItem,
  ResearchPublicationVersion,
} from './aiReportTypes';

type ResolveVersion = (request: Parameters<typeof resolvePublicationVersion>[0]) => ReturnType<typeof resolvePublicationVersion>;
type CatalogAccess = {
  canAccessQuarterly: boolean;
  canAccessStaticQuarterly?: boolean;
  quarterlyEditions?: QuarterlyEditionSummary[];
  /** 正式接口注入经身份校验的服务端策略。旧响应只恢复已有的网页和演示稿。 */
  resolveVersion?: ResolveVersion;
};

const quarterlyTitle = '北京写字楼市场季度研究';

function readingOptions(series: PublicationSeries, edition: string, resolve?: ResolveVersion) {
  const quarterly = series === 'quarterly-research';
  const currentHref = quarterly && edition !== LATEST_RESEARCH_EDITION
    ? `/quarterly-research/v2?edition=${edition}` : `/${series}/v2`;
  const versions: ResearchPublicationVersion[] = [];
  let defaultVersionId: ResearchPublicationVersion['id'] = 'current';
  if (resolve) {
    const primary = resolve({ series, edition });
    if (!primary) return null;
    defaultVersionId = primary.version;
    for (const version of new Set([primary.version, 'current', 'classic', 'reading'] as const)) {
      const option = version === primary.version ? primary : resolve({ series, edition, version });
      if (option) versions.push({
        id: option.version, label: option.label, href: option.href,
        ...(option.version === 'reading' && defaultVersionId !== 'reading' ? { reviewOnly: true } : {}),
      });
    }
  } else {
    versions.push({ id: 'current', label: '现有网页版', href: currentHref });
    if (quarterly && isResearchEdition(edition)) {
      versions.push({ id: 'classic', label: '原版演示稿', href: `/quarterly-research/compare?reader=classic&edition=${edition}` });
    }
  }
  const primary = versions.find(item => item.id === defaultVersionId);
  if (!primary) return null;
  // 正式发布后对照新旧阅读页。未发布和旧响应仍走原演示稿对照，动态期没有内置对照。
  const compareReading = primary.id === 'reading' && versions.some(item => item.id === 'current');
  const compareHref = compareReading
    ? quarterly ? readingHref('quarterlyCompare', { edition }) : readingHref('occupierCompare', {})
    : versions.some(item => item.id === 'classic') ? `/quarterly-research/compare?edition=${edition}` : undefined;
  const compareLabel = compareReading ? '版本对照' : '新老版本对照';
  const prefix = quarterly ? edition.replace('Q', ' Q') + ' ' : '';
  return {
    href: primary.href, defaultVersionId, versions, compareHref,
    compareOptions: compareHref
      ? [{ label: prefix + compareLabel, href: compareHref }] : [],
  };
}

function quarterlyEdition(row: QuarterlyEditionSummary, access: CatalogAccess): ResearchPublicationEdition | null {
  const { edition: id, publicationSource } = row;
  const builtIn = isResearchEdition(id);
  if (!isResearchEditionId(id) || !id.includes('Q')) return null;
  if (builtIn ? !(access.canAccessStaticQuarterly ?? access.canAccessQuarterly) || publicationSource
    : publicationSource !== 'dynamic') return null;

  // 新发布的期次只有自身快照和网页，不沿用内置季报的对照、关键词或审阅策略。
  const options = readingOptions('quarterly-research', id, builtIn ? access.resolveVersion : undefined);
  if (!options) return null;
  const label = id.replace('Q', ' Q');
  return {
    ...options,
    id, label, periodLabel: row.periodLabel || label,
    title: row.title || (builtIn ? quarterlyTitle : row.headline || quarterlyTitle),
    headline: row.headline,
    summary: builtIn ? [row.headline, row.summary].filter(Boolean).join('。') : row.summary,
    keywords: builtIn ? [...quadrantAreas, '甲级写字楼', '乙级写字楼', '子市场', ...(row.keywords ?? [])] : row.keywords,
    coverImageUrl: row.coverImageUrl,
    metrics: row.metrics,
  };
}

function occupierEdition(resolve?: ResolveVersion) {
  const { edition: id, findings: { optimization, consolidation } } = surveyModel;
  const options = readingOptions('occupier-insights', id, resolve);
  if (!options) return null;
  const { findings, application, issue } = editorialContent;
  const headline = findings.stages?.headline ?? '';
  const metrics: PublicationMetric[] = [];
  if (optimization !== null) metrics.push({ label: '优化阶段', value: optimization.toFixed(1) + '%' });
  if (consolidation !== null) metrics.push({ label: '整合阶段', value: consolidation.toFixed(1) + '%' });
  metrics.push({ label: '北京看楼建议', value: `${application.industries.length} 类行业` });
  return {
    ...options,
    id, label: issue, periodLabel: issue, title: '中国企业办公需求洞察报告',
    headline, summary: headline + '报告另列三类行业在北京看楼时的核查要点。',
    keywords: [editorialContent.title, '办公整合', '空间优化', '办公选址', '北京选址', ...application.industries.map(row => row.name)],
    coverImageUrl: '/occupier-insights/office-workplace-panorama.webp',
    metrics,
  };
}

export function buildResearchPublications(access: CatalogAccess): ResearchPublicationItem[] {
  const items: ResearchPublicationItem[] = [];
  const visible = new Map<string, ResearchPublicationEdition>();
  if (access.canAccessQuarterly) {
    for (const row of access.quarterlyEditions ?? []) {
      const edition = quarterlyEdition(row, access);
      if (edition) visible.set(edition.id, edition);
    }
  }
  const editions = [...visible.values()].sort((a, b) => b.id.localeCompare(a.id));
  const latest = editions[0];
  if (latest) {
    items.push({
      id: 'beijing-office-quarterly', category: 'quarterly', categoryLabel: '季度研究',
      title: latest.title || quarterlyTitle, summary: latest.summary, href: latest.href,
      periodLabel: latest.periodLabel, featured: true, keywords: [quarterlyTitle, '季报'],
      heroImage: latest.coverImageUrl || '/occupier-insights/office-district.webp',
      heroImageAlt: latest.coverImageUrl ? latest.title : '北京商务区写字楼建筑群',
      metrics: latest.metrics, defaultEditionId: latest.id, editions,
      archiveLinks: editions.filter(ed => ed.versions?.some(v => v.id === 'classic')).map(ed => ({
        label: `${ed.label} 传统演示稿`, href: `/quarterly-research?edition=${ed.id}`,
      })),
    });
  }
  const occupier = occupierEdition(access.resolveVersion);
  if (occupier) {
    items.push({
      id: 'occupier-insights', category: 'insights', categoryLabel: '专题洞察',
      title: occupier.title, summary: occupier.summary, href: occupier.href,
      periodLabel: occupier.periodLabel, featured: !items.length,
      heroImage: occupier.coverImageUrl, heroImageAlt: '企业办公空间场景',
      metrics: occupier.metrics, defaultEditionId: occupier.id, editions: [occupier],
    });
  }
  return items;
}
