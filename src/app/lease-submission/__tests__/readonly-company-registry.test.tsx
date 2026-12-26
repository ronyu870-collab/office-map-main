import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReadonlyCompanyRegistry } from '../components/ReadonlyCompanyRegistry';
import { requestCompanyRegistry, searchRegistry } from '@/src/lib/company-registry/client';
import { setImpersonationTransition, STORAGE_KEY } from '@/src/services/impersonationHeaders';

vi.mock('@/src/services/Auth', () => ({ getSessionFast: async () => ({ session: { access_token: 'synthetic' } }) }));
function switchTo(user: string, sid: string) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ targetUserId: user, sessionId: sid }));
}
beforeEach(() => {
  switchTo('employee-a', 'test-session');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    candidates: [{ canonicalName: '海帆科技有限公司', verified: true }], lookupEnabled: false,
  })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.removeItem(STORAGE_KEY);
  setImpersonationTransition(false);
});

it('preserves search focus and caret while showing existing internal matches without paid or save actions', async () => {
  const view = render(<ReadonlyCompanyRegistry userId="employee-a" role="editor" />);
  fireEvent.click(screen.getByText('查询企业库与已有核验结果'));
  const search = screen.getByRole('searchbox', { name: '搜索企业库' }) as HTMLInputElement;
  search.focus();
  fireEvent.compositionStart(search);
  fireEvent.change(search, { target: { value: '海帆' } });
  fireEvent.compositionEnd(search);
  search.setSelectionRange(1, 1);
  expect(await screen.findByText('海帆科技有限公司')).toBeVisible();
  expect(screen.getByText('已核验')).toBeVisible();
  expect(search).toHaveFocus();
  expect(search.selectionStart).toBe(1);
  expect(screen.queryByRole('button')).toBeNull();
  expect(document.querySelector('form')).toBeNull();
  expect(fetch).toHaveBeenCalledOnce();
  const [path, init] = vi.mocked(fetch).mock.calls[0];
  expect(path).toBe('/api/company-registry?q=' + encodeURIComponent('海帆'));
  expect(init?.method).toBe('GET');
  expect(new Headers(init?.headers).get('x-colliers-impersonate-session')).toBe('test-session');
  expect(new Headers(init?.headers).get('x-colliers-impersonate-user')).toBe('employee-a');
  switchTo('employee-b', 'test-session-b');
  view.rerender(<ReadonlyCompanyRegistry userId="employee-a" role="editor" />);
  expect(screen.queryByText('海帆科技有限公司')).toBeNull();
  view.rerender(<ReadonlyCompanyRegistry userId="employee-b" role="editor" />);
  fireEvent.click(screen.getByText('查询企业库与已有核验结果'));
  expect(screen.getByRole('searchbox')).toHaveValue('');
});

it('ignores an outdated result even after switching back to the same target in a new session', async () => {
  let respond!: (response: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise(done => { respond = done; }));
  const pending = searchRegistry('海帆', new AbortController().signal);
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  switchTo('employee-a', 'renewed-session');
  await act(async () => {
    respond(Response.json({ candidates: [{ canonicalName: '过期结果' }] }));
    await expect(pending).rejects.toThrow('登录身份已变化');
  });
});

it('rejects every registry mutation before issuing a network request, including while switching', async () => {
  const signal = new AbortController().signal;
  for (const action of ['official_lookup', 'brand_hints', 'confirm_save']) {
    await expect(requestCompanyRegistry({ action }, signal)).rejects.toThrow('模拟期间');
  }
  sessionStorage.removeItem(STORAGE_KEY);
  setImpersonationTransition(true);
  await expect(requestCompanyRegistry({ action: 'official_lookup' }, signal)).rejects.toThrow('模拟期间');
  expect(fetch).not.toHaveBeenCalled();
});
