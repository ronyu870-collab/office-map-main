// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildIllustrativeHistory } from './historyIllustration';
import { buildOfficialReport } from './officialReport';

const fixture = vi.hoisted(() => ({ malformed: false }));
vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    async readFile(path: string, encoding: BufferEncoding) {
      const text = await real.readFile(path, encoding);
      return fixture.malformed && path.endsWith('/demo.js')
        ? text.replace('"illustrative"', '"reported"') : text;
    },
  };
});

afterEach(() => { fixture.malformed = false; });

describe('历史示意有独立边界和各期正式截止点', () => {
  it.each(['2026Q2', '2026Q3'] as const)('%s 有 29 个季度、全市和八个核心区共 261 个示意点', async edition => {
    const result = await buildIllustrativeHistory(edition);
    const { illustrative, reported } = result;
    expect(illustrative.periods).toHaveLength(29);
    expect(illustrative.periods[0]).toBe('2019Q1');
    expect(illustrative.periods.at(-1)).toBe('2026Q1');
    expect(result).toMatchObject({
      edition, historyEnd: edition, illustrativeEnd: '2026Q1', reportedStart: '2026Q2', outputs: ['reading'],
    });
    expect(result.note).toContain('2019Q1—2026Q1 为历史示意');
    expect(Object.keys(illustrative.submarketSeries)).toHaveLength(8);
    const series = [illustrative.citySeries, ...Object.values(illustrative.submarketSeries)];
    expect(series.flat()).toHaveLength(261);
    for (const rows of series) {
      expect(rows.map(row => row.period)).toEqual(illustrative.periods);
      expect(rows.every(row => row.status === 'illustrative')).toBe(true);
    }
    expect(reported.periods).toEqual(edition === '2026Q3' ? ['2026Q2', '2026Q3'] : ['2026Q2']);
    for (const rows of [reported.citySeries, ...Object.values(reported.submarketSeries)]) {
      expect(rows.map(row => row.period)).toEqual(reported.periods);
      expect(rows.every(row => row.status === 'reported')).toBe(true);
    }
    if (edition === '2026Q2') expect(JSON.stringify(result)).not.toContain('2026Q3');
    expect(JSON.stringify(result)).not.toMatch(/forecast|annual|shares_|transit/);
  });

  it('Q1 示意数不用于 Q2 对照，正式 Q2 供应面积不取示意包中的零', async () => {
    const history = await buildIllustrativeHistory('2026Q3');
    const q2 = await buildOfficialReport('2026Q2');
    expect(history.illustrative.citySeries.at(-1)).toMatchObject({ rent: 212.7, vacancy: 18.7 });
    expect(q2.cityComparison.previous).toMatchObject({ rent: 212.6, vacancy: 18.5 });
    expect(history.reported.citySeries[0]).toMatchObject({ rent: 208.2, vacancy: 17.5, supply: null, absorption: 14.6 });
    expect(history.reported.citySeries[1]).toMatchObject({ rent: 199.66, vacancy: 19.8, supply: 56.9, absorption: 15.1 });
    expect(history.reported.submarketSeries['望京-酒仙桥'].map(row => row.vacancy)).toEqual([16.8, 29.1]);
  });

  it('示意文件性质错置时拒绝混入正式点，正式报告仍可读取', async () => {
    fixture.malformed = true;
    await expect(buildIllustrativeHistory('2026Q3')).rejects.toThrow('历史示意点');
    await expect(buildOfficialReport('2026Q3')).resolves.toMatchObject({ edition: '2026Q3' });
  });

  it('拒绝非内置期次', async () => {
    await expect(buildIllustrativeHistory('2026Q4' as '2026Q3')).rejects.toThrow('不支持');
  });
});
