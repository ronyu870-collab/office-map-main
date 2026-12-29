import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReaderChrome, ReaderChapter } from './ReaderChrome';
import { ReaderAppendix } from './ReaderAppendix';
import { ReaderTabs } from './ReaderTabs';
import { useReadingState } from './useReadingState';

const chapters = [
  { id: 'oi-opening', label: '开篇' },
  { id: 'oi-risk', label: '租约风险' },
  { id: 'scene-appendix', label: '完整附录' },
];

function Article() {
  const reading = useReadingState('occupier');
  return (
    <ReaderChrome kind="occupier" reading={reading} sections={chapters} title="企业选址">
      <ReaderChapter id="oi-opening" title="开篇" opening>发展阶段</ReaderChapter>
      <ReaderChapter id="oi-risk" title="办公风险">办公成本</ReaderChapter>
      <ReaderAppendix reading={reading} title="附录与数据">全部数据</ReaderAppendix>
    </ReaderChrome>
  );
}

function Tabs() {
  const [value, setValue] = useState('0');
  return <ReaderTabs label="行业" value={value} onChange={setValue}
    tabs={['科技', '金融', '医疗'].map((label, index) => ({ id: String(index), label, content: label + '选择' }))} />;
}

const writeText = vi.fn();
beforeEach(() => {
  history.replaceState({ trail: 'retained' }, '', '/occupier-insights/v3');
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.create(window.navigator, { clipboard: { value: { writeText } } }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('阅读工具栏', () => {
  it('目录使用公共抽屉，焦点首尾循环，Escape 和关闭按钮回到目录触发器', () => {
    render(<Article />);
    const trigger = screen.getByRole('button', { name: '目录' });
    trigger.focus();
    fireEvent.click(trigger);
    const drawer = screen.getByRole('dialog', { name: '阅读目录' });
    expect(drawer).toHaveAttribute('data-presentation', 'drawer');
    expect(drawer).toHaveAttribute('aria-modal', 'true');
    const close = within(drawer).getByRole('button', { name: '关闭目录' });
    const last = within(drawer).getByRole('button', { name: '完整附录' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: '关闭目录' }));
    expect(trigger).toHaveFocus();
  });

  it('选目录项将焦点交给章节标题，选择附录同时展开，保留工作区状态', () => {
    render(<Article />);
    const trigger = screen.getByRole('button', { name: '目录' });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: '租约风险' }));
    expect(screen.getByRole('heading', { name: '办公风险' })).toHaveFocus();
    expect(location.hash).toBe('#oi-risk');
    expect(history.state).toEqual({ trail: 'retained' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: '完整附录' }));
    expect(screen.getByRole('heading', { name: '附录与数据' })).toHaveFocus();
    expect(screen.getByText('全部数据')).toBeVisible();
    expect(location.hash).toBe('#scene-appendix');
    fireEvent.click(screen.getByRole('button', { name: '附录与数据' }));
    expect(screen.queryByText('全部数据')).toBeNull();
    expect(location.hash).toBe('');
  });

  it('响应历史回退、前进与原始附录锚点', async () => {
    render(<Article />);
    await act(async () => {
      history.pushState(null, '', '#sources');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getByText('全部数据')).toBeVisible();
    await act(async () => {
      history.replaceState(null, '', '/occupier-insights/v3#oi-risk');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByText('全部数据')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '目录' }));
    expect(screen.getByRole('button', { name: '租约风险' })).toHaveAttribute('aria-current', 'location');
  });

  it('只复制清洗过的公开地址，剪贴板失败时获得已选中的可手工复制文本', async () => {
    history.replaceState(null, '', '?industry=2&preview=1&account=someone&photo=blob:temporary&impersonate=tmp#checklist');
    writeText.mockRejectedValueOnce(new Error());
    render(<Article />);
    const button = screen.getByRole('button', { name: '复制阅读链接' });
    fireEvent.click(button);
    const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '请手动复制阅读链接' });
    const expected = location.origin + '/occupier-insights/v3?industry=2#checklist';
    expect(input.value).toBe(expected);
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, expected.length]);
    fireEvent.click(screen.getByRole('button', { name: '收起' }));
    fireEvent.click(button);
    expect(await screen.findByText('已复制')).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(expected);
  });

  it('历史走势页没有打印或引用入口', () => {
    function History() {
      const reading = useReadingState('history');
      return <ReaderChrome kind="history" title="历史走势" sections={[]} reading={reading}
        printAction={<button>打印</button>} pitchAction={<button>加入 Pitch</button>}>走势示意</ReaderChrome>;
    }
    render(<History />);
    expect(screen.queryByText(/打印|Pitch/)).toBeNull();
  });

  it('键盘方向键双向循环，Home 与 End 跳首尾，标签和面板双向关联', () => {
    render(<Tabs />);
    const list = screen.getByRole('tablist', { name: '行业' });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(3);
    tabs[0].focus();
    for (const [key, index] of [
      ['ArrowLeft', 2], ['ArrowRight', 0], ['ArrowDown', 1], ['ArrowUp', 0], ['End', 2], ['Home', 0],
    ] as const) {
      fireEvent.keyDown(document.activeElement!, { key });
      const current = tabs[index];
      expect(current).toHaveFocus();
      expect(current.tabIndex).toBe(0);
      expect(current).toHaveAttribute('aria-selected', 'true');
      expect(tabs.filter(tab => tab.tabIndex === -1)).toHaveLength(2);
      const panel = screen.getByRole('tabpanel');
      expect(panel.id).toBe(current.getAttribute('aria-controls'));
      expect(panel).toHaveAttribute('aria-labelledby', current.id);
      expect(panel).toHaveTextContent(current.textContent + '选择');
    }
  });
});
