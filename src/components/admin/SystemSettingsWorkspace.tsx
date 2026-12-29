'use client'

import { useDraftTarget } from '@/src/hooks/useDraftTarget'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { Button } from '@/src/components/ui'
import { usePermissionContext, useSystemConfig } from '@/src/lib/system-config/client'
import { configUpdateSchema, type SystemConfig } from '@/src/lib/system-config/schema'
import { evaluatePermission } from '@/src/lib/permissions'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { authFetch } from './adminRequest'
import { useAdminEditProtection } from './AdminEditProtection'
import { useSettingsSave } from './useSettingsSave'
import { activeEntries } from '@/src/lib/drafts/form'
import { IndustryEditor, terms, type Dictionary } from './IndustryEditor'
import { SettingsOrder, field } from './SettingsOrder'

const areas = {
  module_flags: '模块开关', submarket_order: '商圈与顺序', industry_dictionary: '成交字典',
  team_monitor_exclusions: '团队监控排除名单', anomaly_thresholds: '季度异常提醒',
}
type Area = keyof typeof areas
const forms = {
  module_flags: 'moduleFlags', submarket_order: 'submarketOrder', industry_dictionary: 'industry',
  team_monitor_exclusions: 'monitorExclusions', anomaly_thresholds: 'anomalyThresholds',
} as const
const modules = { ppt_studio: 'PPT 制作（PPT Studio）', lease_expiry: '租约到期', ai_entry: 'Colliers AI 入口',
  building_photo_previews: '楼宇图片预览', company_lookup: '企业名称核验' }
const grades = { A: '甲级（含超甲）', B: '乙级', BP: '产业园' }
type Person = { user_id: string; chinese_name: string | null; full_name: string | null; email: string }
const dictionaryUrl = '/api/admin/industry-dictionary'

export function SystemSettingsWorkspace() {
  const permissions = usePermissionContext()
  const allowed = evaluatePermission(permissions, 'manage')
  const [chosenArea, setArea] = useState<Area>()
  const target = useDraftTarget()
  const resume = (Object.keys(forms) as Area[]).find(key => forms[key] === target?.form)
  const area = chosenArea ?? resume ?? 'module_flags'
  const { requestNavigation } = useAdminEditProtection()
  if (permissions.configError) {
    return <p role="alert" className="p-5 text-sm text-red-800">管理权限校验失败，请稍后重试 <button type="button" className="ml-2 underline" onClick={() => permissions.reloadConfig?.()}>重试</button></p>
  }
  if (!allowed) return <p className="p-5 text-sm text-slate-700">{permissions.configLoading ? '正在核对管理权限…' : '当前账号暂无管理权限'}</p>
  return <section className="flex h-full min-w-0 flex-col gap-5 overflow-y-auto bg-[#f2f5f8] p-4 text-sm text-slate-800 sm:p-6">
    <h2 className="text-lg font-semibold">系统设置与业务字典</h2>
    <div className="grid min-w-0 gap-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <nav className="flex flex-wrap content-start gap-1 lg:flex-col" aria-label="选择系统设置">
        {(Object.keys(areas) as Area[]).map(key => <button className="min-h-11 rounded-lg px-3 text-left text-slate-700 hover:bg-slate-200 aria-pressed:bg-[#dce9f5] aria-pressed:font-semibold aria-pressed:text-blue-950"
          key={key} aria-pressed={key === area} onClick={() => { if (area !== key) void requestNavigation(() => setArea(key)) }}>{areas[key]}</button>)}
      </nav>
      <SettingsForm key={area} area={area} resume={resume === area} />
    </div>
  </section>
}

