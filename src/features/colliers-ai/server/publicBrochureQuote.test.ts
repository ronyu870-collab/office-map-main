import { expect, it } from 'vitest';
import { publicBrochureQuotes } from './publicBrochureQuote';

it.each([
  'This is the lowest acceptable rent.', 'It is the lowest acceptable rent.', 'That is the lowest acceptable rent.',
  '这就是业主底价。', '这是业主能接受的最低租金。', '其为成交底价。',
])('does not republish a listing identified as a floor by a pronoun (%s)', reference => {
  expect(publicBrochureQuotes('挂牌报价 211 元. ' + reference)).toEqual([]);
  expect(publicBrochureQuotes('公开报价 350 元。挂牌报价 211 元。\n' + reference)).toEqual(['350 元']);
});

it('preserves a listing next to a distinct restricted amount or a public comparison', () => {
  expect(publicBrochureQuotes('挂牌报价 350 元。内部底价 211 元。')).toEqual(['350 元']);
  expect(publicBrochureQuotes('挂牌报价 350 元，业主底价 211 元。')).toEqual(['350 元']);
  expect(publicBrochureQuotes('挂牌报价 350 元。The minimum rent is approx. CNY 211 per sqm per month.')).toEqual(['350 元']);
  expect(publicBrochureQuotes('挂牌报价 350 元。This is the lowest price among the listed properties.')).toEqual(['350 元']);
});

it.each([
  '挂牌报价 211 元。业主底价 211 元。',
  '挂牌报价 211 元。业主底价：\n211 元。',
  '业主底价 ２１１.００ 元。挂牌报价 211 元。',
  '挂牌报价 211 元/㎡/月。内部底价 0.0211 万元。',
  '挂牌报价 1,211 元。MinimumRent: CNY 1211.00.',
  '挂牌报价 211 元。The minimum rent for Acme Ltd. is CNY 211 per sqm per month.',
])('never projects a listing matching a restricted amount in the passage (%s)', excerpt => {
  expect(publicBrochureQuotes(excerpt)).toEqual([]);
  expect(publicBrochureQuotes('公开报价 350 元。' + excerpt)).toEqual(['350 元']);
});
