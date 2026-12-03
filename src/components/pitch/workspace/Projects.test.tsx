import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Projects } from './Projects';

afterEach(cleanup);
const row = (id: string) => ({ id, title: id, updated_at: '2026-12-02', page_count: 1 });
it.each(['keyword', 'archive'])('locks the cursor and ignores late pages after changing %s', async change => {
  const oldPage = Promise.withResolvers<unknown>();
  const call = vi.fn(async (input: Record<string, unknown>) => {
    if (input.offset === 1) return oldPage.promise;
    if (input.q || input.filter === 'archived') return { items: [row('新项目')], next: null };
    return { items: [row('旧项目')], next: 1 };
  });
  render(<Projects call={call as Parameters<typeof Projects>[0]['call']} onOpen={vi.fn()} onCopy={vi.fn()} />);
  const more = await screen.findByRole('button', { name: '更多 Pitch' });
  act(() => { more.click(); more.click(); });
  expect(call.mock.calls.filter(([input]) => input.offset === 1)).toHaveLength(1);
  if (change === 'keyword') fireEvent.change(screen.getByLabelText('搜索 Pitch'), { target: { value: '新' } });
  else fireEvent.change(screen.getByLabelText('项目状态'), { target: { value: 'archived' } });
  await screen.findByText('新项目');
  await act(async () => oldPage.resolve({ items: [row('迟到页')], next: 2 }));
  expect(screen.queryByText('迟到页')).not.toBeInTheDocument();
  expect(screen.queryByText('更多 Pitch')).not.toBeInTheDocument();
  expect(screen.getByText('新项目')).toBeVisible();
});
