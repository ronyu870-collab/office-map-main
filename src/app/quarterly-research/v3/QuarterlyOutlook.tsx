import Link from 'next/link';
import type { FocusProjectItem } from '@/src/lib/quarterly-research/flagshipTypes';
import type { OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import { ReaderTabs } from '@/src/components/research-studio/reader/ReaderTabs';
import type { ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import base from '@/src/components/research-studio/reader/reader.module.css';
import { amount } from './format';
import { QuarterlyChartAction } from './QuarterlyChartAction';
import { QuarterlyProjectPhoto } from './QuarterlyProjectPhoto';
import styles from './quarterly.module.css';

type Props = { report: OfficialReport; reading: ReadingControl };
const zones = [
  { id: 'cbd', label: 'CBD' }, { id: 'lize', label: '丽泽' }, { id: 'canal', label: '通州运河商务区' },
] as const;

function Projects({ items, reading }: {
  items: readonly FocusProjectItem[]; reading: ReadingControl;
}) {
  const active = items.find(item => item.id === reading.state.project) ?? items.find(item => item.linkedBuilding) ?? items[0];
  if (!active) return <p>本期未列出项目。</p>;
  const building = active.linkedBuilding;
  const map = building?.mapHref;
  return (
    <div className={styles.projects}>
      <label className={base.stack}>重点项目
        <select value={active.id} onChange={event => reading.change({
          zone: active.zone, project: event.target.value, section: 'scene-outlook', chart: 'projects',
        })}>
          {items.map(item => <option key={item.id} value={item.id}>
            {item.code ? item.code + ' · ' : ''}{item.name}
          </option>)}
        </select>
      </label>
      <div className={base.stack}>
        <h4>{active.name}{active.deliveryYear ? ' · 原列入市时间 ' + active.deliveryYear : ''}</h4>
        {building && (
          <>
            <p>{[building.buildingName === active.name ? null : building.buildingName, building.address,
              building.grade, building.totalAreaSqm == null ? null : '总建筑面积 ' + building.totalAreaSqm.toLocaleString('zh-CN') + ' ㎡']
              .filter(Boolean).join(' · ')}</p>
            <div className={base.row}>
              {building.dossierAvailable && <Link className={base.action}
                href={'/research/buildings/' + encodeURIComponent(building.buildingId)}>查看楼宇档案</Link>}
              {map && /^\/map\?(?:building|future)=[\w%-]+$/.test(map) &&
                <Link className={base.action} href={map}>在地图查看</Link>}
            </div>
            <QuarterlyProjectPhoto key={active.id} buildingId={building.buildingId} photos={building.photos} />
          </>
        )}
      </div>
    </div>
  );
}

export function QuarterlyOutlook({ report, reading }: Props) {
  const { industry, forecast, projects } = report;
  const selected = industry.data.selected;
  const zone = zones.find(item => item.id === reading.state.zone)?.id ?? 'cbd';
  const scope = reading.state.scope === 'ab' ? 'combined' : 'gradeA';
  const points = forecast.chart.filter(row => row.scope === scope && row.provenance.review === 'accepted');
  return (
    <>
      <div className={base.pair}>
        <div className={base.stack} data-reading-chart="industry">
          <h3>{industry.title}</h3>
          <p>{industry.provenance.scopeStatement}。{industry.data.selectedTotal != null &&
            selected.map(item => item.name).join('、') + '合计占 ' + amount(industry.data.selectedTotal, '%') + '。'}</p>
          <dl className={styles.shares}>
            {industry.data.items.map(item => (
              <div key={item.name}>
                <dt>{item.name}</dt>
                <dd>{item.value != null && <i aria-hidden="true" style={{ width: item.value + '%' }} />}{amount(item.value, '%')}</dd>
              </div>
            ))}
          </dl>
          <QuarterlyChartAction edition={report.edition} unit="industry" />
        </div>
        <div className={base.stack} data-reading-chart="forecast">
          <h3>新增供应预测</h3>
          <div role="group" aria-label="供应预测范围" className={base.row}>
            {(['gradeA', 'combined'] as const).map(key => (
              <button type="button" key={key} className={base.action} aria-pressed={scope === key}
                onClick={() => reading.change({ section: 'scene-outlook', chart: 'forecast', scope: key === 'gradeA' ? 'a' : 'ab' })}>
                {key === 'gradeA' ? '甲级' : '甲乙级合计'}
              </button>
            ))}
          </div>
          <dl className={styles.forecasts}>
            {points.map(row => <div key={row.id}>
              <dt>{row.period === 'reported_year' ? row.year + 'F 预测' :
                row.year + (row.period === 'remaining_year' ? ' 年内剩余' : ' 年全年')}</dt>
              <dd>{amount(row.data, ' 万㎡')}</dd>
            </div>)}
          </dl>
          {points.length > 0 && <QuarterlyChartAction edition={report.edition} unit="forecast"
            filters={{ scope: scope === 'gradeA' ? 'a' : 'ab' }} />}
        </div>
      </div>
      <div className={base.rule + ' ' + base.stack} data-reading-chart="projects">
        <h3 tabIndex={-1}>重点区域与项目</h3>
        <ReaderTabs label="项目所在区域" value={zone}
          onChange={next => reading.change({ zone: next, section: 'scene-outlook', chart: 'projects', project: undefined })}
          tabs={zones.map(({ id, label }) => ({ id, label, content: <Projects items={projects[id].items} reading={reading} /> }))} />
        {projects.assetLinkStatus === 'unavailable' && <p className={base.muted}>楼宇档案暂不可用。</p>}
      </div>
    </>
  );
}
