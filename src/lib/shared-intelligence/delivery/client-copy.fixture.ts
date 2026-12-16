export const naturalRentFloorClauses = [
  '业主最低可接受租金为 123 元',
  '业主最低可接受的月租金为 123 元。',
  '业主表示，租金不能低于每平方米每月 123 元',
  '业主能接受的最低月租是 123 元',
] as const;

export const colloquialRentFloorClauses = [
  '业主最低能做到每平每月 211 元',
  '业主表示每平方米 211 元是能签的最低水平',
  '内部底价 211 元',
] as const;

export const explicitRentFloorClauses = [
  '房东确认价格下限是 211 元',
  '业主确认租金的下限为 211 元',
  'The landlord confirmed a minimum rent of CNY 211.',
  'The landlord confirmed the lowest rent is CNY 211.',
  'The lowest price is CNY 211.',
  'Our lowest rate is CNY 211 per month.',
] as const;

export const ambiguousMixedQuotes = [
  '挂牌报价 350 和 211 元，后者是能签的最低水平。',
  '挂牌报价 350 元和 211 元，后者是能签的最低水平。',
  '挂牌报价 350,211 元，后者是能签的最低水平。',
  '挂牌报价 350 元，公开租金 211 元，后者是能签的最低水平。',
  '挂牌报价 ３５０／２１１ 元，后者是能签的最低水平。',
  'Listed rent is CNY 350 and 211, the latter is the lowest they can accept.',
  '公开备注 211 元，房东确认价格下限是 211 元。',
  '挂牌报价 211，房东确认价格下限是 211 元。',
] as const;

export const crossSentenceFloorReferences = [
  'Listed rent is CNY 350 and 211. The latter is the lowest acceptable rent.',
  'Listed price is CNY 350 and 211. The second is the minimum price.',
  'The prices under discussion are CNY 350 and 211. That price is the lowest rate.',
  '挂牌报价 350 和 211 元。后者是能签的最低水平。',
  '挂牌报价 350 和 211 元。该价格是能签的最低水平。',
  '挂牌报价 350 和 211 元。该报价已触及成交底价。',
  '挂牌报价 350 和 211 元。这个价格是能签的最低水平。',
] as const;

export const internalPriceLabels = [
  '内部租金', '内部成交价', '内部价', '内部报价', '内部底价', '内部成本', '内部优惠方案', '内部保密报价',
] as const;

export const clientCopyPlaceholder = /〔已遮蔽〕|已脱敏|受控不披露|\[redacted\]|\{\{\s*redacted|\*{3,}|敏感数据已遮蔽|Sensitive data removed/i;
