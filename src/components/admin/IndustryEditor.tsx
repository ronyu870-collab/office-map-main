'use client'

import { demandNames, type SystemConfig } from '@/src/lib/system-config/schema'
import type { IndustryRow } from '@/src/app/lease-submission/industryDictionary'
import { Button } from '@/src/components/ui'
import { SettingsOrder, field } from './SettingsOrder'

type Row = IndustryRow & { id: string }
export type Dictionary = { rows: Row[]; config: SystemConfig['industry_dictionary']; snapshot: string }
export const terms = (text: string) => [...new Set(text.split(/[,，、\n]/).map(value => value.trim()).filter(Boolean))]

function Aliases({ name, values, change }: { name: string; values: string[]; change: (values: string[]) => void }) {
  return <input className={field + ' w-48 flex-auto'} aria-label={name + '别名'} placeholder="别名，用逗号分隔"
    defaultValue={values.join('、')} onChange={event => change(terms(event.target.value))} />
}

export type IndustryInput = { group: string; add: string; sub: string }
export function IndustryEditor({ data, change, input, setInput }: {
  data: Dictionary; change: (next: Dictionary) => void
  input: IndustryInput; setInput: (next: IndustryInput) => void
}) {
  const { rows, config } = data
  const groups = [...new Set(rows.map(row => row.industry_level1))]
  const { group, add, sub } = input
  const setGroup = (group: string) => setInput({ ...input, group })
  const update = (patch: Partial<typeof config>) => change({ ...data, config: { ...config, ...patch } })
  const reorder = (next: Row[]) => change({ ...data, rows: next.map((row, sort_order) => ({ ...row, sort_order })) })
  const patch = (row: Row, next: Partial<Row>) => reorder(rows.map(item => item === row ? { ...item, ...next } : item))
  const demands = config.demand_types ?? demandNames.map(name => ({ name, aliases: [] as string[], enabled: true }))
  const activeRows = rows.filter(row => row.industry_level1 === group)
  const groupName = group || add.trim()
  return <div className="space-y-5">
    <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={config.custom_sub_industry_allowed} onChange={e => update({ custom_sub_industry_allowed: e.target.checked })} />
      允许填报人自定义子行业
    </label>
    <h3 className="font-semibold">成交行业与子行业</h3>
    <select className={field} aria-label="选择行业" value={group} onChange={e => setGroup(e.target.value)}>
      <option value="">全部行业</option>{groups.map(name => <option key={name}>{name}</option>)}
    </select>
    <div className="flex flex-wrap gap-3">
      {!group && <input className={field} aria-label="新增行业名称" placeholder="行业名称" value={add} onChange={e => setInput({ ...input, add: e.target.value })} />}
      <input className={field} aria-label="新增子行业名称" placeholder="子行业名称" value={sub} onChange={e => setInput({ ...input, sub: e.target.value })} />
      <Button variant="secondary" disabled={!groupName || !sub.trim() || rows.some(row => row.industry_level1 === groupName && row.sub_industry === sub.trim())}
        onClick={() => {
          reorder([...rows, { id: crypto.randomUUID(), industry_level1: groupName, sub_industry: sub.trim(), is_active: true, sort_order: rows.length, aliases: [] }])
          setInput({ group: groupName, add: '', sub: '' })
        }}>添加子行业</Button>
    </div>
    {group ? <SettingsOrder rows={activeRows} label={row => row.sub_industry || row.industry_level1}
      change={next => reorder(groups.flatMap(name => name === group ? next : rows.filter(row => row.industry_level1 === name)))}
      render={row => <>
        <label className="flex items-center gap-2"><input type="checkbox" checked={row.is_active}
          onChange={event => patch(row, { is_active: event.target.checked })} />{row.sub_industry || group}</label>
        <Aliases name={row.sub_industry || group} values={row.aliases} change={aliases => patch(row, { aliases })} />
      </>} /> :
      <SettingsOrder rows={groups} label={name => name} change={next => reorder(next.flatMap(name => rows.filter(row => row.industry_level1 === name)))}
        render={name => <>
          <label className="flex items-center gap-2"><input type="checkbox" checked={rows.some(row => row.industry_level1 === name && row.is_active)}
            onChange={e => reorder(rows.map(row => row.industry_level1 === name ? { ...row, is_active: e.target.checked } : row))} />{name}</label>
          <Aliases name={name} values={Object.keys(config.aliases).filter(key => config.aliases[key] === name)} change={values => {
            const aliases = Object.fromEntries(Object.entries(config.aliases).filter(([, value]) => value !== name))
            update({ aliases: { ...aliases, ...Object.fromEntries(values.map(alias => [alias, name])) } })
          }} />
          <button className="min-h-11 text-blue-900" onClick={() => setGroup(name)}>管理子行业</button>
        </>} />}
    <h3 className="font-semibold">需求类型</h3>
    <SettingsOrder rows={demands} label={item => item.name} change={demand_types => update({ demand_types })}
      render={item => {
        const changeItem = (patch: Partial<typeof item>) => update({ demand_types: demands.map(row => row === item ? { ...item, ...patch } : row) })
        return <>
          <label className="flex items-center gap-2"><input type="checkbox" checked={item.enabled}
            onChange={e => changeItem({ enabled: e.target.checked })} />{item.name}</label>
          <Aliases name={item.name} values={item.aliases} change={aliases => changeItem({ aliases })} />
        </>
      }} />
  </div>
}
