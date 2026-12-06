import { expect, it } from 'vitest';
import { checkDeliveryConsistency } from './deliveryConsistency';

it('checks cited sources against those disclosed for this answer', () => {
  const evidence = { sources: ['季度指标库'] };
  expect(checkDeliveryConsistency('空置率回落。', evidence)).toEqual(['missing_source']);
  expect(checkDeliveryConsistency('空置率回落〔季度指标库〕〔旧报告〕。', evidence)).toEqual(['unknown_source']);
  expect(checkDeliveryConsistency('空置率回落〔季度指标库〕。', evidence)).toEqual([]);
  expect(checkDeliveryConsistency('你好。', { sources: [] })).toEqual([]);
});

it('requires permission and conflict boundaries when the tool reports them', () => {
  const evidence = { sources: [], conflicting: true, permissionDenied: true };
  expect(checkDeliveryConsistency('数值已确认。', evidence)).toEqual(['missing_permission_boundary', 'missing_conflict_boundary']);
  expect(checkDeliveryConsistency('资料口径不一致，需向物业核实。部分明细当前权限无法查看。', evidence)).toEqual([]);
});
