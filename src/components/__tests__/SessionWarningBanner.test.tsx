import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SessionWarningBanner } from '../SessionWarningBanner'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

it.each(['mousemove', 'scroll', 'keydown', 'pointerdown', 'click'])('resets once on renewed activity via %s', event => {
  const reset = vi.fn()
  const view = render(<SessionWarningBanner remainingSeconds={120} visible onContinue={reset} />)
  expect(screen.getByRole('alert')).toHaveTextContent('2:00')
  act(() => { vi.advanceTimersByTime(3000) })
  expect(screen.getByRole('alert')).toHaveTextContent('1:57')
  fireEvent(window, new Event(event))
  fireEvent.click(screen.getByRole('button', { name: '继续使用' }))
  expect(reset).toHaveBeenCalledOnce()
  view.rerender(<SessionWarningBanner remainingSeconds={120} visible={false} onContinue={reset} />)
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(window)
  expect(reset).toHaveBeenCalledOnce()
})

it('does not restart on parent renders and never revives an expired warning', () => {
  const reset = vi.fn()
  const view = render(<SessionWarningBanner remainingSeconds={10} visible onContinue={vi.fn()} />)
  act(() => { vi.advanceTimersByTime(3000) })
  view.rerender(<SessionWarningBanner remainingSeconds={10} visible onContinue={reset} />)
  expect(screen.getByRole('alert')).toHaveTextContent('0:07')
  act(() => { vi.advanceTimersByTime(8000) })
  fireEvent.click(window)
  expect(screen.getByRole('alert')).toHaveTextContent('0:00')
  expect(reset).not.toHaveBeenCalled()
})
