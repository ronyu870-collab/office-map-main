import { describe, expect, it } from 'vitest';
import { clientSharePayload, clientShareSchema, getShareStatus, sanitizeForClientEdition, tourRequestSchema } from '.';
import { naturalRentFloorClauses } from './client-copy.fixture';

const id = '0057f088-0cbd-43b3-af64-65b60b798a42';
const share = clientShareSchema.parse({ id, edition: 'client', expires_at: '2026-12-16T00:00:00+08:00',
  revoked_at: null, revoked_by: null, revoke_reason: null, view_count: 0 });
const now = new Date('2026-12-15T00:00:00Z');

describe('客户版交付', () => {
  it('底价金额在下一行时不留下无标签金额', () => {
    expect(sanitizeForClientEdition('挂牌报价 258 元。房东要求月租不得低于\n123 元。市场均价 178 元。'))
      .toBe('挂牌报价 258 元。市场均价 178 元。');
  });
  it.each(naturalRentFloorClauses)('逐句保留公开报价和原标点，剥离 %s', floor => {
    for (const end of ['。', '；', ';', '！', '？', '!', '?', '\n', '\r\n']) {
      const mixed = '挂牌报价 258.50 元' + end + floor.replace(/。$/, '') + end + '市场均价 178 元。';
      const visible = '挂牌报价 258.50 元' + end + '市场均价 178 元。';
      expect(sanitizeForClientEdition({ notes: [mixed, floor], rows: [['甲座', mixed, 0]] }))
        .toEqual({ notes: [visible], rows: [['甲座', visible, 0]] });
    }
  });
  it('保留公开报价、零值，整条移除底价、受限名单与旧占位符，不改原文', () => {
    const input = { name: '丽泽', rent: 128, vacancy: 0, floor_price: 99, internalAssessment: '私密',
      restrictedTenants: [{ name: '甲' }], details: [{ label: '内部底价', value: 88 },
        { visibility: 'restricted', tenant: '乙' }, { label: '层高', value: 3.5, internalNotes: '内部口径' }],
      notes: ['[已脱敏]', '受控不披露', '***', '内部备注：可谈', '周三带看'] };
    const clean = { name: '丽泽', rent: 128, vacancy: 0, details: [{ label: '层高', value: 3.5 }], notes: ['周三带看'] };
    expect(sanitizeForClientEdition(input)).toEqual(clean);
    expect(input.floor_price).toBe(99);
    expect(clientSharePayload(share, input, now)).toEqual(clean);
    expect(clientSharePayload({ ...share, edition: 'internal' }, input, now)).toBeNull();
    expect(clientSharePayload({ ...share, revoked_at: now.toISOString() }, input, now)).toBeNull();
  });
  it('整条删除受限租户和已被占位符盖住标签的数值', () => {
    const input = [{ isRestrictedTenant: true, company: '甲' }, { is_sensitive: 1, company: '乙' },
      { label: '[已脱敏]', value: 90 }, { label: '***', value: 88 }, { label: '面积', value: 2000 }];
    expect(sanitizeForClientEdition(input)).toEqual([{ label: '面积', value: 2000 }]);
  });
  it('表格敏感列连同位置值和映射值一起移除', () => {
    const input = { columns: [{ key: 'a', label: '楼宇' }, { key: 'b', label: '底价' }],
      rows: [['总部', 91], { name: '丽泽', values: { a: '总部', b: 91 } }] };
    expect(sanitizeForClientEdition(input)).toEqual({ columns: [input.columns[0]],
      rows: [['总部'], { name: '丽泽', values: { a: '总部' } }] });
  });
  it('到期瞬间停用，撤销优先，错误日期拒绝开放', () => {
    expect(getShareStatus(share, now)).toBe('active');
    expect(getShareStatus(share, new Date(share.expires_at))).toBe('expired');
    expect(getShareStatus({ ...share, revoked_at: now.toISOString() }, new Date(share.expires_at))).toBe('revoked');
    expect(getShareStatus({ ...share, expires_at: 'invalid' }, now)).toBe('expired');
    for (const patch of [{ view_count: -1 }, { edition: 'draft' }, { revoked_by: id }, { expires_at: null }])
      expect(clientShareSchema.safeParse({ ...share, ...patch }).success).toBe(false);
    for (const status of ['pending','contacted','scheduled','closed','other']) {
      expect(tourRequestSchema.safeParse({ id, share_id: id, assigned_to: id, follow_up_status: status }).success).toBe(status !== 'other');
    }
  });
});
