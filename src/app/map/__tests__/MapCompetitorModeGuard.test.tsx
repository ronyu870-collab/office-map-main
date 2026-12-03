import { act, fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MapCompetitorModeGuard } from '../MapCompetitorModeGuard';

it('does not exit competitor mode when a modal or another handler owns Escape', () => {
  const exit = vi.fn();
  const view = (modal: boolean) => <>
    <button className="comp-exit-btn" onClick={exit}>退出</button>
    {modal ? <div role="dialog">楼书资料</div> : null}
    <MapCompetitorModeGuard />
  </>;
  const { rerender } = render(view(true));
  act(() => { window.dispatchEvent(new Event('competitors-found')); });
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(exit).not.toHaveBeenCalled();
  rerender(view(false));
  const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  handled.preventDefault();
  window.dispatchEvent(handled);
  expect(exit).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(exit).toHaveBeenCalledOnce();
});
