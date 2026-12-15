import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuarterlyResearch } from './QuarterlyResearch';
import { canReadQuarterlyResearch } from '@/src/config/quarterlyResearch';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';

const ctx = vi.hoisted(() => ({
  status: 'authenticated', impersonating: false,
  session: { role: 'admin', user: { id: 'synthetic-admin', app_metadata: { must_change_password: false } }, session: { access_token: 'synthetic-token' } },
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ctx }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: ctx.impersonating }) }));
vi.mock('@/src/services/impersonationHeaders', () => ({ withImpersonationHeaders: (headers: Record<string, string>) => headers }));
const readingAudit=vi.hoisted(()=>vi.fn());
vi.mock('@/src/utils/audit',()=>({logAction:readingAudit}));
const fetcher = vi.fn();
beforeEach(() => {
  window.history.replaceState(null, '', '/quarterly-research');
  ctx.session.session.access_token = 'synthetic-token';
  readingAudit.mockClear();
  ctx.status = 'authenticated'; ctx.impersonating = false; ctx.session.role = 'admin'; ctx.session.user.app_metadata.must_change_password = false;
  fetcher.mockReset().mockResolvedValue(new Response('<h1>Synthetic fixture</h1>'));
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('private research host lifecycle', () => {
  it.each(['viewer', 'editor', 'unknown'])('does not fetch or render report for %s', role => {
    ctx.session.role = role;
    render(<QuarterlyResearch />);
    expect(screen.getByText('此报告仅限管理员访问。')).toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
    expect(canReadQuarterlyResearch(role)).toBe(false);
  });
  it('does not permit impersonation or a forced password change', () => {
    ctx.impersonating = true;
    const { rerender } = render(<QuarterlyResearch />);
    expect(fetcher).not.toHaveBeenCalled();
    ctx.impersonating = false; ctx.session.user.app_metadata.must_change_password = true;
    rerender(<QuarterlyResearch />);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('loads authenticated inert content and removes it immediately when logged out', async () => {
    const { rerender } = render(<QuarterlyResearch />);
    const frame = await screen.findByTitle('2026Q3 北京写字楼交互研究');
    expect(frame).toHaveAttribute('srcdoc', '<h1>Synthetic fixture</h1>');
    expect(fetcher).toHaveBeenCalledWith('/api/quarterly-research?edition=2026Q3', expect.objectContaining({ cache: 'no-store', headers: { Authorization: 'Bearer synthetic-token' } }));
    ctx.status = 'unauthenticated'; rerender(<QuarterlyResearch />);
    expect(screen.queryByTitle('2026Q3 北京写字楼交互研究')).not.toBeInTheDocument();
    expect(document.querySelector('iframe')).toBeNull();
  });
  it('ignores a late report response after logout', async () => {
    let resolve!: (response: Response) => void;
    fetcher.mockReturnValue(new Promise<Response>(r => { resolve = r; }));
    const { rerender } = render(<QuarterlyResearch />);
    ctx.status = 'unauthenticated'; rerender(<QuarterlyResearch />);
    await act(async () => { resolve(new Response('<h1>Late fixture</h1>')); });
    expect(document.querySelector('iframe')).toBeNull();
  });
  it('accepts edition changes only from its active frame and removes the old content', async () => {
    render(<PitchHandoffProvider enabled><QuarterlyResearch /></PitchHandoffProvider>);
    const frame = await screen.findByTitle('2026Q3 北京写字楼交互研究') as HTMLIFrameElement;
    const link = () => screen.getByRole('link', { name: '引用当前图表到 Pitch' });
    const handoff = () => readPitchHandoff(new URL(link().getAttribute('href')!, window.location.origin).hash);
    expect(handoff()).toEqual({ source: { kind: 'quarterly-research', edition: '2026Q3', view: {reader:'classic',section:'cover',filters:{}} } });
    fireEvent(window, new MessageEvent('message', { source: window, data: { type: 'research-edition', edition: '2026Q2' } }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(handoff()).toEqual({ source: { kind: 'quarterly-research', edition: '2026Q3', view: {reader:'classic',section:'cover',filters:{}} } });
    fetcher.mockResolvedValue(new Response('<h1>Previous fixture</h1>'));
    fireEvent(window, new MessageEvent('message', { source: frame.contentWindow, data: { type: 'research-edition', edition: '2026Q2' } }));
    await screen.findByTitle('2026Q2 北京写字楼交互研究');
    expect(handoff()).toEqual({ source: { kind: 'quarterly-research', edition: '2026Q2', view: {reader:'classic',section:'cover',filters:{}} } });
    expect(document.querySelector('iframe')?.getAttribute('srcdoc') || '').not.toContain('Synthetic fixture');
    expect(fetcher).toHaveBeenLastCalledWith('/api/quarterly-research?edition=2026Q2', expect.any(Object));
  });
  it('revalidates on return to the tab and clears a report after access is revoked', async () => {
    render(<PitchHandoffProvider enabled><QuarterlyResearch /></PitchHandoffProvider>);
    await screen.findByTitle('2026Q3 北京写字楼交互研究');
    fetcher.mockResolvedValue(new Response(null, { status: 403 }));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(screen.queryByTitle('2026Q3 北京写字楼交互研究')).not.toBeInTheDocument());
    expect(screen.queryByRole('link', { name: '引用当前图表到 Pitch' })).not.toBeInTheDocument();
    expect(screen.getByText('访问状态已变化，请重新登录或重试。')).toBeInTheDocument();
    expect(document.querySelector('iframe')?.getAttribute('srcdoc') || '').not.toContain('Synthetic fixture');
  });
});

it('records the displayed edition and trusted chapter messages, ignoring foreign frames',async()=>{
 render(<QuarterlyResearch/>);const frame=await screen.findByTitle('2026Q3 北京写字楼交互研究');fireEvent.load(frame);
 expect(readingAudit).toHaveBeenCalledWith(undefined,'VIEW_RESEARCH_REPORT',expect.objectContaining({edition:'2026Q3',observation:'report_displayed'}));
 const data={type:'research-reading',section:'space',control:'chapter'};
 act(()=>window.dispatchEvent(new MessageEvent('message',{source:window,data})));
 expect(readingAudit.mock.calls.filter(call=>call[1]==='VIEW_RESEARCH_SECTION')).toHaveLength(0);
 act(()=>window.dispatchEvent(new MessageEvent('message',{source:(frame as HTMLIFrameElement).contentWindow,data})));
 expect(readingAudit).toHaveBeenCalledWith(undefined,'VIEW_RESEARCH_SECTION',expect.objectContaining({edition:'2026Q3',section:'space'}));
});

it('opens the shared edition and section, and keeps the edition selector usable across a failed switch', async () => {
  window.history.replaceState(null, '', '?edition=2026Q2&section=space');
  fetcher.mockImplementation(async (url: string) => url.endsWith('2026Q2')
    ? new Response('<body>上一期</body>') : new Response(null, { status: 503 }));
  render(<QuarterlyResearch />);
  const frame = await screen.findByTitle('2026Q2 北京写字楼交互研究') as HTMLIFrameElement;
  const post = vi.spyOn(frame.contentWindow!, 'postMessage');
  fireEvent.load(frame);
  expect(post).toHaveBeenCalledWith({ type: 'research-section', section: 'space' }, window.location.origin);
  act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow,
    data: { type: 'research-reading', section: 'transit', control: 'chapter' } })));
  expect(new URLSearchParams(window.location.search).get('section')).toBe('transit');
  fireEvent.change(screen.getByLabelText('报告季度'), { target: { value: '2026Q3' } });
  expect(await screen.findByText('报告暂时无法加载，请重试。')).toBeVisible();
  expect(new URLSearchParams(location.search).get('edition')).toBe('2026Q3');
  fireEvent.change(screen.getByLabelText('报告季度'), { target: { value: '2026Q2' } });
  await screen.findByTitle('2026Q2 北京写字楼交互研究');
  window.history.replaceState(null, '', '?edition=2026Q3');
  fireEvent.popState(window);
  expect(await screen.findByText('报告暂时无法加载，请重试。')).toBeVisible();
});

it('keeps the same frame after token renewal and a transient check failure, then clears only on denial', async () => {
  const { rerender } = render(<QuarterlyResearch />);
  const frame = await screen.findByTitle('2026Q3 北京写字楼交互研究');
  ctx.session.session.access_token = 'renewed-token';
  fetcher.mockRejectedValue(new TypeError('offline'));
  rerender(<QuarterlyResearch />);
  expect(screen.getByTitle('2026Q3 北京写字楼交互研究')).toBe(frame);
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText(/离线或暂时无法连接/)).toBeVisible();
  expect(fetcher).toHaveBeenLastCalledWith(expect.any(String),
    expect.objectContaining({ method: 'HEAD', headers: { Authorization: 'Bearer renewed-token' } }));
  expect(screen.getByTitle('2026Q3 北京写字楼交互研究')).toBe(frame);
  fetcher.mockResolvedValue(new Response(null, { status: 204 }));
  fireEvent(window, new Event('online'));
  await waitFor(() => expect(screen.queryByText(/离线或暂时无法连接/)).not.toBeInTheDocument());
  expect(screen.getByTitle('2026Q3 北京写字楼交互研究')).toBe(frame);
  fetcher.mockResolvedValue(new Response(null, { status: 401 }));
  fireEvent(window, new Event('online'));
  await waitFor(() => expect(frame).not.toBeInTheDocument());
  expect(screen.getByText('访问状态已变化，请重新登录或重试。')).toBeVisible();
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';
