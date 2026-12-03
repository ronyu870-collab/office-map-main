import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ColliersAiErrorBoundary } from './ColliersAiErrorBoundary';

it('catches a render error and remounts the workspace on retry', () => {
  let broken = true;
  function Workspace() {
    if (broken) throw new Error('render fixture');
    return <h1>Colliers AI</h1>;
  }
  const onCaughtError = vi.fn();
  render(<ColliersAiErrorBoundary><Workspace /></ColliersAiErrorBoundary>, { onCaughtError });
  expect(screen.getByRole('heading', { name: '页面暂时无法显示' })).toBeInTheDocument();
  expect(onCaughtError).toHaveBeenCalled();
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: '重新加载工作区' }));
  expect(screen.getByRole('heading', { name: 'Colliers AI' })).toBeInTheDocument();
});
