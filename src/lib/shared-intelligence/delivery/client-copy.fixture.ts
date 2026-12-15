export const naturalRentFloorClauses = [
  '业主最低可接受租金为 123 元',
  '业主最低可接受的月租金为 123 元。',
  '业主表示，租金不能低于每平方米每月 123 元',
  '业主能接受的最低月租是 123 元',
] as const;

export const clientCopyPlaceholder = /〔已遮蔽〕|已脱敏|受控不披露|\[redacted\]|\{\{\s*redacted|\*{3,}|敏感数据已遮蔽|Sensitive data removed/i;
