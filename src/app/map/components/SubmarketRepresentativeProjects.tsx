import * as React from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { MarketReferencePhoto } from '@/src/components/ui/MarketReferencePhoto';
import { PhotoCreditLine } from '@/src/components/ui/PhotoCreditLine';
import { resolvePhotoCredit, type CompactPhotoCredit } from '@/src/lib/building-photos/attribution';
import { photoSummaries, publicPhotoUrl, type BuildingPhotoSummary } from '@/src/lib/building-photos/model';
import { createReadingContext } from '@/src/utils/readingAuditContext';
import { observeBusinessReading } from '@/src/utils/businessReadingAudit';
import { hasMarketCoordinates, normalizeMapSubmarket, officeGrade } from '../model/marketIdentity';
import type { MarketBuilding } from '../model/marketStatistics';
import { latestFormalMetric, quarterKey } from '../model/quarterlyFacts';
import { marketResearchArrangement, researchCatalogReferences, type ResearchProjectReference } from '../model/submarketResearchArrangement';
import { mapOptionalNumber } from '../model/vacancyMetrics';
import { formalAssetMetric, latestAssetQuarter, RESEARCH_PRODUCTS } from '../model/marketAssetAnalytics';
import { formalQuarterRentEligible, formalQuarterVacancyEligible } from '@/src/lib/marketSamplePolicy';
import { leedDisplayValue } from '@/src/lib/leed-display';
import { useMapObjectReadingState } from '../workspace/continuity';
import { MarketAssetAnalytics } from './MarketAssetAnalytics';
import { RepresentativeBrochureMatrix } from './RepresentativeBrochureMatrix';
import type { ResearchMarketType } from '../model/submarketResearchPresentation';

const gradeNames = { a: '甲级', b: '乙级', park: '产业园', other: '等级未收录' } as const;
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

type Project = {
  id: string;
  name: string;
  grade: keyof typeof gradeNames;
  period: string;
  quarter: number | null;
  area: number;
  rent: number;
  vacancy: number;
  building: MarketBuilding & { photos?: unknown; completion_year?: string | null; leed_certification?: string | null };
};
type Example = { project: Project; role: string; reason: string; detailReason?: string };

function projectRecord(building: MarketBuilding, id: string, grade: Project['grade'], selectedQuarter: number | null = null): Project {
  const fact = (selectedQuarter !== null ? formalAssetMetric(building.metrics, selectedQuarter) : null) ?? latestFormalMetric(building.metrics);
  const area = mapOptionalNumber(fact?.total_area), vacant = mapOptionalNumber(fact?.vacant_area);
  const rate = mapOptionalNumber(fact?.vacancy_rate);
  return {
    id, name: building.name?.trim() || '未命名项目', grade, building,
    period: fact ? `${fact.record_year}Q${fact.record_quarter}` : '',
    quarter: fact ? quarterKey(fact) : null,
    area: mapOptionalNumber(fact?.total_area), rent: mapOptionalNumber(fact?.net_effective_rent),
    vacancy: formalQuarterVacancyEligible(area, vacant) ? vacant / area : rate,
  };
}

