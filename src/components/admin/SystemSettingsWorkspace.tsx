'use client'

import { useDraftTarget } from '@/src/hooks/useDraftTarget'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import { useCallback, useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { Button } from '@/src/components/ui'
import { revealSelectedTab } from '@/src/components/ui/navigationIntent'
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults'
import { usePermissionContext, useSystemConfig } from '@/src/lib/system-config/client'
import { configUpdateSchema, systemConfigSchema, type SystemConfig } from '@/src/lib/system-config/schema'
import { evaluatePermission } from '@/src/lib/permissions'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { authFetch } from './adminRequest'
import { useAdminEditProtection } from './AdminEditProtection'
import { AdminNavigationLink } from './AdminSidebar'
import { ADMIN_SETTINGS_AREAS as areas, adminDestination, settingsArea, type SettingsArea as Area } from './adminNavigation'
import { supabase } from '@/src/services/supabaseClient'
import { useSettingsSave } from './useSettingsSave'
import { activeEntries } from '@/src/lib/drafts/form'
import { IndustryEditor, terms, type Dictionary, type IndustryInput } from './IndustryEditor'
import { SettingsOrder, field } from './SettingsOrder'

const forms = {
  module_flags: 'moduleFlags', submarket_order: 'submarketOrder', industry_dictionary: 'industry',
  team_monitor_exclusions: 'monitorExclusions', anomaly_thresholds: 'anomalyThresholds',
} as const
const modules = { ppt_studio: 'PPT 制作（PPT Studio）', lease_expiry: '租约到期', ai_entry: 'Colliers AI 入口',
  building_photo_previews: '楼宇图片预览', company_lookup: '企业名称核验' }
const grades = { A: '甲级（含超甲）', B: '乙级', BP: '产业园' }
type Person = { user_id: string; chinese_name: string | null; full_name: string | null; email: string }
const dictionaryUrl = '/api/admin/industry-dictionary'
const descriptions: Record<Area, string> = {
  module_flags: '选择各模块的开放范围',
  submarket_order: '甲级与超甲使用相同顺序',
  industry_dictionary: '管理行业、别名和需求类型',
  team_monitor_exclusions: '按姓名或账号排除监控对象',
  anomaly_thresholds: '设置环比异常提醒阈值',
}

export function SystemSettingsWorkspace({ tab }: { tab?: string | null } = {}) {
  const permissions = usePermissionContext()
  const allowed = evaluatePermission(permissions, 'manage')
  const target = useDraftTarget()
  const resume = (Object.keys(forms) as Area[]).find(key => forms[key] === target?.form)
  const [localArea, setLocalArea] = useState<Area>()
  const area = tab === undefined ? localArea ?? resume ?? 'module_flags' : settingsArea(tab)
  if (permissions.configError) {
    return <div role="alert" className="p-5 text-sm text-red-800">
      管理权限校验失败。当前配置尚未核实，为避免用默认值覆盖原设置，已暂停保存。
      <Button variant="secondary" className="ml-2" onClick={() => permissions.reloadConfig?.()}>重试</Button>
    </div>
  }
  if (permissions.configLoading) return <p className="p-5 text-sm" role="status">正在核对管理权限…</p>
  if (!allowed) return <div className="p-5 text-sm" role="alert">当前账号暂无管理权限
    <Button className="ml-2" variant="secondary" onClick={() => permissions.reloadConfig?.()}>重新核对</Button>
  </div>
  return <section className="flex h-full min-w-0 flex-col gap-3 overflow-y-auto bg-[var(--cd-color-canvas)] p-3 text-sm text-[var(--cd-color-text-primary)] sm:gap-4 sm:p-6">
    <h2 className="text-base font-semibold">系统设置与业务字典</h2>
    <div className="grid min-w-0 gap-3 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-5">
      <nav className="flex min-w-0 gap-1 overflow-x-auto overscroll-x-contain lg:flex-col" aria-label="选择系统设置">
        {(Object.keys(areas) as Area[]).map(key => <AdminNavigationLink
          className="inline-flex min-h-11 shrink-0 scroll-mx-3 items-center rounded-[var(--cd-radius-md)] px-3 text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] aria-[current=page]:bg-[var(--cd-color-brand-soft)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--cd-color-brand)]"
          key={key} href={adminDestination('settings', key)} selected={key === area} aria-current={key === area ? 'page' : undefined}
          ref={key === area ? revealSelectedTab : undefined}
          navigate={tab === undefined ? () => setLocalArea(key) : undefined}>{areas[key]}</AdminNavigationLink>)}
      </nav>
      <SettingsForm key={area} area={area} resume={resume === area} />
    </div>
  </section>
}

// The public read model can fall back to defaults. A write form must first
// verify its own stored row under the signed-in operator's read policy.
async function readStoredSetting(area: Area) {
  const { data, error } = await supabase.from('site_system_config').select('key,value,schema_version').eq('key', area).maybeSingle()
  if (error || !data || data.schema_version !== 1 || data.key !== area) throw new Error('配置读取失败')
  return configUpdateSchema.parse({ key: data.key, value: data.value })
}

function SettingsForm({ area, resume }: { area: Area; resume: boolean }) {
  const config = useSystemConfig()
  const operator = useAdminOperator()
  const { save, message, busy } = useSettingsSave()
  const [draft, setDraft] = useState<SystemConfig | null>(null)
  const [industryDraft, setIndustryDraft] = useState<Dictionary | null>(null)
  const [validation, setValidation] = useState('')
  const [industryConflict, setIndustryConflict] = useState('')
  const [pendingIndustry, setPendingIndustry] = useState(false)
  const updatePendingIndustry = useCallback((pending: boolean) => {
    setPendingIndustry(pending)
    if (!pending) setValidation('')
  }, [])
  const saving = useRef(false)
  const form = useRef<HTMLFieldSetElement>(null)
  const stored = useSWR(area !== 'industry_dictionary' && operator ? ['admin-setting', operator.userId, operator.sessionId, area] : null,
    () => readStoredSetting(area), { shouldRetryOnError: false, revalidateOnFocus: false, revalidateOnMount: true })

  const [grade, setGrade] = useState<keyof typeof grades>('A')
  const [name, setName] = useState('')
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState<IndustryInput>({ group: '', add: '', sub: '' })
  const [recovered, setRecovered] = useState(0)
  const [names, setNames] = useState<string>()
  const [rawLimits, setRawLimits] = useState<Record<string, string>>({})
  const [preparing, setPreparing] = useState(false)
  const [search, setSearch] = useState('')
  const industry = useSWR<Dictionary>(area === 'industry_dictionary' && operator ? [dictionaryUrl, operator.userId, operator.sessionId] : null, async () => {
    const result = await authFetch(dictionaryUrl)
    if (!Array.isArray(result.rows) || typeof result.snapshot !== 'string' || result.snapshot.length !== 32
      || !systemConfigSchema.shape.industry_dictionary.safeParse(result.config).success) throw new Error('字典读取失败')
    return result
  }, { shouldRetryOnError: false, revalidateOnMount: true, revalidateOnFocus: false })
  const directory = useSWR<{ users: Person[] }>(area === 'team_monitor_exclusions' && operator ? ['settings-directory', operator.userId, operator.sessionId] : null,
    async () => {
      const result = await authFetch('/api/admin/users?view=directory')
      if (!Array.isArray(result.users) || result.users.some((person: Person) => typeof person?.user_id !== 'string')) {
        throw new Error('人员名录格式异常')
      }
      return result
    }, { shouldRetryOnError: false })
  const baseline = stored.data ? { ...config, [area]: stored.data.value } : DEFAULT_SYSTEM_CONFIG
  const current = draft ?? baseline
  const dictionary = industryDraft ?? industry.data
  const editingIndustry = area === 'industry_dictionary'
  const dataRead = editingIndustry ? industry : stored
  const readFailed = !!dataRead.error
  const verified = !!dataRead.data && !readFailed && !dataRead.isValidating
  const dirty = editingIndustry
    ? !!industryDraft && JSON.stringify(industryDraft) !== JSON.stringify(industry.data)
    : !!draft && JSON.stringify(current[area]) !== JSON.stringify(baseline[area])
  const pendingName = area === 'submarket_order' && !!name.trim()
  const pendingEdit = dirty || pendingName || pendingIndustry || !!industryConflict
  const value = {
    data: area === 'industry_dictionary' ? dictionary : current[area],
    ...(area === 'submarket_order' && { name, grade }),
    ...(area === 'industry_dictionary' && { input }),
    ...(area === 'team_monitor_exclusions' && { names: names ?? current.team_monitor_exclusions.display_names.join('、') }),
    ...(area === 'anomaly_thresholds' && { rawLimits }),
  }
  const cloud = useFormDraft({
    form: formDraft(forms[area]), enabled: verified && (editing || pendingEdit || resume), value, dirty: pendingEdit,
    paused: !verified,
    onRecover: saved => {
      if (!saved.data) throw Error('请核对设置草稿。')
      if (area === 'industry_dictionary') {
        const restored = saved.data as Dictionary
        if (!Array.isArray(restored.rows) || !restored.config || !industry.data) throw Error('请先读取行业字典。')
        if (restored.snapshot !== industry.data.snapshot) setValidation('行业字典已更新，请核对内容。')
        setIndustryDraft({ ...restored, config: { ...restored.config, aliases: activeEntries(restored.config.aliases) } })
        if (saved.input) setInput(saved.input)
      } else {
        setDraft({ ...baseline, [area]: saved.data })
        if (saved.grade && Object.hasOwn(grades, saved.grade)) setGrade(saved.grade)
        setName(saved.name ?? '')
        setNames(saved.names)
        setRawLimits(saved.rawLimits ?? {})
      }
      setRecovered(n => n + 1)
    },
  })
  const { register, confirmDiscard } = useAdminEditProtection()
  const { waitLocal } = cloud
  useEffect(() => {
    if (!pendingEdit) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    const cleanup = register(Symbol('settings'), async () => {
      if (busy || preparing || !await confirmDiscard('设置尚未保存，确定放弃本次修改？')) return false
      try { await waitLocal(); return true } catch { return false }
    })
    return () => { cleanup(); window.removeEventListener('beforeunload', warn) }
  }, [pendingEdit, register, confirmDiscard, busy, preparing, waitLocal])
  const edit = (patch: Partial<SystemConfig>) => { setDraft({ ...current, ...patch }); setValidation('') }
  const markets = current.submarket_order[grade]
  const reorder = (rows: string[]) => edit({ submarket_order: { ...current.submarket_order, [grade]: rows, ...(grade === 'A' && { P: rows }) } })
  const exclusions = current.team_monitor_exclusions
  const limits = current.anomaly_thresholds
  async function submit() {
    if (saving.current || busy || cloud.offered || cloud.busy || !verified || !dirty || industryConflict) return
    if (pendingIndustry) {
      setValidation('请先添加子行业，或清空尚未添加的名称。')
      form.current?.querySelector<HTMLInputElement>('[aria-label="新增子行业名称"]')?.focus()
      return
    }
    if (pendingName) {
      setValidation('请先添加商圈，或清空尚未添加的名称。')
      form.current?.querySelector<HTMLInputElement>('[aria-label="新商圈"]')?.focus()
      return
    }
    const input = configUpdateSchema.safeParse({ key: area, value: area === 'industry_dictionary' ? dictionary?.config : current[area] })
    if (!input.success) {
      setValidation(area === 'anomaly_thresholds' ? '请填写大于 0 且不超过 100 的数值。' : '请核对名称、重复的别名和数值范围，至少保留一种需求类型。')
      form.current?.querySelector<HTMLElement>(':invalid, [aria-invalid="true"]')?.focus()
      return
    }
    saving.current = true
    setPreparing(true)
    try {
      const revision = await cloud.prepare(value)
      const result = editingIndustry ? await save(dictionary, dictionaryUrl) : await save(input.data)
      if (!result || !await cloud.completeIfCurrent(revision)) return
      if (editingIndustry) { await industry.mutate(result, false); setIndustryDraft(null) }
      else await stored.mutate(input.data, false)
      setDraft(null)
      setRawLimits({})
      setNames(undefined)
      setEditing(false)
    } catch (error) {
      setValidation(error instanceof Error ? error.message : '草稿尚未同步，请重试。')
    } finally { saving.current = false; setPreparing(false) }
  }
  return <div className="min-w-0 rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 pb-4 sm:px-5">
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] py-2 sm:py-3">
      <p className="min-w-0 flex-1 text-[var(--cd-color-text-secondary)]">{descriptions[area]}</p>
      <Button onClick={submit} disabled={!verified || !dirty || busy || preparing || cloud.offered || cloud.busy || !!industryConflict}>{busy ? '正在保存…' : '保存设置'}</Button>
      {validation && <p id="settings-validation" className="w-full text-red-800" role="alert">{validation}</p>}
      {!validation && message && (!dirty || message !== '已保存') && <p className="w-full" role="status">{message}</p>}
    </div>
    {readFailed && <div className="my-3 flex flex-wrap items-center gap-2 rounded-[var(--cd-radius-md)] bg-[var(--cd-color-warning-soft)] p-3 text-amber-950" role="alert">
      {editingIndustry ? '字典读取失败，已暂停保存。' : stored.data || draft ? '当前配置无法重新核实，已保留页面内容并暂停保存。' : '设置读取失败，以下仅为默认值，已禁止保存。'}
      <Button variant="secondary" disabled={dataRead.isValidating} onClick={() => { void dataRead.mutate() }}>重新读取</Button>
    </div>}
    {!readFailed && !dataRead.data && <p className="py-4" role="status">正在核对已保存的设置…</p>}
    <FormDraftPanel draft={cloud} />
    <fieldset ref={form} onFocusCapture={() => setEditing(true)} disabled={busy || preparing || !verified} className="min-w-0 pt-2" hidden={!dataRead.data && !readFailed}>
      {area === 'module_flags' && <div className="grid gap-x-10 xl:grid-cols-2 2xl:grid-cols-3 min-[140rem]:grid-cols-5">
        {(Object.keys(modules) as (keyof typeof modules)[]).map(key => <label key={key} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-[var(--cd-color-border)] py-3 last:border-0">
          {modules[key]}
          <select className={field} value={current.module_flags[key]}
            onChange={e => edit({ module_flags: { ...current.module_flags, [key]: e.target.value } })}>
            <option value="off">关闭</option><option value="admin_only">仅管理员</option><option value="role_based">按角色开放</option>
          </select>
        </label>)}
      </div>}
      {area === 'submarket_order' && <>
        <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:flex sm:flex-wrap sm:gap-3">
          <select className={field + ' col-span-2'} value={grade} aria-label="楼宇等级" onChange={e => setGrade(e.target.value as keyof typeof grades)}>
            {Object.entries(grades).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <input className={field + ' w-full sm:w-auto sm:flex-auto'} aria-label="新商圈" placeholder="商圈名称" value={name} onChange={e => { setName(e.target.value); setValidation('') }} />
          <Button variant="secondary" disabled={!name.trim() || markets.includes(name.trim())} onClick={() => { reorder([...markets, name.trim()]); setName('') }}>添加商圈</Button>
        </div>
        <SettingsOrder rows={markets} label={market => market} change={reorder} render={(market, index) => <>
          <span className="min-w-0 flex-1 break-words">{index + 1}. {market}</span>
          <button aria-label={'移除' + market} className="min-h-11 min-w-11 text-red-800" disabled={markets.length === 1} onClick={() => reorder(markets.filter(item => item !== market))}>移除</button>
        </>} />
      </>}
      {editingIndustry && dictionary && <IndustryEditor key={recovered} data={dictionary} input={input} setInput={setInput} change={next => { setValidation(''); setIndustryDraft(next) }} onConflictChange={setIndustryConflict} onPendingChange={updatePendingIndustry} />}
      {area === 'team_monitor_exclusions' && <div className="space-y-4">
        <label className="block">按显示名排除
          <textarea className={field + ' mt-2 block w-full py-2'} value={names ?? exclusions.display_names.join('、')}
            onChange={e => { setNames(e.target.value); edit({ team_monitor_exclusions: { ...exclusions, display_names: terms(e.target.value) } }) }} />
        </label>
        <input type="search" className={field + ' w-full'} aria-label="筛选用户" placeholder="搜索姓名或邮箱" value={search} onChange={e => setSearch(e.target.value)} />
        {directory.error && <div role="alert" className="flex flex-wrap items-center gap-2 text-red-800">
          人员名录读取失败。<Button variant="secondary" disabled={directory.isValidating} onClick={() => void directory.mutate()}>重新读取名录</Button>
        </div>}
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
          <label key={key} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            {label}<input type="number" min="0" max="100" step="any" required inputMode="decimal" className={field + ' w-24 text-right tabular-nums sm:w-32'}
              aria-invalid={!(limits[key] > 0 && limits[key] <= 100)} aria-describedby={validation ? 'settings-validation' : undefined} value={rawLimits[key] ?? limits[key]} onChange={e => {
                setRawLimits({ ...rawLimits, [key]: e.target.value })
                edit({ anomaly_thresholds: { ...limits, [key]: Number(e.target.value) } })
              }} />
          </label>)}
      </div>}
    </fieldset>
  </div>
}
