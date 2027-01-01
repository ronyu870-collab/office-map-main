import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { presentationDeckSchema, presentationFromDeck } from '@/src/lib/pitch-v2/presentation';
import { presenterChannel } from '@/src/lib/pitch-v2/presenter-sync';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { PitchPresentation } from '../PitchPresentation';
import { PitchPresenterWindow } from '../PitchPresenter';

const { deck } = createPitchPreset('law-firm');
const display = presentationFromDeck({ ...deck, slides: deck.slides.slice(0, 3) });
const notes = ['内部讲稿第一页', '内部讲稿第二页', undefined] satisfies [string, string, undefined];
const id = '12345678-abcd-4123-8123-123456789abc';

class TestChannel {
  static channels = new Set<TestChannel>();
  private name: string;
  onmessage?: (event: { data: unknown }) => void;

  constructor(name: string) {
    this.name = name;
    TestChannel.channels.add(this);
  }

  postMessage(data: unknown) {
    for (const peer of TestChannel.channels) {
      if (peer !== this && peer.name === this.name) peer.onmessage?.({ data });
    }
  }

  close() { TestChannel.channels.delete(this); }
}

function post(source: unknown, data: unknown, origin = window.location.origin) {
  const event = new MessageEvent('message', { data, origin });
  Object.defineProperty(event, 'source', { value: source });
  window.dispatchEvent(event);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  TestChannel.channels.clear();
});

it('顾问放映通过同源握手发送讲稿，BroadcastChannel 实时双向同步页码', () => {
  vi.stubGlobal('BroadcastChannel', TestChannel);
  const popup = { postMessage: vi.fn(), closed: false, close: vi.fn(), focus: vi.fn() };
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  const onExit = vi.fn();
  render(<PitchPresentation mode="present" deck={display} notes={notes} onExit={onExit} />);
  fireEvent.click(screen.getByRole('button', { name: '提词屏' }));
  const [path] = open.mock.calls[0];
  expect(path).toMatch(/^\/intelligence\/pitch\/presenter#[a-f0-9-]+$/);
  const session = String(path).split('#')[1];
  post({}, { kind: 'pitch-presenter-ready', session });
  post(popup, { kind: 'pitch-presenter-ready', session }, 'https://outside.example');
  expect(popup.postMessage).not.toHaveBeenCalled();
  post(popup, { kind: 'pitch-presenter-ready', session });
  expect(popup.postMessage).toHaveBeenCalledWith({ kind: 'pitch-presenter-content', session, deck: display, notes, index: 0 }, window.location.origin);
  const receive = vi.fn();
  const presenter = presenterChannel(session, receive);
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(receive).toHaveBeenLastCalledWith({ kind: 'page', index: 1 });
  act(() => presenter.send({ kind: 'navigate', index: 2 }));
  expect(screen.getByText('03 / 03')).toBeVisible();
  act(() => presenter.send({ kind: 'navigate', index: 49 }));
  expect(screen.getByText('03 / 03')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '退出演示' }));
  expect(onExit).toHaveBeenCalledWith(2);
  expect(popup.close).toHaveBeenCalledOnce();
  presenter.close();
});

it('弹窗独立预览、按键翻页和末页占位，讲稿只接受同源放映窗口', () => {
  vi.stubGlobal('BroadcastChannel', TestChannel);
  const opener = { postMessage: vi.fn() };
  vi.stubGlobal('opener', opener);
  window.history.replaceState(null, '', '#' + id);
  const received = vi.fn();
  const main = presenterChannel(id, received);
  const view = render(<PitchPresenterWindow />);
  expect(opener.postMessage).toHaveBeenCalledWith({ kind: 'pitch-presenter-ready', session: id }, window.location.origin);
  const payload = { kind: 'pitch-presenter-content', session: id, deck: display, notes, index: 1 };
  act(() => post({}, payload));
  expect(screen.queryByText(notes[1])).toBeNull();
  act(() => post(opener, payload));
  expect(screen.getByText(notes[1])).toBeVisible();
  expect(view.container.querySelectorAll('figure article')).toHaveLength(2);
  const viewport = within(view.container).getByRole('main');
  Object.defineProperty(viewport, 'scrollHeight', { value: 1200 });
  Object.defineProperty(viewport, 'clientHeight', { value: 650 });
  const speakerNotes = screen.getByText(notes[1]);
  speakerNotes.focus();
  expect(fireEvent.keyDown(speakerNotes, { key: 'PageDown' })).toBe(true);
  expect(received).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'ArrowDown' });
  expect(received).toHaveBeenCalledWith({ kind: 'navigate', index: 2 });
  expect(screen.getByText('最后一页')).toBeVisible();
  expect(screen.getByText('本页无讲稿')).toBeVisible();
  fireEvent.keyDown(window, { key: 'PageDown' });
  fireEvent.keyDown(window, { key: 'PageUp', ctrlKey: true });
  expect(received).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(window, { key: 'PageUp' });
  expect(received).toHaveBeenLastCalledWith({ kind: 'navigate', index: 1 });
  expect(screen.getByText(notes[1])).toBeVisible();
  fireEvent.keyDown(window, { key: 'PageDown' });
  expect(received).toHaveBeenLastCalledWith({ kind: 'navigate', index: 2 });
  act(() => main.send({ kind: 'page', index: 0 }));
  expect(screen.getByText(notes[0])).toBeVisible();
  main.close();
  window.history.replaceState(null, '', window.location.pathname);
});