/** Keep researched IDs first and fill real product/price/scale gaps without inventing landmark labels. */
export function selectRepresentativeProjects(buildings: readonly MarketBuilding[], submarket: string, curated: readonly Example[] = [], limit = 6): Example[] {
  const target = normalizeMapSubmarket(submarket);
  if (!target) return [];
  const quarter = latestAssetQuarter(buildings, target);
  const eligible = new Map<string, Project>();
  for (const building of buildings) {
    const { id } = building;
    const grade = officeGrade(building.grade);
    if (!id || eligible.has(id) || grade === 'other' || normalizeMapSubmarket(building.submarket) !== target) continue;
    eligible.set(id, projectRecord(building, id, grade, quarter));
  }
  const candidates = [...eligible.values()];
  const compareName = (a: Project, b: Project) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id);
  // Coordinates are a presentation tie-break only. Keep every eligible asset
  // in the median and scale samples, and never discard a curated/unlocated asset.
  // Among otherwise equivalent examples, prefer one that can also be located on the map.
  const compareNavigation = (a: Project, b: Project) =>
    Number(hasMarketCoordinates(b.building)) - Number(hasMarketCoordinates(a.building)) || compareName(a, b);
  const examples: Example[] = [];
  const used = new Set<string>();
  function add(project: Project, role: string, reason: string, detailReason?: string) {
    if (used.has(project.id) || examples.length >= limit) return;
    used.add(project.id);
    examples.push({ project, role, reason, detailReason });
  }
  for (const entry of curated) {
    const project = eligible.get(entry.project.id);
    if (project) {
      const missing = RESEARCH_PRODUCTS.filter(grade => candidates.some(candidate => candidate.grade === grade)
        && !examples.some(example => example.project.grade === grade) && project.grade !== grade).length;
      if (examples.length < limit - missing) add(project, entry.role, entry.reason, entry.detailReason);
    }
  }
  for (const grade of RESEARCH_PRODUCTS) {
    const peers = candidates.filter(project => project.grade === grade);
    if (!peers.length || examples.some(example => example.project.grade === grade)) continue;
    const comparable = peers.filter(project => project.quarter === quarter && formalQuarterRentEligible(project.area, project.rent))
      .sort((a, b) => a.rent - b.rent || compareName(a, b));
    if (comparable.length >= 3) {
      const low = comparable[Math.floor((comparable.length - 1) / 2)].rent;
      const high = comparable[Math.floor(comparable.length / 2)].rent;
      const median = (low + high) / 2;
      const central = comparable.filter(project => project.rent === low || project.rent === high).sort(compareNavigation)[0];
      add(central, gradeNames[grade] + '租金参照', '同级项目租金中位区间', central.period + ' · ' + comparable.length + ' 个同级有效项目，中位数 ' + number.format(median) + ' 元/㎡/月。');
    } else {
      const project = peers.sort((a, b) => Number(b.quarter === quarter) - Number(a.quarter === quarter)
        || Number(b.area > 0) - Number(a.area > 0) || compareNavigation(a, b))[0];
      add(project, gradeNames[grade] + '项目', project.period ? '同类产品参照' : '暂无已发布季度记录');
    }
  }
  for (const grade of RESEARCH_PRODUCTS) {
    const sizes = candidates.filter(project => project.grade === grade && project.quarter === quarter && project.area > 0)
      .sort((a, b) => a.area - b.area || compareName(a, b));
    if (sizes.length < 3 || sizes[0].area === sizes.at(-1)!.area) continue;
    const index = Math.floor((sizes.length - 1) * .75);
    const candidate = sizes.slice(index).find(project => !used.has(project.id));
    if (candidate) add(candidate, '规模参照', gradeNames[grade] + '较大规模项目', candidate.period + ' · 已知面积 ' + number.format(candidate.area) + ' ㎡。');
  }
  return examples;
}

