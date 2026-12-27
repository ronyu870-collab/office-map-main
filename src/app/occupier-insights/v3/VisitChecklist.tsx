'use client';

import { CopyAction } from '@/src/components/research-studio/reader/ReaderActions';
import { ReaderTabs } from '@/src/components/research-studio/reader/ReaderTabs';
import type { ReadingControl } from '@/src/components/research-studio/reader/useReadingState';
import base from '@/src/components/research-studio/reader/reader.module.css';
import { futureCriteria, strategyPaths, visits } from '../reportContent';
import { editorialContent } from './editorialContent';
import styles from './occupier.module.css';

const items = [
  ...visits.map(([title, detail], i) => ({ id: 'visit-' + i, title, detail })),
  ...futureCriteria.map(([title, detail], i) => ({ id: 'criteria-' + i, title, detail })),
];

export function VisitChecklist({ reading, embedded }: { reading: ReadingControl; embedded: boolean }) {
  const { application } = editorialContent;
  const industry = reading.state.industry ?? '0';
  const strategy = reading.state.strategy ?? '0';
  const selectedIndustry = application.industries[Number(industry)];
  const selectedStrategy = strategyPaths[Number(strategy)];
  const checked = new Set(reading.state.check?.split(',') ?? []);
  const copyText = [
    '北京看楼核验清单 · ' + selectedIndustry.name + ' · ' + selectedStrategy.name,
    selectedIndustry.suggestion, '策略核验重点　' + selectedStrategy.check,
    ...items.map(item => (checked.has(item.id) ? '☑ ' : '☐ ') + item.title + '　' + item.detail),
  ].join('\n');
  const anchor = embedded ? 'reading-checklist' : 'checklist';
  function toggle(id: string, value: boolean) {
    const check = new Set(checked);
    if (value) check.add(id);
    else check.delete(id);
    reading.change({ check: [...check].join(',') || undefined, section: 'checklist' });
  }

  return (
    <>
      <p className={base.muted}>{application.note}</p>
      <div className={base.stack}>
        <h3>按行业确定看楼重点</h3>
        <ReaderTabs label="选择行业" value={industry}
          onChange={next => reading.change({ industry: next, section: 'oi-playbook' })}
          tabs={application.industries.map(({ name, suggestion }, i) => ({
            id: String(i), label: name, content: <p className={base.brand}>{suggestion}</p>,
          }))} />
      </div>
      <div className={base.stack + ' ' + base.rule}>
        <h3>三种办公策略</h3>
        <ReaderTabs label="选择办公策略" value={strategy}
          onChange={next => reading.change({ strategy: next, section: 'oi-playbook' })}
          tabs={strategyPaths.map(({ name, lead, suitable, check }, i) => ({
            id: String(i), label: name,
            content: <div className={base.stack}>
              <p className={base.brand}>{lead}</p>
              <dl className={styles.costs}>
                <div><dt>适用情况</dt><dd>{suitable}</dd></div>
                <div><dt>核验重点</dt><dd>{check}</dd></div>
              </dl>
            </div>,
          }))} />
      </div>
      <div className={base.rule + ' ' + base.stack} id={anchor} data-reader-section="checklist"
        role="group" aria-labelledby={anchor + '-heading'}>
        <h3 tabIndex={-1} id={anchor + '-heading'} className={base.headline}>看楼核验清单</h3>
        <div className={base.row}>
          <span aria-live="polite">已核验 {checked.size} / {items.length} 项</span>
          <CopyAction text={copyText} label="复制看楼清单" manualLabel="请手动复制看楼清单" />
        </div>
        <ul className={styles.checklist}>
          {items.map(({ id, title, detail }) => (
            <li key={id}>
              <label>
                <input type="checkbox" checked={checked.has(id)} onChange={event => toggle(id, event.target.checked)} />
                <span><strong>{title}</strong>{detail}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
