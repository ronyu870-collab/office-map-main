import { cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { pitchDeckSchema, type PitchChart, type PitchDeck, type PitchSlide } from '@/src/lib/pitch-v2/types';
import { CanvasDraft } from '../CanvasDraft';
import type { PitchCanvasInput } from '@/src/lib/pitch-v2/draft-store';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

afterEach(cleanup);

const sample = createSampleSiteSelectionDeck();
const getSlide = <K extends PitchSlide['kind']>(kind: K) =>
  sample.slides.find(slide => slide.kind === kind)! as Extract<PitchSlide, { kind: K }>;

function open(slides: PitchSlide[]) {
  const onDeckChange = vi.fn<(deck: PitchDeck) => void>();
  render(<PitchStudioV2Preview initialDeck={{ ...sample, slides }} onDeckChange={onDeckChange} />);
  return () => pitchDeckSchema.parse(onDeckChange.mock.lastCall?.[0]).slides;
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const disclosure = (name: string) => {
  const element = screen.getByText(name, { selector: 'summary' });
  fireEvent.click(element);
  return element.closest('details')!;
};
const active = () => within(screen.getByRole('navigation', { name: '切换页面' })).getByRole('button', { current: 'page' });

describe('画布实时编辑', () => {
  const chartTypes = ['bar', 'line', 'stacked-bar', 'horizontal-bar', 'donut', 'combo', 'waterfall', 'area', 'radar', 'bubble', 'scatter'] as const;
  it.each(chartTypes)('%s 实时提交维度、数据与分类增删', type => {
    const chart: PitchChart = {
      type, categories: ['方案甲', '方案乙', '方案丙'], unit: '万元', focusIndex: 2,
      series: [{ name: '成本', values: type === 'waterfall' ? [120, -20, 100] : [120, 100, 88] }],
      ...((type === 'scatter' || type === 'bubble') && { xAxis: { name: '增速', unit: '%', values: [5, 7, 4] } }),
      ...(type === 'bubble' && { size: { name: '资产', unit: '万元', values: [30, 40, 55] } }),
      ...(type === 'combo' && { secondaryUnit: '%', series: [{ name: '成本', values: [120, 100, 88] }, { name: '比率', values: [5, 8, 12] }] }),
    };
    const slides = open([{ ...getSlide('chart-insight'), variant: 'dual-split', chart }]);
    const layer = disclosure('编辑图表');
    change('图表分类 1', '新方案甲');
    change('新方案甲 · 成本', '150');
    change('图表单位', '万元整');
    const currentChart = () => (slides()[0] as Extract<PitchSlide, { kind: 'chart-insight' }>).chart;
    expect(currentChart()).toMatchObject({ unit: '万元整', categories: ['新方案甲', '方案乙', '方案丙'] });
    expect(currentChart().series[0].values[0]).toBe(150);
    if (type === 'combo') {
      change('右轴单位', '百分点');
      change('新方案甲 · 比率', '7');
      expect(currentChart()).toMatchObject({ secondaryUnit: '百分点', series: [{}, { values: [7, 8, 12] }] });
    }
    if (type === 'bubble' || type === 'scatter') {
      change('新方案甲 · 增速', '12');
      expect(currentChart().xAxis?.values).toEqual([12, 7, 4]);
      if (type === 'bubble') {
        change('新方案甲 · 资产', '33');
        expect(currentChart().size?.values).toEqual([33, 40, 55]);
      }
    }
    if (type === 'waterfall') {
      expect(currentChart().series[0].values[2]).toBe(130);
      change('预算上限', '141.5');
      expect(currentChart().budget).toBe(141.5);
    }
    click('添加分类');
    expect(currentChart().categories).toHaveLength(4);
    click(type === 'waterfall' ? '删除图表分类 3' : '删除图表分类 4');
    expect(currentChart().categories).toHaveLength(3);
    fireEvent.keyDown(screen.getByLabelText('图表单位'), { key: 'Escape' });
    expect(layer.open).toBe(false);
    fireEvent.keyDown(window, { ctrlKey: true, key: 'z' });
    expect(currentChart().categories).toHaveLength(4);
    fireEvent.keyDown(window, { metaKey: true, shiftKey: true, key: 'Z' });
    expect(currentChart().categories).toHaveLength(3);
  });

  it('图表可增删普通序列，非法圆环总值不会写回提案', () => {
    const chart: PitchChart = { type: 'bar', unit: '份', categories: ['甲'], series: [{ name: '报价', values: [3] }] };
    const slides = open([{ ...getSlide('chart-insight'), chart }]);
    disclosure('编辑图表');
    click('添加序列');
    expect(slides()[0]).toMatchObject({ chart: { series: [{ name: '报价' }, { name: '新序列' }] } });
    click('移除序列 2');
    change('图表类型', 'donut');
    change('甲 · 报价', '0');
    expect(screen.getByRole('alert')).toHaveTextContent('总和大于零');
    expect(slides()[0]).toMatchObject({ chart: { type: 'donut', series: [{ values: [3] }] } });
    change('甲 · 报价', '6');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(slides()[0]).toMatchObject({ chart: { series: [{ values: [6] }] } });
  });

  it('更新定位点、地铁站与楼层销控，保留可撤销结构', () => {
    const slides = open([getSlide('positioning-matrix'), getSlide('location-schematic'), getSlide('stacking-plan')]);
    disclosure('编辑图形数据');
    click('添加楼宇点位');
    change('点位 4 楼名', '丽泽候选楼');
    change('点位 4 横坐标', '85');
    expect(slides()[0]).toMatchObject({ points: [{}, {}, {}, { name: '丽泽候选楼', x: 85 }] });
    click('删除楼宇点位 4');
    expect(slides()[0]).toMatchObject({ points: [{}, {}, {}] });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'PageDown' });
    const layer = disclosure('编辑图形数据');
    const route = within(layer).getByRole('group', { name: '线路 1' });
    fireEvent.click(within(route).getByRole('button', { name: '添加站点' }));
    fireEvent.change(within(route).getByLabelText('站点 4 名称'), { target: { value: '换乘站' } });
    expect(slides()[1]).toMatchObject({ routes: [{ points: [{}, {}, {}, { station: '换乘站' }] }, {}] });
    click('删除线路 1 站点 4');
    click('删除线路 2');
    expect(slides()[1]).toMatchObject({ routes: [{ points: [{}, {}, {}] }] });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    disclosure('编辑图形数据');
    click('添加楼层');
    change('楼层 8 名称', '17F');
    change('楼层 8 面积', '733.5');
    change('楼层 8 租赁状态', 'target');
    expect(slides()[2]).toMatchObject({ floors: [{}, {}, {}, {}, {}, {}, {}, { label: '17F', area: 733.5, status: 'target' }] });
    click('删除楼层 8');
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { metaKey: true, key: 'z' });
    expect(slides()[2]).toMatchObject({ floors: [{}, {}, {}, {}, {}, {}, {}, { label: '17F' }] });
  });

  const addRemove = [
    ['timeline', '添加里程碑', '删除里程碑', 'milestones'],
    ['executive-summary', '添加推进步骤', '删除推进步骤', 'actions'],
    ['cost-waterfall', '添加降本行动', '删除降本行动', 'actions'],
    ['credentials-team', '添加顾问', '删除顾问', 'team'],
    ['comparison', '添加对比方案', '删除对比方案', 'options'],
  ] as const;
  it.each(addRemove)('%s 的增删是独立的可撤销操作', (kind, add, remove, field) => {
    const source = getSlide(kind);
    const model = source.kind === 'timeline' ? { ...source, milestones: source.milestones.slice(0, 5) } : source;
    const length = (slide: PitchSlide) => (slide as unknown as Record<string, unknown[]>)[field].length;
    const starting = length(model);
    const slides = open([model]);
    click(add);
    expect(length(slides()[0])).toBe(starting + 1);
    if (kind === 'comparison') disclosure('管理对比项');
    click(`${remove} ${starting + 1}`);
    expect(length(slides()[0])).toBe(starting);
    fireEvent.keyDown(window, { ctrlKey: true, key: 'z' });
    expect(length(slides()[0])).toBe(starting + 1);
  });

  it('最后一个要点与最后一个指标可保留，楼宇画册可增回第三列', () => {
    const bullets: PitchSlide = { id: 'bullets', title: '本轮要点', kind: 'key-points', variant: 'structured-grid',
      points: [{ heading: '首批带看', body: '统一核对交付条件' }] };
    const kpi = getSlide('kpi-showcase');
    const buildings = getSlide('dual-showcase');
    const slides = open([bullets, { ...kpi, metrics: kpi.metrics.slice(0, 1) }, { ...buildings, properties: buildings.properties.slice(0, 2) }]);
    expect(screen.queryByRole('button', { name: '删除要点 1' })).toBeNull();
    click('添加要点');
    expect(slides()[0]).toMatchObject({ points: [{}, { heading: '待确认事项' }] });
    click('删除要点 2');
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.queryByRole('button', { name: '删除指标 1' })).toBeNull();
    click('添加指标');
    expect(slides()[1]).toMatchObject({ metrics: [{}, { label: '待核验指标' }] });
    fireEvent.keyDown(window, { key: 'PageDown' });
    expect(screen.queryByRole('button', { name: '删除画册楼宇 1' })).toBeNull();
    click('添加画册楼宇');
    expect(slides()[2]).toMatchObject({ properties: [{}, {}, { name: '待核验楼宇' }] });
  });
});

