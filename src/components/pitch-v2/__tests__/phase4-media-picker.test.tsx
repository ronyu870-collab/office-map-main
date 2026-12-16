import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { mediaCategories, mediaSnapshot } from '@/src/lib/media-library/catalog';
import { MarketReferencePhoto } from '@/src/components/ui/MarketReferencePhoto';
import { CatalogImage } from '@/src/components/ui/MediaLibraryImage';
import { SlideCanvas } from '../SlideCanvas';

afterEach(cleanup);

it('exposes all cloud categories, searches Chinese and English and replaces the photo in one action', () => {
  const choose = vi.fn();
  const wangjing = mediaSnapshot.filter(asset => asset.category === 'beijing-submarkets' && asset.submarkets.includes('望京-酒仙桥'));
  const { container } = render(<SlideCanvas themeId="colliers-official" pageNumber={1} deckTitle="北京选址" onChange={choose}
    otherPhotoUrls={[wangjing[0].publicUrl]}
    slide={{ id: 'cover', kind: 'cover', variant: 'colliers-editorial', title: '北京选址',
      recommendation: '比较通勤与成本', image: { src: '/pitch-studio/cover-cbd-dawn.webp', alt: '商务区' } }} />);
  const summary = container.querySelector<HTMLDetailsElement>('details[data-preview="true"] > summary')!;
  fireEvent.click(summary);
  const filters = within(screen.getByRole('group', { name: '图库分类' }));
  for (const name of Object.values(mediaCategories)) expect(filters.getByRole('button', { name })).toBeVisible();
  fireEvent.click(filters.getByRole('button', { name: '北京商圈' }));
  const search = screen.getByRole('searchbox', { name: '搜索图片' });
  for (const term of ['望京', 'Wangjing']) {
    fireEvent.change(search, { target: { value: term } });
    expect(screen.queryByRole('button', { name: wangjing[0].altZh })).toBeNull();
    expect(screen.getByRole('button', { name: wangjing[1].altZh })).toBeVisible();
  }
  fireEvent.click(screen.getByRole('button', { name: wangjing[1].altZh }));
  expect(choose).toHaveBeenCalledWith(expect.objectContaining({ image: expect.objectContaining({ src: wangjing[1].publicUrl }) }));
  expect(summary.closest('details')?.open).toBe(false);
});

it('falls back to local illustration files for an unavailable insights or submarket photo', () => {
  const { container } = render(<>
    <CatalogImage query={{ module: 'occupier-insights', category: 'esg-sustainability' }} alt="绿色办公"
      width={640} height={360} fallbackSrc="/occupier-insights/office-green-panorama.webp" />
    <MarketReferencePhoto submarket="CBD" grade="A" />
  </>);
  const insights = screen.getByRole('img', { name: '绿色办公' });
  expect(insights.getAttribute('src')).toContain('/esg-sustainability/');
  fireEvent.error(insights);
  expect(insights.getAttribute('src')).toContain('/occupier-insights/office-green-panorama.webp');
  const reference = container.querySelector('figure img')!;
  expect(screen.getByText('商圈环境参考')).toBeVisible();
  expect(reference.getAttribute('src')).toContain('/beijing-submarkets/');
  fireEvent.error(reference);
  expect(reference.getAttribute('src')).toContain('/pitch-studio/cover-architectural-facade.webp');
});

