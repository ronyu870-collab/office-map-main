'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Plus, Search } from 'lucide-react'
import { Dialog } from '@/src/components/ui'
import { evaluatePermission } from '@/src/lib/permissions'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { baselineGrade, gradeGroups, gradeLabels } from '@/src/lib/buildings/baselineSort'
import { useAdminEditProtection } from './AdminEditProtection'
import { BuildingForm } from './buildings/BuildingForm'
import { BuildingMedia } from './buildings/BuildingMedia'
import { KnowledgeLedger } from './buildings/KnowledgeLedger'
import { QuarterlyReportPublishPanel } from './quarterly-report/QuarterlyReportPublishPanel'
import { type Building, type Directory, grades, ledgerHref, root, useRead } from './buildings/model'
import s from './buildings/workspace.module.css'

export function matchesGap(b: Building, gap: string) {
  if(gap==='missing_coords') return !b.location_lng || !b.location_lat || Math.abs(b.location_lng)>180 ||
    Math.abs(b.location_lat)>90 || Math.abs(b.location_lng)<.000001 || Math.abs(b.location_lat)<.000001
  if(gap==='missing_area') return !(Number(b.leasable_area)>0) || (b.quarterly_reporting_enabled!==false && !(Number(b.total_area)>0))
  return true
}

type DirectoryTab = 'buildings' | 'pipeline' | 'library'

export function BuildingsAndMaterialsWorkspace({ tab, filter, quarter, ledgerBuildingId }: {
  tab: DirectoryTab | 'quarterly-reports'; filter: string | null; quarter?: string | null; ledgerBuildingId?: string | null
}) {
  return tab === 'quarterly-reports' ? <QuarterlyReportPublishPanel initialQuarter={quarter} />
    : <BuildingDirectoryWorkspace tab={tab} filter={filter} ledgerBuildingId={ledgerBuildingId} />
}