function ProjectPhoto({ project, photos, active, variant }: { project: Project; photos: readonly BuildingPhotoSummary[]; active: boolean; variant: number }) {
  const { id, name, building } = project;
  const root = React.useRef<HTMLDivElement>(null);
  const [image, setImage] = React.useState<{ url: string; photoId: string; credit: CompactPhotoCredit | null; retry?: () => void } | null>(null);
  const [context] = React.useState(() => createReadingContext('map_gallery'));
  React.useEffect(() => {
    if (!active || !photos.length || !root.current) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const load = async () => {
      const { loadStoredBuildingPhoto } = await import('@/src/services/buildingPhotosClient');
      for (const photo of photos) {
        if (controller.signal.aborted) return;
        const access = await loadStoredBuildingPhoto(id, photo.id, controller.signal, 'preview', context);
        if (controller.signal.aborted) return;
        const url = access.previewBlob ? (objectUrl = URL.createObjectURL(access.previewBlob)) : publicPhotoUrl(access.url);
        if (!url) continue;
        const credit = resolvePhotoCredit(access);
        const retry = async () => {
          setImage(null);
          const original = await loadStoredBuildingPhoto(id, photo.id, controller.signal, 'original', context);
          if (controller.signal.aborted) return;
          const originalUrl = publicPhotoUrl(original.url);
          if (originalUrl) setImage({ url: originalUrl, photoId: photo.id, credit: resolvePhotoCredit(original) });
        };
        setImage({ url, photoId: photo.id, credit, retry: () => { void retry().catch(() => {}); } });
        return;
      }
    };
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      void load().catch(() => {});
    }, { rootMargin: '120px' });
    if (observer) observer.observe(root.current);
    else void load().catch(() => {});
    return () => {
      observer?.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, photos, active, context]);
  return <div ref={root} className="submarket-project-photo">
    {active && (image ? (
      <figure className="submarket-project-figure">
        <div className="submarket-project-media">
          {/* eslint-disable-next-line @next/next/no-img-element -- The authenticated preview may be a browser-local blob. */}
          <img src={image.url} alt={`${name}实景`} width={640} height={400} decoding="async" referrerPolicy="no-referrer"
            onError={() => image.retry ? image.retry() : setImage(null)}
            onLoad={() => observeBusinessReading('VIEW_BUILDING_PHOTO', 'map', {
              target_table: 'building_photos', target_id: image.photoId, building_id: id, photo_id: image.photoId, observation: 'displayed',
            }, context)} />
        </div>
        {image.credit && <figcaption className="submarket-project-credit"><PhotoCreditLine credit={image.credit} /></figcaption>}
      </figure>
    ) : <MarketReferencePhoto submarket={building.submarket} grade={building.grade} variant={variant} className="submarket-project-reference" />)}
  </div>;
}

