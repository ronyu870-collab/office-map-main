'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronLeft, ChevronRight, FileText, Pencil } from 'lucide-react'
import {
  type Building,
  formatArea,
  grades,
  hasMissingArea,
  hasValidCoords,
  isInactiveBuilding,
  isQuarterlyExempt,
  ledgerHref,
} from './model'
import s from './workspace.module.css'

export type DirectoryViewMode = 'table' | 'grouped'

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const

function BuildingRowStatus({ row }: { row: Building }) {
  if (isInactiveBuilding(row)) {
    return <span className={s.pillDanger}>已停用</span>
  }
  const missingCoords = !hasValidCoords(row)
  const missingArea = hasMissingArea(row)
  if (!missingCoords && !missingArea) {
    return <span className={s.pillGood}>完整</span>
  }
  return (
    <span className={s.gapPills}>
      {missingCoords && <span className={s.pillWarn}>缺坐标</span>}
      {missingArea && <span className={s.pillWarn}>缺面积</span>}
    </span>
  )
}

function BuildingAssignee({ row }: { row: Building }) {
  if (isInactiveBuilding(row)) return <span className={s.pillNeutral}>已停用</span>
  if (isQuarterlyExempt(row)) return <span className={s.pillNeutral}>免填报</span>
  if (row.assignee) return <span className={s.assigneeName}>{row.assignee}</span>
  return <span className={s.pillWarn}>待分配</span>
}

function buildingSubtitle(row: Building): string {
  if (row.address?.trim()) return row.address.trim()
  if (Array.isArray(row.former_names) && row.former_names.length > 0) {
    return `曾用名：${row.former_names.slice(0, 2).join('、')}${row.former_names.length > 2 ? ' 等' : ''}`
  }
  return ''
}

function BuildingRow({
  row,
  selected,
  onSelect,
}: {
  row: Building
  selected: boolean
  onSelect: (building: Building) => void
}) {
  const subtitle = buildingSubtitle(row)
  return (
    <div
      className={selected ? s.dirRowSelected : s.dirRow}
      onClick={() => onSelect(row)}
    >
      <div className={s.dirCellName}>
        <button
          type="button"
          className={s.dirNameButton}
          aria-current={selected ? 'true' : undefined}
          onClick={e => {
            e.stopPropagation()
            onSelect(row)
          }}
        >
          <span className={s.dirNameText}>{row.name}</span>
          {subtitle && <span className={s.dirSubText}>{subtitle}</span>}
        </button>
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

      <div className={s.dirCellAssignee}>
        <BuildingAssignee row={row} />
      </div>

      <div className={s.dirCellStatus}>
        <BuildingRowStatus row={row} />
      </div>

      <div className={s.dirCellActions} onClick={e => e.stopPropagation()}>
        <button
          type="button"
          className={s.rowActionBtn}
          onClick={() => onSelect(row)}
        >
          <Pencil size={13} aria-hidden="true" />
          <span>编辑</span>
        </button>
        <Link
          href={ledgerHref(row.id)}
          className={s.rowIconLink}
          title="查看本楼资料台账"
          aria-label={`查看 ${row.name} 资料与招商附件台账`}
        >
          <FileText size={15} aria-hidden="true" />
          <span className={s.mobileOnlyLabel}>资料台账</span>
        </Link>
      </div>
    </div>
  )
}

