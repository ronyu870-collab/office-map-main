import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authFetch } from '../adminRequest'

const mocks = vi.hoisted(() => ({ session: vi.fn(), send: vi.fn() }))
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { auth: { getSession: mocks.session } } }))
vi.mock('@/src/services/impersonationHeaders', () => ({
  withImpersonationHeaders: (input: HeadersInit) => new Headers(input),
}))

beforeEach(() => {
  vi.stubGlobal('fetch', mocks.send)
  mocks.session.mockResolvedValue({ data: { session: { access_token: 'test-only' } } })
})
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

describe('strict JSON contract for administrative operations', () => {
  it.each([
    () => new Response('<!doctype html><h1>登录</h1>', { headers: { 'Content-Type': 'text/html' } }),
    () => new Response('{"success":true}'),
    () => new Response(null, { status: 204 }),
    () => new Response('{"data":', { headers: { 'Content-Type': 'application/json' } }),
    () => Response.json(null),
    () => Response.json('not a record'),
    () => Response.json({ success: false }),
    () => Response.json({ ok: false }),
    () => Response.json({ status: 'error' }),
    () => Response.json({ errors: ['invalid'] }),
  ])('rejects unconfirmed success %#', async response => {
    mocks.send.mockResolvedValue(response())
    await expect(authFetch('/api/admin/example')).rejects.toThrow(/未能确认操作结果/)
  })

  it('preserves structured field and status information, without exposing row values', async () => {
    mocks.send.mockResolvedValue(Response.json({ code: '23505', message: 'duplicate key', details: 'Key (alias)=(example) already exists.' }, { status: 409 }))
    await expect(authFetch('/api/admin/example')).rejects.toMatchObject({ status: 409, field: 'alias', message: '已有相同记录，请核对后再保存' })
    mocks.send.mockResolvedValue(Response.json({ error: '楼宇名称已被使用', issues: [{ path: ['row', 'building_name'] }] }))
    await expect(authFetch('/api/admin/example')).rejects.toMatchObject({ field: 'building_name', message: '楼宇名称已被使用' })
  })

  it('distinguishes session expiry, permissions, and network failure', async () => {
    mocks.session.mockResolvedValueOnce({ data: { session: null } })
    await expect(authFetch('/api/admin/example')).rejects.toThrow('登录状态已失效')
    expect(mocks.send).not.toHaveBeenCalled()
    mocks.send.mockResolvedValueOnce(new Response('Forbidden', { status: 403 }))
    await expect(authFetch('/api/admin/example')).rejects.toThrow('没有操作权限')
    mocks.send.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(authFetch('/api/admin/example')).rejects.toThrow('检查网络')
  })

  it('accepts JSON media types and keeps form boundaries and existing headers', async () => {
    mocks.send.mockResolvedValueOnce(new Response('{"count":1}', { headers: { 'Content-Type': 'application/vnd.test+json; charset=UTF-8' } }))
    const request = { method: 'POST', headers: { 'X-Example': '1' }, body: new FormData() }
    expect(await authFetch('/api/admin/example', request)).toEqual({ count: 1 })
    const headers: Headers = mocks.send.mock.calls[0][1].headers
    expect(headers.get('X-Example')).toBe('1')
    expect(headers.has('Content-Type')).toBe(false)
    expect(headers.has('Authorization')).toBe(true)
  })
  it('does not retry or turn cancellation into a connection error', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(authFetch('/api/admin/example', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(mocks.session).not.toHaveBeenCalled()
  })
})
