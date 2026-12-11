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
  expect(approvedProjectRequest).toHaveBeenCalledWith(expect.objectContaining({ projectId: parent, expectedVersion: 2 }), true, 'business');
  expect(approvedProjectRequest).toHaveBeenCalledWith({ action: 'export_eligibility', audience: 'client', projectId: approved }, false, '', expect.any(AbortSignal));
});
