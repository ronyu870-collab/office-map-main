import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaseFixturePeriod } from './lease-form-browser.mjs';

for (const [date, previous, next] of [
  ['2026-03-31', '2026Q1', '2026Q2'],
  ['2026-06-30', '2026Q2', '2026Q3'],
  ['2026-09-30', '2026Q3', '2026Q4'],
  ['2026-12-31', '2026Q4', '2027Q1'],
]) {
  test(date + ' 租约到期样本按北京时间零点切换季度', () => {
    const boundary = Date.parse(date + 'T16:00:00Z');
    const label = timestamp => {
      const { year, quarter } = leaseFixturePeriod(new Date(timestamp));
      return year + quarter;
    };
    assert.equal(label(boundary - 1), previous);
    assert.equal(label(boundary), next);
    assert.equal(label(boundary + 8 * 3_600_000 - 1), next);
  });
}
