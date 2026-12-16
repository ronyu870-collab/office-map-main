// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { inspectDeck, emptyCopy, jargon, office, leak } from '@/scripts/verification/phase5-artifact-audit.mjs';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';
import { generateDeckFromOutline } from '@/src/lib/pitch-v2/generator';
import { exportPitchV2Pptx } from '@/src/lib/pitch-v2/export-pptx';
import type { PitchDataPort } from '@/src/lib/pitch-v2/server-data';
import type { PitchDeck } from '@/src/lib/pitch-v2/types';
import { safeTextWidth } from '../../design/spec';
import { sanitizeForClientEdition } from '..';

const period = '2026-Q3';
const market = {
  quarterLabel: period,
  sourceNote: '高力国际北京甲级写字楼季度研究',
  series: ['全市', 'CBD'].flatMap((name, i) => [
    { name, metric: 'rent' as const, categories: ['2026-Q2', period], values: i ? [237.6, 219.1] : [208.2, 199.66] },
    { name, metric: 'vacancy' as const, categories: ['2026-Q2', period], values: i ? [0.138, 0.216] : [0.175, 0.198] },
  ]),
  headlineMetrics: [
    { label: '全市净有效租金', value: '199.66 元/㎡/月', detail: period },
    { label: '全市空置率', value: '19.8%', detail: period },
  ],
};
const ports: PitchDataPort = {
  searchBuildings: async () => [],
  getMarketTrends: async () => market,
  searchBrochureHighlights: async () => [],
  readTopic: vi.fn(),
  readAiReference: vi.fn(),
};
async function inspect(deck: PitchDeck, edition: 'client' | 'internal' = 'client') {
  vi.stubGlobal('fetch', async () => {
    throw Error('Use local artwork');
  });
  const audit = await inspectDeck(await exportPitchV2Pptx(deck, { edition }));
  const visible = audit.text + ' ' + JSON.stringify(audit.charts);
  expect(audit.pages).toHaveLength(deck.slides.length);
  expect(visible).not.toMatch(jargon);
  expect(visible).not.toMatch(emptyCopy);
  expect(audit.xml).not.toMatch(leak);
  expect(audit.issues).toEqual([]);
  return audit;
}
afterEach(() => vi.unstubAllGlobals());

