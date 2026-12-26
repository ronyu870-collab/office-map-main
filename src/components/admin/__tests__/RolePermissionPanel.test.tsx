import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults'
import { RolePermissionPanel } from '../RolePermissionPanel'

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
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
    config: {
      ...DEFAULT_SYSTEM_CONFIG,
      module_flags: { ...DEFAULT_SYSTEM_CONFIG.module_flags, ai_entry: 'role_based' },
      role_ai_policy: { ...DEFAULT_SYSTEM_CONFIG.role_ai_policy, editor: {
        ...DEFAULT_SYSTEM_CONFIG.role_ai_policy.editor, ai_chat: true,
      } },
    },
  }),
}))

vi.mock('../useSettingsSave', () => ({
  useSettingsSave: () => ({ busy: false, save: mocks.save, message: '' }),
}))

afterEach(() => {
  cleanup()
  mocks.save.mockReset()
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

it.each(['paused', 'exhausted'] as const)('distinguishes configured AI access from actual availability when %s', key => {
  mocks[key] = true
  render(<RolePermissionPanel />)
  const toggle = screen.getByRole('checkbox', { name: 'Colliers AI 对话' })
  expect(toggle).toBeChecked()
  expect(toggle.closest('label')).toHaveTextContent(key === 'paused' ? 'AI 全局急停已开启' : 'AI 预算已用尽')
  expect(screen.queryByText('AI 已向全体编辑开放')).toBeNull()
})
