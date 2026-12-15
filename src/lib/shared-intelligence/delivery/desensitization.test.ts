import { expect, it } from 'vitest';
import { ambiguousMixedQuotes, colloquialRentFloorClauses, crossSentenceFloorReferences, explicitRentFloorClauses, internalPriceLabels } from './client-copy.fixture';
import { deliverySentences, hasRestrictedClientCopy, isStandaloneRestrictedAmount, sanitizeForClientEdition, stripRestrictedSentences } from './desensitization';

it.each([
  ...colloquialRentFloorClauses,
  ...explicitRentFloorClauses,
  '底线价 211 元/㎡/月',
  '房东回复，成交底价是 211 元',
  '让步底线 211 元',
  '最低能谈到 211 元',
  '最低给到 211 元',
  '最低可成交为 211 元',
  '房东可以接受的底线是每平方米 211 元',
  '业主说 211 元是最后的成交底线',
  'The lowest rate the landlord can accept is CNY 211 per m² per month',
  'The owner will go as low as $211',
  'The owner can go down to 211 yuan.',
  "The landlord's lowest rent is CNY 211.",
  'The landlord won’t go below CNY 211',
  'The lessor says this is the lowest they can sign at',
])('removes a negotiation floor in the same paragraph as a public quote (%s)', floor => {
  expect(hasRestrictedClientCopy(floor)).toBe(true);
  expect(stripRestrictedSentences('挂牌报价 350 元。' + floor.replace(/\.$/, '') + '。市场均价 310 元。'))
    .toBe('挂牌报价 350 元。市场均价 310 元。');
});

it.each([
  '挂牌报价 350 元/㎡/月',
  '公开最低报价 350 元/㎡/月，低于同片区均价 370 元',
  '加班空调最低起计时长为 2 小时',
  '起租面积为 100 平方米',
  '最低起租面积 100 平方米',
  '最低给到 300 平方米的起租面积。',
  'The lowest rent publicly advertised is CNY 350.50 per m².',
  'The lowest publicly advertised rent is CNY 350.50 per m².',
  'The published lowest rent is CNY 350.50 per m².',
  'West Tower has the lowest price among the listed properties, CNY 350.',
  'Among the publicly listed options, West Tower has the lowest rate at CNY 350.',
  'Lowest rate across the three publicly advertised properties is CNY 350.',
  'In this public comparison, the lowest price is CNY 350.',
  'The minimum rent publicly advertised is CNY 350.50 per m².',
  'MinimumRent among the listed properties is CNY 350.',
  'The Minimum_rent publicly advertised is CNY 350.',
  'The minimum advertised rent was CNY 350.',
  'Minimum rent-free period is two months.',
  'Minimum rental area is 100 sqm. After-hours HVAC has a minimum booking of two hours.',
  '内部空间灵活，可按需分隔。大堂内部价值体现在开放的公共交流区。',
])('preserves public price comparisons, lease sizes and minimum booking durations (%s)', text => {
  expect(hasRestrictedClientCopy(text)).toBe(false);
  expect(stripRestrictedSentences(text)).toBe(text);
});

it('preserves decimal values and separates English sentences and inline clauses', () => {
  expect(stripRestrictedSentences('Listed rent is CNY 350.50. The lowest they can do is CNY 211. Public quote includes HVAC.'))
    .toBe('Listed rent is CNY 350.50. Public quote includes HVAC.');
  expect(stripRestrictedSentences('挂牌报价 350.5 元，业主最低能做到每平每月 211 元。市场均价 310 元。'))
    .toBe('挂牌报价 350.5 元。市场均价 310 元。');
  expect(stripRestrictedSentences('Listed rent is CNY 1,350.50 per m², minimum rent is CNY 211.'))
    .toBe('Listed rent is CNY 1,350.50 per m².');
});

it.each([
  '挂牌租金 211 元，同时也是业主底价。',
  '挂牌 211 元，即是底线价。',
  '挂牌报价 211 元，底价为 ２１１.００ 元。',
  '挂牌租金 211 元，底价 0.0211 万元。',
  '挂牌租金 211 元，业主底价适用于 2 层。',
  '挂牌租金 211 元，同时也是业主底价，物业费 39 元。',
  '挂牌租金 211 元，同时也是底价且物业费 39 元。',
  'Listed rent CNY 211, also the lowest acceptable rent.',
  'Listed rent CNY 1,211.00, minimum rent CNY 1211.',
  'Listed rent CNY 211, minimum rents are 211 and 200 yuan.',
])('drops a listing without a demonstrably distinct floor (%s)', text => {
  expect(stripRestrictedSentences(text)).toBe('');
  expect(sanitizeForClientEdition({ quote: text })).toBeNull();
});

it.each(ambiguousMixedQuotes)('does not restore fragments without one identifiable public quote (%s)', text => {
  expect(hasRestrictedClientCopy(text)).toBe(true);
  expect(stripRestrictedSentences(text)).toBe('');
  expect(stripRestrictedSentences(text + ' 市场均价 310 元。')).toBe('市场均价 310 元。');
});

