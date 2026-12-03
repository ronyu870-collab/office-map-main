import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../Button';
import { Dialog } from '../Dialog';
import { SearchableSelect } from '../SearchableSelect';

describe('shared control interaction protection', () => {
  it('prevents submitting again while busy and retains the action content', () => {
    const submit = vi.fn();
    const { rerender } = render(<Button onClick={submit}>导出数据</Button>);
    fireEvent.click(screen.getByRole('button', { name: '导出数据' }));
    expect(submit).toHaveBeenCalledTimes(1);
    rerender(<Button onClick={submit} loading loadingLabel="导出中…">导出数据</Button>);
    const button = screen.getByRole('button', { name: '导出中…' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('导出数据')).toBeInTheDocument();
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);
    rerender(<Button onClick={submit}>导出数据</Button>);
    expect(screen.getByRole('button', { name: '导出数据' })).toBeEnabled();
  });
  it('cancels a pending dialog exit on reopen and unmounts after the final exit', () => {
    vi.useFakeTimers();
    try {
      const dialog = (open: boolean) => <Dialog open={open} title="楼宇详情" onOpenChange={vi.fn()}>内容</Dialog>;
      const view = render(dialog(true));
      const panel = screen.getByRole('dialog');
      const backdrop = panel.parentElement!;
      // jsdom has no CSS transitions. Supply the duration the browser would compute.
      backdrop.style.transitionDuration = '0.14s';
      view.rerender(dialog(false));
      expect(backdrop).toHaveAttribute('data-state', 'closing');
      expect(backdrop).toHaveAttribute('inert');
      expect(screen.queryByRole('dialog')).toBeNull();

      act(() => vi.advanceTimersByTime(70));
      view.rerender(dialog(true));
      act(() => vi.advanceTimersByTime(140));
      expect(screen.getByRole('dialog')).toBe(panel);
      expect(panel).toContainElement(document.activeElement as HTMLElement);

      view.rerender(dialog(false));
      act(() => vi.advanceTimersByTime(139));
      expect(panel).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(panel).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
  it('reopens a focused searchable list while the previous selection is closing', () => {
    render(<SearchableSelect value="" options={['CBD', '燕莎']} onChange={vi.fn()} />);
    const input = screen.getByRole('combobox');
    act(() => input.focus());
    fireEvent.mouseDown(screen.getByRole('option', { name: '燕莎' }));
    fireEvent.click(screen.getByRole('option', { name: '燕莎' }));
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(input);
    expect(screen.getByRole('listbox')).toBeVisible();
    expect(input).toHaveAttribute('aria-expanded', 'true');
  });

  it('does not clear a disabled locked selection', () => {
    const clear = vi.fn();
    render(<SearchableSelect value="a" options={[{ value: 'a', label: '楼宇 A' }]} onChange={vi.fn()} locked disabled onClear={clear} />);
    fireEvent.click(screen.getByRole('button', { name: '清除选择' }));
    expect(clear).not.toHaveBeenCalled();
  });
  it('keeps composition in the input and permits keyboard selection and Tab exit', () => {
    const change = vi.fn();
    render(<><SearchableSelect value="" options={['北京', '上海']} onChange={change} /><button>下一项</button></>);
    const input = screen.getByRole('combobox');
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '北京' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(change).not.toHaveBeenCalled();
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(change).toHaveBeenCalledWith('北京');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByRole('listbox')).toBeVisible();
    act(() => screen.getByRole('button', { name: '下一项' }).focus());
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('option')).toBeNull();
  });
});
