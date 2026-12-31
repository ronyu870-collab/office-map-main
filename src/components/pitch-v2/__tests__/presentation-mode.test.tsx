import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { presentationFromDeck } from '@/src/lib/pitch-v2/presentation';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { PitchPresentation } from '../PitchPresentation';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const { deck } = createPitchPreset('law-firm');
const presentation = presentationFromDeck(deck);
const expiry = () => new Date(Date.now() + 60_000).toISOString();
const press = (key: string, overrides = {}) => fireEvent.keyDown(window, { key, ...overrides });
const button = (name: string) => screen.getByRole('button', { name });

describe('顾问演示模式', () => {
  it('从当前页开始，隐藏编辑并由顾问主动显示讲稿', () => {
    render(<PitchStudioV2Preview initialDeck={deck} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: '切换页面' })).getByRole('button', { name: /首轮推进正大中心/ }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: '页面标题' }), { key: 'f' });
    expect(screen.queryByRole('dialog', { name: '演示模式' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox', { name: '页面标题' }), { key: 'Enter', metaKey: true });
    expect(screen.queryByRole('dialog', { name: '演示模式' })).toBeNull();
    press('f');
    expect(screen.getByRole('dialog', { name: '演示模式' })).toBeVisible();
    expect(screen.getByText('02 / 09')).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText('编辑对比数据')).toBeNull();
    expect(screen.queryByText('分享链接')).toBeNull();
    expect(screen.queryByText(/540 万元是同面积/)).toBeNull();
    fireEvent.click(button('讲稿备注'));
    expect(screen.getByRole('complementary', { name: '当前页讲稿备注' })).toHaveTextContent('540 万元是同面积');
    press(' ');
    expect(screen.getByText('03 / 09')).toBeVisible();
    expect(screen.queryByText(/540 万元是同面积/)).toBeNull();
    press('End');
    expect(screen.getByText('09 / 09')).toBeVisible();
    expect(button('下一页')).toBeDisabled();
    press('Home');
    expect(button('上一页')).toBeDisabled();
    press('ArrowRight');
    press('ArrowLeft');
    expect(screen.getByText('01 / 09')).toBeVisible();
    press('Escape');
    expect(button('演示')).toHaveFocus();
    press('Enter', { ctrlKey: true });
    expect(screen.getByRole('dialog', { name: '演示模式' })).toBeVisible();
  });

  it('放映中翻页器一次只翻一页，首尾不越界，退出时停在选中页', () => {
    const onExit = vi.fn();
    render(<PitchPresentation mode="present" deck={presentation} notes={[]} onExit={onExit} />);
    expect(press('PageUp')).toBe(false);
    expect(screen.getByText('01 / 09')).toBeVisible();
    for (const modifiers of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      expect(press('PageDown', modifiers)).toBe(true);
    }
    expect(press('PageDown')).toBe(false);
    expect(screen.getByText('02 / 09')).toBeVisible();
    press('End');
    press('PageDown');
    expect(screen.getByText('09 / 09')).toBeVisible();
    press('PageUp');
    press('Escape');
    expect(onExit).toHaveBeenCalledWith(7);
  });

  it('焦点在可滚动讲稿里时保留翻页键滚动，不改变投屏页码', () => {
    render(<PitchPresentation mode="present" deck={presentation} notes={['讲稿'.repeat(200)]} onExit={vi.fn()} />);
    fireEvent.click(button('讲稿备注'));
    const notes = screen.getByRole('complementary', { name: '当前页讲稿备注' });
    Object.defineProperty(notes, 'scrollHeight', { value: 500 });
    Object.defineProperty(notes, 'clientHeight', { value: 120 });
    notes.focus();
    expect(notes).toHaveFocus();
    expect(fireEvent.keyDown(notes, { key: 'PageDown' })).toBe(true);
    expect(screen.getByText('01 / 09')).toBeVisible();
    expect(fireEvent.keyDown(button('下一页'), { key: 'PageDown' })).toBe(false);
    expect(screen.getByText('02 / 09')).toBeVisible();
  });

  it('使用原生全屏并可退回演示，Safari 式拒绝时可继续翻页', async () => {
    const onExit = vi.fn();
    render(<PitchPresentation mode="present" deck={presentation} notes={[]} onExit={onExit} />);
    const view = screen.getByRole('dialog', { name: '演示模式' });
    let native: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => native });
    const request = vi.fn(async () => { native = view; document.dispatchEvent(new Event('fullscreenchange')); });
    const exit = vi.fn(async () => { native = null; document.dispatchEvent(new Event('fullscreenchange')); });
    Object.defineProperty(view, 'requestFullscreen', { configurable: true, value: request });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
    try {
      await act(async () => { fireEvent.click(button('全屏')); });
      expect(request).toHaveBeenCalledOnce();
      await act(async () => { fireEvent.click(button('退出全屏')); });
      expect(exit).toHaveBeenCalledOnce();
      expect(onExit).not.toHaveBeenCalled();
      request.mockRejectedValueOnce(new Error('受限'));
      await act(async () => { fireEvent.click(button('全屏')); });
      expect(button('退出全屏')).toBeVisible();
      press('ArrowRight');
      expect(screen.getByText('02 / 09')).toBeVisible();
      press('Escape');
      expect(onExit).toHaveBeenCalledWith(1);
    } finally {
      Reflect.deleteProperty(document, 'fullscreenElement');
      Reflect.deleteProperty(document, 'exitFullscreen');
    }
  });
});

describe('客户只读画面', () => {
  it('可用键盘翻页及全屏回退，画面没有编辑区或讲稿入口', () => {
    render(<PitchPresentation mode="client" deck={presentation} expiresAt={expiry()} />);
    expect(screen.getByRole('heading', { name: deck.title })).toBeVisible();
    fireEvent.click(button('全屏播放'));
    expect(screen.getByRole('region', { name: '客户演示' })).toHaveAttribute('data-playing', 'true');
    press('ArrowRight');
    expect(screen.getByText('02 / 09')).toBeVisible();
    expect(screen.queryByRole('button', { name: '讲稿备注' })).toBeNull();
    expect(screen.queryByText(/540 万元是同面积/)).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    press('Escape');
    expect(button('全屏播放')).toBeVisible();
  });

  it('客户仅在放映时用 Page Up 和 Page Down 翻页，普通阅读时保留网页滚动', () => {
    render(<PitchPresentation mode="client" deck={presentation} expiresAt={expiry()} />);
    expect(press('PageDown')).toBe(true);
    fireEvent.click(button('全屏播放'));
    expect(press('PageDown')).toBe(false);
    expect(screen.getByText('02 / 09')).toBeVisible();
    press('Escape');
    expect(press('PageUp')).toBe(true);
    expect(screen.getByText('02 / 09')).toBeVisible();
  });

  it('停留页面达到有效期时移除已载入的演示', () => {
    vi.useFakeTimers();
    render(<PitchPresentation mode="client" deck={presentation} expiresAt={expiry()} />);
    expect(screen.getByRole('heading', { name: deck.title })).toBeVisible();
    act(() => vi.advanceTimersByTime(60_001));
    expect(screen.getByRole('heading', { name: '此分享链接已失效' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '下一页' })).toBeNull();
  });
});