it.each(crossSentenceFloorReferences)('removes the preceding ambiguous quote when the floor refers back (%s)', text => {
  expect(stripRestrictedSentences('乙楼挂牌报价 480 元。' + text + ' 市场均价 310 元。'))
    .toBe('乙楼挂牌报价 480 元。 市场均价 310 元。');
});

it('preserves separate public listings and published relative price comparisons', () => {
  expect(stripRestrictedSentences('Listed rent is CNY 350. CNY 211 is the lowest acceptable rent.'))
    .toBe('Listed rent is CNY 350.');
  const comparison = 'Listed rents are CNY 450 and 350. The latter is the lowest price among the published quotes.';
  expect(stripRestrictedSentences(comparison)).toBe(comparison);
});

it.each(internalPriceLabels)('filters a private pricing label in free text and structured records (%s)', label => {
  expect(stripRestrictedSentences(label + ' 211 元')).toBe('');
  expect(sanitizeForClientEdition([{ label, value: 211 }, { label: '公开报价', value: 350 }]))
    .toEqual([{ label: '公开报价', value: 350 }]);
});

it('keeps the row and later columns in place when a single positional cell is empty', () => {
  const columns = ['楼宇', '条款', '挂牌报价'];
  expect(sanitizeForClientEdition({ columns, rows: [['甲楼', colloquialRentFloorClauses[2], 350]] }))
    .toEqual({ columns, rows: [['甲楼', null, 350]] });
});

it.each([
  '仅供内部使用，挂牌租金 211 元。',
  '仅限内部',
  '仅限内部，挂牌租金 211 元，底价 200 元。',
  '内部备注，挂牌报价 211 元，底价 200 元。',
  '〔已遮蔽〕，挂牌报价 211 元，底价 200 元。',
  'Internal notes, asking rent CNY 211, reserve rent CNY 200.',
  'For internal circulation only, asking rent CNY 211, reserve rent CNY 200.',
  '挂牌租金 211 元，仅限内部。',
  '【仅 供 内 部】、公开报价 211 元，房东最低接受租金为 200 元。',
  '内部资料，挂牌租金 211 元。',
  '保密，挂牌报价 211 元。',
  '挂牌租金 211 元，严禁外传。',
  '不得对外披露，挂牌报价 211 元。',
  '仅管理员可见，挂牌报价 211 元。',
  'Internal only, asking rent CNY 211.',
  'For internal use only, listed price CNY 211.',
  'Asking rent CNY 211, CONFIDENTIAL.',
  'Confidential, asking rent CNY 211, minimum acceptable rent CNY 200.',
  '**Confidential**, public rate CNY 211.',
  'Do not distribute, advertised rent CNY 211.',
  'Confidential',
])('整句权限优先于逗号分隔的挂牌金额（%s）', sentence => {
  expect(hasRestrictedClientCopy(sentence)).toBe(true);
  expect(stripRestrictedSentences(sentence)).toBe('');
  expect(sanitizeForClientEdition({ text: sentence })).toBeNull();
  expect(stripRestrictedSentences('挂牌报价 350 元。' + sentence)).toBe('挂牌报价 350 元。');
});

it.each([
  'The minimum acceptable rents are CNY 211 and CNY 200.',
  'The landlord’s reserve prices are CNY 211 and CNY 200.',
  'The floor rates are CNY 211 and CNY 200.',
  'The lowest monthly rents are 211 and 200 yuan.',
  'Our minimum prices are CNY 211 and CNY 200.',
  'Minimum rates: CNY 211 and CNY 200.',
  'The lowest rents the landlord can accept are CNY 211 and CNY 200.',
])('英文复数底价必须按整组移除（%s）', floor => {
  expect(hasRestrictedClientCopy(floor)).toBe(true);
  expect(stripRestrictedSentences('Listed rent is CNY 350. ' + floor)).toBe('Listed rent is CNY 350.');
  expect(stripRestrictedSentences('Listed rent is CNY 350, ' + floor)).toBe('Listed rent is CNY 350.');
});

it.each([
  'The lowest rents among the advertised properties are CNY 350 and CNY 360.',
  'Among the listed properties, the lowest prices are CNY 350 and CNY 360.',
  'The minimum rates publicly advertised are CNY 350 and CNY 360.',
  'The listed minimum rents are CNY 350 and CNY 360.',
  '会议室须符合保密要求。内部空间布局灵活。',
])('保留公开横向比较及正常业务说明（%s）', text => {
  expect(hasRestrictedClientCopy(text)).toBe(false);
  expect(stripRestrictedSentences(text)).toBe(text);
});

it('不从受限名单或自定义禁止条款恢复逗号后的挂牌价', () => {
  expect(stripRestrictedSentences('租户名单，挂牌租金 211 元。')).toBe('');
  expect(stripRestrictedSentences('审批未通过，挂牌租金 211 元。', part => part.includes('审批未通过'))).toBe('');
});

