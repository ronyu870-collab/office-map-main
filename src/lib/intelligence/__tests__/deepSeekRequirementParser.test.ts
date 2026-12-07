import { describe, expect, it, vi } from 'vitest';
import { parseRequirementWithDeepSeek } from '../deepSeekRequirementParser';

const { interpret } = vi.hoisted(() => ({ interpret: vi.fn() }));
vi.mock('../agent/modelRuntime', () => ({ createModelRuntime: () => ({ interpret }) }));
vi.mock('../control/runtimeControl', () => ({ bindRuntimeControl: async () => ({ availabilityModels: ['fixture'] }) }));

const vocabulary = { districts: ['朝阳区'], submarkets: ['望京-酒仙桥', 'CBD'], grades: ['A'] };
const parsed = {
  city: '北京',
  locations: [
    { raw: '望京', kind: 'submarket', normalizedSubmarket: '望京-酒仙桥', normalizedDistrict: '朝阳区' },
    { raw: '国贸', kind: 'submarket', normalizedSubmarket: 'CBD', normalizedDistrict: '朝阳区' },
  ],
  area: { minSqm: 2200, maxSqm: 2600 },
  rent: { minDailyRmbSqm: null, maxDailyRmbSqm: 8, basis: 'net_effective' },
  moveInMonth: '2027-01',
  grades: ['A'],
  metro: { preferred: true, maxDistanceMeters: 600 },
  greenCertifications: ['LEED'],
  otherPreferences: ['接待形象', '研发设备供电和荷载', '保留独立机房', '需要晚间空调', '免租覆盖装修', '允许分期搬迁'],
  unresolved: ['负责人说的“进驻基线 {A}”尚待确认'],
};
const requirement = '请对比望京和国贸，连续 2200 至 2600 平，净租金 8 元每天每平方米以内，2027 年 1 月入住。甲级和 LEED 优先，地铁步行 600 米以内。另核对' +
  parsed.otherPreferences.join('、') + '。负责人说的“进驻基线 {A}”尚待确认。';
const signal = new AbortController().signal;

function parse(content: string, calls?: unknown[]) {
  interpret.mockResolvedValueOnce({ message: { content, calls }, model: 'fixture', inputTokens: 1200, outputTokens: 900 });
  return parseRequirementWithDeepSeek(requirement, vocabulary, signal,
    { identity: { actorId: 'fixture' } } as Parameters<typeof parseRequirementWithDeepSeek>[3], 'fixture',
    { append: vi.fn() } as unknown as Parameters<typeof parseRequirementWithDeepSeek>[5]);
}

describe('需求解析', () => {
  it('extracts a complete fenced response, including quoted braces, under the requirement budget', async () => {
    await expect(parse('提取如下\n```JSON\n' + JSON.stringify(parsed, null, 2) + '\n```\n结束')).resolves.toEqual({
      parsed, meta: { model: 'fixture', inputTokens: 1200, outputTokens: 900 },
    });
    expect(interpret.mock.lastCall).toEqual([expect.arrayContaining([{ role: 'user', content: requirement }]), signal,
      { maxOutputTokens: 2400, timeoutMs: 18_000 }]);
  });

  it('rejects truncated, ambiguous or out-of-contract responses', async () => {
    const complete = JSON.stringify(parsed);
    await expect(parse('```json\n' + complete.slice(0, -2))).rejects.toThrow('无法解析');
    await expect(parse('```json\n' + complete + '\n```\n```json\n{}\n```')).rejects.toThrow('无法解析');
    await expect(parse(JSON.stringify({ ...parsed, askingPrice: 123 }))).rejects.toThrow('结构未通过业务校验');
    await expect(parse(complete, [{ name: 'irrelevant' }])).rejects.toThrow('结构未通过业务校验');
  });
});
