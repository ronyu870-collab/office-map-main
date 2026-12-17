import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults'
import { RolePermissionPanel } from '../RolePermissionPanel'

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
}))

vi.mock('@/src/lib/system-config/client', () => ({
  usePermissionContext: () => ({
    role: 'admin',
    active: true,
    isImpersonating: false,
    aiPaused: false,
    budgetExhausted: false,
    config: DEFAULT_SYSTEM_CONFIG,
  }),
}))

vi.mock('../useSettingsSave', () => ({
  useSettingsSave: () => ({ busy: false, save: mocks.save, message: '' }),
}))

afterEach(() => {
  cleanup()
  mocks.save.mockReset()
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
