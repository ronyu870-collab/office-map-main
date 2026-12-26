import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { IndustryEditor, type Dictionary } from '../IndustryEditor'

function mount() {
  const config: Dictionary = {
    snapshot: 'mock',
    config: { use_table: 'industry_classification', aliases: { 银行: '金融', 网络: '科技' }, custom_sub_industry_allowed: true },
    rows: [
      { id: '1', industry_level1: '金融', sub_industry: '商业银行', aliases: ['商行'], is_active: true, sort_order: 0 },
      { id: '2', industry_level1: '金融', sub_industry: '投资银行', aliases: ['投行'], is_active: true, sort_order: 1 },
      { id: '3', industry_level1: '科技', sub_industry: '软件', aliases: ['开发'], is_active: true, sort_order: 2 },
    ],
  }
  const report = vi.fn()
  const changed = vi.fn()
  const pending = vi.fn()
  function Sample() {
    const [data, setData] = useState(config)
    return <IndustryEditor data={data} onConflictChange={report} onPendingChange={pending}
      change={next => { changed(next); setData(next) }} />
  }
  render(<Sample />)
  return { changed, report, pending }
}

afterEach(cleanup)

it('keeps the original owner for duplicate aliases until the conflicting value is corrected', () => {
  const { changed, report } = mount()
  const alias = screen.getByLabelText('科技别名')
  fireEvent.change(alias, { target: { value: '银行' } })
  expect(changed).not.toHaveBeenCalled()
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('金融'))
  expect(screen.getByRole('alert')).toHaveTextContent('银行')
  expect(alias).toHaveAttribute('aria-invalid', 'true')
  fireEvent.change(alias, { target: { value: '信息、信息' } })
  expect(screen.getByRole('alert')).toHaveTextContent('已填写两次')
  fireEvent.change(alias, { target: { value: '信息' } })
  expect(report).toHaveBeenLastCalledWith('')
  expect(changed.mock.calls[0][0].config.aliases).toEqual({ 银行: '金融', 信息: '科技' })
})

it('checks sub-industry aliases per group, canonical demand names, and incomplete new industry text', () => {
  const { report, pending, changed } = mount()
  const name = screen.getByLabelText('新增行业名称')
  fireEvent.change(name, { target: { value: '广告' } })
  expect(pending).toHaveBeenLastCalledWith(true)
  fireEvent.change(name, { target: { value: '' } })
  expect(pending).toHaveBeenLastCalledWith(false)
  fireEvent.change(screen.getByLabelText('选择行业'), { target: { value: '金融' } })
  fireEvent.change(screen.getByLabelText('商业银行别名'), { target: { value: '投行' } })
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('投资银行'))
  fireEvent.click(screen.getByRole('button', { name: '还原' }))
  expect(screen.getByLabelText('商业银行别名')).toHaveValue('商行')
  fireEvent.change(screen.getByLabelText('新租别名'), { target: { value: '搬迁' } })
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('搬迁'))
  expect(changed).not.toHaveBeenCalled()
})
