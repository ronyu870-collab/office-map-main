import { ReaderAppendix } from '@/src/components/research-studio/reader/ReaderAppendix';
import { ReaderJump } from '@/src/components/research-studio/reader/ReaderChrome';
import { ReaderTable } from '@/src/components/research-studio/reader/ReaderFigure';
import type { ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import type { OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import base from '@/src/components/research-studio/reader/reader.module.css';
import { amount, percent, quarterLabel } from './format';

export function QuarterlyAppendix({ report, reading, embedded }: {
  report: OfficialReport; reading: ReadingControl; embedded: boolean;
}) {
  const { gradeB, stock, macro, projects, review, forecast } = report;
  const period = quarterLabel(report.edition);
  const pending = review.vacancyChanges.filter(item => item.status === 'pending');
  return (
    <ReaderAppendix reading={reading} embedded={embedded} title="附录与数据口径">
      <div className={base.stack}>
        <p>资料来源为高力国际{period}北京写字楼市场研究报告。</p>
        <p>租金单位为{report.rentDefinition.replace('；', '。').replace(/。$/, '')}。</p>
        <p>全市写字楼总存量 {amount(stock.total, ' 万㎡')}，甲级 {amount(stock.gradeA, ' 万㎡')}，
          乙级 {amount(stock.gradeB, ' 万㎡')}。{stock.note}其中超甲级 {amount(stock.premium, ' 万㎡')}，
          普通甲级 {amount(stock.regular, ' 万㎡')}。</p>
      </div>
      <ReaderTable title={period + '甲级写字楼市场'} columns={gradeB.data.columns}
        rows={report.metrics.map(row => [
          row.area, amount(row.stock10kSqm), amount(row.rent), amount(row.rentQoqPct), amount(row.rentYoyPct),
          percent(row.vacancy).replace('%', ''),
          pending.some(item => item.area === row.area) ? '待核' : amount(row.vacancyQoqPp), amount(row.vacancyYoyPp),
        ])} />
      <div className={base.stack}>
        <ReaderTable title={period + gradeB.title} columns={gradeB.data.columns}
          rows={gradeB.data.rows.map(row => [
            row.area, amount(row.stock10kSqm), amount(row.rent), amount(row.reportedRentQoqPct),
            amount(row.reportedRentYoyPct), amount(row.vacancy), amount(row.reportedVacancyQoqPp), amount(row.reportedVacancyYoyPp),
          ])} />
        <p>{gradeB.provenance.scopeStatement}{gradeB.provenance.limitations.join('')}</p>
      </div>
      <div className={base.stack}>
        <h3>通州运河商务区</h3>
        <p>{projects.canal.summary}</p>
        <div className={base.row}>
          <ReaderJump id="scene-outlook" choice={{ zone: 'canal', chart: 'projects', project: undefined }}>
            查看通州运河商务区项目
          </ReaderJump>
        </div>
        <h3>丽泽项目口径</h3>
        <p>{projects.lize.note.replaceAll('；', '。')}</p>
      </div>
      <ReaderTable title="北京宏观经济指标" columns={['指标', '观察期', '数值', '变化']}
        rows={macro.items.map(row => [row.indicator, row.observationPeriod, row.value, row.change])} />
      {(pending.length > 0 || forecast.appendix.length > 0) && <div className={base.stack}>
        <h3>待核事项</h3>
        {pending.length > 0 && <>
          <p>{pending.length} 个子市场的空置率原列环比与两季披露水平之差不一致，暂不据此比较变化幅度。</p>
          <ReaderTable title="甲级写字楼空置率原列值与两季差值"
            columns={['区域', '上季空置率', '本季空置率', '原列环比（百分点）', '两季差值（百分点）', '两者之差（百分点）']}
            rows={pending.map(row => [row.area, percent(row.priorVacancy), percent(row.currentVacancy),
              amount(row.reportedPp), amount(row.disclosedDifferencePp), amount(row.gapPp)])} />
        </>}
        {forecast.appendix.map(row => <p key={row.id}>
          {row.year} 年{row.scope === 'combined' ? '甲乙级合计' : '甲级'}新增供应预测 {amount(row.data, ' 万㎡')}，覆盖期间待确认。
        </p>)}
      </div>}
    </ReaderAppendix>
  );
}