it('BroadcastChannel 不可用时使用 localStorage 同步，存储只经过页码', () => {
  vi.stubGlobal('BroadcastChannel', undefined);
  const setItem = vi.spyOn(Storage.prototype, 'setItem');
  const listener = vi.fn();
  const connection = presenterChannel(id, listener);
  connection.send({ kind: 'page', index: 2 });
  const key = 'pitch-presenter:' + id;
  expect(setItem).toHaveBeenCalledWith(key, '{"kind":"page","index":2}');
  expect(window.localStorage.getItem(key)).toBeNull();
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: '{"kind":"navigate","index":1}' }));
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: '{"kind":"navigate","index":-1}' }));
  expect(listener).toHaveBeenCalledExactlyOnceWith({ kind: 'navigate', index: 1 });
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: '{"kind":"navigate","index":52}' }));
  expect(listener).toHaveBeenLastCalledWith({ kind: 'navigate', index: 52 });
  connection.close();
});

it('浏览器拦截弹窗后页内提词可翻页、计时、暂停、归零和关闭', () => {
  vi.useFakeTimers();
  vi.spyOn(window, 'open').mockReturnValue(null);
  const onExit = vi.fn();
  render(<PitchPresentation mode="present" deck={display} notes={notes} onExit={onExit} />);
  fireEvent.click(screen.getByRole('button', { name: '提词屏' }));
  const presenter = screen.getByRole('region', { name: '提词屏' });
  expect(within(presenter).getByText(notes[0])).toBeVisible();
  fireEvent.click(within(presenter).getByRole('button', { name: '开始' }));
  act(() => vi.advanceTimersByTime(2200));
  expect(within(presenter).getByText('00:02')).toBeVisible();
  fireEvent.click(within(presenter).getByRole('button', { name: '暂停' }));
  act(() => vi.advanceTimersByTime(2000));
  expect(within(presenter).getByText('00:02')).toBeVisible();
  fireEvent.click(within(presenter).getByRole('button', { name: '归零' }));
  expect(within(presenter).getByText('00:00')).toBeVisible();
  fireEvent.keyDown(window, { key: 'ArrowDown' });
  expect(within(presenter).getByText(notes[1])).toBeVisible();
  fireEvent.keyDown(window, { key: 'PageUp' });
  expect(within(presenter).getByText(notes[0])).toBeVisible();
  fireEvent.keyDown(window, { key: 'PageDown' });
  expect(within(presenter).getByText(notes[1])).toBeVisible();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(presenter).not.toBeInTheDocument();
  expect(screen.getByText('02 / 03')).toBeVisible();
  expect(onExit).not.toHaveBeenCalled();
});

it('客户阅读和放映模式都无提词入口', () => {
  const open = vi.spyOn(window, 'open');
  render(<PitchPresentation mode="client" deck={display} expiresAt={new Date(Date.now() + 20_000).toISOString()} />);
  expect(screen.queryByRole('button', { name: '提词屏' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '全屏播放' }));
  expect(screen.queryByRole('button', { name: '提词屏' })).toBeNull();
  expect(open).not.toHaveBeenCalled();
});

it('内部工作台和独立提词同步超过 50 页的页码，公开快照仍限 50 页', () => {
  vi.stubGlobal('BroadcastChannel', TestChannel);
  const long = { ...display, slides: Array.from({ length: 54 }, (_, i) => ({ ...display.slides[0], id: 'page-' + i })) };
  const speaker = long.slides.map((_, i) => '讲稿 ' + (i + 1));
  const popup = { postMessage: vi.fn(), closed: false, close: vi.fn(), focus: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  const onExit = vi.fn();
  const primary = render(<PitchPresentation mode="present" deck={long} notes={speaker} initialIndex={50} onExit={onExit} />);
  fireEvent.click(screen.getByRole('button', { name: '提词屏' }));
  const session = String(vi.mocked(window.open).mock.calls[0][0]).split('#')[1];
  const opener = { postMessage: vi.fn() };
  vi.stubGlobal('opener', opener);
  window.history.replaceState(null, '', '#' + session);
  try {
    const side = render(<PitchPresenterWindow />);
    act(() => post(opener, { kind: 'pitch-presenter-content', session, deck: long, notes: speaker, index: 50 }));
    expect(within(side.container).getByText('讲稿 51')).toBeVisible();
    const body = within(side.container);
    fireEvent.click(body.getByRole('button', { name: '下一页' }));
    expect(within(primary.container).getByText('52 / 54')).toBeVisible();
    fireEvent.click(within(primary.container).getByRole('button', { name: '下一页' }));
    expect(body.getByText('讲稿 53')).toBeVisible();
    expect(presentationDeckSchema.safeParse(long).success).toBe(false);
  } finally {
    window.history.replaceState(null, '', window.location.pathname);
  }
});