export function BuildingDirectoryTable({
  rows,
  selectedId,
  viewMode,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  onSelect,
}: {
  rows: Building[]
  selectedId: string
  viewMode: DirectoryViewMode
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  onSelect: (building: Building) => void
}) {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})

  const grouped = useMemo(() => {
    const map = new Map<string, Building[]>()
    for (const row of rows) {
      const key = row.submarket?.trim() || '商圈待定'
      const list = map.get(key)
      if (list) list.push(row)
      else map.set(key, [row])
    }
    return Array.from(map.entries()).map(([submarket, items]) => {
      const gapCount = items.filter(b => !hasValidCoords(b) || hasMissingArea(b)).length
      return { submarket, items, gapCount }
    })
  }, [rows])

  if (viewMode === 'grouped') {
    const allCollapsed = grouped.length > 0 && grouped.every(g => collapsedGroups[g.submarket])
    return (
      <div className={s.groupedContainer}>
        <div className={s.groupToolbar}>
          <span className={s.mutedMeta}>
            共 {grouped.length} 个商圈 · {rows.length} 栋楼宇
          </span>
          <button
            type="button"
            className={s.ghostBtn}
            onClick={() => {
              if (allCollapsed) {
                setCollapsedGroups({})
              } else {
                const next: Record<string, boolean> = {}
                for (const g of grouped) next[g.submarket] = true
                setCollapsedGroups(next)
              }
            }}
          >
            {allCollapsed ? '展开全部商圈' : '收起全部商圈'}
          </button>
        </div>

        <div className={s.groupList}>
          {grouped.map((group, index) => {
            const isCollapsed = collapsedGroups[group.submarket] ?? (grouped.length > 6 && index >= 3)
            return (
              <section key={group.submarket} className={s.groupCard}>
                <button
                  type="button"
                  className={s.groupHeaderBtn}
                  aria-expanded={!isCollapsed}
                  onClick={() =>
                    setCollapsedGroups(prev => ({
                      ...prev,
                      [group.submarket]: !isCollapsed,
                    }))
                  }
                >
                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className={isCollapsed ? s.chevronCollapsed : s.chevronOpen}
                  />
                  <span className={s.groupTitle}>{group.submarket}</span>
                  <span className={s.groupCount}>{group.items.length} 栋</span>
                  {group.gapCount > 0 && (
                    <span className={s.pillWarn}>{group.gapCount} 栋待补全</span>
                  )}
                </button>
                {!isCollapsed && (
                  <div className={s.dirBody}>
                    {group.items.map(row => (
                      <BuildingRow
                        key={row.id}
                        row={row}
                        selected={row.id === selectedId}
                        onSelect={onSelect}
                      />
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      </div>
    )
  }

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const startIndex = (safePage - 1) * pageSize
  const pageRows = rows.slice(startIndex, startIndex + pageSize)
  const rangeStart = rows.length === 0 ? 0 : startIndex + 1
  const rangeEnd = Math.min(startIndex + pageSize, rows.length)

  return (
    <section className={s.dirCard} aria-label="在跟楼宇列表">
      <div className={s.dirHead} aria-hidden="true">
        <span>楼宇名称</span>
        <span>大类与商圈</span>
        <span className={s.alignRight}>可租面积</span>
        <span>填报与负责人</span>
        <span>档案完整度</span>
        <span className={s.alignRight}>操作</span>
      </div>

      <div className={s.dirBody}>
        {pageRows.map(row => (
          <BuildingRow
            key={row.id}
            row={row}
            selected={row.id === selectedId}
            onSelect={onSelect}
          />
        ))}
      </div>

      <footer className={s.paginationBar}>
        <div className={s.paginationSummary}>
          <span>
            第 <strong className={s.tabularNum}>{rangeStart}–{rangeEnd}</strong> 栋，共{' '}
            <strong className={s.tabularNum}>{rows.length}</strong> 栋
          </span>
          <label className={s.pageSizeLabel}>
            <span>每页</span>
            <select
              aria-label="每页显示楼宇数"
              value={pageSize}
              onChange={e => onPageSizeChange(Number(e.target.value))}
            >
              {PAGE_SIZE_OPTIONS.map(size => (
                <option key={size} value={size}>
                  {size} 栋
                </option>
              ))}
            </select>
          </label>
        </div>

        {totalPages > 1 && (
          <nav className={s.paginationControls} aria-label="分页导航">
            <button
              type="button"
              className={s.pageBtn}
              disabled={safePage <= 1}
              onClick={() => onPageChange(safePage - 1)}
            >
              <ChevronLeft size={15} aria-hidden="true" />
              上一页
            </button>
            <span className={s.pageIndicator}>
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              className={s.pageBtn}
              disabled={safePage >= totalPages}
              onClick={() => onPageChange(safePage + 1)}
            >
              下一页
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </nav>
        )}
      </footer>
    </section>
  )
}
