import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { buildLeaseTransactionChanges, buildLeaseTransactionEditChanges } from '../leaseTransactionChangeHistory';

function source(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');
}

describe('lease transaction change history', () => {
  it('builds a compact business-field diff and ignores unchanged values', () => {
    const changes = buildLeaseTransactionChanges(
      {
        company: '测试企业',
        new_building: '环球金融中心',
        area_sqm: 500,
        face_rent: 350,
        transaction_year: 2026,
        transaction_quarter: 'Q3',
      },
      {
        company: '测试企业',
        new_building: '环球金融中心',
        area_sqm: 571,
        face_rent: 360,
        transaction_year: 2026,
        transaction_quarter: 'Q3',
      },
    );

    expect(changes.map((change) => change.key)).toEqual(['area_sqm', 'face_rent']);
    expect(changes[0]?.beforeText).toBe('500 ㎡');
    expect(changes[0]?.afterText).toBe('571 ㎡');
    expect(changes[1]?.beforeText).toBe('350 元/㎡/月');
    expect(changes[1]?.afterText).toBe('360 元/㎡/月');
  });

  it('preserves industry on omitted edit fields, but shows actual historical changes', () => {
    const before = { industry: '金融', sub_industry: '银行' };
    expect(buildLeaseTransactionEditChanges(before, {})).toEqual([]);
    expect(buildLeaseTransactionChanges(before, { industry: null, sub_industry: null }).map(c => c.key))
      .toEqual(['industry', 'sub_industry']);
  });

  it('shows a single change for each transition between uncollected, known and unknown', () => {
    const known = { lease_start_month: '2027-01-01', is_lease_start_unknown: false };
    const unknown = { lease_start_month: null, is_lease_start_unknown: true };
    for (const [before, after, beforeText, afterText] of [
      [{}, unknown, '—', '未知'], [unknown, known, '未知', '2027年1月'], [known, unknown, '2027年1月', '未知'],
    ] as const) {
      expect(buildLeaseTransactionChanges(before, after)).toMatchObject([{ label: '起租时间', beforeText, afterText }]);
    }
    expect(buildLeaseTransactionChanges({}, { lease_start_month: null, is_lease_start_unknown: false })).toEqual([]);
  });

  it('keeps the edit diff and optimistic-lock timestamp', () => {
    const form = source('src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx');
    const service = source('src/services/leaseTransactionSubmitService.ts');

    expect(form).toContain('buildLeaseTransactionEditChanges(initialData, payload)');
    expect(form).toContain('initialData.updated_at');
    expect(service).toContain('expectedUpdatedAt?: string');
    expect(service).toContain("rpc('revise_lease_transaction_v1'");
    expect(service).toContain('p_expected_updated_at: expectedUpdatedAt ?? existing.updated_at');
    expect(service).toContain('避免覆盖最新数据');
  });

  it('shows an exact date change in the field history', () => {
    expect(buildLeaseTransactionChanges(
      { transaction_date: '2024-03-15' },
      { transaction_date: null },
    )).toEqual([{
      key: 'transaction_date',
      label: '成交日期',
      before: '2024-03-15',
      after: null,
      beforeText: '2024-03-15',
      afterText: '—',
    }]);
  });

  it('keeps transaction history controls behind the admin management boundary', () => {
    const table = source('src/app/lease-submission/components/SubmissionDetailTable.tsx');
    const drawer = source('src/app/lease-submission/components/LeaseTransactionHistoryDrawer.tsx');

    expect(table).toContain('canManageTeamRecords && (');
    expect(table).toContain('变更记录');
    expect(table).toContain('<LeaseTransactionHistoryDrawer');
    expect(drawer).toContain(".in('action_type', ['LEASE_TRANSACTION_UPDATE','LEASE_TRANSACTION_REVISE','LEASE_TRANSACTION_VOID','LEASE_TRANSACTION_RESTORE'])");
    expect(drawer).toContain(".eq('target_table', 'lease_transactions')");
  });

  it('records committed updates in Postgres with before/after snapshots and a target index', () => {
    const migration = source('supabase/migrations/20260918123000_add_lease_transaction_change_history.sql');

    expect(migration).toContain('create or replace function private.audit_lease_transaction_update()');
    expect(migration).toContain("'LEASE_TRANSACTION_UPDATE'");
    expect(migration).toContain('old_values');
    expect(migration).toContain('new_values');
    expect(migration).toContain('lease_transactions_audit_update');
    expect(migration).toContain('audit_logs_target_record_occurred_idx');
    expect(migration).toContain('or (select private.is_admin())');
  });
});
