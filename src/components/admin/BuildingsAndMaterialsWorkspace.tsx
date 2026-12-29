'use client'

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { authFetch } from './adminRequest'
import { buildingReceipt, type SavedBuilding } from './buildings/identity'
import { useMemo, useState } from 'react'
import { FolderKanban, List, Plus, RotateCcw, Search } from 'lucide-react'
import { useWorkspaceSearch, writeWorkspaceLocation } from '@/src/components/ui/useWorkspaceSearch'
import { Dialog } from '@/src/components/ui'
import { evaluatePermission } from '@/src/lib/permissions'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { baselineGrade, gradeGroups, gradeLabels } from '@/src/lib/buildings/baselineSort'
import { useAdminEditProtection } from './AdminEditProtection'
import { BuildingDetailDrawer } from './buildings/BuildingDetailDrawer'
import { BuildingDirectoryTable, type DirectoryViewMode } from './buildings/BuildingDirectoryTable'
import { BuildingForm, type BuildingFormSection } from './buildings/BuildingForm'
import { DataEnrichmentDashboard } from './buildings/DataEnrichmentDashboard'
import { KnowledgeLedger } from './buildings/KnowledgeLedger'
import { PipelineDirectory } from './buildings/PipelineDirectory'
import { QuarterlyReportPublishPanel } from './quarterly-report/QuarterlyReportPublishPanel'
import {
  type Building,
  type Directory,
  hasMissingArea,
  hasValidCoords,
  isQuarterlyExempt,
  isUnassignedReporting,
  matchesBuildingGap,
  root,
  useRead,
} from './buildings/model'
import s from './buildings/workspace.module.css'

export function matchesGap(b: Building, gap: string) {
  return matchesBuildingGap(b, gap)
}

type DirectoryTab = 'buildings' | 'data-enrichment' | 'pipeline' | 'library'
type SortOption = 'default' | 'area_desc' | 'name_asc' | 'gaps_first'
type PipelineStageFilter = '' | 'future' | 'entering'

function gapScore(b: Building): number {
  return (hasValidCoords(b) ? 0 : 2) + (hasMissingArea(b) ? 2 : 0) + (isUnassignedReporting(b) ? 1 : 0)
}

export function BuildingsAndMaterialsWorkspace({
  tab,
  filter,
  quarter,
  ledgerBuildingId,
}: {
  tab: DirectoryTab | 'quarterly-reports'
  filter: string | null
  quarter?: string | null
  ledgerBuildingId?: string | null
}) {
  return tab === 'quarterly-reports' ? (
    <QuarterlyReportPublishPanel initialQuarter={quarter} />
  ) : (
    <BuildingDirectoryWorkspace tab={tab} filter={filter} ledgerBuildingId={ledgerBuildingId} />
  )
}