function SettingsForm({ area, resume }: { area: Area; resume: boolean }) {
  const config = useSystemConfig()
  const operator = useAdminOperator()
  const { register } = useAdminEditProtection()
  const { save, message, busy } = useSettingsSave()
  const [draft, setDraft] = useState<SystemConfig | null>(null)
  const [industryDraft, setIndustryDraft] = useState<Dictionary | null>(null)
  const [validation, setValidation] = useState('')
  const [grade, setGrade] = useState<keyof typeof grades>('A')
  const [name, setName] = useState('')
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState({ group: '', add: '', sub: '' })
  const [recovered, setRecovered] = useState(0)
  const [names, setNames] = useState<string>()
  const [rawLimits, setRawLimits] = useState<Record<string, string>>({})
  const [preparing, setPreparing] = useState(false)
  const [search, setSearch] = useState('')
  const industry = useSWR<Dictionary>(area === 'industry_dictionary' ? [dictionaryUrl, operator?.sessionId] : null, () => authFetch(dictionaryUrl))
  const directory = useSWR<{ users: Person[] }>(area === 'team_monitor_exclusions' ? ['settings-directory', operator?.sessionId] : null,
    () => authFetch('/api/admin/users?view=directory'))
  const current = draft ?? config
  const dictionary = industryDraft ?? industry.data
  const changes = !!draft || !!industryDraft
  const dirty = changes || !!name || !!input.add || !!input.sub
  const value = {
    data: area === 'industry_dictionary' ? dictionary : current[area],
    ...(area === 'submarket_order' && { name, grade }),
    ...(area === 'industry_dictionary' && { input }),
    ...(area === 'team_monitor_exclusions' && { names: names ?? current.team_monitor_exclusions.display_names.join('、') }),
    ...(area === 'anomaly_thresholds' && { rawLimits }),
  }
  const cloud = useFormDraft({
    form: formDraft(forms[area]), enabled: editing || dirty || resume, value, dirty,
    paused: area === 'industry_dictionary' && !industry.data,
    onRecover: saved => {
      if (!saved.data) throw Error('请核对设置草稿。')
      if (area === 'industry_dictionary') {
        const restored = saved.data as Dictionary
        if (!Array.isArray(restored.rows) || !restored.config || !industry.data) throw Error('请先读取行业字典。')
        if (restored.snapshot !== industry.data.snapshot) setValidation('行业字典已更新，请核对内容。')
        setIndustryDraft({ ...restored, config: { ...restored.config, aliases: activeEntries(restored.config.aliases) } })
        if (saved.input) setInput(saved.input)
      } else {
        setDraft({ ...config, [area]: saved.data })
        if (saved.grade && Object.hasOwn(grades, saved.grade)) setGrade(saved.grade)
        setName(saved.name ?? '')
        setNames(saved.names)
        setRawLimits(saved.rawLimits ?? {})
      }
      setRecovered(n => n + 1)
    },
  })
  const { waitLocal } = cloud
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    const cleanup = register(Symbol(), async () => {
      if (busy || preparing || !window.confirm('设置尚未提交，确定离开？')) return false
      try { await waitLocal(); return true } catch { return false }
    })
    return () => { cleanup(); window.removeEventListener('beforeunload', warn) }
  }, [dirty, register, busy, preparing, waitLocal])
  const edit = (patch: Partial<SystemConfig>) => { setDraft({ ...current, ...patch }); setValidation('') }
  const markets = current.submarket_order[grade]
  const reorder = (rows: string[]) => edit({ submarket_order: { ...current.submarket_order, [grade]: rows, ...(grade === 'A' && { P: rows }) } })
  const exclusions = current.team_monitor_exclusions
  const limits = current.anomaly_thresholds
  async function submit() {
    if (preparing || busy) return
    if (name.trim() || input.add.trim() || input.sub.trim()) {
      setValidation('请先添加或清空尚未加入目录的名称。')
      return
    }
    const parsed = configUpdateSchema.safeParse({ key: area, value: area === 'industry_dictionary' ? dictionary?.config : current[area] })
    if (!parsed.success) { setValidation('请核对名称、重复的别名和数值范围，至少保留一种需求类型。'); return }
    setPreparing(true)
    try {
      const revision = await cloud.prepare(value)
      const result = area === 'industry_dictionary' ? await save(dictionary, dictionaryUrl) : await save(parsed.data)
      if (!result || !await cloud.completeIfCurrent(revision)) return
      if (area === 'industry_dictionary') { await industry.mutate(result, false); setIndustryDraft(null) }
      setDraft(null)
      setRawLimits({})
      setNames(undefined)
      setEditing(false)
    } catch (error) {
      setValidation(error instanceof Error ? error.message : '草稿尚未同步，请重试。')
    } finally { setPreparing(false) }
  }
  return <div className="min-w-0 rounded-2xl bg-[#e9eff4] px-4 pb-5 sm:px-6">
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-[#e9eff4] py-4">
      <h3 className="text-base font-semibold">{areas[area]}</h3>
      <Button onClick={submit} disabled={!changes || busy || preparing}>{busy ? '正在保存…' : '保存设置'}</Button>
      {(validation || message && (!dirty || message !== '已保存')) && <p className="w-full" role="status">{validation || message}</p>}
    </div>
    <FormDraftPanel draft={cloud} />
    <fieldset onFocusCapture={() => setEditing(true)} disabled={busy || preparing} className="min-w-0">
      {area === 'module_flags' && <div className="grid gap-x-12 gap-y-1 2xl:grid-cols-2">
        {(Object.keys(modules) as (keyof typeof modules)[]).map(key => <label key={key} className="flex flex-wrap items-center justify-between gap-2 py-3">
          {modules[key]}
          <select className={field} value={current.module_flags[key]}
            onChange={e => edit({ module_flags: { ...current.module_flags, [key]: e.target.value } })}>
            <option value="off">关闭</option><option value="admin_only">仅管理员</option><option value="role_based">按角色开放</option>
          </select>
        </label>)}
      </div>}
      {area === 'submarket_order' && <>
        <div className="mb-4 flex flex-wrap gap-3">
          <select className={field} value={grade} aria-label="楼宇等级" onChange={e => setGrade(e.target.value as keyof typeof grades)}>
            {Object.entries(grades).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <input className={field + ' flex-auto'} aria-label="新商圈" placeholder="商圈名称" value={name} onChange={e => setName(e.target.value)} />
          <Button variant="secondary" disabled={!name.trim() || markets.includes(name.trim())} onClick={() => { reorder([...markets, name.trim()]); setName('') }}>添加商圈</Button>
        </div>
        <SettingsOrder rows={markets} label={market => market} change={reorder} render={(market, index) => <>
          <span className="min-w-0 flex-1 break-words">{index + 1}. {market}</span>
          <button className="min-h-11 text-red-800" disabled={markets.length === 1} onClick={() => reorder(markets.filter(item => item !== market))}>移除</button>
        </>} />
      </>}
      {area === 'industry_dictionary' && (dictionary ? <IndustryEditor key={recovered} data={dictionary} input={input} setInput={setInput} change={next => { setValidation(''); setIndustryDraft(next) }} />
        : industry.error ? <button onClick={() => void industry.mutate()}>读取失败，重新加载字典</button> : <p>正在读取字典…</p>)}
      {area === 'team_monitor_exclusions' && <div className="space-y-4">
        <label className="block">按显示名排除
          <textarea className={field + ' mt-2 block w-full py-2'} value={names ?? exclusions.display_names.join('、')}
            onChange={e => { setNames(e.target.value); edit({ team_monitor_exclusions: { ...exclusions, display_names: terms(e.target.value) } }) }} />
        </label>
        <input type="search" className={field + ' w-full'} aria-label="筛选用户" placeholder="搜索姓名或邮箱" value={search} onChange={e => setSearch(e.target.value)} />
        {directory.error && <button onClick={() => void directory.mutate()}>名录读取失败，点击重试</button>}
        <div className="grid min-w-0 gap-2 md:grid-cols-2 2xl:grid-cols-3">
          {directory.data?.users.filter(person => [person.chinese_name, person.full_name, person.email].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
            .map(person => <label key={person.user_id} className="flex min-h-11 items-center gap-2 break-all">
              <input type="checkbox" checked={exclusions.user_ids.includes(person.user_id)} onChange={e => edit({
                team_monitor_exclusions: { ...exclusions, user_ids: e.target.checked ? [...exclusions.user_ids, person.user_id]
                  : exclusions.user_ids.filter(id => id !== person.user_id) },
              })} />
              {person.chinese_name || person.full_name} {person.email}
            </label>)}
        </div>
      </div>}
      {area === 'anomaly_thresholds' && <div className="space-y-4">
        {([['rent_qoq_pct', '租金环比（±%）'], ['vacancy_pp_delta', '空置率变化（±百分点）']] as const).map(([key, label]) =>
          <label key={key} className="flex flex-wrap items-center justify-between gap-2">
            {label}<input type="number" min="0.01" max="100" step="any" className={field + ' w-32'}
              value={rawLimits[key] ?? limits[key]} onChange={e => {
                setRawLimits({ ...rawLimits, [key]: e.target.value })
                edit({ anomaly_thresholds: { ...limits, [key]: Number(e.target.value) } })
              }} />
          </label>)}
      </div>}
    </fieldset>
  </div>
}