describe('提案页面与演讲备注', () => {
  it('快捷键切页和复制继承深层内容，编辑框中的快捷键交给输入框', () => {
    const base = [getSlide('cover'), getSlide('executive-summary'), getSlide('dual-showcase')] as const;
    const slides = open([...base]);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(active()).toHaveTextContent(base[1].title);
    fireEvent.keyDown(screen.getByLabelText('页面标题'), { key: 'd', metaKey: true });
    fireEvent.keyDown(screen.getByLabelText('页面标题'), { key: 'PageDown' });
    expect(slides()).toHaveLength(3);
    expect(active()).toHaveTextContent(base[1].title);
    fireEvent.keyDown(window, { key: 'd', metaKey: true });
    expect(slides()).toHaveLength(4);
    expect(slides()[2].id).not.toBe(base[1].id);
    expect(slides()[2]).toMatchObject({ actions: base[1].actions });
    change('行动 1 标题', '复制页专用行动');
    expect(slides()[1]).toMatchObject({ actions: base[1].actions });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(slides()).toHaveLength(3);
    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    expect(slides()).toHaveLength(4);
    fireEvent.keyDown(window, { key: 'PageUp' });
    expect(active()).toHaveTextContent('办公室升级选址');
    fireEvent.click(within(screen.getByRole('navigation', { name: '切换页面' })).getByRole('button', { name: '复制第 1 页' }));
    expect(slides()[1]).toMatchObject({ kind: 'cover' });
    expect(slides()[1].id).not.toBe(slides()[0].id);
  });

  it('拖到落点线前并保留选中页，排序可撤销', () => {
    const base = [getSlide('cover'), getSlide('executive-summary'), getSlide('dual-showcase')];
    const slides = open(base);
    const [first, , third] = screen.getAllByRole('listitem');
    const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 190, 60));
    fireEvent.dragStart(third, { dataTransfer: transfer });
    const over = createEvent.dragOver(first, { dataTransfer: transfer });
    Object.defineProperty(over, 'clientY', { value: 5 });
    fireEvent(first, over);
    expect(first).toHaveAttribute('data-drop', 'before');
    const drop = createEvent.drop(first, { dataTransfer: transfer });
    Object.defineProperty(drop, 'clientY', { value: 5 });
    fireEvent(first, drop);
    expect(slides().map(slide => slide.id)).toEqual([base[2].id, base[0].id, base[1].id]);
    expect(active()).toHaveTextContent('办公室升级选址');
    expect(first).not.toHaveAttribute('data-drop');
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(slides().map(slide => slide.id)).toEqual(base.map(slide => slide.id));
  });

  it('备注按当前页撤销重做，Escape 关闭备注与模板弹层', () => {
    const slides = open([getSlide('cover')]);
    const notes = disclosure('演讲备注');
    change('当前页演讲备注', '先核对交付条件\n再确认免租');
    expect(slides()[0].speakerNotes).toContain('再确认免租');
    fireEvent.keyDown(screen.getByLabelText('当前页演讲备注'), { key: 'Escape' });
    expect(notes.open).toBe(false);
    fireEvent.keyDown(window, { ctrlKey: true, key: 'z' });
    expect(slides()[0].speakerNotes).toBeUndefined();
    fireEvent.keyDown(window, { ctrlKey: true, key: 'y' });
    expect(slides()[0].speakerNotes).toContain('先核对交付条件');
    click('加一页');
    fireEvent.keyDown(screen.getByRole('dialog', { name: '选择页面模板' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

it('未失焦的临时圆环数值重开后仍可补全，合法图表未被覆盖', () => {
  const chart: PitchChart = { type: 'donut', unit: '份', categories: ['甲'], series: [{ name: '报价', values: [3] }] };
  const slide = { ...getSlide('chart-insight'), chart };
  const onDeckChange = vi.fn();
  const changes: PitchCanvasInput[] = [];
  const mount = (inputs: PitchCanvasInput[]) => render(
    <CanvasDraft.Provider value={{ slideId: slide.id, inputs, change: input => changes.push(input) }}>
      <PitchStudioV2Preview initialDeck={{ ...sample, slides: [slide] }} onDeckChange={onDeckChange} />
    </CanvasDraft.Provider>);
  const first = mount([]);
  onDeckChange.mockClear();
  disclosure('编辑图表');
  change('甲 · 报价', '0');
  const provisional = changes.find(row => row.chart);
  expect(provisional?.chart?.series[0].values).toEqual([0]);
  expect(onDeckChange).not.toHaveBeenCalled();
  first.unmount();
  mount([provisional!]);
  disclosure('编辑图表');
  expect(screen.getByRole('alert')).toHaveTextContent('已恢复编辑中的图表');
  expect((screen.getByLabelText('甲 · 报价') as HTMLInputElement).value).toBe('0');
  change('甲 · 报价', '9');
  expect(onDeckChange.mock.lastCall?.[0].slides[0].chart.series[0].values).toEqual([9]);
});
