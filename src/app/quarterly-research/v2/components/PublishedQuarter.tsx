import Link from 'next/link';
import Markdown from 'react-markdown';
import type { ResearchEditionId } from '@/src/config/quarterlyResearch';
import { MediaLibraryImage } from '@/src/components/ui/MediaLibraryImage';
import type { QuarterlyFlagshipPayload, SubmarketMetricRow } from '@/src/lib/quarterly-research/flagshipTypes';
import { formatVacancyChange } from '@/src/lib/quarterly-research/formatVacancyChange';
import styles from '../flagship.module.css';
import report from './published-quarter.module.css';

function MarketTable({ label, rows }: { label: string; rows: SubmarketMetricRow[] }) {
  if (!rows.length) return null;
  return (
    <section>
      <h2 className={styles.sectionTitle}>{label}</h2>
      <table className={report.table} aria-label={label}>
        <thead><tr><th scope="col">市场</th><th scope="col">净有效租金<br />元/㎡/月</th><th scope="col">空置率</th></tr></thead>
        <tbody>{rows.map(row => (
          <tr key={row.area}>
            <th scope="row">{row.area}</th>
            <td>{row.rentDisplay}<span>环比 {row.rentQoqReported || '—'}</span></td>
            <td>{row.vacancyDisplay}<span>环比 {formatVacancyChange(row.vacancyQoqReported) || '—'}</span></td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}

export function PublishedQuarter({ payload, preview, offline }: {
  payload: QuarterlyFlagshipPayload<ResearchEditionId>;
  preview: boolean;
  offline: boolean;
}) {
  const { publication, citySummary: city, representativeBuildings, metricGroups } = payload;
  if (!publication) return null;
  return (
    <div className={styles.page}>
      <main className={`${styles.main} ${report.article}`}>
        <nav className={report.header}>
          <Link href="/research">← 研究报告中心</Link>
          <span>{payload.shortTitle} · {preview ? '季报预览' : '季度研究'}</span>
        </nav>
        {offline && <p role="status">连接暂时中断，当前报告可继续阅读。</p>}
        <section className={styles.heroCover}>
          <div className={styles.heroCopyCol}>
            <div>
              {publication.subtitle && <p className={styles.heroEditionTag}>{publication.subtitle}</p>}
              <h1 className={styles.heroTitle}>{payload.title}</h1>
              <p className={styles.heroSubtitle}>{publication.executiveSummary}</p>
            </div>
            <dl className={report.figures}>
              <div><dt>全市净有效租金</dt><dd>{city.rentDisplay} <span>元/㎡/月</span></dd>
                <dd>环比 {city.rentQoqReported || '—'}</dd></div>
              <div><dt>全市空置率</dt><dd>{city.vacancyDisplay}</dd>
                <dd>环比 {formatVacancyChange(city.vacancyQoqReported) || '—'}</dd></div>
            </dl>
          </div>
          <div className={styles.heroPhotoCol}>
            <MediaLibraryImage src={publication.coverImageUrl || undefined} alt={payload.title + '封面'}
              fallbackSrc="/occupier-insights/office-cover.webp" loading="eager"
              className={styles.heroPhoto} width={1200} height={800} referrerPolicy="no-referrer" />
          </div>
        </section>

        <div className={report.columns}>
          <div>
            {publication.commentaryMarkdown.trim() && (
              <section className={report.commentary}>
                <h2 className={styles.sectionTitle}>市场点评</h2>
                <Markdown skipHtml allowedElements={['p', 'strong', 'em', 'ul', 'ol', 'li', 'br', 'blockquote', 'h1', 'h2', 'h3', 'h4']}
                  unwrapDisallowed components={{ h1: 'h3', h2: 'h3' }}>
                  {publication.commentaryMarkdown}
                </Markdown>
              </section>
            )}
            {metricGroups?.[0] && <MarketTable {...metricGroups[0]} />}
            {Boolean(representativeBuildings?.length) && (
              <section>
                <h2 className={styles.sectionTitle}>代表楼宇</h2>
                <ul className={report.buildings}>
                  {representativeBuildings?.map(item => (
                    <li key={item.buildingId}>
                      {item.mapHref ? <Link href={item.mapHref}>{item.buildingName}</Link> : item.buildingName}
                      <span>{[item.submarket, item.grade].filter(Boolean).join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          <div>{metricGroups?.slice(1).map(group => <MarketTable key={group.label} {...group} />)}</div>
        </div>
      </main>
    </div>
  );
}
