'use client'

import { ArrowRightCircle } from 'lucide-react'
import { type Building, formatArea, grades } from './model'
import s from './workspace.module.css'

export function PipelineDirectory({
  rows,
  onPromote,
}: {
  rows: Building[]
  onPromote: (building: Building) => void
}) {
  return (
    <section className={s.dirCard} aria-label="准入市项目列表">
      <div className={s.pipelineHead} aria-hidden="true">
        <span>项目名称</span>
        <span>大类与商圈</span>
        <span className={s.alignRight}>拟定可租面积</span>
        <span>入市阶段</span>
        <span className={s.alignRight}>操作</span>
      </div>
      <div className={s.dirBody}>
        {rows.map(row => (
          <div className={s.pipelineRow} key={row.id}>
            <div className={s.dirCellName}>
              <span className={s.dirNameText}>{row.name}</span>
              {row.address && <span className={s.dirSubText}>{row.address}</span>}
            </div>
            <div className={s.dirCellMarket}>
              <span className={s.gradeBadge} data-grade={row.grade}>
                {grades[row.grade] || '待定'}
              </span>
              <span className={s.marketText}>{row.submarket || '商圈待定'}</span>
            </div>
            <div className={s.dirCellArea}>
              <span className={s.tabularNum}>{formatArea(row.leasable_area)}</span>
            </div>
            <div className={s.dirCellStatus}>
              <span className={row.project_type === 'future' ? s.pillGood : s.pillWarn}>
                {row.project_type === 'future' ? '未来供应' : '待加入存量'}
              </span>
            </div>
            <div className={s.dirCellActions}>
              <button type="button" className={s.secondaryBtn} onClick={() => onPromote(row)}>
                <ArrowRightCircle size={15} aria-hidden="true" />
                转正为存量楼宇
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
