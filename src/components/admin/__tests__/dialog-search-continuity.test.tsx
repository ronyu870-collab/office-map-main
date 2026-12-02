import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DisplayOverridesPage from '@/src/app/admin/display-overrides/page';
import { UserManager } from '../UserManager';

const names = ['Aster North', 'Aster South', 'Birch'];
vi.mock('../AdminSidebar', () => ({ AdminSidebar: () => null }));
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'synthetic' } }, error: null }) },
    from(table: string) {
      const data = table === 'buildings'
        ? names.map((name, i) => ({ id: String(i), name }))
        : names.map((name, i) => ({ id: `rule-${i}`, building_id: String(i), building: { name }, field_name: 'submarket', display_label: '子市场', display_value: `示例 ${i}`, created_at: '2026-11-11' }));
      const query = {
        select: () => query,
        order: () => query,
        abortSignal: () => query,
        returns: () => query,
        eq: () => query,
        in: () => query,
        then: (done: (result: { data: typeof data; error: null }) => unknown) => Promise.resolve({ data, error: null }).then(done),
      };
      return query;
    },
  },
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function exerciseSearch(placeholder: string) {
  const user = userEvent.setup();
  expect(await screen.findByText('Birch')).toBeVisible();
  const input = screen.getByPlaceholderText<HTMLInputElement>(placeholder);
  await user.click(input);
  await user.keyboard('n');
  // Initial input narrows the results while preserving the editable node.
  expect(screen.getByText('Aster North')).toBeVisible();
  expect(screen.queryByText('Aster South')).not.toBeInTheDocument();
  expect(screen.queryByText('Birch')).not.toBeInTheDocument();
  expect(input).toHaveFocus();
  await user.keyboard('rth');
  expect(screen.queryByText('Aster North')).not.toBeInTheDocument();
  expect(input).toHaveFocus();
  await user.keyboard('{Home}{ArrowRight}o');
  expect(screen.getByPlaceholderText(placeholder)).toBe(input);
  expect(input).toHaveValue('north');
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(2);
  expect(screen.getByText('Aster North')).toBeVisible();
  expect(screen.queryByText('Aster South')).not.toBeInTheDocument();
  expect(screen.queryByText('Birch')).not.toBeInTheDocument();
}

describe('admin pages using the shared dialog', () => {
  it('retains focus and caret across display override filter results', async () => {
    render(<DisplayOverridesPage />);
    await exerciseSearch('搜索楼宇名称、字段、标签或值');
  });

  it('retains focus and caret across user filter results', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      users: names.map((name, i) => ({
        user_id: String(i), full_name: name, role: 'user', stock_assignment_count: 0, future_assignment_count: 0,
      })),
    })));
    render(<UserManager />);
    await exerciseSearch('搜索姓名、邮箱、电话或角色');
  });
});

it('keeps unsaved profile edits on dismiss until discard is confirmed', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ users: [{ user_id: '1', full_name: 'Birch', role: 'user' }] })));
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  const user = userEvent.setup();
  render(<UserManager />);
  await user.click(await screen.findByRole('button', { name: '管理' }));
  const dialog = within(screen.getByRole('dialog'));
  await user.type(dialog.getByLabelText('英文名'), ' West');
  await user.keyboard('{Escape}');
  expect(dialog.getByLabelText('英文名')).toHaveValue('Birch West');
  await user.click(dialog.getByRole('button', { name: '关闭' }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('retains search for the same operator alone and guards an unfinished new user on Escape', async () => {
  const { AdminOperatorContext } = await import('@/src/app/admin/adminOperatorEmail');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ users: [] })));
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  const user = userEvent.setup();
  const scoped = (id: string) => <AdminOperatorContext.Provider value={{userId:id,email:'admin@example.test',sessionId:null}}><UserManager key={id}/></AdminOperatorContext.Provider>;
  const view = render(scoped('one'));
  const search = () => screen.getByPlaceholderText('搜索姓名、邮箱、电话或角色');
  await user.type(search(), '青岸');
  view.rerender(scoped('other')); expect(search()).toHaveValue('');
  view.rerender(scoped('one')); expect(search()).toHaveValue('青岸');
  await user.click(await screen.findByRole('button',{name:'新增用户'}));
  await user.type(within(screen.getByRole('dialog')).getByLabelText('中文名'), '李');
  await user.keyboard('{Escape}');
  expect(within(screen.getByRole('dialog')).getByLabelText('中文名')).toHaveValue('李');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
});
