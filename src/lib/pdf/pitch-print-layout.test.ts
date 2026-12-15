import { afterEach, expect, it } from 'vitest';
import { fitPitchPrintFrames } from './pitch-print-layout';

afterEach(() => document.body.replaceChildren());

it('按浏览器实测处理 37px 高差，最小字号仍溢出则返回准确的稿件页码', async () => {
  document.body.innerHTML = '<article data-pitch-page="3"><div class="copy" style="font-size:16px">完整结论。</div></article>';
  const article = document.querySelector('article')!;
  article.getBoundingClientRect = () => new DOMRect(0, 0, 960, 540);
  const box = article.firstElementChild as HTMLElement;
  let fits = true;
  Object.defineProperties(box, {
    clientHeight: { value: 64 },
    scrollHeight: { get: () => fits && parseFloat(box.style.fontSize) <= 14 ? 64 : 101 },
  });
  expect(await fitPitchPrintFrames()).toEqual([]);
  expect(box.style.fontSize).toBe('14px');
  expect(box.textContent).toBe('完整结论。');
  fits = false;
  expect(await fitPitchPrintFrames()).toEqual([3]);
  expect(box.style.fontSize).toBe('12px');
});

it('图表不参与文字缩放，303px 图框有 4px 或 1px 溢出时均阻断打印', async () => {
  document.body.innerHTML = '<article data-pitch-page="6"><div class="mark plot"><svg viewBox="0 0 864 227"></svg></div></article>';
  const article = document.querySelector('article')!;
  article.getBoundingClientRect = () => new DOMRect(0, 0, 1280, 720);
  const plot = article.firstElementChild as HTMLElement;
  let height = 307;
  Object.defineProperties(plot, {
    clientHeight: { value: 303 }, scrollHeight: { get: () => height },
    clientWidth: { value: 1152 }, scrollWidth: { value: 1152 },
  });
  expect(await fitPitchPrintFrames()).toEqual([6]);
  height = 304;
  expect(await fitPitchPrintFrames()).toEqual([6]);
  height = 303;
  expect(await fitPitchPrintFrames()).toEqual([]);
  expect(plot.style.fontSize).toBe('');
});
