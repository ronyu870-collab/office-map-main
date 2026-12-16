import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { parse } from 'postcss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBidPage } from '@/src/lib/pitch-v2/bid-pages';
import { createCommercialTemplate } from '@/src/lib/pitch-v2/commercial-templates';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from '@/src/lib/pitch-v2/types';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

afterEach(cleanup);

function open(slide: PitchSlide, language: PitchDeck['language'] = 'zh', photo?:string) {
  const onDeckChange = vi.fn<(value: PitchDeck) => void>();
  render(<PitchStudioV2Preview initialDeck={{ title: 'Batch 3-1', themeId: 'warm-atelier', language, slides: [slide] }}
    {...(photo && {
      candidates:[{id:'selected',name:'嘉里中心',submarket:'CBD',matchStatus:'pinned' as const,matchReason:'已选择'}],
      loadBuildingPhotos:async()=>[{id:'boardroom',buildingId:'selected',buildingName:'嘉里中心',caption:'本楼董事会议室',dataUrl:photo}],
    })} onDeckChange={onDeckChange} />);
  return () => pitchDeckSchema.parse(onDeckChange.mock.lastCall?.[0]).slides;
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('比稿模板画布', () => {
  it('旧稿的英文现金流仍能编辑成本和补贴、切换横条版式', () => {
    const slides = open(createBidPage('renewal-relocation', 'first', 'en'), 'en');
    fireEvent.click(screen.getByText('Edit cash flow', { selector: 'summary' }));
    for (const [name, rent] of [['Renew', '900'], ['Relocate', '700']]) {
      change(`${name} · Rent & fees`, rent);
      change(`${name} · Fit-out / refresh`, '100');
      change(`${name} · Move & downtime`, '40');
      change(`${name} · Incentives`, '80');
    }
    expect(screen.getByText('Relocate saves RMB 2m over 3 years')).toBeVisible();
    fireEvent.click(screen.getByText('换一种排法', { selector: 'summary' }));
    click('Cash flow bars');
    expect(slides().at(-1)).toMatchObject({ variant: 'cash-bars', plans: [{ occupancy: 900 }, { occupancy: 700 }] });
    change('Renew · Incentives', '');
    expect(slides().at(-1)).toMatchObject({ plans: [{ incentives: null }, { incentives: 80 }] });
  });

  it('修改规格和首选列、添加核验行后还能删除', () => {
    const slides = open(createBidPage('mep-esg', 'mep'));
    change('净高 · 候选楼宇 A', '2.9 m');
    fireEvent.click(screen.getByText('编辑核验项目', { selector: 'summary' }));
    change('首选楼宇', '1');
    click('添加核验行');
    change('核验项 6', '夜间独立空调');
    change('夜间独立空调 · 候选楼宇 B', '支持');
    expect(slides()[0]).toMatchObject({ preferred: 1, rows: [expect.objectContaining({ values: ['2.9 m', '—'] }),
      expect.anything(), expect.anything(), expect.anything(), expect.anything(), { label: '夜间独立空调', values: ['—', '支持'] }] });
    click('删除 · 夜间独立空调');
    expect(within(screen.getByRole('table')).queryByText('夜间独立空调')).toBeNull();
  });

  it('画册可更换细节照片、改楼名，并在主图上保留新的构图焦点', async () => {
    const src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const slides = open(createBidPage('monograph-spread', 'spread'),'zh',src);
    fireEvent.change(screen.getByRole('textbox', { name: '楼宇名称' }), { target: { value: '嘉里中心' } });
    const photo = screen.getByRole('group', { name: '调整构图 · 核心区总部立面' });
    const img = within(photo).getByRole('img');
    Object.defineProperties(img, { naturalWidth: { value: 400 }, naturalHeight: { value: 200 },
      clientWidth: { value: 200 }, clientHeight: { value: 200 } });
    const pointer = { pointerId: 8, isPrimary: true, button: 0, clientY: 80 };
    fireEvent.pointerDown(photo, { ...pointer, clientX: 100 });
    fireEvent.pointerMove(photo, { ...pointer, clientX: 60 });
    expect(img.style.objectPosition).toBe('75% 50%');
    fireEvent.pointerUp(photo, { ...pointer, clientX: 60 });
    expect(slides()[0]).toMatchObject({ title: '嘉里中心', image: { focalX: 75, focalY: 50 } });
    fireEvent.click(screen.getByLabelText('更换左侧细节图'));
    expect(screen.queryByRole('button',{ name:'内置图库' })).toBeNull();
    fireEvent.click(await screen.findByRole('button',{name:'本楼董事会议室'}));
    expect(slides()[0]).toMatchObject({ detailLeft: { src } });
  });

  it('窄画布按主图框裁切，换图菜单使用视窗边距，宽画布继续沿用照片比例', () => {
    open(createBidPage('monograph-spread', 'spread'));
    const photo = screen.getByRole('group', { name: '调整构图 · 核心区总部立面' });
    expect(photo).toHaveAttribute('data-frame');
    expect(photo).toHaveAttribute('data-photo-ratio');
    expect(photo.closest('details')).toHaveAttribute('data-preview', 'true');

    const styles = parse(readFileSync('src/components/pitch-v2/pitch-v2.module.css', 'utf8'));
    const framedPhoto = '.canvas .monographPage > .monographPicture .photo[data-photo-ratio][data-frame]';
    const pictureMenu = '.monographPage > .monographPicture .photoOptions';
    const declarations = (selector: string, parent: string) => {
      const properties: Record<string, string> = {};
      styles.walkRules(rule => {
        if (!rule.selectors.includes(selector)) return;
        const scope = rule.parent?.type === 'atrule' ? rule.parent.params : '';
        if (scope === parent) rule.walkDecls(declaration => { properties[declaration.prop] = declaration.value; });
      });
      return properties;
    };
    expect(declarations(framedPhoto, '(max-width: 625px)')).toEqual({ 'aspect-ratio': 'auto', 'block-size': '100%' });
    expect(declarations(framedPhoto, '')).toEqual({});
    expect(declarations('.canvas .photo[data-photo-ratio][data-frame]', '')['aspect-ratio']).toBe('var(--photo-ratio)');
    expect(declarations(pictureMenu, '(max-width: 740px)')).toMatchObject({ position: 'fixed', inset: 'auto 12px 12px' });
  });

  it('编辑真实地理点和通勤圈，同时保留模板原示意坐标', () => {
    const slides = open({ ...createCommercialTemplate('location-schematic', 'location', '入楼通勤'),
      properties: [{ name: '嘉里中心', x: 27, y: 63 }] });
    fireEvent.click(screen.getByText('编辑图形数据', { selector: 'summary' }));
    change('嘉里中心 · 经度', '116.45963');
    change('嘉里中心 · 纬度', '39.914045');
    click('应用坐标');
    click('添加通勤圈');
    change('通勤圈 1 · 直线半径', '700');
    expect(slides()[0]).toMatchObject({
      properties: [{ name: '嘉里中心', x: 27, y: 63, lng: 116.45963, lat: 39.914045 }],
      commuteRings: [{ radiusMeters: 700, minutes: 10 }],
    });
    click('删除 · 通勤圈 1');
    click('清除坐标');
    expect(slides()[0]).toMatchObject({ properties: [{ name: '嘉里中心', x: 27, y: 63 }], commuteRings: [] });
  });
});
