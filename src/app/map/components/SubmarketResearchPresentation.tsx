import type { ReactNode } from 'react';
import type { SubmarketGuideV2 } from '../model/submarketIntelligence';
import type { SubmarketResearchPresentation } from '../model/submarketResearchPresentation';
import { researchNumber } from '../model/submarketResearch';

export type ResearchCoreMetric = {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  precision?: number;
  context?: ReactNode;
  approximate?: boolean;
};

export function ResearchCoreMetrics({ items, scope, measured, label = '市场核心指标' }: {
  items: readonly ResearchCoreMetric[];
  scope?: string;
  measured?: boolean;
  label?: string;
}) {
  return <section className="submarket-core" aria-label={label} data-workspace-summary={measured || undefined}>
    {scope && <p className="submarket-muted">{scope}</p>}
    <dl className="submarket-kpis" data-count={items.length}>
      {items.map(item => <div key={item.key} data-metric={item.key}>
        <dt>{item.label}</dt>
        <dd className="submarket-kpi-reading">{item.value != null && Number.isFinite(item.value) ? <>
          {item.approximate && <span>约 </span>}<strong>{researchNumber(item.value, item.precision ?? 1)}</strong><span className="submarket-kpi-unit"> {item.unit}</span>
        </> : <span>未收录</span>}</dd>
        {item.context && <dd className="submarket-muted submarket-kpi-note">{item.context}</dd>}
      </div>)}
    </dl>
  </section>;
}

export function GuideTags({ tags, label, variant = 'inline' }: {
  tags: readonly string[]; label: string; variant?: 'inline' | 'stations' | 'industry';
}) {
  return tags.length > 0 && <ul role="list" className="submarket-tags" aria-label={label} data-variant={variant}>
    {tags.map((tag, index) => <li key={index}>{tag}</li>)}
  </ul>;
}

function GuideList({ items }: { items: readonly string[] }) {
  return items.length > 0 && <ul role="list" className="submarket-guide-list">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>;
}

export function SubmarketGuide({ name, guide, compact }: { name: string; guide: SubmarketGuideV2['guide']; compact: boolean }) {
  const { location, industry, amenities, selectionAdvice } = guide;
  if (compact) return <section className="submarket-guide-copy submarket-compact-guide">
    <h3>认识 {name}</h3>
    <GuideTags tags={location.metroLines} label="地铁线路" variant="stations" />
    <GuideTags tags={industry.industries} label="核心产业" variant="industry" />
    {!!industry.representativeTenants.length && <p className="submarket-muted">代表企业：{industry.representativeTenants.slice(0, 4).join('、')}</p>}
    {selectionAdvice.suitableFor[0] && <p>{selectionAdvice.suitableFor[0]}可重点考虑。</p>}
  </section>;
  return <section className="submarket-section-flow">
    <h3>认识这个商圈</h3>
    <div className="submarket-guide-grid">
      <div className="submarket-guide-facts">
        <article>
          <h4>区位与交通</h4>
          <div className="submarket-guide-copy">
            <p>{location.boundary}</p>
            <GuideTags tags={location.metroLines} label="地铁线路" variant="stations" />
            {!!location.stations.length && <p><strong>主要站点</strong> {location.stations.join('、')}</p>}
            <p>{location.commute}</p>
          </div>
        </article>
        <article>
          <h4>产业与代表企业</h4>
          <div className="submarket-guide-copy">
            <p>{industry.summary}</p>
            <GuideTags tags={industry.industries} label="核心产业" variant="industry" />
            {!!industry.representativeTenants.length && <p><strong>代表企业</strong> {industry.representativeTenants.join('、')}</p>}
          </div>
        </article>
        <article>
          <h4>商务氛围与配套</h4>
          <div className="submarket-guide-copy">
            <p>{amenities.summary}</p>
            {!!amenities.highlights.length && <ul role="list" className="submarket-guide-list">
              {amenities.highlights.map((item, index) => {
                const divider = item.indexOf('：');
                return <li key={index}>{divider > 0
                  ? <><strong>{item.slice(0, divider)}</strong> {item.slice(divider + 1)}</>
                  : item}</li>;
              })}
            </ul>}
          </div>
        </article>
      </div>
      <article className="submarket-selection submarket-guide-copy">
        <h4>选址参考</h4>
        {!!selectionAdvice.suitableFor.length && <div className="submarket-selection-group"><strong>适合入驻</strong><GuideList items={selectionAdvice.suitableFor} /></div>}
        {!!selectionAdvice.considerations.length && <div className="submarket-selection-group" data-kind="caution"><strong>选址注意</strong><GuideList items={selectionAdvice.considerations} /></div>}
      </article>
    </div>
  </section>;
}

const highlightLabels = { supply: '供应', demand: '需求', outlook: '展望' } as const;

export function SubmarketHighlights({ highlights }: { highlights: SubmarketGuideV2['highlights'] }) {
  return <section className="submarket-section-flow submarket-chapter">
    <h3>近期市场动态</h3>
    <div className="submarket-highlights" data-count={highlights.length}>
      {highlights.map((item, index) => <article className="submarket-guide-copy" key={index}>
        <span className="submarket-brief-label" data-kind={item.kind}>{highlightLabels[item.kind]}</span>
        <h4>{item.title}</h4>
        <p>{item.body}</p>
      </article>)}
    </div>
  </section>;
}

export function SubmarketRegionalNotes({ notes }: { notes: SubmarketResearchPresentation['regionalNotes'] }) {
  if (!notes.length) return null;
  return <section className="submarket-guide-copy">
    <h3>区域特点与动态</h3>
    <div className="submarket-regional-notes">
      {notes.map((item, index) => <article className="submarket-guide-copy" key={index}>
        <h4>{item.title}{item.planned && '（规划）'}</h4>
        <GuideTags tags={item.lines ?? []} label="地铁线路" variant="stations" /><p>{item.body}</p>
      </article>)}
    </div>
  </section>;
}