it('keeps gallery search focus, selection and Chinese composition while results update', async () => {
  const user = userEvent.setup();
  const asset = mediaSnapshot.find(item => item.category === 'beijing-submarkets' && item.altEn.startsWith('Curved offices'))!;
  const canvas = (otherPhotoUrls: string[] = []) => <SlideCanvas themeId="colliers-official" pageNumber={1}
    deckTitle="北京选址" onChange={vi.fn()} otherPhotoUrls={otherPhotoUrls}
    slide={{ id: 'cover-focus', kind: 'cover', variant: 'colliers-editorial', title: '北京选址',
      recommendation: '比较通勤与成本', image: { src: '/pitch-studio/cover-cbd-dawn.webp', alt: '商务区' } }} />;
  const view = render(canvas());
  await user.click(view.container.querySelector('details[data-preview="true"] > summary')!);
  await user.click(screen.getByRole('button', { name: '北京商圈' }));
  const input = screen.getByRole<HTMLInputElement>('searchbox', { name: '搜索图片' });
  await user.type(input, 'W');
  expect(screen.getByText('没有匹配的图片')).toBeVisible();
  await user.keyboard('angjing');
  expect(screen.getByRole('button', { name: asset.altZh })).toBeVisible();
  expect(input).toHaveFocus();
  expect(input.value).toBe('Wangjing');
  expect(input.selectionStart).toBe(8);
  input.setSelectionRange(1, 4);
  const reserved = mediaSnapshot.find(item => item.id !== asset.id && item.category === 'beijing-submarkets'
    && item.submarkets.includes('望京-酒仙桥'))!;
  expect(screen.getByRole('button', { name: reserved.altZh })).toBeVisible();

  fireEvent.compositionStart(input);
  fireEvent.input(input, { target: { value: 'jinrong' }, data: 'jinrong', isComposing: true });
  input.setSelectionRange(0, 7);
  view.rerender(canvas([reserved.publicUrl]));
  expect(screen.queryByRole('button', { name: reserved.altZh })).toBeNull();
  expect(screen.getByRole('button', { name: asset.altZh })).toBeVisible();
  expect(screen.getByRole('searchbox', { name: '搜索图片' })).toBe(input);
  expect(input).toHaveFocus();
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 7]);
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
  expect(input.closest('details')?.open).toBe(true);

  fireEvent.input(input, { target: { value: '金融' }, data: '金融', isComposing: true });
  input.setSelectionRange(1, 2);
  fireEvent.compositionEnd(input, { data: '金融' });
  const financialStreet = mediaSnapshot.find(item => item.category === 'beijing-submarkets' && item.submarkets.includes('金融街'))!;
  expect(screen.getByRole('button', { name: financialStreet.altZh })).toBeVisible();
  expect(screen.queryByRole('button', { name: asset.altZh })).toBeNull();
  expect(input).toHaveFocus();
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2]);
  input.setSelectionRange(2, 2);
  fireEvent.input(input, { target: { value: input.value + '街', selectionStart: 3, selectionEnd: 3 },
    data: '街', inputType: 'insertText' });
  expect(input.value).toBe('金融街');
  expect(input.selectionStart).toBe(3);
  expect(screen.getByRole('button', { name: financialStreet.altZh })).toBeVisible();
});

const building = { name: '演示大厦', submarket: 'CBD', tagline: '候选', facts: [
  { label: '商圈', value: 'CBD' }, { label: '等级', value: '甲级' }, { label: '交通', value: '地铁' },
],
  image: { src: '/pitch-studio/cover-cbd-dawn.webp', alt: '已授权示例' } };
const other = { ...building, name: '备选大厦', image: { ...building.image, src: '/pitch-studio/submarket-wangjing-tech.webp' } };
const buildingPages: PitchSlide[] = [
  { id: 'spot', kind: 'spotlight', variant: 'photo-left', title: '重点楼宇', buildingName: building.name,
    image: building.image, facts: building.facts, highlights: [{ heading: '条件', body: '核对交付' }] },
  { id: 'gallery', kind: 'property-gallery', variant: 'three-up-cards', title: '候选楼宇', properties: [building, other] },
  { id: 'showcase', kind: 'dual-showcase', variant: 'side-by-side', title: '双楼对比', takeaway: '核对交付条件', properties: [building, other] },
];

it.each(buildingPages)('limits replacement to the same building and preserves real photo identity on $kind', initial => {
  const real = {id:'building-photo',buildingId:'selected',buildingName:building.name,caption:'本楼实景',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
  let current = initial;
  function Harness() {
    const [slide, setSlide] = useState(initial);
    return <SlideCanvas themeId="colliers-official" pageNumber={1} deckTitle="选址" slide={slide}
      buildingPhotos={[real,{...real,id:'elsewhere',buildingId:'unrelated',buildingName:other.name,caption:'另一栋楼'}]}
      onChange={next => { current = next; setSlide(next); }} />;
  }
  render(<Harness />);
  expect(screen.queryByText('商圈环境参考')).toBeNull();
  fireEvent.click(screen.getByLabelText(initial.kind === 'spotlight' ? '更换楼宇图片' : '更换演示大厦图片'));
  expect(screen.queryByRole('button', { name:'北京商圈' })).toBeNull();
  expect(screen.queryByRole('button', { name:'另一栋楼' })).toBeNull();
  expect(screen.getByRole('button', { name:'本地上传' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: real.caption }));
  expect(screen.queryByText('商圈环境参考')).toBeNull();
  const media = current.kind === 'spotlight' ? current.image
    : current.kind === 'property-gallery' || current.kind === 'dual-showcase' ? current.properties[0].image : undefined;
  expect(media).toMatchObject({ src: real.dataUrl, alt:real.caption });
  expect(media?.illustrative).not.toBe(true);
});
