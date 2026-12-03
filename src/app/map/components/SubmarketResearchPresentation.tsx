import type { ReactNode } from 'react';
import {
  AlertCircle, Banknote, BarChart3, BriefcaseBusiness, Building, Building2, CalendarClock, CheckCircle2,
  Coffee, Compass, Hotel, Landmark, Layers, MapPin, PieChart, ShoppingBag, Sparkles, TrainFront,
  Trees, TrendingUp, UtensilsCrossed, type LucideIcon,
} from 'lucide-react';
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

const metricIcons: Partial<Record<string, LucideIcon>> = {
  rent: Banknote, vacancy: PieChart, stock: Building2, future: CalendarClock,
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
      {items.map(item => {
        const Icon = metricIcons[item.key] ?? BarChart3;
        return <div key={item.key} data-metric={item.key}>
          <dt><Icon size={15} strokeWidth={1.75} aria-hidden="true" /><span>{item.label}</span></dt>
          <dd className="submarket-kpi-reading">{item.value != null && Number.isFinite(item.value) ? <>
            {item.approximate && <span>约 </span>}<strong>{researchNumber(item.value, item.precision ?? 1)}</strong><span className="submarket-kpi-unit"> {item.unit}</span>
          </> : <span>未收录</span>}</dd>
          {item.context && <dd className="submarket-muted submarket-kpi-note">{item.context}</dd>}
        </div>;
      })}
    </dl>
  </section>;
}

const metroColors: Partial<Record<string, string>> = {
  '1号线': '#A4343A', 八通线: '#A4343A',
  '2号线': '#004B87', '4号线': '#008C95', 大兴线: '#008C95',
  '5号线': '#AA0061', '6号线': '#B58500', '7号线': '#F5A623',
  '8号线': '#009B77', '9号线': '#84BD00', '10号线': '#0092BC',
  '13号线': '#D4B400', '14号线': '#CA7A6F', '15号线': '#653279',
  '16号线': '#6BA539', '17号线': '#00A9A9', '19号线': '#C882B4', '28号线': '#4E7D8C',
  昌平线: '#D986BA', 亦庄线: '#D0006F', 房山线: '#D86018',
  首都机场线: '#8E7CA6', 大兴机场线: '#0049A5', S1线: '#A45A2A', 西郊线: '#D22630',
};

function metroColor(tag: string) {
  const line = tag.match(/^\s*(?:地铁\s*)?(\d+\s*号线|S1线|[\p{Script=Han}]+?线)/u)?.[1].replace(/\s+/g, '');
  return (line && metroColors[line]) || '#525e6a';
}

export function GuideTags({ tags, label, variant = 'inline' }: {
  tags: readonly string[]; label: string; variant?: 'inline' | 'stations' | 'industry' | 'tenants';
}) {
  return tags.length > 0 && <ul role="list" className="submarket-tags" aria-label={label} data-variant={variant}>
    {tags.map((tag, index) => <li key={index}>
      {variant === 'stations' && <span className="submarket-metro-dot" style={{ backgroundColor: metroColor(tag) }} aria-hidden="true" />}
      {variant === 'tenants' && <Building size={15} strokeWidth={1.75} aria-hidden="true" />}
      <span>{tag}</span>
    </li>)}
  </ul>;
}

function GuideList({ items, icon: Icon }: { items: readonly string[]; icon: LucideIcon }) {
  return <ul role="list" className="submarket-guide-list">{items.map((item, index) => <li key={index}>
    <Icon size={15} strokeWidth={1.75} aria-hidden="true" /><span>{item}</span>
  </li>)}</ul>;
}

function amenityIcon(text: string): LucideIcon {
  if (/商业|购物|商场|零售/.test(text)) return ShoppingBag;
  if (/餐饮|美食/.test(text)) return UtensilsCrossed;
  if (/酒店/.test(text)) return Hotel;
  if (/公园|绿地|河|湖/.test(text)) return Trees;
  if (/医疗|文化|会展|体育/.test(text)) return Landmark;
  return Sparkles;
}

