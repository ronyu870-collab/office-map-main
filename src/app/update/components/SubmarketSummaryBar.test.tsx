import * as React from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { buildReport, type ReportInput } from '@/src/components/admin/quarterly-report/model'
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults'
import { SubmarketSummaryBar } from './SubmarketSummaryBar'

vi.mock('@/src/components/admin/quarterly-report/data', () => ({ loadReport: vi.fn() }))
afterEach(cleanup)

function summary() {
  const date = '2027-01-01T10:00:00Z'
  const period = { year: 2027, quarter: 1 }
  const common = { record_year: 2027, record_quarter: 1, created_at: date, total_area: 10000, vacant_area: 0 }
  const input: ReportInput = {
    period, capturedAt: date, users: [], previousMetrics: [],
    buildings: ['one', 'two'].map(id => ({ id, name: id, grade: 'A', submarket: '中心' })),
    submissions: [
      { ...common, id: '1', building_id: 'one', net_effective_rent: 320 },
      { ...common, id: '2', building_id: 'two', net_effective_rent: null },
    ],
  }
  return {
    report: { base: { input, markets: buildReport(input).markets }, failed: false, refresh: vi.fn() },
    name: '中心', tab: 'GradeA' as const, config: DEFAULT_SYSTEM_CONFIG, conflicts: [], getPatches: () => [],
  }
}

it('跨年明确显示两季年份，租金未齐时标明计入栋数，零空置按有效值处理', () => {
  const props = summary()
  const { rerender } = render(<SubmarketSummaryBar {...props} />)
  expect(within(screen.getByRole('group', { name: '2026 Q4' })).getByText('2026')).toBeVisible()
  const current = screen.getByRole('group', { name: '2027 Q1' })
  expect(within(current).getByText('2027')).toBeVisible()
  expect(current).toHaveTextContent('320.0')
  expect(current).toHaveTextContent('0.0%')
  expect(screen.getByText('本季租金计入 1/2 栋')).toBeVisible()
  expect(screen.queryByText(/本季空置计入/)).toBeNull()
  rerender(<SubmarketSummaryBar {...props} getPatches={() => [
    { id: 'two', expected: '2', fields: { net_effective_rent: 400, vacant_area: null } },
  ]} />)
  expect(current).toHaveTextContent('360.0')
  expect(screen.queryByText(/本季租金计入/)).toBeNull()
  expect(screen.getByText('本季空置计入 1/2 栋')).toBeVisible()
  expect(screen.getByText('含未提交')).toBeVisible()
})

it('本季未计入任何存量楼宇时明确说明原因，不将空值当作零', () => {
  render(<SubmarketSummaryBar {...summary()} name="仅未来供应" />)
  expect(screen.getByText('本季暂无计入的存量楼宇')).toBeVisible()
  expect(screen.getByRole('group', { name: '2027 Q1' })).not.toHaveTextContent('0.0%')
  expect(screen.queryByText(/0\/0 栋/)).toBeNull()
})

it('已填但超过总面积的空置数据不计入平均空置率', () => {
  render(<SubmarketSummaryBar {...summary()} getPatches={() => [
    { id: 'one', expected: '1', fields: { vacant_area: 10001 } },
    { id: 'two', expected: '2', fields: { vacant_area: 1000 } },
  ]} />)
  expect(screen.getByText('本季空置计入 1/2 栋')).toBeVisible()
  expect(screen.getByRole('group', { name: '2027 Q1' })).toHaveTextContent('10.0%')
  expect(screen.getByRole('region', { name: '中心 汇总' }).title).toContain('总面积和空置面积均有效')
})
