import type { SlideContent, SourceReference } from '../contracts/content';

function sourceName(source: SourceReference, english: boolean) {
  if (source.kind !== 'record' || source.visual) return source.label;
  if (source.recordId?.startsWith('workspace:'))
    return english ? 'Includes editorial additions. Internal reference only.' : '含人工补充，仅供内部参考';
  if (source.label.startsWith('已授权正式数据库 · '))
    return english ? 'Official database' : '正式数据库';
  return source.label;
}

export function sourceCaption(content: SlideContent, english = content.locale.startsWith('en')) {
  const labels = [...new Set(content.sources.map(source => sourceName(source, english)))];
  const maps = content.sources.filter(source => source.visual?.kind === 'map');
  const observedDates = [...new Set(maps.flatMap(source => source.dataAsOf ? [source.dataAsOf] : []))];
  const period = maps.length === content.sources.length && observedDates.length === 1 && observedDates[0] === content.dataAsOf
    ? null : content.dataAsOf ? `${english ? 'As of' : '期间'} ${content.dataAsOf}`
      : english ? 'Data date unknown' : '数据截至日未知';
  const observation = observedDates.length
    ? `${english ? 'Map observed' : '地图目录观察日'} ${observedDates.join(' / ')}` : null;
  const sources = `${english ? 'Source' : '来源'}：${labels.join('；')}`;
  const test = content.isTestData ? (english ? 'TEST DATA' : '测试数据，非真实案例') : null;
  return [period, observation, sources, test].filter(Boolean).join(' · ');
}
