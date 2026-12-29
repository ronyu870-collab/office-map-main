import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SWRConfig } from 'swr'
import { beforeEach, expect, it, vi } from 'vitest'
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail'
import type { QuarterlyReportAdminPayload, QuarterlyReportPublication } from '@/src/lib/quarterly-research/publicationTypes'
import { AdminEditProtection } from '../AdminEditProtection'
import { QuarterlyReportPublishPanel } from './QuarterlyReportPublishPanel'

const mocks = vi.hoisted(() => ({
  authFetch: vi.fn(),
  summary: vi.fn(),
  role: 'admin' as 'admin' | 'viewer',
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('../adminRequest', () => ({
  authFetch: (url: string, options?: RequestInit) => url.startsWith('/api/admin/quarterly-publish?')
    ? mocks.summary(url) : mocks.authFetch(url, options),
}))
vi.mock('@/src/services/supabaseClient', () => ({ supabase: {} }))
vi.mock('@/src/lib/system-config/client', async () => {
  const { permissionFixture } = await import('@/src/lib/permissions/testing')
  return { usePermissionContext: () => ({ ...permissionFixture(mocks.role), isImpersonating: false }) }
})

const endpoint = '/api/admin/quarterly-reports'
const publishedAt = '2026-12-15T11:00:00Z'
const generated: QuarterlyReportPublication = {
  id: 'report-4',
  quarterKey: '2026Q4',
  title: '第四季度北京写字楼市场报告',
  subtitle: '市场回顾',
  executiveSummary: '重点商圈租赁表现',
  commentaryMarkdown: '',
  coverImageUrl: null,
  coverKind: null,
  hasCover: false,
  updatedAt: '2026-12-15T11:01:00Z',
  publishedAt: null,
  visibility: 'draft',
}
const list: QuarterlyReportAdminPayload & { drafts: QuarterlyReportPublication[] } = {
  drafts: [],
  publications: [],
  availableQuarters: ['2027Q1', '2026Q4', '2026Q3'].map(quarterKey => ({ quarterKey, publishedAt })),
  staticEditions: [
    { quarterKey: '2026Q3', title: '第三季度北京写字楼市场报告' },
    { quarterKey: '2026Q2', title: '第二季度北京写字楼市场报告' },
  ],
}
const operator = { userId: 'admin', email: 'admin@example.test', sessionId: 'one' }

function mount(initialQuarter = '2026Q4') {
  render(<SWRConfig value={{ provider: () => new Map() }}>
    <AdminOperatorContext.Provider value={operator}>
      <AdminEditProtection><QuarterlyReportPublishPanel initialQuarter={initialQuarter} /></AdminEditProtection>
    </AdminOperatorContext.Provider>
  </SWRConfig>)
}

function requestBody(method: string) {
  const body = mocks.authFetch.mock.calls.filter(([path, options]) => path === endpoint && options?.method === method).at(-1)?.[1]?.body
  return body instanceof FormData ? body : JSON.parse(body)
}

function currentSummary(draft?: QuarterlyReportPublication, live?: QuarterlyReportPublication, stale = false) {
  const version = (value?: QuarterlyReportPublication) => value ? {
    updatedAt: value.updatedAt, visibility: value.visibility, sourceChanged: stale,
    sourceKind: 'full_publish', sourceSnapshotId: 'current', sourceSnapshotAt: publishedAt,
  } : null
  return {
    quarterKey: '2026Q4', lockedCount: 32, fullSnapshotId: 'current', fullPublishedAt: publishedAt, rolledBack: false, releaseUpdatedAt: live?.updatedAt ?? null,
    live: version(live), draft: version(draft),
  }
}
beforeEach(() => {
  history.replaceState(null, '', '/admin?section=buildings-materials&tab=quarterly-reports')
  mocks.summary.mockReset().mockImplementation(async (url: string) => {
    const q = new URL(url, location.origin).searchParams
    return { ...currentSummary(), quarterKey: q.get('year') + 'Q' + q.get('quarter') }
  })
  mocks.role = 'admin'
  mocks.authFetch.mockReset()
  mocks.authFetch.mockResolvedValue(list)
})

it('keeps the report title focused when the unsaved draft indicator appears', async () => {
  const user = userEvent.setup()
  const draft = { ...generated, title: '季报' }
  mocks.summary.mockResolvedValue(currentSummary(draft))
  mocks.authFetch.mockResolvedValue({ ...list, drafts: [draft] })
  mount()
  const title = await screen.findByRole<HTMLInputElement>('textbox', { name: '标题' })
  await waitFor(() => expect(title).toBeEnabled())
  await user.click(title)
  title.setSelectionRange(0, 0)
  await user.keyboard('北')
  expect(screen.getByText('有未保存的修改')).toBeVisible()
  expect(title).toHaveFocus()
  expect(title.selectionStart).toBe(1)
  await user.keyboard('京')
  expect(title).toHaveValue('北京季报')
  expect(title).toHaveFocus()
  expect([title.selectionStart, title.selectionEnd]).toEqual([2, 2])
  expect(screen.getByRole('button', { name: '保存草稿' })).toBeEnabled()
})

it('opens the quarter from the publishing shortcut and saves editorial copy and an uploaded cover', async () => {
  const updated: QuarterlyReportPublication = {
    ...generated,
    commentaryMarkdown: '## 关注企业续租',
    coverImageUrl: 'https://example.test/signed-cover',
    coverKind: 'uploaded',
    hasCover: true,
    updatedAt: '2026-12-15T11:02:00Z',
  }
  mocks.authFetch.mockResolvedValueOnce(list)
    .mockResolvedValueOnce({ draft: generated })
    .mockResolvedValueOnce({ draft: updated })
  mocks.summary.mockResolvedValueOnce(currentSummary()).mockResolvedValueOnce(currentSummary(generated))
    .mockResolvedValueOnce(currentSummary(updated))
  mount()

  const generate = await screen.findByRole('button', { name: '生成季报草稿' })
  expect(screen.getByLabelText('报告季度')).toHaveValue('2026Q4')
  await waitFor(() => expect(generate).toBeEnabled())
  fireEvent.click(generate)
  const commentary = await screen.findByLabelText('市场点评')
  await waitFor(() => expect(commentary).toBeEnabled())
  expect(requestBody('POST')).toEqual({ action: 'generate_draft', quarterKey: '2026Q4' })
  fireEvent.change(commentary, { target: { value: updated.commentaryMarkdown } })
  const image = new File(['image'], 'cover.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText('上传封面'), { target: { files: [image] } })
  expect(screen.getByRole('button', { name: '全员可见' })).toBeDisabled()
  expect(screen.queryByRole('link', { name: '预览季报' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))

  expect(await screen.findByRole('button', { name: '预览草稿' })).toBeEnabled()
  const body = requestBody('PATCH') as FormData
  expect(body.get('cover')).toEqual(image)
  expect(JSON.parse(String(body.get('payload')))).toMatchObject({
    quarterKey: '2026Q4',
    updatedAt: generated.updatedAt,
    title: generated.title,
    commentaryMarkdown: updated.commentaryMarkdown,
  })
  expect(JSON.parse(String(body.get('payload')))).not.toHaveProperty('coverImageUrl')
  expect(screen.getByRole('img', { name: '季报封面预览' })).toHaveAttribute('src', updated.coverImageUrl)
})

it('accepts legacy locked data without a full snapshot but blocks a rollback when returning to the tab', async () => {
  const legacy = { ...currentSummary(), fullSnapshotId: null, fullPublishedAt: null }
  mocks.summary.mockResolvedValueOnce(legacy).mockResolvedValue({ ...legacy, rolledBack: true })
  mount()
  expect(await screen.findByText('本季使用历史锁定数据，暂无整季快照。')).toBeVisible()
  const generate = screen.getByRole('button', { name: '生成季报草稿' })
  expect(generate).toBeEnabled()
  fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
  expect(await screen.findByText('已回滚')).toBeVisible()
  expect(generate).toBeDisabled()
})

it('requires an exact draft preview, then a separate release or withdrawal confirmation preserving unsaved copy', async () => {
  let live: QuarterlyReportPublication | undefined
  mocks.summary.mockImplementation(async () => currentSummary(generated, live))
  mocks.authFetch.mockResolvedValueOnce({ ...list, drafts: [generated] }).mockImplementation(async (url, init) => {
    if (url.includes('?preview=')) {
      expect(new URL(url, location.origin).searchParams.get('updatedAt')).toBe(generated.updatedAt)
      return { updatedAt: generated.updatedAt, payload: {
        edition: '2026Q4', title: generated.title, publication: generated, citySummary: { vacancyQoqReported: '2%' }, shortTitle: '2026 Q4',
      } }
    }
    const { action, updatedAt, visibility, liveUpdatedAt } = JSON.parse(init.body)
    expect(updatedAt).toBe(generated.updatedAt)
    expect(liveUpdatedAt).toBe(live?.updatedAt ?? null)
    live = action === 'withdraw' ? undefined : { ...generated, publishedAt, visibility, updatedAt: '2026-12-15T11:03:00Z' }
    return { publication: live ?? null }
  })
  mount()
  expect(await screen.findByRole('button', { name: '全员可见' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '预览草稿' }))
  const preview = await screen.findByRole('dialog', { name: /仅管理员预览/ }, { timeout: 5000 })
  expect(within(preview).getByRole('heading', { name: generated.title })).toBeVisible()
  fireEvent.click(within(preview).getByRole('button', { name: '已核对草稿' }))
  for (const [label, visibility] of [['仅管理员', 'admin_only'], ['全员可见', 'all'], ['下架季报', 'draft']]) {
    const withdrawal = visibility === 'draft'
    if (withdrawal) fireEvent.change(screen.getByLabelText('市场点评'), { target: { value: '修订点评' } })
    const button = await screen.findByRole('button', { name: label })
    await waitFor(() => expect(button).toBeEnabled())
    const before = mocks.authFetch.mock.calls.length
    fireEvent.click(button)
    const confirm = screen.getByRole('button', { name: withdrawal ? '确认下架' : '确认发布' })
    expect(mocks.authFetch).toHaveBeenCalledTimes(before)
    fireEvent.click(confirm)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(requestBody('POST')).toMatchObject({
      quarterKey: '2026Q4', ...(withdrawal ? { action: 'withdraw' } : { action: 'publish', visibility }),
    })
  }
  expect(requestBody('POST')).not.toHaveProperty('commentaryMarkdown')
  expect(screen.getByLabelText('市场点评')).toHaveValue('修订点评')
  expect(screen.getByRole('button', { name: '刷新季度数据' })).toBeEnabled()
  expect(screen.getByText('已下架，草稿已保留。')).toBeVisible()
})

it('keeps a stale published copy visible during editing and blocks release after a map correction', async () => {
  const live: QuarterlyReportPublication = { ...generated, title: '线上版', publishedAt, visibility: 'all' }
  mocks.summary.mockResolvedValue({ ...currentSummary(generated, live, true), lastPatchAt: '2026-12-20T11:02:00Z' })
  mocks.authFetch.mockResolvedValueOnce({ ...list, drafts: [generated], publications: [live] })
  mount()
  expect(await screen.findByText(/线上季报与地图来源不一致/)).toBeVisible()
  expect(screen.getByText(/最新勘误.*19:02:00/)).toBeVisible()
  const edit = screen.getByLabelText('市场点评')
  fireEvent.change(edit, { target: { value: '保留草稿修改' } })
  expect(screen.getByRole('button', { name: '全员可见' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '下架季报' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '刷新季度数据' }))
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
  expect(edit).toHaveValue('保留草稿修改')
  expect(mocks.authFetch).toHaveBeenCalledTimes(1)
})

it('preserves the selected quarter in history and never substitutes an unpublished historical quarter', async () => {
  mount('2022Q3')
  expect(await screen.findByLabelText('报告季度')).toHaveValue('2022Q3')
  fireEvent.change(screen.getByLabelText('报告季度'), { target: { value: '2026Q4' } })
  await waitFor(() => expect(location.search).toContain('quarter=2026Q4'))
  history.replaceState(null, '', '/admin?section=buildings-materials&tab=quarterly-reports&quarter=2026Q3')
  fireEvent(window, new PopStateEvent('popstate'))
  expect(screen.getByLabelText('报告季度')).toHaveValue('2026Q3')
})

it('keeps older static reports read-only through the quarter shortcut and the archive', async () => {
  mount('2026Q3')

  expect(await screen.findByLabelText('报告季度')).toHaveValue('2026Q3')
  expect(screen.getByRole('link', { name: '查看往期季报' })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q3')
  expect(screen.queryByRole('button', { name: '生成季报草稿' })).toBeNull()
  const archive = screen.getByText('往期季报', { exact: false, selector: 'summary' })
  fireEvent.click(archive)
  const entries = within(archive.closest('details')!)
  expect(entries.getByRole('link', { name: '查看 2026 Q3' })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q3')
  expect(entries.getByRole('link', { name: '查看 2026 Q2' })).toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q2')
  expect(mocks.authFetch).toHaveBeenCalledTimes(1)
})

it('keeps incomplete edits when the save is rejected and can save an external cover link on retry', async () => {
  mocks.summary.mockResolvedValue(currentSummary(generated))
  mocks.authFetch.mockResolvedValueOnce({ ...list, drafts: [generated] })
    .mockRejectedValueOnce(new Error('保存未完成，请重试'))
    .mockResolvedValueOnce({ draft: { ...generated, coverImageUrl: 'https://example.test/latest.jpg', coverKind: 'external', hasCover: true } })
  mount()
  fireEvent.change(await screen.findByLabelText('或填写图片链接'), { target: { value: 'https://example.test/latest.jpg' } })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('保存未完成，请重试')
  expect(screen.getByLabelText('或填写图片链接')).toHaveValue('https://example.test/latest.jpg')
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await screen.findByText('已保存草稿。')
  expect(requestBody('PATCH')).toMatchObject({ coverImageUrl: 'https://example.test/latest.jpg' })
})

it('prevents non-admin users from loading the report management data', () => {
  mocks.role = 'viewer'
  mount()
  expect(screen.getByText('此栏目由管理员管理。')).toBeVisible()
  expect(mocks.authFetch).not.toHaveBeenCalled()
})

it('编辑前不查草稿，按季度、报告和编辑位置恢复，找回范围不触发发布', async () => {
  const ws = formHarness()
  try {
    const key = (tab: string) => formDraft('quarterlyPublish', generated.quarterKey, generated.id, tab)
    const recovered = '上次编辑的标题'
    ws.seed(key('content'), { edits: { title: recovered }, coverChange: null, updatedAt: generated.updatedAt, originals: [] })
    ws.seed(key('visibility'), { visibility: 'all' })
    mocks.summary.mockResolvedValue(currentSummary(generated))
    mocks.authFetch.mockResolvedValue({ ...list, drafts: [generated] })
    mount()
    const button = await screen.findByText('继续编辑季报草稿')
    expect(ws.actions).toHaveLength(0)
    fireEvent.click(button)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(await screen.findByDisplayValue(recovered)).toBeInTheDocument()
    fireEvent.click(screen.getByText('找回上次选择的范围'))
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(await screen.findByText(/上次选择了“全员可见”，尚未确认/)).toBeVisible()
    expect(screen.getByRole('button', { name: '全员可见' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '确认发布' })).toBeNull()
    expect(screen.queryByRole('button', { name: '确认下架' })).toBeNull()
    expect(mocks.authFetch.mock.calls.filter(([, options]) => !!options?.body)).toEqual([])
    expect(ws.actions.filter(a => a.action === 'archive')).toEqual([])
  } finally { ws.restore() }
})