export function SubmarketGuide({ name, guide, compact }: { name: string; guide: SubmarketGuideV2['guide']; compact: boolean }) {
  const { location, industry, amenities, selectionAdvice } = guide;
  if (compact) return <section className="submarket-guide-copy submarket-compact-guide">
    <h3>认识 {name}</h3>
    <GuideTags tags={location.metroLines} label="地铁线路" variant="stations" />
    <GuideTags tags={industry.industries} label="核心产业" variant="industry" />
    <GuideTags tags={industry.representativeTenants.slice(0, 4)} label="代表企业" variant="tenants" />
    {selectionAdvice.suitableFor[0] && <p>{selectionAdvice.suitableFor[0]}可重点考虑。</p>}
  </section>;
  return <section className="submarket-section-flow">
    <h3>认识这个商圈</h3>
    <div className="submarket-guide-grid">
      <div className="submarket-guide-facts">
        <article>
          <h4 className="submarket-guide-heading"><span className="submarket-guide-anchor"><MapPin size={16} strokeWidth={1.75} aria-hidden="true" /></span>区位与交通</h4>
          <div className="submarket-guide-copy">
            <p>{location.boundary}</p>
            <GuideTags tags={location.metroLines} label="地铁线路" variant="stations" />
            {!!location.stations.length && <p className="submarket-stations">
              <TrainFront size={15} strokeWidth={1.75} aria-hidden="true" />
              <span><strong>主要站点</strong> {location.stations.join('、')}</span>
            </p>}
            <p>{location.commute}</p>
          </div>
        </article>
        <article>
          <h4 className="submarket-guide-heading"><span className="submarket-guide-anchor"><BriefcaseBusiness size={16} strokeWidth={1.75} aria-hidden="true" /></span>产业与代表企业</h4>
          <div className="submarket-guide-copy">
            <p>{industry.summary}</p>
            <GuideTags tags={industry.industries} label="核心产业" variant="industry" />
            <GuideTags tags={industry.representativeTenants} label="代表企业" variant="tenants" />
          </div>
        </article>
        <article>
          <h4 className="submarket-guide-heading"><span className="submarket-guide-anchor"><Coffee size={16} strokeWidth={1.75} aria-hidden="true" /></span>商务氛围与配套</h4>
          <div className="submarket-guide-copy">
            <p>{amenities.summary}</p>
            {!!amenities.highlights.length && <ul role="list" className="submarket-guide-list">
              {amenities.highlights.map((item, index) => {
                const divider = item.indexOf('：');
                const Icon = amenityIcon(divider > 0 ? item.slice(0, divider) : item);
                return <li key={index}>
                  <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span>{divider > 0 ? <><strong>{item.slice(0, divider)}</strong> {item.slice(divider + 1)}</> : item}</span>
                </li>;
              })}
            </ul>}
          </div>
        </article>
      </div>
      <article className="submarket-selection submarket-guide-copy">
        <h4 className="submarket-guide-heading"><Compass size={18} strokeWidth={1.75} aria-hidden="true" />选址参考</h4>
        {!!selectionAdvice.suitableFor.length && <div className="submarket-selection-group"><strong>适合入驻</strong><GuideList items={selectionAdvice.suitableFor} icon={CheckCircle2} /></div>}
        {!!selectionAdvice.considerations.length && <div className="submarket-selection-group" data-kind="caution"><strong>选址注意</strong><GuideList items={selectionAdvice.considerations} icon={AlertCircle} /></div>}
      </article>
    </div>
  </section>;
}

const highlightKinds = {
  supply: { label: '供应', icon: Layers },
  demand: { label: '需求', icon: TrendingUp },
  outlook: { label: '展望', icon: Compass },
} as const;

export function SubmarketHighlights({ highlights }: { highlights: SubmarketGuideV2['highlights'] }) {
  return <section className="submarket-section-flow submarket-chapter">
    <h3>近期市场动态</h3>
    <div className="submarket-highlights" data-count={highlights.length}>
      {highlights.map((item, index) => {
        const { icon: Icon, label } = highlightKinds[item.kind];
        return <article className="submarket-guide-copy" key={index}>
          <span className="submarket-brief-label" data-kind={item.kind}><Icon size={13} strokeWidth={1.75} aria-hidden="true" />{label}</span>
          <h4>{item.title}</h4>
          <p>{item.body}</p>
        </article>;
      })}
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
