import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { pitchThemes } from '@/src/lib/pitch-v2/themes';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import type { PitchDeck, PitchSlide } from '@/src/lib/pitch-v2/types';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const sample = createSampleSiteSelectionDeck();
const open = (slides: PitchSlide[]) => {
  const changed = vi.fn<(deck: PitchDeck) => void>();
  render(<PitchStudioV2Preview initialDeck={{ ...sample, slides }} onDeckChange={changed} />);
  return () => changed.mock.lastCall![0];
};
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const points = (body: string): PitchSlide => ({
  id: 'pitch-test-points', kind: 'key-points', variant: 'structured-grid', title: '筛选标准',
  points: [{ heading: '推进顺序', body }],
});
function selectText(field: HTMLTextAreaElement, start: number, end: number) {
  field.focus();
  field.setSelectionRange(start, end);
  fireEvent.mouseUp(field);
}

it('鸟瞰复用静态演示画面，批量复制、删除、跨行拖拽及 Esc 均生效', () => {
  const deck = open(sample.slides.slice(0, 7));
  click('鸟瞰');
  const overview = screen.getByRole('region', { name: '整套页面' });
  const grid = within(overview);
  expect(grid.getAllByRole('button', { name: /^第 \d+ 页/ })).toHaveLength(7);
  expect(grid.queryByRole('textbox')).toBeNull();
  expect(screen.queryByLabelText('页面标题')).toBeNull();

  fireEvent.click(grid.getByRole('checkbox', { name: '选择第 1 页' }));
  fireEvent.click(grid.getByRole('checkbox', { name: '选择第 3 页' }));
  click('批量复制');
  expect(deck().slides).toHaveLength(9);
  expect(deck().slides[1]).toMatchObject({ title: sample.slides[0].title });
  expect(deck().slides[4]).toMatchObject({ title: sample.slides[2].title });

  fireEvent.click(grid.getByRole('checkbox', { name: '选择第 2 页' }));
  fireEvent.click(grid.getByRole('checkbox', { name: '选择第 5 页' }));
  click('批量删除');
  expect(deck().slides.map(slide => slide.id)).toEqual(sample.slides.slice(0, 7).map(slide => slide.id));

  const from = grid.getByRole('button', { name: /^第 1 页/ });
  const to = grid.getByRole('button', { name: /^第 6 页/ });
  const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(from, { dataTransfer });
  const over = createEvent.dragOver(to, { dataTransfer });
  const drop = createEvent.drop(to, { dataTransfer });
  Object.defineProperty(over, 'clientX', { value: 100 });
  Object.defineProperty(drop, 'clientX', { value: 100 });
  fireEvent(to, over);
  fireEvent(to, drop);
  expect(deck().slides[5].id).toBe(sample.slides[0].id);
  click('撤销');
  expect(deck().slides[0].id).toBe(sample.slides[0].id);

  grid.getAllByRole('checkbox').forEach(checkbox => fireEvent.click(checkbox));
  expect(grid.getByRole('button', { name: '批量删除' })).toBeDisabled();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('region', { name: '整套页面' })).toBeNull();
  click('鸟瞰');
  fireEvent.click(screen.getByRole('button', { name: /^第 3 页 / }));
  expect(screen.getByLabelText('页面标题')).toHaveValue(sample.slides[2].title);
});

