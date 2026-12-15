import { expect, it } from 'vitest';
import { leaseIndustryDictionary } from './industryDictionary';

const rows = [
  { industry_level1: '金融', sub_industry: '证券', sort_order: 4, is_active: true, aliases: ['券商'] },
  { industry_level1: '金融', sub_industry: '旧分类', sort_order: 1, is_active: false, aliases: [] },
  { industry_level1: '科技', sub_industry: '软件', sort_order: 2, is_active: true, aliases: [] },
  { industry_level1: '金融', sub_industry: '银行', sort_order: 3, is_active: true, aliases: [] },
];
const dictionary = (custom: boolean) => leaseIndustryDictionary(rows, {
  use_table: 'industry_classification', aliases: { 金融业: '金融', 银行业: '银行' }, custom_sub_industry_allowed: custom,
});

it('keeps active industry ordering and canonicalizes configured names and row aliases', () => {
  const dict = dictionary(false);
  expect(dict.names).toEqual(['科技', '金融']);
  expect(dict.matchesIndustry('金融', '金融业')).toBe(true);
  expect(dict.options('金融业')).toEqual(['银行', '证券']);
  expect(dict.matches('金融', '证券', '券')).toBe(true);
  expect(dict.resolve('金融业', '券商')).toEqual({ industry: '金融', sub_industry: '证券' });
  expect(dict.resolve('金融', '银行业')?.sub_industry).toBe('银行');
  expect(dict.resolve('金融', '旧分类')).toBeNull();
  expect(dict.resolve('金融', '软件')).toBeNull();
  expect(dict.resolve('金融', '其他业务', true)).toBeNull();
  expect(dictionary(true).resolve('金融', '其他业务', true)?.sub_industry).toBe('其他业务');
});