function BuildingDirectoryWorkspace({
  tab,
  filter,
  ledgerBuildingId,
}: {
  tab: DirectoryTab
  filter: string | null
  ledgerBuildingId?: string | null
}) {
  const pipeline = tab === 'pipeline'
  const permissions = usePermissionContext()
  const allowed = evaluatePermission(permissions, 'manage')
  const read = useRead<Directory>(root + (pipeline ? '/pipeline' : ''))

  const [search, setSearch] = useState('')
  const [grade, setGrade] = useState('')
  const [market, setMarket] = useState('')
  const [assignee, setAssignee] = useState('')
  const params = new URLSearchParams(useWorkspaceSearch())
  const linked = tab === 'buildings' && params.get('section') === 'buildings-materials'
  const [localGap, setLocalGap] = useState(filter)
  const rawGap = linked ? params.get('filter') : localGap
  const gap = rawGap === 'area' ? 'missing_area' : rawGap === 'coordinates' ? 'missing_coords' : rawGap ?? ''
  function setGap(next: string) {
    if (!linked) { setLocalGap(next); return }
    const url = new URL(window.location.href)
    if (next) url.searchParams.set('filter', next)
    else url.searchParams.delete('filter')
    if (url.href !== window.location.href) writeWorkspaceLocation(url.pathname + url.search + url.hash)
  }
  const [pipelineStage, setPipelineStage] = useState<PipelineStageFilter>('')
  const [sortBy, setSortBy] = useState<SortOption>('default')
  const [viewMode, setViewMode] = useState<DirectoryViewMode>('table')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)

  const [activeId, setActiveId] = useState('')
  const [drawerInitialSection, setDrawerInitialSection] = useState<BuildingFormSection>('basic')
  const [modal, setModal] = useState<Building | 'new'>()
  const [dirty, setDirty] = useState(false)
  const [message, setMessage] = useState('')

  const { requestNavigation } = useAdminEditProtection()
  const data = read.data
  const projects = useMemo(() => data?.buildings ?? [], [data?.buildings])

  const marketCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const b of projects) {
      if (!b.submarket) continue
      counts.set(b.submarket, (counts.get(b.submarket) ?? 0) + 1)
    }
    return Array.from(counts.entries())
  }, [projects])

  const assigneeOptions = useMemo(() => {
    const names = new Set<string>()
    for (const b of projects) {
      if (!b.assignee) continue
      for (const part of b.assignee.split('、')) {
        const trimmed = part.trim()
        if (trimmed) names.add(trimmed)
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [projects])

  const summary = useMemo(() => {
    if (pipeline) {
      return {
        total: projects.length,
        future: projects.filter(b => b.project_type === 'future').length,
        entering: projects.filter(b => b.project_type !== 'future').length,
        missingCoords: 0,
        missingArea: 0,
        unassigned: 0,
        exempt: 0,
      }
    }
    return {
      total: projects.length,
      future: 0,
      entering: 0,
      missingCoords: projects.filter(b => !hasValidCoords(b)).length,
      missingArea: projects.filter(b => hasMissingArea(b)).length,
      unassigned: projects.filter(b => isUnassignedReporting(b)).length,
      exempt: projects.filter(b => isQuarterlyExempt(b)).length,
    }
  }, [projects, pipeline])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = projects.filter(b => {
      if (grade && baselineGrade(b.grade) !== grade) return false
      if (market && market !== b.submarket) return false
      if (!pipeline) {
        if (!matchesGap(b, gap)) return false
        if (assignee && !(b.assignee ?? '').split('、').map(s => s.trim()).includes(assignee)) return false
      } else if (pipelineStage) {
        if (pipelineStage === 'future' && b.project_type !== 'future') return false
        if (pipelineStage === 'entering' && b.project_type === 'future') return false
      }
      if (!q) return true
      return [b.name, b.address, b.submarket, b.assignee, ...(Array.isArray(b.former_names) ? b.former_names : [])]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })

    if (sortBy === 'default') return filtered
    const copy = [...filtered]
    if (sortBy === 'area_desc') {
      copy.sort((a, b) => (Number(b.leasable_area) || 0) - (Number(a.leasable_area) || 0))
    } else if (sortBy === 'name_asc') {
      copy.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    } else if (sortBy === 'gaps_first') {
      copy.sort((a, b) => gapScore(b) - gapScore(a))
    }
    return copy
  }, [projects, grade, market, gap, assignee, pipeline, pipelineStage, search, sortBy])

  useDraftEntry('buildingNew', () => {
    if (!data || tab !== 'buildings') return false
    setModal('new')
    return true
  })
  const enterBuilding = (target: { parts: string[] }, section: BuildingFormSection) => {
    const [id, mode] = target.parts
    const row = projects.find(item => item.id === id)
    if (!row) return false
    if (pipeline && mode === 'promote') setModal(row)
    else if (tab === 'buildings') {
      setDrawerInitialSection(section)
      setActiveId(row.id)
    } else return false
    return true
  }
  useDraftEntry('buildingEdit', target => enterBuilding(target,'basic'))
  useDraftEntry('buildingDetail', target => enterBuilding(target,'location'))
  useDraftEntry('coordinates', target => enterBuilding(target,'location'))
  useDraftEntry('buildingMedia', target => enterBuilding(target,'media'))
  const activeBuilding = activeId ? projects.find(b => b.id === activeId) : undefined
  const hasActiveFilter = Boolean(search.trim() || grade || market || assignee || gap || pipelineStage || sortBy !== 'default')

  function navigate(fn: () => void) {
    void requestNavigation(() => {
      setMessage('')
      fn()
    })
  }

  function resetFilters() {
    navigate(() => {
      setSearch('')
      setGrade('')
      setMarket('')
      setAssignee('')
      setGap('')
      setPipelineStage('')
      setSortBy('default')
      setPage(1)
    })
  }

  function openBuilding(building: Building) {
    navigate(() => {
      setDrawerInitialSection(gap === 'missing_coords' ? 'location' : 'basic')
      setActiveId(building.id)
      setDirty(false)
    })
  }

  function closeDrawer() {
    if (!dirty || window.confirm('放弃尚未保存的修改？')) {
      setActiveId('')
      setDirty(false)
    }
  }

  async function saved(id: string, result?: SavedBuilding) {
    let feedback = pipeline ? '已转为存量楼宇，可在填报管理中查看' : buildingReceipt(result)
    try {
      const refreshed = await authFetch(root + (pipeline ? '/pipeline' : ''))
      if (!refreshed?.buildings) throw new Error()
      await read.mutate(refreshed, { revalidate:false })
    } catch {
      feedback += ' 目录刷新失败，请刷新页面查看最新档案，无需重复保存。'
    }
    if (modal === 'new') {
      setGrade('')
      setMarket('')
      setAssignee('')
      setGap('')
      setSearch('')
      setPage(1)
      setActiveId(id)
    }
    setModal(undefined)
    setDirty(false)
    setMessage(feedback)
  }

  if (tab === 'library') return <KnowledgeLedger buildings={projects} buildingId={ledgerBuildingId} />
  if (tab === 'data-enrichment') {
    if (permissions.configError) {
      return (
        <div className={s.workspace}>
          <div className={s.container}>
            <p className={s.alertBanner} role="alert">
              管理权限校验失败，请稍后重试{' '}
              <button type="button" className={s.inlineLinkBtn} onClick={() => permissions.reloadConfig?.()}>
                重试
              </button>
            </p>
          </div>
        </div>
      )
    }
    if (!allowed && !permissions.configLoading) {
      return (
        <div className={s.workspace}>
          <div className={s.container}>
            <p className={s.statusBanner} role="status">当前账号暂无管理权限</p>
          </div>
        </div>
      )
    }
    if (read.error) {
      return (
        <div className={s.workspace}>
          <div className={s.container}>
            <p className={s.alertBanner} role="alert">
              楼宇读取失败，
              <button type="button" className={s.inlineLinkBtn} onClick={() => void read.mutate()}>
                重试
              </button>
            </p>
          </div>
        </div>
      )
    }
    if (!data) {
      return (
        <div className={s.workspace}>
          <div className={s.container}>
            <div className={s.loadingBox}>正在读取楼宇与参数完整度…</div>
          </div>
        </div>
      )
    }
    return (
      <DataEnrichmentDashboard
        buildings={projects}
        people={data.people}
        onMutate={() => read.mutate()}
      />
    )
  }

  const statusFilters: { id: string; label: string; count: number; warn?: boolean }[] = pipeline
    ? [
        { id: '', label: '全部准入市', count: summary.total },
        { id: 'future', label: '未来供应', count: summary.future },
        { id: 'entering', label: '待加入存量', count: summary.entering, warn: summary.entering > 0 },
      ]
    : [
        { id: '', label: '全部在跟', count: summary.total },
        { id: 'missing_coords', label: '缺坐标', count: summary.missingCoords, warn: summary.missingCoords > 0 },
        { id: 'missing_area', label: '缺面积', count: summary.missingArea, warn: summary.missingArea > 0 },
        { id: 'unassigned', label: '未分配负责人', count: summary.unassigned, warn: summary.unassigned > 0 },
        { id: 'exempt', label: '免填报', count: summary.exempt },
      ]

  const currentStatusId = pipeline ? pipelineStage : gap

  return (
    <div className={s.workspace}>
      <div className={s.container}>
        <div className={s.summaryBar}>
          <div className={s.statusStrip} role="group" aria-label={pipeline ? '准入市阶段筛选' : '档案状态筛选'}>
            {statusFilters.map(item => (
              <button
                key={item.id || 'all'}
                type="button"
                aria-pressed={currentStatusId === item.id}
                className={currentStatusId === item.id ? s.filterChipActive : s.filterChip}
                onClick={() =>
                  navigate(() => {
                    if (pipeline) setPipelineStage(item.id as PipelineStageFilter)
                    else setGap(item.id)
                    setPage(1)
                  })
                }
              >
                {item.warn && <span className={s.warnDot} aria-hidden="true" />}
                <span>{item.label}</span>
                <span className={s.chipCount}>{item.count}</span>
              </button>
            ))}
          </div>

          {!pipeline && (
            <div className={s.summaryActions}>
              <button
                type="button"
                className={s.primaryBtn}
                onClick={() =>
                  navigate(() => {
                    setModal('new')
                    setDirty(false)
                  })
                }
              >
                <Plus size={15} aria-hidden="true" />
                新增在跟楼宇
              </button>
            </div>
          )}
        </div>

        <div className={s.filterBar}>
          <div className={s.searchBox}>
            <Search size={16} aria-hidden="true" className={s.searchIcon} />
            <input
              type="search"
              aria-label="检索楼宇"
              placeholder={pipeline ? '检索准入市项目名称、商圈或地址' : '楼宇名称、曾用名、地址或负责人'}
              value={search}
              onChange={e => {
                const v = e.target.value
                navigate(() => {
                  setSearch(v)
                  setPage(1)
                })
              }}
            />
          </div>

          <div className={s.filterControls}>
            <select
              aria-label="按大类筛选"
              value={grade}
              onChange={e => {
                const v = e.target.value
                navigate(() => {
                  setGrade(v)
                  setPage(1)
                })
              }}
            >
              <option value="">全部大类</option>
              {gradeGroups.map(g => (
                <option key={g} value={g}>
                  {gradeLabels[g]}
                </option>
              ))}
            </select>

            <select
              aria-label="按商圈筛选"
              value={market}
              onChange={e => {
                const v = e.target.value
                navigate(() => {
                  setMarket(v)
                  setPage(1)
                })
              }}
            >
              <option value="">全部商圈（{marketCounts.length}）</option>
              {marketCounts.map(([m, count]) => (
                <option key={m} value={m}>
                  {m}（{count}）
                </option>
              ))}
            </select>

            {!pipeline && (
              <>
                <select
                  aria-label="按负责人筛选"
                  value={assignee}
                  onChange={e => {
                    const v = e.target.value
                    navigate(() => {
                      setAssignee(v)
                      setPage(1)
                    })
                  }}
                >
                  <option value="">全部负责人</option>
                  {assigneeOptions.map(name => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="排序方式"
                  value={sortBy}
                  onChange={e => {
                    const v = e.target.value as SortOption
                    setSortBy(v)
                    setPage(1)
                  }}
                >
                  <option value="default">默认排序</option>
                  <option value="gaps_first">待补全优先</option>
                  <option value="area_desc">面积从大到小</option>
                  <option value="name_asc">名称 A–Z</option>
                </select>

                <div className={s.viewToggle} role="group" aria-label="视图切换">
                  <button
                    type="button"
                    aria-pressed={viewMode === 'table'}
                    className={viewMode === 'table' ? s.viewToggleBtnActive : s.viewToggleBtn}
                    onClick={() => setViewMode('table')}
                    title="表格列表"
                  >
                    <List size={15} aria-hidden="true" />
                    <span>列表</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === 'grouped'}
                    className={viewMode === 'grouped' ? s.viewToggleBtnActive : s.viewToggleBtn}
                    onClick={() => setViewMode('grouped')}
                    title="按商圈分组"
                  >
                    <FolderKanban size={15} aria-hidden="true" />
                    <span>按商圈</span>
                  </button>
                </div>
              </>
            )}

            {hasActiveFilter && (
              <button type="button" className={s.ghostBtn} onClick={resetFilters}>
                <RotateCcw size={14} aria-hidden="true" />
                重置
              </button>
            )}
          </div>
        </div>

        {message && !activeBuilding && (
          <p className={s.statusBanner} role="status">
            {message}
          </p>
        )}

        {permissions.configError ? (
          <p className={s.alertBanner} role="alert">
            管理权限校验失败，请稍后重试{' '}
            <button type="button" className={s.inlineLinkBtn} onClick={() => permissions.reloadConfig?.()}>
              重试
            </button>
          </p>
        ) : !allowed && !permissions.configLoading ? (
          <p className={s.statusBanner} role="status">
            当前账号暂无管理权限
          </p>
        ) : read.error ? (
          <p className={s.alertBanner} role="alert">
            楼宇读取失败，
            <button type="button" className={s.inlineLinkBtn} onClick={() => void read.mutate()}>
              重试
            </button>
          </p>
        ) : !data ? (
          <div className={s.loadingBox}>正在读取楼宇…</div>
        ) : rows.length === 0 ? (
          <div className={s.emptyBox}>
            <p>没有符合条件的楼宇</p>
            {hasActiveFilter && (
              <button type="button" className={s.secondaryBtn} onClick={resetFilters}>
                清空筛选条件
              </button>
            )}
          </div>
        ) : pipeline ? (
          <PipelineDirectory rows={rows} onPromote={row => setModal(row)} />
        ) : (
          <BuildingDirectoryTable
            rows={rows}
            selectedId={activeBuilding?.id ?? ''}
            viewMode={viewMode}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={size => {
              setPageSize(size)
              setPage(1)
            }}
            onSelect={openBuilding}
          />
        )}
      </div>

      {!pipeline && activeBuilding && data && (
        <BuildingDetailDrawer
          key={activeBuilding.id}
          building={activeBuilding}
          feedback={message}
          people={data.people}
          gap={gap}
          initialSection={drawerInitialSection}
          onClose={closeDrawer}
          onSave={saved}
          onRefresh={async () => {
            await read.mutate()
          }}
          onDirtyChange={setDirty}
        />
      )}

      {modal && data && (
        <Dialog
          open
          soft
          size="lg"
          title={modal === 'new' ? '新增在跟楼宇' : '转正为存量楼宇 · ' + modal.name}
          onOpenChange={open => {
            if (!open && (!dirty || window.confirm('放弃尚未保存的修改？'))) {
              setModal(undefined)
              setDirty(false)
            }
          }}
        >
          <BuildingForm
            row={modal === 'new' ? undefined : modal}
            promote={pipeline}
            people={data.people}
            onSave={saved}
            onDirty={setDirty}
          />
        </Dialog>
      )}
    </div>
  )
}