it.each(['approx.', 'est.', 'min.', 'max.', 'no.', 'vs.', 'sq.', 'ft.', 'mo.', 'yr.'])(
  'keeps the abbreviation %s and its amount in the same restricted sentence', abbreviation => {
    const line = 'The minimum rent is ' + abbreviation + ' CNY 211 per sqm per month.';
    expect(deliverySentences(line)).toEqual([line]);
    expect(sanitizeForClientEdition(line)).toBeNull();
    expect(stripRestrictedSentences(line + ' Listed rent is CNY 350.')).toBe('Listed rent is CNY 350.');
  },
);

it.each([
  'CNY 211 per sqm per month.', 'USD 1,211.50 per sq. ft. per yr.', '£211/sq ft/mo.',
  '211 yuan per m² per day.', 'EUR 211 per sq. m. per month.', '211 元/㎡/月。',
])('strips a bare unit price after a restricted line or sentence (%s)', amount => {
  expect(isStandaloneRestrictedAmount(amount)).toBe(true);
  expect(sanitizeForClientEdition('The minimum rent is approx.\n' + amount)).toBeNull();
  expect(stripRestrictedSentences('Minimum rent. ' + amount + ' Listed rent is CNY 350.')).toBe('Listed rent is CNY 350.');
  expect(stripRestrictedSentences('Listed rent. ' + amount)).toBe('Listed rent. ' + amount);
});

it.each(['Ltd.', 'Inc.', 'Corp.', 'Co.', 'LLC.', 'Mr.', 'Ms.', 'Dr.'])(
  'keeps the price after %s in the restricted sentence', abbreviation => {
    const line = 'The minimum rent for Acme ' + abbreviation + ' is CNY 211 per sqm per month.';
    expect(deliverySentences(line)).toEqual([line]);
    expect(sanitizeForClientEdition(line)).toBeNull();
    expect(sanitizeForClientEdition('Minimum rent for ' + abbreviation + ' Smith: USD 211.')).toBeNull();
  },
);

it('keeps lowercase continuations even after an unfamiliar abbreviation', () => {
  const line = 'The minimum rent for Acme Intl. is CNY 211 per sqm per month.';
  expect(sanitizeForClientEdition(line)).toBeNull();
  expect(stripRestrictedSentences(line + ' Listed rent is CNY 350.')).toBe('Listed rent is CNY 350.');
});

it.each(['MinimumRent: USD 211.', 'Minimum_rent: CNY 211.', 'Minimum-rent: CNY 211.', 'LowestPrice: USD 211.'])(
  'removes compact minimum-price fields from client copy (%s)', line => {
    expect(hasRestrictedClientCopy(line)).toBe(true);
    expect(sanitizeForClientEdition(line)).toBeNull();
    expect(stripRestrictedSentences('Listed rent is USD 350. ' + line)).toBe('Listed rent is USD 350.');
  },
);

it.each(['FloorPrice', 'RentFloor', 'Rent bottom', 'FloorRates', 'PriceBottom', 'ReservationRent', 'Rent bottom line'])(
  'blocks compact and suffix floor labels in text and keyed rows (%s)', label => {
    const line = label + ': CNY 211.';
    expect(hasRestrictedClientCopy(line)).toBe(true);
    expect(sanitizeForClientEdition(line)).toBeNull();
    expect(sanitizeForClientEdition({ [label]: 211, listedRent: 350 })).toEqual({ listedRent: 350 });
    expect(stripRestrictedSentences('Listed rent is CNY 350. ' + line)).toBe('Listed rent is CNY 350.');
  },
);

it.each([
  'This is the lowest acceptable rent.', 'It is the lowest acceptable rent.', 'That is the lowest acceptable rent.',
  'This is our bottom line.', 'That is the bottom line.', '这就是业主底价。', '这是最低可接受租金。', '其为成交底价。',
])('withdraws only the quote identified by the next sentence (%s)', reference => {
  for (const lead of ['Listed rent is CNY 211. ', '挂牌报价 211 元. ', '挂牌报价 211 元。\n']) {
    expect(sanitizeForClientEdition(lead + reference)).toBeNull();
    expect(stripRestrictedSentences('公开报价 350 元。' + lead + reference)).toBe('公开报价 350 元。');
  }
});

it('preserves a standalone public comparison and an unrelated quote before a new subject', () => {
  const comparison = 'Listed rent is CNY 211. It is the lowest rent among the publicly listed options.';
  expect(stripRestrictedSentences(comparison)).toBe(comparison);
  expect(stripRestrictedSentences('Listed rent is CNY 350. The owner says this is the minimum rent of CNY 211.'))
    .toBe('Listed rent is CNY 350.');
});

it('keeps a public price when an abbreviated unit ends the preceding or following sentence', () => {
  const price = 'Listed rent is USD 350 per sq. ft. per mo.';
  const floor = 'Minimum rent is approx. USD 211 per sq. ft. per mo.';
  expect(stripRestrictedSentences(price + ' ' + floor)).toBe(price);
  expect(stripRestrictedSentences(floor + ' ' + price)).toBe(price);
});

it('drops amounts keyed by a compact floor label even with currency or period qualifiers', () => {
  expect(sanitizeForClientEdition({ rent_bottom_cny: 211, monthlyRentBottom: 219, priceBottomLine: 210, listedRent: 350 }))
    .toEqual({ listedRent: 350 });
});