export function SubmarketRepresentativeProjects({ buildings, submarket, onOpen, compact = false, curated, active = true, researchIdentity, marketType, authorizedQuarter, guideProjects = false, analysisExtras, footerActions, showAnalytics = true, headingRef }: {
  buildings: readonly MarketBuilding[];
  submarket: string;
  onOpen: (id: string) => void;
  compact?: boolean;
  curated?: readonly ResearchProjectReference[];
  showAnalytics?: boolean;
  active?: boolean;
  researchIdentity?: string;
  marketType?: ResearchMarketType;
  authorizedQuarter?: number | null;
  guideProjects?: boolean;
  analysisExtras?: React.ReactNode;
  footerActions?: React.ReactNode;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  const curatedExamples = React.useMemo((): Example[] => {
    const entries = curated?.length ? curated : researchCatalogReferences(submarket, buildings);
    const market = normalizeMapSubmarket(submarket);
    const available = new Map(buildings.filter(building => normalizeMapSubmarket(building.submarket) === market)
      .map(building => [building.id, building]));
    return entries.flatMap(entry => {
      const building = available.get(entry.buildingId);
      return building ? [{ ...entry, project: projectRecord(building, entry.buildingId, officeGrade(building.grade)) }] : [];
    });
  }, [buildings, submarket, curated]);
  const limit = Math.max(marketResearchArrangement(submarket)?.maxProjects ?? 6, Math.min(curatedExamples.length, 6));
  const examples = React.useMemo(() => guideProjects && curated?.length && curatedExamples.length > 0 ? curatedExamples
    : selectRepresentativeProjects(buildings, submarket, curatedExamples, limit), [buildings, submarket, curated, curatedExamples, limit, guideProjects]);
  const [analysisOpen, setAnalysisOpen] = useMapObjectReadingState('submarketAnalysisExpanded', researchIdentity ?? submarket, false);
  const hasAnalytics = !compact && showAnalytics;
  const shown = compact ? examples.slice(0, 3) : examples;
  const heading = React.useId();
  return (
    <>
      <section aria-labelledby={heading} className="submarket-section-flow submarket-projects">
        <h3 id={heading} ref={headingRef} tabIndex={-1}>代表性楼宇</h3>
        {!shown.length ? <p className="submarket-muted">暂无可展示的代表项目。</p> : (
          <ul role="list" className="submarket-project-grid" data-count={shown.length} data-compact={compact || undefined}>
            {shown.map(({ project, role, reason }, index) => (
              <li key={project.id} className="submarket-project-row">
                {!compact && <ApprovedProjectPhotos project={project} active={active} variant={index} />}
                <div className="submarket-project-copy">
                  <button type="button" onClick={() => onOpen(project.id)} className="submarket-project-link">
                    <span>{project.name}</span><ArrowUpRight size={16} aria-hidden="true" />
                  </button>
                  <ProjectMarketDetails project={project} role={role} />
                  <ProjectAssetMeta project={project} />
                  {reason && <p className="submarket-project-reason">{reason}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {(hasAnalytics || footerActions) && <footer className="submarket-tools">
        {hasAnalytics && <details className="submarket-tool" open={analysisOpen} onToggle={event => setAnalysisOpen(event.currentTarget.open)}>
          <summary>市场深度分析与区域比较 <ChevronRight size={14} aria-hidden="true" /></summary>
          {analysisOpen && <div className="submarket-tool-content">
            {analysisExtras}
            <RepresentativeBrochureMatrix projects={examples.map(({ project }) => ({ id: project.id, name: project.name }))} identity={researchIdentity ?? submarket} active={active} onOpen={onOpen} />
            <MarketAssetAnalytics key={submarket} buildings={buildings} submarket={submarket} onOpen={onOpen} identity={researchIdentity} active={active} marketType={marketType} authorizedQuarter={authorizedQuarter} />
          </div>}
        </details>}
        {footerActions}
      </footer>}
    </>
  );
}

function ProjectMarketDetails({ project, role }: { project: Project; role: string }) {
  const { period, rent, vacancy } = project;
  const hasRent = rent >= 0;
  const hasVacancy = vacancy >= 0 && vacancy <= 1;
  const hasMetrics = hasRent || hasVacancy;
  return <>
    <p className="submarket-project-identity">
      <span className="submarket-project-grade">{project.building.grade === 'P' || project.building.grade === '超甲级' ? '超甲级' : gradeNames[project.grade]}</span>
      {role && <span className="submarket-role">{role}</span>}
      {hasMetrics && period && <span className="submarket-project-period">{period}</span>}
    </p>
    {hasMetrics && <dl className="submarket-project-market submarket-project-metrics">
      {hasRent && <div>
        <dt>净有效租金</dt>
        <dd><strong>{number.format(rent)}</strong> <span>元/㎡/月</span></dd>
      </div>}
      {hasVacancy && <div>
        <dt>空置率</dt>
        <dd><strong>{number.format(vacancy * 100)}%</strong></dd>
      </div>}
    </dl>}
  </>;
}

function ProjectAssetMeta({ project }: { project: Project }) {
  const { building, area } = project;
  const completion = String(building.completion_year ?? '').trim();
  const leed = leedDisplayValue(building.leed_certification);
  const items = [area > 0 ? number.format(area) + ' ㎡' : '', completion && completion !== '未知' && completion !== '-' ? '竣工 ' + completion : '', leed !== '未提供' ? 'LEED ' + leed : ''].filter(Boolean);
  return items.length ? <p className="submarket-project-meta">{items.join(' · ')}</p> : null;
}

function ApprovedProjectPhotos({ project, active, variant }: { project: Project; active: boolean; variant: number }) {
  const photos = React.useMemo(() => photoSummaries(project.building.photos), [project.building.photos]);
  return <ProjectPhoto key={JSON.stringify([project.id, active, photos])} project={project} photos={photos} active={active} variant={variant} />;
}
