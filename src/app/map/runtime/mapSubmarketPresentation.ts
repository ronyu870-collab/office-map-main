import type { BubbleMarketSummary } from './mapSubmarketOverview';
import type { RenderMode } from '../model/mapDomain';
import { markerTextColor } from './mapMarkerContrast';
import { MIN_RESEARCH_MARKET_SAMPLES } from '../model/submarketMarketTrend';

/** Sequential quantity scale. Color describes magnitude, never market quality. */
export const SUBMARKET_COLORS = ['#536f83', '#416480', '#2e5372', '#193e5b'] as const;
export const SUBMARKET_PROJECT_COLOR = '#245b78';
export const SUBMARKET_PARK_COLOR = '#885b3e';
export const SUBMARKET_NEUTRAL = '#596b78';
export const SUBMARKET_VACANCY_COLORS = ['#4f7968', '#786d43', '#995d43', '#884851'] as const;
export const SUBMARKET_LEED_COLORS = ['#536f83', '#527666', '#3f6c55', '#285640'] as const;
export function submarketScale(mode: RenderMode) {
  return mode === 'vacancy' ? SUBMARKET_VACANCY_COLORS : mode === 'leed' ? SUBMARKET_LEED_COLORS : SUBMARKET_COLORS;
}

export function submarketColor(mode: RenderMode, rent: number | null, vacancy: number | null, leed: number | null, parkOnly = false): string {
  if (mode === 'default') {
    if (rent == null && vacancy == null) return SUBMARKET_NEUTRAL;
    return parkOnly ? SUBMARKET_PARK_COLOR : SUBMARKET_PROJECT_COLOR;
  }
  const value = mode === 'rent' ? rent : mode === 'vacancy' ? vacancy : leed;
  if (value == null || !Number.isFinite(value)) return SUBMARKET_NEUTRAL;
  const steps = mode === 'rent' ? [100, 200, 300] : mode === 'vacancy' ? [10, 20, 30] : [20, 40, 60];
  return submarketScale(mode)[steps.filter(step => value >= step).length];
}

/** Display regional metrics only once they meet the research sample minimum. */
export function createSubmarketBubble({ name, summary, mode = 'default', leed = null, selected = false }: {
  name: string; summary?: BubbleMarketSummary; mode?: RenderMode;
  leed?: number | null; selected?: boolean;
}): HTMLButtonElement {
  const bubble = document.createElement('button');
  bubble.type = 'button';
  bubble.className = 'map-submarket-bubble';
  bubble.dataset.submarket = name;
  bubble.dataset.renderMode = mode;
  bubble.setAttribute('aria-pressed', String(selected));
  const offices = summary?.officeCount ?? 0;
  const parks = summary?.parkCount ?? 0;
  const ungraded = summary?.projectCount || summary?.otherCount || 0;
  const officeGrade = summary?.gradeACount && summary.gradeBCount ? '甲乙级' : summary?.gradeACount ? '甲级' : '乙级';
  const parkOnly = !offices && parks > 0;
  const mixed = offices > 0 && parks > 0;
  const count = mixed ? `${officeGrade} ${offices} · 园区 ${parks}`
    : offices ? `${officeGrade} ${offices} 个` : parks ? `产业园 ${parks} 个` : ungraded ? `办公项目 ${ungraded} 个` : '区域资料';
  const facts = parkOnly ? summary?.parkFacts : summary;
  const rentSamples = facts?.rentSampleCount ?? 0;
  const vacancySamples = facts?.vacancySampleCount ?? 0;
  const rent = rentSamples >= MIN_RESEARCH_MARKET_SAMPLES ? facts?.rent ?? null : null;
  const vacancy = vacancySamples >= MIN_RESEARCH_MARKET_SAMPLES ? facts?.vacancyPct ?? null : null;
  const rentText = rent == null ? null : `¥${rent.toFixed(1)}`;
  const vacancyText = vacancy == null ? null : `${vacancy.toFixed(1)}%`;
  const certification = summary?.leedFacts;
  const leedPercent = certification ? certification.percent : leed;
  const leedText = leedPercent != null ? `LEED ${leedPercent.toFixed(0)}%`
    : certification && certification.unknown < certification.total ? `已认证 ${certification.certified} 个` : null;
  const hasStock = offices > 0 || parks > 0 || ungraded > 0;
  bubble.dataset.factState = !hasStock ? 'profile' : parkOnly ? 'park' : rentText || vacancyText ? 'observed' : 'not-recorded';
  bubble.dataset.productScope = parkOnly ? 'park' : 'office';
  const color = hasStock ? submarketColor(mode, rent, vacancy, leedPercent, parkOnly) : SUBMARKET_NEUTRAL;
  bubble.style.setProperty('--sm-accent', color);
  bubble.style.setProperty('--sm-foreground', markerTextColor(color));
  const add = (parent: HTMLElement, className: string, text: string) => {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    parent.append(span);
    return span;
  };
  const heading = add(bubble, 'map-submarket-bubble__name', name);
  if (name === '通惠河传媒走廊') {
    heading.replaceChildren(document.createTextNode('通惠河'), document.createElement('br'), document.createTextNode('传媒走廊'));
  }

  const missingActiveMetric = (mode === 'rent' && rentText == null) || (mode === 'vacancy' && vacancyText == null);
  const metrics = mode === 'leed' ? [leedText]
    : missingActiveMetric ? []
    : mode === 'vacancy' ? [vacancyText, rentText] : [rentText, vacancyText];
  const values = hasStock ? metrics.filter((value): value is string => value !== null) : [];
  if (values.length) {
    const line = document.createElement('span');
    line.className = 'map-submarket-bubble__metrics';
    values.forEach((value, index) => {
      if (index) add(line, 'map-submarket-bubble__sep', '·');
      add(line, index ? 'map-submarket-bubble__secondary' : 'map-submarket-bubble__primary', value);
    });
    bubble.append(line);
  } else if (!hasStock) bubble.classList.add('map-submarket-bubble--name-only');
  const countLine = add(bubble, 'map-submarket-bubble__count', count);
  if (mixed) {
    countLine.classList.add('map-submarket-bubble__count--mixed');
    countLine.replaceChildren();
    add(countLine, 'map-submarket-bubble__count-item', `${officeGrade} ${offices}`);
    add(countLine, 'map-submarket-bubble__count-item', `园区 ${parks}`);
  }

  const fact = (label: string, value: number | null | undefined, unit: string, samples: number) =>
    value == null ? `${label}未收录` : `${label}${value.toFixed(1)}${unit}（${samples === 1 ? '单项目观测' : `${samples} 个有效样本`}）`;
  const leedStatus = leedPercent != null ? leedText : leedText == null ? '认证未收录' : null;
  const coverage = certification ? `，已确认认证 ${certification.certified} 个，明确未认证 ${certification.negative} 个，未收录 ${certification.unknown} 个，共 ${certification.total} 个` : '';
  const certificationDescription = mode === 'leed' ? `${leedStatus ? '，' + leedStatus : ''}${coverage}` : '';
  if (rentSamples === 1 || vacancySamples === 1) bubble.dataset.sampleQuality = 'single';
  const description = `${name}，${count}，${fact(`${parkOnly ? '园区' : offices ? officeGrade : ''}净有效租金`, facts?.rent, '元/平方米/月', rentSamples)}，${fact('空置率', facts?.vacancyPct, '%', vacancySamples)}${certificationDescription}`;
  bubble.title = description;
  bubble.setAttribute('aria-label', `查看${description}子市场介绍`);
  return bubble;
}
