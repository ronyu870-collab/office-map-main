import { costItems, futureCriteria, strategyPaths, surveySource, visits } from '../../reportContent';
import { PrintPage } from '@/src/components/research-studio/reader/PrintBoundary';
import { editorialContent } from '../editorialContent';
import { surveyModel, type SurveyTopic } from '../surveyModel';
import styles from './occupierPrint.module.css';

function Survey({ topic }: { topic: SurveyTopic }) {
  const item = surveyModel.questions.find(row => row.id === topic);
  if (!item?.complete || !item.outputs.includes('print')) return null;
  const finding = editorialContent.findings[topic];
  return <figure className={styles.survey} data-topic={topic}>
    <figcaption>
      <h3>{item.title}{item.multiple && '（多选）'}</h3>
      {typeof finding === 'string' && <p>{finding}</p>}
    </figcaption>
    <dl>{item.data.map(row => <div key={row.label}>
      <dt>{row.label}</dt>
      <dd><span aria-hidden="true"><i style={{ width: row.barWidth }} /></span>{row.display}</dd>
    </div>)}</dl>
  </figure>;
}

export function OccupierPrintReport() {
  const { title, findings, issue, application, sampleNote, surveyPeriod } = editorialContent;
  const label = title + '　·　' + issue;
  return <>
    <PrintPage opening title={title} label={issue + '　·　企业租户调查'}>
      {findings.stages && <>
        <p className={styles.lead}>{findings.stages.headline}</p>
        <p>{findings.stages.detail}</p>
      </>}
      <Survey topic="stages" />
      <Survey topic="priorities" />
    </PrintPage>
    <PrintPage label={label} title="行业分布与选址因素">
      <Survey topic="sectors" />
      <Survey topic="location" />
    </PrintPage>
    <PrintPage label={label} title="产业集群、办公网络与战略准备">
      <Survey topic="clusters" />
      <Survey topic="portfolio" />
      <Survey topic="readiness" />
    </PrintPage>
    <PrintPage label={label} title="租约风险、办公成本与工作场所">
      <Survey topic="lease" />
      <h3>比较办公方案时需要核算的四类成本</h3>
      <dl className={styles.items}>{costItems.map(([name, detail]) =>
        <div key={name}><dt>{name}</dt><dd>{detail}</dd></div>)}</dl>
      <Survey topic="workplace" />
    </PrintPage>
    <PrintPage label={label} title="可持续发展与顾问服务">
      <Survey topic="sustainability" />
      <Survey topic="advisors" />
      <h3>{application.title}</h3>
      <p>{application.note}</p>
      <dl className={styles.items}>{application.industries.map(({ name, suggestion }) =>
        <div key={name}><dt>{name}</dt><dd>{suggestion.replaceAll('；', '。')}</dd></div>)}</dl>
    </PrintPage>
    <PrintPage label={label} title="三种办公策略与看楼核验清单">
      <dl className={styles.items}>{strategyPaths.map(({ name, lead, suitable, check }) =>
        <div key={name}><dt>{name}</dt><dd>{lead}{suitable}<br />核验重点　{check}</dd></div>)}</dl>
      <h3>看楼核验清单</h3>
      <ol className={styles.checks}>
        {[...visits, ...futureCriteria].map(([name, detail]) => <li key={name}>
          <span aria-hidden="true" /><div><strong>{name}　</strong>{detail}</div>
        </li>)}
      </ol>
      <h3>附录　调查样本与来源</h3>
      <p>{sampleNote}</p>
      <p>{surveySource.replace('来源：', '资料来自')}。{issue}，{surveyPeriod}。</p>
    </PrintPage>
  </>;
}
