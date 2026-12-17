import { describe, expect, it } from 'vitest';
import { splitAnswer } from './answerText';

describe('客户交付内容', () => {
  it('复制客户简报时只使用逐句剥离后的文本', () => {
    const result = splitAnswer('挂牌报价 258 元。业主最低可接受租金为 123 元。市场均价 178 元。');
    expect(result.client).toBe('挂牌报价 258 元。市场均价 178 元。');
    expect(result.brief).toBe(result.client);
  });

  it('只复制英文邮件正文，保留不对外发送的口径供内部查看', () => {
    const result = splitAnswer('Choose B.〔e1〕\n\n## CFO email\nDear Alex,\nB costs less.\n\n## Sources\nQ3 data.');
    expect(result.client).toBe('Dear Alex,\nB costs less.');
    expect(result.notes).toContain('Q3 data.');
    expect(result.brief).not.toMatch(/e1|Q3 data/);
  });

  it('内部表头和对应价格整表去除，保留公开表格和建议', () => {
    const result = splitAnswer('|方案|内部底价|\n|---|---:|\n|甲|180|\n\n|方案|报价|\n|---|---:|\n|乙|225|\n\n## 下一步\n预约带看。');
    expect(result.client).not.toContain('180');
    expect(result.brief).not.toContain('底价');
    expect(result.client).toContain('|乙|225|');
    expect(result.tail).toContain('预约带看。');
  });

  it('正文已包含完整对比表与测算时，复制发客户保留完整内容而不被末尾微信段截断', () => {
    const result = splitAnswer([
      '## 核心结论',
      '财富金融中心 3 年总成本比国贸大厦 A 座低约 582 万元。',
      '',
      '| 楼宇 | 净有效租金 | 3 年总成本 |',
      '| --- | --- | --- |',
      '| 国贸大厦 A 座 | 351 元/㎡/月 | 1,739 万元 |',
      '| 财富金融中心 | 234 元/㎡/月 | 1,157 万元 |',
      '',
      '## 客户微信',
      '您好，两栋楼对比已整理好。',
    ].join('\n'));
    expect(result.client).toContain('财富金融中心 3 年总成本比国贸大厦 A 座低约 582 万元');
    expect(result.client).toContain('| 国贸大厦 A 座 | 351 元/㎡/月 | 1,739 万元 |');
    expect(result.client).toContain('您好，两栋楼对比已整理好。');
  });

  it('自动剔除末尾 AI 客服式推销套话，保持正式顾问备忘录收尾', () => {
    const result = splitAnswer([
      '## 核心结论',
      '优先推荐浦项中心与诺金写字楼。',
      '',
      '## 下一步建议',
      '1. 优先约看诺金写字楼 2,042㎡ 标准层。',
      '',
      '*如需，我可以基于客户的具体承租面积、租期与装修投入，用精算工具出一套全租期成本对比与谈判空间测算。*',
    ].join('\n'));
    expect(result.client).toContain('优先约看诺金写字楼');
    expect(result.client).not.toContain('如需，我可以');
    expect(result.brief).not.toContain('如需，我可以');
  });
});