function BuildingDirectoryWorkspace({ tab, filter, ledgerBuildingId }: { tab: DirectoryTab; filter: string | null; ledgerBuildingId?: string | null }) {
  const pipeline = tab==='pipeline'
  const permissions = usePermissionContext()
  const allowed = evaluatePermission(permissions, 'manage')
  const read=useRead<Directory>(root+(pipeline?'/pipeline':''))
  const [search,setSearch]=useState('')
  const [grade,setGrade]=useState('')
  const [market,setMarket]=useState('')
  const [gap,setGap]=useState(filter==='area'?'missing_area':filter==='coordinates'?'missing_coords':filter ?? '')
  const [selected,setSelected]=useState('')
  const [modal,setModal]=useState<Building | 'new'>()
  const [dirty,setDirty]=useState(false)
  const [message,setMessage]=useState('')
  const { requestNavigation } = useAdminEditProtection()
  const data=read.data
  const projects=data?.buildings ?? []
  const markets=Array.from(new Set(projects.map(b=>b.submarket).filter(Boolean)))
  const rows=projects.filter(b=>(!grade || baselineGrade(b.grade)===grade) && (!market || market===b.submarket) &&
    matchesGap(b,gap) && [b.name,b.address,...(Array.isArray(b.former_names)?b.former_names:[])].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const current=rows.find(b=>b.id===selected) ?? rows[0]
  function navigate(fn:()=>void) { void requestNavigation(()=>{ setMessage(''); fn() }) }
  async function saved(id:string) {
    await read.mutate()
    if(modal==='new'){setGrade('');setMarket('');setGap('');setSearch('')}
    setSelected(id);setModal(undefined);setDirty(false)
    setMessage(pipeline ? '已转为存量楼宇，可在填报管理中查看' : '档案已保存')
  }
  if(tab==='library') return <KnowledgeLedger buildings={projects} buildingId={ledgerBuildingId}/>
  return <div className={s.workspace}>
    <div className={s.toolbar}>
      <div className={s.search}><Search size={17}/><input type="search" aria-label="检索楼宇" placeholder="楼宇、曾用名或地址"
        value={search} onChange={e=>{const v=e.target.value;navigate(()=>setSearch(v))}}/></div>
      <select aria-label="按大类筛选" value={grade} onChange={e=>{const v=e.target.value;navigate(()=>setGrade(v))}}>
        <option value="">全部大类</option>{gradeGroups.map(g=><option key={g} value={g}>{gradeLabels[g]}</option>)}
      </select>
      <select aria-label="按商圈筛选" value={market} onChange={e=>{const v=e.target.value;navigate(()=>setMarket(v))}}>
        <option value="">全部商圈</option>{markets.map(m=><option key={m}>{m}</option>)}
      </select>
      {!pipeline && <>
        <select aria-label="缺失项筛选" value={gap} onChange={e=>{const v=e.target.value;navigate(()=>setGap(v))}}>
          <option value="">全部档案</option><option value="missing_coords">缺坐标</option><option value="missing_area">缺面积</option>
        </select>
        <button className={s.primary} onClick={()=>navigate(()=>{setModal('new');setDirty(false)})}><Plus size={16}/>新增在跟楼宇</button>
      </>}
    </div>
    {message && <p role="status">{message}</p>}
    {permissions.configError ? <p role="alert">管理权限校验失败，请稍后重试 <button type="button" className="underline" onClick={()=>permissions.reloadConfig?.()}>重试</button></p> :
      !allowed && !permissions.configLoading ? <p role="status">当前账号暂无管理权限</p> :
      read.error ? <p role="alert">楼宇读取失败，<button onClick={()=>void read.mutate()}>重试</button></p> :
      !data ? <p>正在读取楼宇…</p> : !current ? <p>没有符合条件的楼宇</p> :
      pipeline ? <section className={s.panel}><h3>准入市项目 · {rows.length} 栋</h3>{rows.map(row=>
        <div className={s.pipeline} key={row.id}>
          <strong>{row.name}</strong><span>{grades[row.grade]} · {row.submarket || '商圈待定'}</span>
          <span className={row.project_type==='future'?s.good:s.warn}>{row.project_type==='future'?'未来供应':'待加入存量'}</span>
          <button className={s.secondary} onClick={()=>setModal(row)}>转正为存量楼宇</button>
        </div>)}</section> :
        <div className={s.layout}>
          <aside className={s.list}>
            <strong>在跟楼宇 · {rows.length} 栋</strong>
            <select aria-label="选择楼宇" value={current.id} onChange={e=>{const v=e.target.value;navigate(()=>setSelected(v))}}>
              {rows.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
            <div>{rows.map(row=><button key={row.id} aria-current={row.id===current.id} onClick={()=>navigate(()=>setSelected(row.id))}>
              <strong>{row.name}</strong><span>{row.submarket || '商圈待定'} · {grades[row.grade] || '大类待定'}</span>
            </button>)}</div>
          </aside>
          <article className={s.panel}>
            <div className={s.between}><h2>{current.name}</h2><span>{current.quarterly_reporting_enabled === false ? '不参与季度填报' : current.assignee ? '填报负责人　'+current.assignee : '尚未分配负责人'}</span></div>
            <Link className={s.ledgerLink} href={ledgerHref(current.id)}>查看本楼资料与招商附件台账 →</Link>
            {gap==='missing_area' && current.quarterly_reporting_enabled !== false && !(Number(current.total_area)>0) && <p className={s.warn}>最近一期总面积缺失，请到填报管理核对季度数据。</p>}
            <BuildingForm key={current.id+current.revision} row={current} people={data.people} onSave={saved} onDirty={setDirty}/>
            <BuildingMedia key={current.id} id={current.id}/>
          </article>
        </div>}
    {modal && data && <Dialog open soft size="lg" title={modal==='new'?'新增在跟楼宇':'转正为存量楼宇 · '+modal.name}
      onOpenChange={open=>{if(!open && (!dirty || window.confirm('放弃尚未保存的修改？'))){setModal(undefined);setDirty(false)}}}>
      <BuildingForm row={modal==='new'?undefined:modal} promote={pipeline} people={data.people} onSave={saved} onDirty={setDirty}/>
    </Dialog>}
  </div>
}
