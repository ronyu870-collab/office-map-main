import { isResearchEdition, LATEST_RESEARCH_EDITION } from '@/src/config/quarterlyResearch';
import { publicationUnits, quadrantAreas, type PublicationUnit } from '@/src/lib/quarterly-research/readingView';

export const readingPaths = {
  quarterly: '/quarterly-research/v3',
  history: '/quarterly-research/v3/history',
  occupier: '/occupier-insights/v3',
  quarterlyCompare: '/quarterly-research/compare/readings',
  occupierCompare: '/occupier-insights/compare',
} as const;
export type ReadingKind = keyof typeof readingPaths;
export const quarterlySections = [
  'scene-overview', 'scene-history', 'scene-spatial', 'scene-matrix', 'scene-outlook', 'scene-appendix',
] as const;
export const occupierSections = [
  'oi-opening', 'oi-demand', 'oi-location', 'oi-risk', 'oi-playbook', 'scene-appendix',
] as const;

const bookmarks = new Map([
  ['report-top', 'oi-opening'], ['stages', 'oi-opening'], ['sample', 'scene-appendix'],
  ['factors', 'oi-demand'], ['priorities', 'oi-demand'], ['industry', 'oi-demand'],
  ['location', 'oi-location'], ['ecosystem', 'oi-location'], ['portfolio', 'oi-location'],
  ['workplace', 'oi-risk'], ['sustainability', 'oi-risk'], ['cost', 'oi-risk'],
  ['readiness', 'oi-risk'], ['advisors', 'oi-risk'], ['evolution', 'oi-playbook'],
  ['options', 'oi-playbook'], ['visits', 'checklist'], ['checklist', 'checklist'],
]);

const choices = (...values: string[]) => (value: string) => values.includes(value);
function sectionOf(kind: ReadingKind, value: string) {
  if (kind === 'history') return ['history-overview', 'history-trends'].includes(value) ? value : undefined;
  if (value === 'sources') return 'scene-appendix';
  if (kind === 'occupier' || kind === 'occupierCompare') {
    return choices(...occupierSections)(value) ? value : bookmarks.get(value);
  }
  if (value === 'scene-supply') return 'scene-history';
  return choices(...quarterlySections)(value) ? value : undefined;
}

// 项目号由区域、可选地块、名称组成。保留名称中的中文标点，拒绝嵌套地址及任意参数。
export function validReadingProject(id: string) {
  return id.length <= 256 && id.trim() === id
    && /^(?:(?:cbd|lize):[A-Za-z0-9.-]{1,32}:|canal:)[\p{L}\p{N}][\p{L}\p{N} .·、，。；：:（）()《》【】「」“”‘’&+＆﹣—–_-]*$/u.test(id)
    && !/(?:https?|data|blob|javascript|file):/i.test(id);
}

const checkIds = [...Array.from({ length: 3 }, (_, i) => 'visit-' + i),
  ...Array.from({ length: 6 }, (_, i) => 'criteria-' + i)];
const isArea = choices(...quadrantAreas);
const isFlag = choices('0', '1');
const quarterly = {
  edition: isResearchEdition, area: choices(...quadrantAreas.slice(1)), peer: choices(...quadrantAreas.slice(1)), zone: choices('cbd', 'lize', 'canal'),
  project: validReadingProject, appendix: isFlag,
  chart: choices('supply', 'rent-vacancy', 'regional', 'industry', 'forecast', 'projects'),
  tab: choices('gradeA', 'gradeB', 'stock'), scope: choices('a', 'ab'),
};
const occupier = {
  industry: choices('0', '1', '2'), strategy: choices('0', '1', '2'), appendix: isFlag,
  check: (value: string) => value.length <= 160 && value.split(',').every(id => checkIds.includes(id)),
};
const comparison = { view: choices('both', 'reading', 'other'), swap: isFlag };
const historyFilters = {
  ...quarterly, from: choices(...quarterlySections), region: isArea,
  point: (value: string) => /^20\d\dQ[1-4]$/.test(value),
  metric: choices('rent', 'vacancy', 'stock', 'absorption', 'supply'),
};
const validators = {
  quarterly, history: historyFilters, occupier,
  quarterlyCompare: { ...quarterly, ...comparison, against: choices('classic', 'current') },
  occupierCompare: { ...occupier, ...comparison },
};

export type ReadingState = Partial<Record<
  keyof typeof historyFilters | keyof typeof occupier | keyof typeof comparison | 'section' | 'against' | 'unit', string
>>;

export function readingKindForPath(pathname: string) {
  return (Object.keys(readingPaths) as ReadingKind[]).find(key => readingPaths[key] === pathname);
}

function single(params: URLSearchParams, key: string) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : '';
}

/** 分享、返回与浏览器恢复均只从当前页面允许的字段重新构造阅读状态。 */
export function parseReadingState(kind: ReadingKind, input: string | URL | URLSearchParams): ReadingState {
  let url: URL | URLSearchParams;
  try {
    url = typeof input === 'string'
      ? new URL(/^(?:[/?#]|https?:\/\/)/.test(input) ? input : '?' + input, 'https://reader.invalid')
      : input;
  } catch { return {}; }
  const params = url instanceof URLSearchParams ? url : url.searchParams;
  const hash = url instanceof URLSearchParams ? '' : url.hash.slice(1);
  const state: ReadingState = {};
  const section = sectionOf(kind, hash) ?? sectionOf(kind, single(params, 'section'));
  if (section) state.section = section;
  for (const [key, validate] of Object.entries(validators[kind])) {
    const value = single(params, key);
    if (value && validate(value)) state[key as keyof ReadingState] = value;
  }
  if (kind === 'quarterly' || kind === 'quarterlyCompare') {
    const unit = single(params, 'unit');
    if (Object.hasOwn(publicationUnits, unit) && publicationUnits[unit as PublicationUnit].section === section) {
      state.unit = unit;
      delete state.chart;
    }
  }
  if (state.section === 'scene-appendix') state.appendix = '1';
  if (state.check) {
    const checked = new Set(state.check.split(','));
    state.check = checkIds.filter(id => checked.has(id)).join(',');
  }
  if (state.project) {
    const zone = state.project.split(':')[0];
    if (state.zone && zone !== state.zone) delete state.project;
    else state.zone = zone;
  }
  if (state.area === state.peer) delete state.peer;
  if (state.region && state.region !== '全市' && (state.metric === 'supply' || state.metric === 'absorption')) {
    delete state.metric;
  }
  if (state.point && (state.point < '2019Q1' || state.point > (state.edition ?? LATEST_RESEARCH_EDITION))) delete state.point;
  return state;
}

export function readingHref(kind: ReadingKind, values: ReadingState) {
  const raw = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) raw.set(key, value);
  const clean = parseReadingState(kind, raw);
  const hash = (kind === 'occupier' || kind === 'occupierCompare') && clean.section ? '#' + clean.section : '';
  if (hash) delete clean.section;
  const search = new URLSearchParams(clean);
  return readingPaths[kind] + (search.size ? '?' + search : '') + hash;
}

export function cleanReadingHref(url: URL) {
  const kind = readingKindForPath(url.pathname);
  return kind ? readingHref(kind, parseReadingState(kind, url)) : null;
}

export function historyReadingHref(state: ReadingState) {
  return readingHref('history', { ...state, from: state.section ?? 'scene-history', section: undefined });
}

export function returnToQuarterlyHref(state: ReadingState) {
  return readingHref('quarterly', { ...state, section: state.from ?? 'scene-history' });
}
