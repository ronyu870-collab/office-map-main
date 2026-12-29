import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults'
import { RolePermissionPanel } from '../RolePermissionPanel'

const mocks = vi.hoisted(() => ({
  save: vi.fn(), read: vi.fn(),
  paused: false,
  exhausted: false,
}))

vi.mock('@/src/lib/system-config/client', () => ({
  usePermissionContext: () => ({
    role: 'admin',
    active: true,
    isImpersonating: false,
    aiPaused: mocks.paused,
    budgetExhausted: mocks.exhausted,
    config: mocks.paused || mocks.exhausted ? enabledConfig : DEFAULT_SYSTEM_CONFIG,
  }),
}))

vi.mock('../adminRequest', () => ({ authFetch: mocks.read }))

vi.mock('../useSettingsSave', () => ({
  useSettingsSave: () => ({ busy: false, save: mocks.save, message: '' }),
}))

afterEach(() => {
  cleanup()
  mocks.save.mockReset()
  mocks.read.mockReset()
  mocks.paused = mocks.exhausted = false
})

describe('RolePermissionPanel', () => {
  it('retains checkbox focus while toggling editor capabilities in the permission matrix', () => {
    mocks.save.mockResolvedValue(undefined)
    render(<RolePermissionPanel />)

    const aiToggle = screen.getAllByRole('checkbox')[3] as HTMLInputElement
    aiToggle.focus()
    expect(document.activeElement).toBe(aiToggle)

    fireEvent.click(aiToggle)
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(aiToggle)
  })
})

const enabledConfig = {
  ...DEFAULT_SYSTEM_CONFIG,
  module_flags: { ...DEFAULT_SYSTEM_CONFIG.module_flags, ai_entry: 'role_based' },
  role_ai_policy: { ...DEFAULT_SYSTEM_CONFIG.role_ai_policy, editor: {
    ...DEFAULT_SYSTEM_CONFIG.role_ai_policy.editor, ai_chat: true,
  } },
}

it('权限调整丢失回执时，重试先核对实际配置，已生效不重复写入', async () => {
  mocks.save.mockRejectedValueOnce(new Error('lost reply'))
  mocks.read.mockResolvedValue({ config: enabledConfig })
  render(<RolePermissionPanel />)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Colliers AI 对话' }))
  expect(await screen.findByText('结果尚未确认，修改已保留。')).toBeVisible()
  expect(mocks.save).toHaveBeenCalledWith({ editorAi: true })
  fireEvent.click(screen.getByText('重试调整'))
  expect(await screen.findByText('已核验，权限已生效。')).toBeVisible()
  expect(mocks.read).toHaveBeenCalledWith('/api/system-config', { cache: 'no-store' })
  expect(mocks.save).toHaveBeenCalledTimes(1)
})

it('核验只读，只有确认未生效并主动重试时才写入第二次', async () => {
  mocks.save.mockResolvedValue(null)
  mocks.read.mockResolvedValue({ config: DEFAULT_SYSTEM_CONFIG })
  render(<RolePermissionPanel />)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Colliers AI 对话' }))
  expect(await screen.findByText('权限尚未生效，请检查后重试。')).toBeVisible()
  fireEvent.click(screen.getByText('核验结果'))
  expect(await screen.findByText('权限尚未生效，请检查后重试。')).toBeVisible()
  expect(mocks.save).toHaveBeenCalledTimes(1)
  expect(mocks.read).toHaveBeenCalledTimes(2)
  mocks.read.mockResolvedValueOnce({ config: DEFAULT_SYSTEM_CONFIG }).mockResolvedValueOnce({ config: enabledConfig })
  fireEvent.click(screen.getByText('重试调整'))
  expect(await screen.findByText('已核验，权限已生效。')).toBeVisible()
  expect(mocks.save).toHaveBeenCalledTimes(2)
  expect(mocks.read).toHaveBeenCalledTimes(4)
})

it.each(['paused', 'exhausted'] as const)('distinguishes configured AI access from actual availability when %s', key => {
  mocks[key] = true
  render(<RolePermissionPanel />)
  const toggle = screen.getByRole('checkbox', { name: 'Colliers AI 对话' })
  expect(toggle).toBeChecked()
  expect(toggle.closest('label')).toHaveTextContent(key === 'paused' ? 'AI 全局急停已开启' : 'AI 预算已用尽')
  expect(screen.queryByText('AI 已向全体编辑开放')).toBeNull()
})
