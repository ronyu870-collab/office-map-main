import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ApprovedPitchProjects } from '../ApprovedPitchProjects';
import { approvedProjectRequest } from '../approved-project-client';

vi.mock('../approved-project-client', () => ({ approvedProjectRequest: vi.fn() }));
const parent = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const approved = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('creates a separate approved project and enables sharing the reviewed revision only', async () => {
  vi.mocked(approvedProjectRequest).mockImplementation(async input => {
    switch (input.action) {
      case 'list_projects': return { items: [{ id: parent, title: '待核对项目', is_test_data: false }], next: null };
      case 'export_eligibility': return { projectVersion: input.projectId === parent ? 2 : 4, audienceAllowed: true,
        pages: [{ reasons: input.projectId === parent ? ['internal'] : [] }] };
      case 'client_plan': return { projectVersion: 2, excluded: {}, materials: [{ id: approved, version: 1, sha256: 'a'.repeat(64), title: '已批准材料' }] };
      case 'client_generate': return { projectId: approved };
      default: throw Error('Unexpected action');
    }
  });
  render(<ApprovedPitchProjects currentProjectId={parent} onClose={vi.fn()} />);
  expect(await screen.findByText(/当前稿件尚未通过/)).toBeVisible();
  expect(screen.queryByText('分享链接')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '核对对客素材' }));
  await userEvent.click(await screen.findByRole('checkbox', { name: '已批准材料' }));
  await userEvent.click(screen.getByRole('button', { name: /生成对客副本/ }));
  expect(await screen.findByText('分享链接')).toBeVisible();
  expect(approvedProjectRequest).toHaveBeenCalledWith(expect.objectContaining({ projectId: parent, expectedVersion: 2 }), true);
  expect(approvedProjectRequest).toHaveBeenCalledWith({ action: 'export_eligibility', audience: 'client', projectId: approved }, false, expect.any(AbortSignal));
});

it('从项目选择恢复到获批材料，逐项重查权限，不生成副本也不创建分享', async () => {
  const ws = formHarness();
  const pin = { id: approved, version: 1, sha256: 'a'.repeat(64) };
  try {
    vi.mocked(approvedProjectRequest).mockImplementation(async input => {
      if (input.action === 'list_projects') return { items: [{ id: parent, title: '备选项目', is_test_data: false }], next: null };
      if (input.action === 'export_eligibility') return { projectVersion: 2, audienceAllowed: true, pages: [{ reasons: ['internal'] }] };
      if (input.action === 'client_plan') return { projectVersion: 2, excluded: {}, materials: [{ ...pin, title: '审批材料' }] };
      throw new Error('不应写入正式项目');
    });
    ws.seed(formDraft('pitchProjects', 'selection', 'home'), { selected: parent }, 'org-a');
    ws.seed(formDraft('pitchProjects', 'materials', parent), { selected: [pin], version: 2, childId: null }, 'org-a');
    const view = render(<ApprovedPitchProjects organizationId="org-a" onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByRole('combobox', { name: '选择项目' })).toHaveValue(parent);
    await userEvent.click(await screen.findByRole('button', { name: '核对对客素材' }));
    await userEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByRole('checkbox', { name: /审批材料/ })).toBeChecked();
    expect(vi.mocked(approvedProjectRequest).mock.calls.map(([op]) => op.action))
      .toEqual(['list_projects', 'export_eligibility', 'client_plan']);
    expect(JSON.stringify(ws.saved())).not.toMatch(/审批材料|备选项目/);
    view.unmount();
  } finally { ws.restore(); }
});
