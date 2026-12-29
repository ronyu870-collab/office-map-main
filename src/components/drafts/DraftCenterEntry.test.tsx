import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DraftCenterEntry } from './DraftCenterEntry';

vi.mock('./PersonalDraftCenter', () => ({ default() { throw new Error('DRAFT_INVALID_DOCUMENT'); } }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('草稿中心打开失败时宿主表单仍保持输入并能完成提交', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const submit = vi.fn();
  render(<><DraftCenterEntry /><form onSubmit={event => { event.preventDefault(); submit(); }}>
    <input aria-label="备注" /><button type="submit">提交</button>
  </form></>);
  fireEvent.change(screen.getByLabelText('备注'), { target: { value: '新输入' } });
  fireEvent.click(screen.getByLabelText('个人草稿中心'));
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法打开草稿中心');
  fireEvent.click(screen.getByText('关闭'));
  expect(screen.getByLabelText('备注')).toHaveValue('新输入');
  fireEvent.click(screen.getByText('提交'));
  expect(submit).toHaveBeenCalledTimes(1);
});
