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
});
