'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import { demandNames, type SystemConfig } from '@/src/lib/system-config/schema'
import type { IndustryRow } from '@/src/app/lease-submission/industryDictionary'
import { Button } from '@/src/components/ui'
import { SettingsOrder, field } from './SettingsOrder'

type Row = IndustryRow & { id: string }
export type Dictionary = { rows: Row[]; config: SystemConfig['industry_dictionary']; snapshot: string }
const splitTerms = (text: string) => text.split(/[,，、\n]/).map(value => value.trim()).filter(Boolean)
export const terms = (text: string) => [...new Set(splitTerms(text))]

type AliasOwner = { name: string; aliases: string[] }

function aliasConflict(text: string, name: string, owners: AliasOwner[]) {
  const seen = new Set<string>()
  for (const alias of splitTerms(text)) {
    if (seen.has(alias)) return `“${alias}”已填写两次，请保留一个。`
    seen.add(alias)
    const owner = owners.find(item => item.name === alias || (item.name !== name && item.aliases.includes(alias)))
    if (owner) return `“${alias}”已用于“${owner.name}”，请更换别名。`
  }
  return ''
}

function Aliases({ name, values, change, owners, report }: {
  name: string
  values: string[]
  change: (values: string[]) => void
  owners: AliasOwner[]
  report: (id: string, message: string) => void
}) {
  const id = useId()
  const [text, setText] = useState<string | null>(null)
  const conflict = text == null ? '' : aliasConflict(text, name, owners)
  // A conflict leaves the owner's stored aliases intact. Do not apply the
  // blocked value implicitly if the other owner is edited later.
  const needsReview = text != null && !conflict && JSON.stringify(terms(text)) !== JSON.stringify(values)
  const message = conflict || (needsReview ? '原冲突已解除，请确认是否应用这个别名。' : '')
  useEffect(() => { report(id, message) }, [id, message, report])
  return <div className="min-w-0 basis-48 grow">
    <input className={field + ' w-full'} aria-label={name + '别名'} placeholder="别名，用逗号分隔"
      value={text ?? values.join('、')} aria-invalid={!!message} aria-describedby={message ? id : undefined}
      onBlur={() => { if (!message) setText(null) }}
      onChange={event => {
        const next = event.target.value
        setText(next)
        if (!aliasConflict(next, name, owners)) change(terms(next))
      }} />
    {message && <div id={id} className="flex flex-wrap items-center gap-2 text-sm">
      <span role="alert" className="break-words text-[var(--cd-color-danger)]">{message}</span>
      {needsReview && <button type="button" className="min-h-11 min-w-11 text-[var(--cd-color-brand)]" onClick={() => change(terms(text))}>确认应用</button>}
      <button type="button" className="min-h-11 min-w-11 text-[var(--cd-color-brand)]" onClick={() => setText(null)}>还原</button>
    </div>}
  </div>
}

