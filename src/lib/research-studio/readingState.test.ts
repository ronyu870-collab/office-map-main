import { describe, expect, it } from 'vitest';
import { publicationUnits, publicationView, quarterlyReadingHref, researchView, type PublicationUnit } from '@/src/lib/quarterly-research/readingView';
import { buildOfficialReport } from '@/src/lib/quarterly-research/reading/officialReport';
import {
  cleanReadingHref, historyReadingHref, parseReadingState, readingHref, returnToQuarterlyHref,
  validReadingProject,
} from './readingState';

describe('阅读位置与分享链接', () => {
  it.each(Object.keys(publicationUnits) as PublicationUnit[])('新版单图 %s 经原图链接与阅读分享无损往返', unit => {
    const filters: Record<string, string> = {};
    if (unit === 'forecast') filters.scope = 'ab';
    if (['vacancy', 'absorption', 'scatter'].includes(unit)) filters.area = '金融街';
    if (unit === 'scatter') filters.peer = 'CBD';
    const view = publicationView(unit, filters);
    for (const edition of ['2026Q2', '2026Q3']) {
      const href = quarterlyReadingHref(edition, view);
      const url = new URL(href, 'https://site.invalid');
      expect(url.searchParams.get('unit')).toBe(unit);
      expect(url.searchParams.has('chart')).toBe(false);
      expect(researchView('publication', url.search)).toEqual(view);
      expect(researchView('publication', href)).toEqual(view);
      url.searchParams.set('chart', unit === 'industry' ? 'supply' : 'industry');
      expect(researchView('publication', url.search)).toEqual(view);
      const state = parseReadingState('quarterly', url);
      expect(state).toEqual({ edition, section: view.section, unit, ...filters });
      expect(researchView('publication', cleanReadingHref(url)!)).toEqual(view);
      expect(parseReadingState('history', href).unit).toBeUndefined();
    }
  });

  it('无单图标识、重复标识或章节冲突不得引用，旧阅读位置仍可恢复', () => {
    for (const query of ['?section=scene-outlook&chart=forecast', '?section=scene-history&unit=supply&unit=rent-vacancy',
      '?section=scene-matrix&unit=vacancy']) expect(() => researchView('publication', query)).toThrow();
    expect(parseReadingState('quarterly', '?section=scene-outlook&unit=vacancy&chart=forecast')).toEqual({
      section: 'scene-outlook', chart: 'forecast',
    });
  });

  it.each(['2026Q2', '2026Q3'] as const)('完整保留 %s 的原始项目号、冒号和中文标点', async edition => {
    const { projects } = await buildOfficialReport(edition);
    const items = [...projects.cbd.items, ...projects.lize.items, ...projects.canal.items];
    expect(items.length).toBeGreaterThan(3);
    for (const item of items) {
      const input = { edition, zone: item.zone, section: 'scene-outlook', chart: 'projects', project: item.id };
      expect(parseReadingState('quarterly', readingHref('quarterly', input)), item.id).toEqual(input);
    }
    const long = 'cbd:Z-3:中金、普洛斯、香港置地（' + '国际金融'.repeat(14) + '）';
    expect(parseReadingState('quarterly', readingHref('quarterly', { project: long }))).toEqual({ zone: 'cbd', project: long });
  });

  it.each(['lize:3:', 'canal:blob:address', 'cbd:Z-3:data:text', 'cbd:Z-3:https://site', 'canal:地址?preview=1',
    'canal:项目#来源', 'canal:项目\n', 'cbd:1:' + '甲'.repeat(256), 'other:2:大厦', 'canal:%2F'])('拒绝异常项目号 %s', id => {
    expect(validReadingProject(id)).toBe(false);
  });

  it('分享只保留单值和页面允许的字段，区域与项目冲突时不拼接错误项目', () => {
    const params = new URLSearchParams({
      section: 'scene-outlook', zone: 'lize', project: 'canal:项目', area: 'CBD', peer: 'CBD',
      access_token: 'example', preview: '1', account: 'sample', impersonation: 'sample',
      photo: 'blob:temp', url: 'https://example.com/photo?signature=sample', edition: '2026Q2', against: 'current',
    });
    params.append('edition', '2026Q3');
    expect(parseReadingState('quarterly', params)).toEqual({ section: 'scene-outlook', zone: 'lize', area: 'CBD' });
    expect(readingHref('quarterly', Object.fromEntries(params))).toBe(
      '/quarterly-research/v3?section=scene-outlook&edition=2026Q3&area=CBD&zone=lize');
    expect(parseReadingState('quarterly', 'https://[')).toEqual({});
    expect(cleanReadingHref(new URL('https://site.invalid/unknown?edition=2026Q2'))).toBeNull();
  });

  it('历史窗口保留来处及正式图表选择，超出披露期间的观察点不能写入', () => {
    const original = { edition: '2026Q2', section: 'scene-matrix', area: 'CBD', peer: '丽泽', scope: 'ab' };
    const history = parseReadingState('history', historyReadingHref(original) + '&region=CBD&point=2026Q3&metric=rent');
    expect(history).toEqual({ ...original, section: undefined, from: 'scene-matrix', region: 'CBD', metric: 'rent' });
    expect(parseReadingState('quarterly', returnToQuarterlyHref(history))).toEqual(original);
    expect(parseReadingState('history', '?region=CBD&metric=supply')).toEqual({ region: 'CBD' });
    expect(parseReadingState('history', '?region=全市&metric=absorption')).toEqual({ region: '全市', metric: 'absorption' });
    expect(parseReadingState('quarterly', '?area=全市&peer=CBD')).toEqual({ peer: 'CBD' });
    expect(parseReadingState('history', '?point=2018Q4&from=/map')).toEqual({});
    expect(parseReadingState('history', '?point=2019Q1&region=全市')).toEqual({ point: '2019Q1', region: '全市' });
  });

  it.each(['#sources', '#scene-appendix', '?section=sources', '#sample'])('%s 自动打开专题附录', href => {
    expect(parseReadingState('occupier', href)).toEqual({ section: 'scene-appendix', appendix: '1' });
  });

  it('清单独立于附录，选择去重后顺序固定', () => {
    const state = parseReadingState('occupier', '?check=criteria-2,visit-1,visit-1&industry=2&strategy=3&section=sources#checklist');
    expect(state).toEqual({ section: 'checklist', check: 'visit-1,criteria-2', industry: '2' });
    expect(readingHref('occupier', state)).toBe('/occupier-insights/v3?industry=2&check=visit-1%2Ccriteria-2#checklist');
    expect(parseReadingState('occupier', '?check=criteria-6&industry=01&tab=stock')).toEqual({});
  });

  it('对照页保留布局与所选版本，单独打开时去掉对照设置', () => {
    const state = { edition: '2026Q3', against: 'classic', view: 'other', swap: '1', section: 'scene-history' };
    expect(parseReadingState('quarterlyCompare', readingHref('quarterlyCompare', state))).toEqual(state);
    expect(readingHref('quarterly', state)).toBe('/quarterly-research/v3?section=scene-history&edition=2026Q3');
    expect(parseReadingState('occupierCompare', '?view=both&against=classic&swap=1#checklist')).toEqual({
      view: 'both', swap: '1', section: 'checklist',
    });
  });
});
