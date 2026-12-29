import { PrintPage, PrintTable } from '@/src/components/research-studio/reader/PrintBoundary';
import type { OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import { amount, axisNumber, domain, difference, marketJudgment, percent, quarterLabel } from '../format';
import styles from './quarterlyPrint.module.css';

type Props = { report: OfficialReport };

function Overview({ report }: Props) {
  const { current, previous, absorptionYtd } = report.cityComparison;
  const delta = difference(current.absorption, previous.absorption);
  const { stock } = report;
  return <PrintPage label={'北京写字楼季度研究　·　' + report.title} opening title={report.scope}>
    <p className={styles.lead}>{marketJudgment(current, previous).join('')}</p>
    <dl className={styles.facts}>
      <div><dt>新增供应</dt><dd>{current.supplyDisplay}</dd></div>
      <div><dt>本季净吸纳量</dt><dd>{amount(current.absorption, ' 万㎡')}</dd></div>
      <div><dt>净有效租金</dt><dd>{amount(current.rent, ' 元/㎡/月')}</dd></div>
      <div><dt>全市空置率</dt><dd>{percent(current.vacancy)}</dd></div>
    </dl>
    <PrintTable title="全市甲级写字楼两期对比" columns={['指标', quarterLabel(previous.period), quarterLabel(current.period)]}
      rows={[
        ['新增供应', previous.supplyDisplay, current.supplyDisplay],
        ['净吸纳量（万㎡）', amount(previous.absorption), amount(current.absorption)],
        ['净有效租金（元/㎡/月）', amount(previous.rent), amount(current.rent)],
        ['空置率', percent(previous.vacancy), percent(current.vacancy)],
        ['存量（万㎡）', amount(previous.stock10kSqm), amount(current.stock10kSqm)],
      ]} />
    <p>{delta != null && (delta === 0 ? '本季净吸纳量与上季持平。'
      : '本季净吸纳量较上季' + (delta > 0 ? '增加 ' : '减少 ') + Math.abs(delta) + ' 万㎡。')}
      {absorptionYtd != null && '年初至今累计净吸纳量为 ' + absorptionYtd + ' 万㎡。'}</p>
    <PrintTable title="北京写字楼存量与等级" columns={['总存量', '甲级', '其中超甲级', '普通甲级', '乙级']}
      rows={[[stock.total, stock.gradeA, stock.premium, stock.regular, stock.gradeB].map(value => amount(value, ' 万㎡'))]} />
    <p>{stock.note}</p>
  </PrintPage>;
}

function Market({ report }: Props) {
  const values = report.regionalAbsorption.rows;
  const absorption = new Map(values.map(row => [row.area, row.value]));
  const rents = new Map(report.metrics.filter(row => row.isCoreSubmarket).map(row => [row.area, row.rent]));
  const rows = report.submarketLevels;
  const max = Math.max(...rows.map(row => row.vacancy ?? 0), 1);
  const points = rows.flatMap(({ area, vacancy }, i) => {
    const rent = rents.get(area);
    return rent == null || vacancy == null ? [] : [{ rent, vacancy, index: i + 1 }];
  });
  const [xmin, xmax] = domain(points.map(point => point.rent));
  const [ymin, ymax] = domain(points.map(point => point.vacancy));
  return <>
    <PrintTable title="本季空置率从高到低排列" className={styles.levels}
      columns={['序号', '子市场', '空置率', '净有效租金（元/㎡/月）', '净吸纳量（千㎡）']}
      rows={rows.map(({ area, vacancy, vacancyDisplay }, i) => [
        i + 1, area, <span className={styles.bar} key={area}>
          <span aria-hidden="true">{vacancy != null && <i style={{ width: vacancy / max * 100 + '%' }} />}</span>
          {vacancyDisplay}</span>, amount(rents.get(area)), amount(absorption.get(area)),
      ])} />
    <p>全市空置率为 {percent(report.cityComparison.current.vacancy)}。其他区域净吸纳量为 {amount(absorption.get('其他'), ' 千㎡')}。</p>
    <figure className={styles.plot}>
      <h3>净有效租金与空置率　·　序号对应上表</h3>
      <svg viewBox="0 0 680 350" width="100%" role="img" aria-label="八区租金与空置率散点图">
        <text x="4" y="20">空置率（%）</text>
        {[0, .25, .5, .75, 1].map(t => <g key={t}>
          <line x1="46" x2="654" y1={296 - 254 * t} y2={296 - 254 * t} stroke="#ccd6db" />
          <text x="36" y={301 - 254 * t} textAnchor="end">{axisNumber(ymin + (ymax - ymin) * t)}</text>
          <text x={46 + 608 * t} y="318" textAnchor="middle">{axisNumber(xmin + (xmax - xmin) * t)}</text>
        </g>)}
        {points.map(({ rent, vacancy, index }) =>
          <g key={index} transform={'translate(' + (46 + (rent - xmin) / (xmax - xmin) * 608) + ' ' +
            (296 - (vacancy - ymin) / (ymax - ymin) * 254) + ')'}>
            <circle r="8" fill="#003e7e" />
            <text y="4.3" fontSize="12" textAnchor="middle" fill="white">{index}</text>
          </g>)}
        <text x="658" y="345" textAnchor="end">净有效租金（元/㎡/月）</text>
      </svg>
    </figure>
  </>;
}

function Outlook({ report }: Props) {
  const { industry, forecast, macro } = report;
  const points = forecast.chart.filter(row => row.outputs.includes('print') && row.provenance.review === 'accepted');
  const periods = [...new Map(points.map(row => [row.year + row.period, row])).values()];
  const { selected, selectedTotal } = industry.data;
  return <>
    <PrintTable title={industry.title} columns={['成交行业', '成交面积占比']}
      rows={industry.data.items.map(item => [item.name, amount(item.value, '%')])} />
    <p>{industry.provenance.scopeStatement}。{selectedTotal != null &&
      selected.map(item => item.name).join('、') + '合计占 ' + amount(selectedTotal, '%') + '。'}</p>
    <PrintTable title="新增供应预测" columns={['预测期间', '甲级', '甲乙级合计']}
      rows={periods.map(({ year, period }) => [
        year + (period === 'remaining_year' ? ' 年内剩余' : period === 'full_year' ? ' 年全年' : 'F 预测'),
        ...(['gradeA', 'combined'] as const).map(scope => amount(points.find(row =>
          row.scope === scope && row.year === year && row.period === period)?.data, ' 万㎡')),
      ])} />
    <PrintTable title="北京宏观经济指标" columns={['指标', '实际观察期', '数值', '变化']}
      rows={macro.items.map(row => [row.indicator, row.observationPeriod, row.value, row.change])} />
  </>;
}

function Projects({ report: { projects: { cbd, lize, canal } } }: Props) {
  return <div className={styles.roster}>
    <div>
      <PrintTable title="CBD 核心区" columns={['地块', '项目及地块性质']}
        rows={cbd.items.map(({ code, name }) => [code, name === '未出售' ? '待出让地块（原列未出售）' : name])} />
      <PrintTable title="通州运河商务区" columns={['项目', '原列入市时间']}
        rows={canal.items.map(({ name, deliveryYear }) => [name, deliveryYear])} />
    </div>
    <div>
      <PrintTable title="丽泽金融商务区" columns={['编号', '项目', '原列入市时间']}
        rows={lize.items.map(({ code, name, deliveryYear }) => [code, name, deliveryYear])} />
    </div>
  </div>;
}

function DataTables({ report }: Props) {
  const { gradeB: { data }, metrics, review } = report;
  const pending = new Set(review.vacancyChanges.filter(row => row.status === 'pending').map(row => row.area));
  return <div className={styles.tables}>
    <PrintTable title="甲级写字楼市场" columns={data.columns}
      rows={metrics.map(row => [row.area, row.stock10kSqm, row.rent, row.rentQoqPct, row.rentYoyPct,
        percent(row.vacancy).replace('%', ''), pending.has(row.area) ? '待核' : row.vacancyQoqPp, row.vacancyYoyPp])} />
    <PrintTable title="乙级写字楼市场　·　存量与租金" columns={data.columns.slice(0, 5)}
      rows={data.rows.map(row => [row.area, row.stock10kSqm, row.rent, row.reportedRentQoqPct, row.reportedRentYoyPct])} />
    <PrintTable title="乙级写字楼市场　·　空置率" columns={[data.columns[0], ...data.columns.slice(5)]}
      rows={data.rows.map(row => [row.area, row.vacancy, row.reportedVacancyQoqPp, row.reportedVacancyYoyPp])} />
  </div>;
}

function Notes({ report }: Props) {
  const { gradeB, projects, review, forecast, cityComparison } = report;
  const pending = review.vacancyChanges.filter(row => row.status === 'pending');
  const sources = [
    ['全市与分区指标', quarterLabel(cityComparison.previous.period) + '、' + quarterLabel(report.edition) + '市场数据'],
    ['成交行业与新增供应预测', report.industry.title + '、分期间新增供应预测'],
    ['项目名录', 'CBD 核心区、丽泽金融商务区、通州运河商务区重点项目'],
    ['存量、乙级与宏观指标', '写字楼存量与等级、乙级市场数据、北京宏观经济指标'],
  ] as const;
  return <>
    {pending.length > 0 && <>
      <p>{pending.length} 个子市场原列环比与两季披露水平之差不一致，暂不据此排名。原列符号照录，差值按百分点计算。</p>
      <PrintTable title="甲级写字楼空置率待核事项" columns={['子市场', '上季', '本季', '原列环比', '两季差值', '原列减差值']}
        rows={pending.map(row => [row.area, percent(row.priorVacancy), percent(row.currentVacancy),
          row.reportedText ?? amount(row.reportedPp), row.disclosedDifferencePp, row.gapPp])} />
    </>}
    {forecast.appendix.map(row => <p key={row.id}>{row.year} 年{row.scope === 'combined' ? '甲乙级合计' : '甲级'}
      新增供应预测 {amount(row.data, ' 万㎡')}，覆盖期间待核，未计入分期间预测。</p>)}
    <h3>租金与统计范围</h3>
    <p>租金单位为{report.rentDefinition.replaceAll('；', '。').replace(/。$/, '')}。</p>
    <p>{gradeB.provenance.scopeStatement}{gradeB.provenance.limitations.join('')}</p>
    <h3>重点区域与项目</h3>
    <p>通州运河商务区　{projects.canal.summary}</p>
    <p>丽泽金融商务区　{projects.lize.note.replaceAll('；', '。')}</p>
    <h3>资料来源</h3>
    <p>高力国际{quarterLabel(report.edition)}北京写字楼市场研究报告及上期披露数据。“—”表示无可列数值。</p>
    <dl className={styles.sources}>{sources.map(([name, description]) => <div key={name}>
      <dt>{name}</dt><dd>{description}</dd>
    </div>)}</dl>
  </>;
}

export function QuarterlyPrintReport({ report }: Props) {
  const label = report.scope + '　·　' + report.title;
  return <>
    <Overview report={report} />
    <PrintPage label={label} title="八个核心子市场的租赁表现"><Market report={report} /></PrintPage>
    <PrintPage label={label} title="成交行业、供应展望与宏观经济"><Outlook report={report} /></PrintPage>
    <PrintPage label={label} title="重点区域项目名录"><Projects report={report} /></PrintPage>
    <PrintPage label={label} title="甲乙级写字楼市场数据"><DataTables report={report} /></PrintPage>
    <PrintPage label={label} title="附录　数据口径与来源"><Notes report={report} /></PrintPage>
  </>;
}