it('图片拖动即时预览、抬手才入历史，取消拖动不写入', () => {
  const source = sample.slides[0];
  if (source.kind !== 'cover' || !source.image) throw new Error('缺少封面图片');
  const cover = { ...source, image: { ...source.image, position: 'center' as const } };
  const deck = open([cover]);
  const img = screen.getByRole('img', { name: cover.image.alt });
  const photo = img.parentElement!;
  Object.defineProperties(img, { naturalWidth: { value: 200 }, naturalHeight: { value: 300 },
    clientWidth: { value: 200 }, clientHeight: { value: 100 } });
  const pointer = { pointerId: 8, isPrimary: true, button: 0, clientX: 40 };
  fireEvent.pointerDown(photo, { ...pointer, clientY: 100 });
  fireEvent.pointerMove(photo, { ...pointer, clientY: 150 });
  expect(img.style.objectPosition).toBe('50% 25%');
  expect(deck().slides[0]).toEqual(cover);
  fireEvent.pointerUp(photo, { ...pointer, clientY: 150 });
  fireEvent.click(photo);
  expect(photo.closest('details')).not.toHaveAttribute('open');
  expect(deck().slides[0]).toMatchObject({ image: { focalX: 50, focalY: 25 } });
  click('撤销');
  expect(deck().slides[0]).toEqual(cover);
  click('重做');
  expect(deck().slides[0]).toMatchObject({ image: { focalX: 50, focalY: 25 } });
  fireEvent.pointerDown(photo, { ...pointer, clientY: 100 });
  fireEvent.pointerMove(photo, { ...pointer, clientY: 94 });
  fireEvent.pointerCancel(photo, pointer);
  expect(img.style.objectPosition).toBe('50% 25%');
  expect(deck().slides[0]).toMatchObject({ image: { focalX: 50, focalY: 25 } });
});

it('非空划选显示三键，强调与精简可还原和撤销，失焦或演示时隐藏', async () => {
  const body = '值得注意的是，建议优先推进中海广场';
  const deck = open([points(body)]);
  const field = screen.getByLabelText<HTMLTextAreaElement>('要点 1 正文');
  expect(screen.queryByRole('group', { name: '文字选区' })).toBeNull();
  const index = body.indexOf('中海广场');
  selectText(field, index, body.length);
  click('强调');
  expect(field.value).toBe(body);
  expect(deck().slides[0]).toMatchObject({ points: [{ body: body.replace('中海广场', '**中海广场**') }] });
  expect(field.parentElement?.querySelector('strong')).toHaveTextContent('中海广场');
  click('还原');
  expect(deck().slides[0]).toMatchObject({ points: [{ body }] });
  selectText(field, 0, body.length);
  click('精简');
  const shortened = '建议优先推进中海广场';
  expect(field.value).toBe(shortened);
  click('还原');
  expect(field.value).toBe(body);
  click('撤销');
  expect(field.value).toBe(shortened);
  click('重做');
  expect(field.value).toBe(body);
  selectText(field, 0, 3);
  fireEvent.blur(field, { relatedTarget: document.body });
  expect(screen.queryByRole('group', { name: '文字选区' })).toBeNull();
  click('演示');
  expect(await screen.findByRole('dialog', { name: '演示模式' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '强调' })).toBeNull();
});

it('只有内容偏满时出现拆页，原页与续页一次性入历史', () => {
  const slide = points('先核实楼层');
  if (slide.kind !== 'key-points') throw new Error('缺少要点页');
  const dense = { ...slide, id: 'dense', points: Array.from({ length: 6 }, (_, i) => ({ heading: `要点 ${i}`, body: '完整核对客户动线、消防改造、会议区声学和交付条件。'.repeat(5) })) };
  const deck = open([slide, dense]);
  expect(screen.queryByRole('button', { name: '拆成两页' })).toBeNull();
  fireEvent.keyDown(window, { key: 'PageDown' });
  click('拆成两页');
  expect(deck().slides).toHaveLength(3);
  expect(deck().slides[1]).toMatchObject({ points: dense.points.slice(0, 3) });
  expect(deck().slides[2]).toMatchObject({ title: `${dense.title}（续）`, points: dense.points.slice(3) });
  click('撤销');
  expect(deck().slides).toEqual([slide, dense]);
  click('重做');
  expect(deck().slides).toHaveLength(3);
});