describe('交付一票否决线', () => {
  it('客户表格连同内部字段、底价、受限名单和旧占位符一同剥离，公开零值保持不变', async () => {
    const original = {
      columns: ['楼宇', '报价', '内部底价', '受限租户明细'],
      rows: [['甲座', 0, 987654, '保密样本甲']],
      internalNotes: '机密口播',
      notes: ['已脱敏', '***', '受控不披露', '周三可看房'],
    };
    expect(sanitizeForClientEdition(original)).toEqual({
      columns: ['楼宇', '报价'],
      rows: [['甲座', 0]],
      notes: ['周三可看房'],
    });
    const audit = await inspect({
      themeId: 'colliers-official',
      title: '看房安排',
      slides: [
        {
          id: 'comparison',
          kind: 'comparison',
          variant: 'matrix-table',
          title: '项目报价',
          speakerNotes: '机密口播',
          columns: [
            { key: 'ask', label: '报价' },
            { key: 'private', label: '内部底价' },
            { key: 'names', label: '受限租户明细' },
          ],
          options: ['甲座', '乙座'].map((name) => ({
            name,
            values: { ask: 297, private: 987654, names: '保密样本甲' },
          })),
        },
        { id: 'last', title: '确认看房时间', kind: 'closing-contact', variant: 'colliers-signature', contacts: [] },
      ],
    });
    expect(audit.text).toContain('297');
  });
  it('按季度核对原生图表、百分比和租金单位，英文正文没有占位或中文残留', async () => {
    const plan = await planPitchOutline(
      {
        scenario: 'quarterly-brief',
        authoring: 'guided',
        commercialSources: true,
        language: 'en',
        themeId: 'pine-editorial',
        prompt: '2026Q3 Beijing Grade A office rent and vacancy, citywide and selected submarkets including CBD.',
      },
      ports,
    );
    const deck = await generateDeckFromOutline(plan, ports);
    await expect(exportPitchV2Pptx(deck, { edition: 'client' })).rejects.toThrow('PITCH_CLIENT_RESTRICTED');
    const { text, charts } = await inspect(deck, 'internal');
    // These synthetic charts stand in for a separately reviewed customer copy.
    const reviewed: PitchDeck = {
      title: 'Beijing leasing trends',
      themeId: deck.themeId,
      language: 'en',
      scenario: 'quarterly-brief',
      slides: deck.slides.flatMap(slide => {
        if (slide.kind !== 'chart-insight') return [];
        const { id, title, kind, variant, chart, insights, sourcePeriods } = slide;
        return [{ id, title, kind, variant, chart, insights, sourcePeriods, provenance: 'unverified' }];
      }),
    };
    const client = await inspect(reviewed);
    expect(client.charts).toEqual(charts);
    expect(client.text).not.toMatch(/Colliers Official Quarterly Data|\p{Script=Han}/iu);
    expect(client.text).toContain('Reference figures (outside the official quarterly dataset)');
    expect(text + JSON.stringify(charts)).not.toMatch(/\p{Script=Han}/u);
    expect(text).toContain('RMB/m²/mo');
    expect(text).toContain('19.8%');
    expect(charts).toHaveLength(4);
    expect(charts[0][0]).toEqual({ name: 'Citywide', categories: ['2026-Q2', period], values: [208.2, 199.66] });
    expect(charts[1][0].values).toEqual([17.5, 19.8]);
    expect(charts[2][0]).toEqual({ name: period, categories: ['Citywide', 'CBD'], values: [199.66, 219.1] });
    expect(charts[3][0].values).toEqual([19.8, 21.6]);
  }, 30000);
  it('通用组织复盘保留录用、签约、报到等原稿事实，全文无商办术语', async () => {
    const facts = ['收到简历 18420 份。', '发出录用通知 420 份。', '签约 336 人，签约率 80%。', '实际报到 315 人。'];
    const text =
      '# 校园招聘复盘\n' + facts.map((fact, i) => '## ' + ['简历', '录用', '签约', '报到'][i] + '\n' + fact).join('\n');
    const plan = await planPitchOutline(
      {
        scenario: 'general-business',
        authoring: 'guided',
        commercialSources: false,
        language: 'zh',
        documentMode: 'faithful',
        themeId: 'warm-atelier',
        prompt: '根据附件制作校招复盘。',
        intake: { answers: [], materials: [{ name: '招聘.md', text }] },
      },
      ports,
    );
    const generated = await generateDeckFromOutline(plan, ports);
    await expect(exportPitchV2Pptx(generated, { edition: 'client' })).rejects.toThrow('PITCH_CLIENT_RESTRICTED');
    // The synthetic pages below stand in for an explicitly reviewed customer copy.
    const { title, themeId, language, scenario, slides } = generated;
    const audit = await inspect({ title, themeId, language, scenario, slides });
    expect(audit.text).not.toMatch(office);
    for (const fact of facts) expect(audit.text.replace(/\s/g, '')).toContain(fact.replace(/\s/g, ''));
  }, 30000);
  it('真实 OOXML 坐标和字体变异必须被拦截，文本保留 10% 至 15% 排版余量', async () => {
    expect(safeTextWidth(100)).toBeGreaterThanOrEqual(85);
    expect(safeTextWidth(100)).toBeLessThanOrEqual(90);
    const zip = await JSZip.loadAsync(
      await exportPitchV2Pptx({
        themeId: 'pine-editorial',
        title: '团队计划',
        slides: [
          {
            id: 'one',
            kind: 'key-points',
            title: '面试复盘',
            variant: 'anchor-split',
            points: [
              { heading: '本周安排', body: '每周回顾人选。' },
              { heading: '下周安排', body: '完成经理反馈。' },
            ],
          },
        ],
      }),
    );
    const path = 'ppt/slides/slide1.xml';
    const xml = await zip.file(path)!.async('string');
    const shape = xml.match(/<p:sp>(?:(?!<\/p:sp>)[\s\S])*?<a:t>[\s\S]*?<\/p:sp>/)![0];
    zip.file(
      path,
      xml.replace(
        shape,
        shape +
          shape +
          shape.replace(/<a:off x="\d+"/, '<a:off x="0"').replace(/typeface="[^"]+"/, 'typeface="Unsafe Face"'),
      ),
    );
    const audit = await inspectDeck(await zip.generateAsync({ type: 'uint8array' }));
    expect(audit.issues.map((issue) => issue.reason)).toEqual(
      expect.arrayContaining(['font', 'collision', 'margin or size']),
    );
  });
  it('识别官话、黑话、空壳与脱敏占位符', () => {
    for (const word of ['形成取舍', '带看核验', '协同赋能', 'SHA-256', '试用版']) expect(word).toMatch(jargon);
    for (const word of ['数据待核验', '请看下表', 'Pending confirmation', '已脱敏', '***'])
      expect(word).toMatch(emptyCopy);
  });
});
