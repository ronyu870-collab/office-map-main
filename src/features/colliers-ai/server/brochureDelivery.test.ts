// @vitest-environment node
import { expect, it } from 'vitest';
import type { QueryResult } from '@/src/lib/business-core';
import { createWorkbook } from '@/src/lib/excel';
import { commercialCellText } from './commercialLocale';
import { commercialExcel } from './commercialExcel';
import { briefPdfHtml } from './briefPdfHtml';
import { weekendHvacOnly } from './deliveryLanguage';

it.each([
  '请分别列出工作日加时空调费和周末加时空调费',
  '比较周末加时空调费与法定节假日费用',
  '周末加时空调费，不排除工作日',
  '分别列出周末加时空调与工作日加时空调的计费规则',
  '周末加时空调和周一到周五加时空调如何计价？',
  '列出周末加时空调和节假日费用，不需要工作日价格',
  'Compare weekday HVAC charges with weekend HVAC charges',
  'What are the weekend HVAC charges versus public holidays?',
  'Compare weekend and business day HVAC costs.',
  'Weekend HVAC and holiday rates, excluding weekdays.',
  'Compare weekend HVAC charges and do not exclude weekday charges',
  '不要仅给周末加时空调费，要所有费率',
  '不要排除工作日，请和周末加时空调费一起列出',
  'I need all rates, not just weekend HVAC rates.',
  '只看工作日，不要周末加时空调价格',
  '周末看房，普通空调费怎么算？',
  '请列出全部时段加时空调费，尤其是周末加时空调费',
])('retains all time bands for %s', query => {
  expect(weekendHvacOnly(query)).toBe(false);
});

it.each([
  '周末加时空调按区还是按层收费？别把工作日或停车费用混进来。',
  '周末加时空调费是多少？无需列出工作日与节假日的价格。',
  '不考虑工作日，只看周末加时空调费',
  '请问加时空调费在周末如何计算？',
  '周末空调费，工作日除外',
  'Weekend after-hours HVAC rates, excluding weekday and holiday charges.',
  'Please show HVAC charges for weekends only.',
  'Weekend HVAC charges, not weekdays.',
  'What are the weekend air conditioning fees?',
])('narrows only genuine weekend requests for %s', query => {
  expect(weekendHvacOnly(query)).toBe(true);
});

const charge = '物业费 39 元/平方米/月，空调另计（北京银泰中心 · 模拟楼书 · 物业管理 · 行 3）';
const overtime = '周末加时空调 450 元/小时/层，最低 2 小时起计（北京银泰中心 · 模拟楼书 · 加时空调 · 第 5–6 行）';
function matrix(management: string): QueryResult {
  return {
    resultId: 'brochure', createdAt: '', snapshotId: '2', dataVersion: '', scopeFingerprint: '', registryVersion: '',
    operation: 'compare', analysis: null, sources: [], parameters: {}, limitations: [],
    table: { id: 'compare_brochure_clauses',
      columns: [{ key: 'name', label: '楼宇', unit: null }, { key: 'management', label: '物业费', unit: null },
        { key: 'hvac', label: '加时空调', unit: null }],
      rows: [{ entityId: '1', cells: {
        name: { kind: 'text', value: '北京银泰中心', sourceIds: [] },
        management: { kind: 'text', value: management, sourceIds: [] },
        hvac: { kind: 'text', value: overtime, sourceIds: [] },
      } }] },
  };
}

async function attachments(value: string, edition: 'internal' | 'client') {
  const result = matrix(value);
  const book = createWorkbook();
  await book.xlsx.load(Uint8Array.from(await commercialExcel(result, edition, 'Charges', true)).buffer);
  const { html } = await briefPdfHtml(result, 'Charges', '', undefined, edition, true);
  return [book.worksheets[0].getRow(3).values.toString(), html];
}

it('localizes an internal term separately from the trailing source, including line numbers', async () => {
  const expected = 'Service charge CNY 39/m²/mo, HVAC charged separately. (Beijing Yintai Centre · Illustrative brochure · Property management · line 3)';
  expect(commercialCellText(charge, 'management', true)).toBe(expected);
  for (const output of await attachments(charge, 'internal')) {
    expect(output).toContain(expected);
    expect(output).toContain('Weekend after-hours HVAC CNY 450/hr/floor, 2-hour minimum.');
    expect(output).toContain('After-hours HVAC · line 5–6');
    expect(output).not.toMatch(/\p{Script=Han}/u);
  }
});

it.each([
  '物业费 39 元/平方米/月，冷站费依据能耗分摊（北京银泰中心 · 模拟楼书 · 物业管理 · 行 3）',
  '物业费 39 元/平方米/月，空调另计（银泰特别附录 · 非标费用说明 · 行 8）',
  '【版本冲突·待核】物业费 31 元 / 物业费 39 元（业主原件）',
  '物业费按独立冷源计量结算',
])('retains untranslatable authorized text only in internal files: %s', async value => {
  for (const output of await attachments(value, 'internal')) expect(output).toContain(value);
  for (const output of await attachments(value, 'client')) expect(output).not.toMatch(/\p{Script=Han}|CNY (?:39|450)/u);
});