export function IndustryEditor({ data, change, onConflictChange, onPendingChange }: {
  data: Dictionary
  change: (next: Dictionary) => void
  onConflictChange?: (message: string) => void
  onPendingChange?: (pending: boolean) => void
}) {
  const { rows, config } = data
  const groups = [...new Set(rows.map(row => row.industry_level1))]
  const [group, setGroup] = useState('')
  const [add, setAdd] = useState('')
  const [sub, setSub] = useState('')
  const pending = !!(add.trim() || sub.trim())
  useEffect(() => { onPendingChange?.(pending) }, [pending, onPendingChange])
  const update = (patch: Partial<typeof config>) => change({ ...data, config: { ...config, ...patch } })
  const reorder = (next: Row[]) => change({ ...data, rows: next.map((row, sort_order) => ({ ...row, sort_order })) })
  const patch = (row: Row, next: Partial<Row>) => reorder(rows.map(item => item === row ? { ...item, ...next } : item))
  const demands = config.demand_types ?? demandNames.map(name => ({ name, aliases: [] as string[], enabled: true }))
  const activeRows = rows.filter(row => row.industry_level1 === group)
  const groupName = group || add.trim()
  const [conflicts, setConflicts] = useState<Record<string, string>>({})
  const report = useCallback((id: string, message: string) => {
    setConflicts(prev => {
      if ((prev[id] ?? '') === message) return prev
      const next = { ...prev }
      if (message) next[id] = message
      else delete next[id]
      return next
    })
  }, [])
  const warning = Object.values(conflicts)[0] ?? ''
  useEffect(() => { onConflictChange?.(warning) }, [warning, onConflictChange])
  const groupOwners = [...new Set([...groups, ...Object.values(config.aliases)])].map(name => ({
    name, aliases: Object.keys(config.aliases).filter(key => config.aliases[key] === name),
  }))
  const subOwners = activeRows.map(row => ({ name: row.sub_industry || group, aliases: row.aliases }))
  const aliasInUse = Object.hasOwn(config.aliases, groupName) ? config.aliases[groupName] :
    rows.find(row => row.industry_level1 === groupName && row.aliases.includes(sub.trim()))?.sub_industry
  return <div className="space-y-5">
    <label className="flex min-h-11 min-w-11 items-center gap-2">
      <input type="checkbox" checked={config.custom_sub_industry_allowed} onChange={e => update({ custom_sub_industry_allowed: e.target.checked })} />
      允许填报人自定义子行业
    </label>
    <h3 className="font-semibold">成交行业与子行业</h3>
    <select className={field} aria-label="选择行业" disabled={!!warning} value={group} onChange={e => setGroup(e.target.value)}>
      <option value="">全部行业</option>{groups.map(name => <option key={name}>{name}</option>)}
    </select>
    <div className="flex flex-wrap gap-3">
      {!group && <input className={field} aria-label="新增行业名称" placeholder="行业名称" value={add} onChange={e => setAdd(e.target.value)} />}
      <input className={field} aria-label="新增子行业名称" placeholder="子行业名称" value={sub} onChange={e => setSub(e.target.value)} />
      <Button variant="secondary" disabled={!!warning || !!aliasInUse || !groupName || !sub.trim() || rows.some(row => row.industry_level1 === groupName && row.sub_industry === sub.trim())}
        onClick={() => {
          reorder([...rows, { id: crypto.randomUUID(), industry_level1: groupName, sub_industry: sub.trim(), is_active: true, sort_order: rows.length, aliases: [] }])
          setGroup(groupName); setAdd(''); setSub('')
        }}>添加子行业</Button>
      {aliasInUse && <p role="alert" className="text-sm text-[var(--cd-color-danger)]">该名称已作为“{aliasInUse}”的别名使用，请更换名称。</p>}
    </div>
    {group ? <SettingsOrder rows={activeRows} label={row => row.sub_industry || row.industry_level1}
      change={next => reorder(groups.flatMap(name => name === group ? next : rows.filter(row => row.industry_level1 === name)))}
      render={row => <>
        <label className="flex min-h-11 min-w-11 items-center gap-2"><input type="checkbox" checked={row.is_active}
          onChange={event => patch(row, { is_active: event.target.checked })} />{row.sub_industry || group}</label>
        <Aliases report={report} owners={subOwners} name={row.sub_industry || group} values={row.aliases} change={aliases => patch(row, { aliases })} />
      </>} /> :
      <SettingsOrder rows={groups} label={name => name} change={next => reorder(next.flatMap(name => rows.filter(row => row.industry_level1 === name)))}
        render={name => <>
          <label className="flex min-h-11 min-w-11 items-center gap-2"><input type="checkbox" checked={rows.some(row => row.industry_level1 === name && row.is_active)}
            onChange={e => reorder(rows.map(row => row.industry_level1 === name ? { ...row, is_active: e.target.checked } : row))} />{name}</label>
          <Aliases report={report} owners={groupOwners} name={name} values={Object.keys(config.aliases).filter(key => config.aliases[key] === name)} change={values => {
            const aliases = Object.fromEntries(Object.entries(config.aliases).filter(([, value]) => value !== name))
            update({ aliases: { ...aliases, ...Object.fromEntries(values.map(alias => [alias, name])) } })
          }} />
          <button type="button" disabled={!!warning} className="min-h-11 text-[var(--cd-color-brand)] disabled:opacity-50" onClick={() => setGroup(name)}>管理子行业</button>
        </>} />}
    <h3 className="font-semibold">需求类型</h3>
    <SettingsOrder rows={demands} label={item => item.name} change={demand_types => update({ demand_types })}
      render={item => {
        const changeItem = (patch: Partial<typeof item>) => update({ demand_types: demands.map(row => row === item ? { ...item, ...patch } : row) })
        return <>
          <label className="flex min-h-11 min-w-11 items-center gap-2"><input type="checkbox" checked={item.enabled}
            onChange={e => changeItem({ enabled: e.target.checked })} />{item.name}</label>
          <Aliases report={report} owners={demands} name={item.name} values={item.aliases} change={aliases => changeItem({ aliases })} />
        </>
      }} />
  </div>
}
