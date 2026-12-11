// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  researchView,
  quarterlyReadingHref,
  type ResearchView,
} from '@/src/lib/quarterly-research/readingView';
import { assetInputSchema, slideContentSchema } from '../contracts/content';
import { DEFAULT_THEME } from '../design/theme';
import type { PitchContext } from '../../pitch-shared/data/store';
import { layoutSlides } from '../layout/engine';
import { quarterlyViewSlides } from './quarterly-view';

vi.mock('server-only', () => ({}));
function fixture(role = 'admin', mustChange = false, effectiveUserId = 'audit'): PitchContext {
  const client = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role }, error: null }) }) }),
    }),
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: { id: 'audit', app_metadata: { must_change_password: mustChange } } },
          error: null,
        }),
      },
    },
  };
  return {
    client,
    identity: { actorId: 'audit', effectiveUserId, sessionId: 'audit', expiresAt: Date.now() + 60000 },
  } as unknown as PitchContext;
}
const context = fixture();
const render = (view: ResearchView) =>
  quarterlyViewSlides(context, { year: 2026, quarter: 3 }, view, '2026-09-30', 'zh');

describe('季度图表移交与正式数据口径', () => {
  it.each([
    ['viewer', false, 'audit'],
    ['admin', true, 'audit'],
    ['admin', false, 'someone-else'],
  ] as const)('拒绝阅读权限不符的账号 %s/%s/%s', async (role, reset, actor) => {
    await expect(
      quarterlyViewSlides(
        fixture(role, reset, actor),
        { year: 2026, quarter: 3 },
        researchView('flagship', ''),
        '2026-09-30',
        'zh',
      ),
    ).rejects.toThrow('QUERY_DENIED');
  });
  it('正式研报引用只允许内部引用，禁止客户导出与外部 AI', async () => {
    const { slides } = await render(researchView('flagship', '?section=scene-spatial'));
    const content = slides[0];
    expect(slideContentSchema.safeParse({ ...content, disclosure: 'client_approved' }).success).toBe(false);
    const asset = {
      content,
      scope: { organizationId: 'co', region: '华北', city: '北京', businessLine: '办公' },
      categoryId: '11111111-1111-4111-8111-111111111111',
      tags: [],
      names: { zh: '研究图表' },
      state: 'draft',
      visibility: 'private',
      allowInternalGeneration: true,
      allowClientExport: false,
      allowExternalAi: false,
      validFrom: null,
      validUntil: null,
    };
    expect(assetInputSchema.safeParse(asset).success).toBe(true);
    expect(assetInputSchema.safeParse({ ...asset, allowExternalAi: true }).success).toBe(false);
    expect(assetInputSchema.safeParse({ ...asset, allowClientExport: true }).success).toBe(false);
  });
  it('本期披露分别引用正式供需和分区环比，并保留旧版走势链接', async () => {
    const selected = researchView('flagship', '?section=scene-history&mode=reported&chart=regional&area=金融街&point=2020Q2');
    expect(selected.filters).toEqual({ mode: 'reported', chart: 'regional', area: '金融街' });
    const regional = await render(selected);
    const chart = regional.slides[0].blocks.find(block => block.kind === 'chart')!;
    expect(chart.series[0].unit).toBe('个百分点');
    expect(chart.series[0].values[chart.categories.indexOf('CBD')]).toBe(7.8);
    expect(chart.emphasis).toMatchObject({ kind: 'target', category: chart.categories.indexOf('金融街') });
    expect(regional.slides[0].sources[0].label).toContain('P09');
    expect(regional.slides).toHaveLength(2);
    const supply = researchView('flagship', '?section=scene-history&mode=reported&chart=supply');
    const priorQuarter = await quarterlyViewSlides(context, { year: 2026, quarter: 2 }, supply, '2026-06-30', 'zh');
    const city = priorQuarter.slides[0].blocks.find(block => block.kind === 'chart')!;
    expect(city.categories).toEqual(['2026Q1', '2026Q2']);
    expect(city.series.map(series => series.values)).toEqual([[null, 0], [5.7, 14.6]]);
    expect(priorQuarter.slides[1].blocks[0].kind).toBe('table');
    expect(researchView('flagship', '?section=scene-history').filters.mode).toBe('reported');
    expect(researchView('flagship', '?section=scene-history&chart=supply').filters.mode).toBe('city');
  });
  it.each([2, 3])('旧版第 %s 季的专题图表和八列乙级底表可以排成正式提案页', async (quarter) => {
    for (const section of ['demand', 'leed', 'gradeb', 'transit', 'stock']) {
      const view = researchView('classic', '?section=' + section);
      const { slides } = await quarterlyViewSlides(
        context,
        { year: 2026, quarter },
        view,
        '2026-09-30',
        'zh',
      );
      if (section === 'gradeb')
        expect(slides.filter((slide) => slide.blocks.some((block) => block.kind === 'table'))).toHaveLength(
          2,
        );
      for (const slide of slides) {
        const layout = slide.blocks.some((block) => block.kind === 'chart')
          ? 'chart-insight'
          : slide.blocks.some((block) => block.kind === 'table')
            ? 'data-table'
            : 'two-columns';
        expect((await layoutSlides(slide, DEFAULT_THEME, layout)).length).toBeGreaterThan(0);
      }
    }
  });
  it.each([
    ['?section=scene-history&chart=rent-vacancy&point=2026Q2', 'line'],
    ['?section=scene-spatial&metric=vacancy&area=金融街', 'column'],
    ['?section=scene-matrix&area=金融街&peer=CBD&trajectory=1', 'scatter'],
    ['?section=scene-outlook&chart=forecast&scope=ab', 'column'],
  ])('沿用选择与原图来源生成可排版的图 %s', async (search, expected) => {
    const view = researchView('flagship', search);
    const { slides, version } = await render(view);
    expect(version).toMatch(/^[a-f0-9]{64}$/);
    const slide = slides[0],
      chart = slide.blocks.find((block) => block.kind === 'chart');
    expect(chart?.chartType).toBe(expected);
    if (expected === 'line') {
      expect(chart!.categories).toEqual(['2026Q2', '2026Q3']);
      expect(slide.subtitle).toContain('示意');
    }
    if (expected === 'scatter') expect(chart!.xAxis?.values.length).toBe(8);
    for (const page of slides) {
      const reference = page.sources[0].quarterly!;
      expect(
        researchView(
          reference.view.reader,
          new URL(quarterlyReadingHref(reference.edition, reference.view), 'http://localhost').search,
        ),
      ).toEqual(view);
      const layout = await layoutSlides(
        page,
        DEFAULT_THEME,
        page.blocks.some((b) => b.kind === 'chart')
          ? 'chart-insight'
          : page.blocks.some((b) => b.kind === 'table')
            ? 'data-table'
            : 'two-columns',
      );
      expect(layout.length).toBeGreaterThan(0);
    }
    expect((await render(view)).version).toEqual(version);
  });
});
