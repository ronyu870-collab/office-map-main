import React from 'react'
import Link from 'next/link'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const navigation = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('next/link', () => ({ default: ({ children, ...props }: React.ComponentProps<'a'>) => React.createElement('a', props, children) }))
vi.mock('next/navigation', () => ({ useRouter: () => navigation }))
import { Dialog } from '@/src/components/ui/Dialog'
import { AdminEditProtection, markAdminEntry, useAdminDirtyGuard, useAdminEditProtection } from './AdminEditProtection'
function Consumer({ first, second }: { first: () => Promise<boolean>; second: () => Promise<boolean> }) {
  const { register, requestNavigation } = useAdminEditProtection()
  React.useEffect(() => register(Symbol('first'), first), [register, first])
  React.useEffect(() => register(Symbol('second'), second), [register, second])
  return <><button onClick={() => { void requestNavigation(() => navigation.push('/admin?section=users')) }}>切栏目</button><Link href="/" onClick={event => event.preventDefault()}>回首页</Link></>
}
beforeEach(() => { history.replaceState(null, '', '/admin?section=database') })
describe('admin navigation editing boundary', () => {
  it('awaits registered sessions in order and stops when one stays editing', async () => {
    navigation.push.mockReset()
    const first = vi.fn(async () => false); const second = vi.fn(async () => true)
    render(<AdminEditProtection><Consumer first={first} second={second} /></AdminEditProtection>)
    fireEvent.click(screen.getByText('切栏目'))
    await waitFor(() => expect(first).toHaveBeenCalledTimes(1))
    expect(second).not.toHaveBeenCalled(); expect(navigation.push).not.toHaveBeenCalled()
    first.mockResolvedValue(true)
    fireEvent.click(screen.getByText('切栏目'))
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/admin?section=users'))
  })
  it('protects normal same-window links, preserving modifier/new-tab behavior', async () => {
    navigation.push.mockReset()
    const first = vi.fn(async () => false); const second = vi.fn(async () => true)
    render(<AdminEditProtection><Consumer first={first} second={second} /></AdminEditProtection>)
    fireEvent.click(screen.getByText('回首页'))
    await waitFor(() => expect(first).toHaveBeenCalledTimes(1))
    expect(navigation.push).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('回首页'), { ctrlKey: true })
    expect(first).toHaveBeenCalledTimes(1)
  })
})

function Form({ dirty = true }: { dirty?: boolean }) {
  const [open, setOpen] = React.useState(true)
  const beforeClose = useAdminDirtyGuard(open && dirty, '保留当前草稿吗？')
  return <Dialog open={open} onOpenChange={setOpen} beforeClose={beforeClose} title="编辑记录">
    <input aria-label="测试正文" defaultValue="未保存内容" />
  </Dialog>
}

it('lets the notification panel handle its own link and click', () => {
  const first = vi.fn(async () => false)
  const opened = vi.fn()
  render(<AdminEditProtection>
    <Consumer first={first} second={vi.fn()} />
    <div role="dialog" aria-label="消息提醒">
      <Link href="/admin?section=logs" onClick={event => { event.preventDefault(); opened() }}>通知详情</Link>
    </div>
  </AdminEditProtection>)
  fireEvent.click(screen.getByText('通知详情'))
  expect(first).not.toHaveBeenCalled()
  expect(opened).toHaveBeenCalledOnce()
})

it('protects Escape, backdrop and close buttons only while dirty', async () => {
  const view = render(<AdminEditProtection><Form dirty={false} /></AdminEditProtection>)
  const unload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  expect(unload()).toBe(true)
  view.rerender(<AdminEditProtection><Form /></AdminEditProtection>)
  expect(unload()).toBe(false)
  fireEvent.keyDown(screen.getByLabelText('测试正文'), { key: 'Escape' })
  const child = await screen.findByRole('dialog', { name: '有尚未保存的修改' })
  expect(screen.getByRole('button', { name: '继续编辑' })).toHaveFocus()
  fireEvent.keyDown(child, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '有尚未保存的修改' })).toBeNull())
  const editor = screen.getByRole('dialog', { name: '编辑记录' })
  fireEvent.mouseDown(editor.parentElement!)
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '继续编辑' })).toBeNull())
  expect(screen.getByLabelText('测试正文')).toHaveValue('未保存内容')
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(unload()).toBe(true)
})

it('restores the source entry when the user stays and delivers one accepted traversal', async () => {
  markAdminEntry()
  history.pushState(null, '', '/admin?section=operations&tab=notice')
  markAdminEntry()
  const seen = vi.fn()
  render(<AdminEditProtection><Form /></AdminEditProtection>)
  window.addEventListener('popstate', seen)
  try {
    history.back()
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    await waitFor(() => expect(location.search).toBe('?section=operations&tab=notice'))
    expect(seen).not.toHaveBeenCalled()
    expect(screen.getByLabelText('测试正文')).toHaveValue('未保存内容')
    history.back()
    fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }))
    await waitFor(() => expect(seen).toHaveBeenCalledOnce())
    expect(location.search).toBe('?section=database')
  } finally { window.removeEventListener('popstate', seen) }
})
