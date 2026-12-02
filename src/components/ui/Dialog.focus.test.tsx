import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

afterEach(cleanup);

it('wraps in both directions between visible controls as details open and close', async () => {
  const user = userEvent.setup();
  render(<><button>背景</button><Dialog open dismissible={false} title="详情" onOpenChange={vi.fn()}>
    <button hidden>隐藏</button><input type="hidden" />
    <button>首项</button>
    <details><summary>更多</summary><button>末项</button></details>
    <div style={{ display: 'none' }}><button>隐藏末项</button></div>
    <fieldset disabled><input /></fieldset><div inert><button>禁用</button></div>
  </Dialog></>);
  const first = screen.getByText('首项');
  expect(first).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByText('更多')).toHaveFocus();
  await user.tab();
  expect(first).toHaveFocus();
  await user.click(screen.getByText('更多'));
  expect(screen.getByText('更多').closest('details')).toHaveAttribute('open');
  await user.click(first);
  await user.tab({ shift: true });
  expect(screen.getByText('末项')).toHaveFocus();
  await user.tab();
  expect(first).toHaveFocus();
});