it('封面联名由品牌区触发，安全图片可上传、移除及撤销，演示只呈现标志', async () => {
  const NativeImage = window.Image;
  const decoded = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('Image', function TestImage() { return Object.assign(new NativeImage(), { decode: decoded }); });
  const deck = open([sample.slides[0]]);
  const trigger = screen.getByLabelText('高力国际 · 客户联名');
  fireEvent.click(trigger);
  expect(screen.getByRole('button', { name: '上传客户 Logo' })).toBeInTheDocument();
  const fileInput = screen.getByLabelText('客户标志');
  fireEvent.change(fileInput, { target: { files: [new File(['<svg/>'], 'fake.svg', { type: 'image/svg+xml' })] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('图片无效或过大');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jq1sAAAAASUVORK5CYII=';
  const bytes = Uint8Array.from(atob(png), ch => ch.charCodeAt(0));
  fireEvent.change(fileInput, { target: { files: [new File([bytes], '客户联名.png', { type: 'image/png' })] } });
  await waitFor(() => expect(deck().clientLogo).toEqual({ src: `data:image/png;base64,${png}`, alt: '客户联名' }));
  expect(screen.getByRole('img', { name: '客户联名' })).toBeInTheDocument();
  fireEvent.click(trigger);
  click('移除');
  expect(deck().clientLogo).toBeUndefined();
  click('撤销');
  expect(deck().clientLogo?.alt).toBe('客户联名');
  click('演示');
  const playback = screen.getByRole('dialog', { name: '演示模式' });
  expect(within(playback).getByRole('img', { name: '客户联名' })).toBeInTheDocument();
  expect(within(playback).queryByLabelText('高力国际 · 客户联名')).toBeNull();
});

it('聚焦照片后用方向键微调，撤销可恢复旧稿边缘定位', () => {
  const cover = sample.slides.find(slide => slide.kind === 'cover')!;
  const image = { ...cover.image!, position: 'top' as const };
  const deck = open([{ ...cover, image }, points('核对楼层')]);
  const frame = screen.getByRole('group', { name: `调整构图 · ${image.alt}` });
  expect(frame).toHaveAttribute('tabindex', '0');
  frame.focus();
  expect(frame).toHaveFocus();
  expect(within(frame).getByRole('img')).toHaveStyle({ objectPosition: '50% 0%' });
  fireEvent.keyDown(frame, { key: 'ArrowUp' });
  expect(deck().slides[0]).toMatchObject({ image });
  fireEvent.keyDown(frame, { key: 'ArrowDown' });
  fireEvent.keyDown(frame, { key: 'ArrowLeft' });
  expect(deck().slides[0]).toMatchObject({ image: { focalX: 48, focalY: 2 } });
  expect(within(frame).getByRole('img')).toHaveStyle({ objectPosition: '48% 2%' });
  click('撤销');
  click('撤销');
  expect(deck().slides[0]).toEqual({ ...cover, image });
  click('演示');
  expect(screen.queryByRole('group', { name: /调整构图/ })).toBeNull();
});

it('画布区位图和叠楼图标签去除标记，强调样式与连片合计同时显示', () => {
  const map = sample.slides.find(slide => slide.kind === 'location-schematic')!;
  const styledMap = { ...map, title: '**交通示意**', properties: [{ name: '**首看楼宇**', x: 34, y: 40 }],
    routes: [{ name: '1 号线', points: [{ station: '**北门站**', x: 14, y: 10 }, { x: 90, y: 82 }] }] };
  const stacking: PitchSlide = { id: 'stack', kind: 'stacking-plan', variant: 'vertical', title: '叠楼图', specs: [], floors: [
    { label: '**21**层', area: 1100, status: 'available' },
    { label: '20层', area: 1000, status: 'target' },
  ] };
  open([styledMap, stacking]);
  const figure = screen.getByRole('img', { name: '交通示意' });
  expect(figure.textContent).not.toContain('**');
  expect(within(figure).getByText('首看楼宇')).toHaveAttribute('font-weight', '700');
  expect(within(figure).getByText('北门站')).toHaveAttribute('fill', pitchThemes[sample.themeId].accent);
  fireEvent.keyDown(window, { key: 'PageDown' });
  const stackingFigure = screen.getByRole('img', { name: '叠楼图' });
  expect(stackingFigure.textContent).toContain('21层');
  expect(stackingFigure.textContent).toContain('可核验连片 · 20–21 层');
  expect(stackingFigure.textContent).toContain('2,100 ㎡');
  expect(stackingFigure.textContent).not.toContain('**');
});

it('仅超长标题且正文宽松时隐藏拆页入口', () => {
  const slide: PitchSlide = { id: 'title-only', kind: 'key-points', variant: 'structured-grid',
    title: '超长页标题'.repeat(60), points: [{ heading: '依据', body: '核价' }, { heading: '下一步', body: '看楼' }] };
  open([slide]);
  expect(screen.queryByRole('button', { name: '拆成两页' })).toBeNull();
});
