import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SWRConfig } from 'swr'
import { beforeEach, expect, it, vi } from 'vitest'
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail'
import type { QuarterlyReportAdminPayload, QuarterlyReportPublication } from '@/src/lib/quarterly-research/publicationTypes'
import { AdminEditProtection } from '../AdminEditProtection'
import { QuarterlyReportPublishPanel } from './QuarterlyReportPublishPanel'

const mocks = vi.hoisted(() => ({
  authFetch: vi.fn(),
  role: 'admin' as 'admin' | 'viewer',
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('../adminRequest', () => ({ authFetch: mocks.authFetch }))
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
const list: QuarterlyReportAdminPayload = {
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

beforeEach(() => {
  mocks.role = 'admin'
  mocks.authFetch.mockReset()
  mocks.authFetch.mockResolvedValue(list)
})

it('opens the quarter from the publishing shortcut and saves editorial copy and an uploaded cover', async () => {
  const updated = {
    ...generated,
    commentaryMarkdown: '## 关注企业续租',
    coverImageUrl: 'https://example.test/signed-cover',
    coverKind: 'uploaded',
    hasCover: true,
    updatedAt: '2026-12-15T11:02:00Z',
  }
  mocks.authFetch.mockResolvedValueOnce(list)
    .mockResolvedValueOnce({ publication: generated })
    .mockResolvedValueOnce({ publication: updated })
  mount()

  const generate = await screen.findByRole('button', { name: '生成季报草稿' })
  expect(screen.getByLabelText('报告季度')).toHaveValue('2026Q4')
  fireEvent.click(generate)
  const commentary = await screen.findByLabelText('市场点评')
  await waitFor(() => expect(commentary).toBeEnabled())
  expect(requestBody('POST')).toEqual({ action: 'generate_draft', quarterKey: '2026Q4' })
  fireEvent.change(commentary, { target: { value: updated.commentaryMarkdown } })
  const image = new File(['image'], 'cover.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText('上传封面'), { target: { files: [image] } })
  expect(screen.getByRole('button', { name: '全员可见' })).toBeDisabled()
  expect(screen.queryByRole('link', { name: '预览季报' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '保存内容' }))

  expect(await screen.findByRole('link', { name: '预览季报' }))
    .toHaveAttribute('href', '/quarterly-research/v2?edition=2026Q4&preview=1')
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

it('updates visibility using the current revision and takes the publication down without losing local edits', async () => {
  let report = { ...generated }
  mocks.authFetch.mockResolvedValueOnce({ ...list, publications: [report] }).mockImplementation(async (_url, init) => {
    const { updatedAt, visibility } = JSON.parse(init.body)
    expect(updatedAt).toBe(report.updatedAt)
    report = { ...report, visibility, updatedAt: report.updatedAt + '0' }
    return { publication: report }
  })
  mount()
  expect(await screen.findByRole('button', { name: '草稿' })).toHaveAttribute('aria-pressed', 'true')
  for (const [label, visibility] of [['仅管理员', 'admin_only'], ['全员可见', 'all'], ['草稿', 'draft']]) {
    if (visibility === 'draft') fireEvent.change(screen.getByLabelText('市场点评'), { target: { value: '修订点评' } })
    const button = screen.getByRole('button', { name: label })
    fireEvent.click(button)
    await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'))
    expect(requestBody('PATCH')).toMatchObject({ quarterKey: '2026Q4', visibility })
  }
  expect(requestBody('PATCH')).not.toHaveProperty('commentaryMarkdown')
  expect(screen.getByLabelText('市场点评')).toHaveValue('修订点评')
  expect(screen.getByRole('button', { name: '刷新季度数据' })).toBeEnabled()
  expect(screen.getByText('季报已下架并转为草稿。')).toBeVisible()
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
  mocks.authFetch.mockResolvedValueOnce({ ...list, publications: [generated] })
    .mockRejectedValueOnce(new Error('保存未完成，请重试'))
    .mockResolvedValueOnce({ publication: { ...generated, coverImageUrl: 'https://example.test/latest.jpg', coverKind: 'external', hasCover: true } })
  mount()
  fireEvent.change(await screen.findByLabelText('或填写图片链接'), { target: { value: 'https://example.test/latest.jpg' } })
  fireEvent.click(screen.getByRole('button', { name: '保存内容' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('保存未完成，请重试')
  expect(screen.getByLabelText('或填写图片链接')).toHaveValue('https://example.test/latest.jpg')
  fireEvent.click(screen.getByRole('button', { name: '保存内容' }))
  await screen.findByText('内容已保存。')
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
    mocks.authFetch.mockResolvedValue({ ...list, publications: [generated] })
    mount()
    const button = await screen.findByText('继续编辑季报草稿')
    expect(ws.actions).toHaveLength(0)
    fireEvent.click(button)
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(await screen.findByDisplayValue(recovered)).toBeInTheDocument()
    fireEvent.click(screen.getByText('找回上次选择的范围'))
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(await screen.findByText(/上次选择了“全员可见”，尚未确认/)).toBeVisible()
    expect(screen.getByRole('button', { name: '草稿' })).toHaveAttribute('aria-pressed', 'true')
    expect(mocks.authFetch.mock.calls.filter(([, options]) => !!options?.body)).toEqual([])
    expect(ws.actions.filter(a => a.action === 'archive')).toEqual([])
  } finally { ws.restore() }
})
