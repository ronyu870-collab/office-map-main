import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('租赁成交云端草稿闭环', () => {
  it('新增成交提供独立的保存草稿入口，且草稿不走正式提交校验', () => {
    const form = readFileSync(
      'src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx',
      'utf8',
    );

    expect(form).toContain('保存草稿');
    expect(form).toContain('saveLeaseTransactionDraft');
    expect(form).toContain('getValues() as unknown as Record<string, unknown>');
    expect(form).not.toContain('handleSubmit(saveDraft');
  });

  it('打开新增表单会读取并恢复草稿，异步楼宇加载不会再次清空新增表单', () => {
    const form = readFileSync(
      'src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx',
      'utf8',
    );

    expect(form).toContain('getLeaseTransactionDraft(userId)');
    expect(form).toContain('createInitializedRef.current');
    expect(form).toContain('reset({ ...DEFAULTS, ...cleanDraft(record.draft.values) });');
    expect(form).toContain("record === local ? 'localCopy' : 'cloudCopy'");
  });

  it('正式提交成功后清理云端草稿，避免下一笔误恢复旧数据', () => {
    const form = readFileSync(
      'src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx',
      'utf8',
    );

    expect(form).toContain('deleteLeaseTransactionDraft(userId, draftSavedAt)');
    expect(form.indexOf('deleteLeaseTransactionDraft(userId, draftSavedAt)')).toBeGreaterThan(
      form.indexOf('if (!result.success || !result.data)'),
    );
    expect(form).toContain("setSubmittedRecord(result.data)");
  });

  it('草稿表使用 auth.uid() 做本人读写隔离', () => {
    const migration = readFileSync(
      'supabase/migrations/20260916053811_create_lease_transaction_drafts.sql',
      'utf8',
    );

    expect(migration).toContain('alter table public.lease_transaction_drafts enable row level security');
    expect(migration).toContain('using ((select auth.uid()) = user_id)');
    expect(migration).toContain('with check ((select auth.uid()) = user_id)');
    expect(migration).toContain('revoke all on table public.lease_transaction_drafts from anon');
  });
});

it('起租迁移在修订合并前检查字段成对，合并后保护已采集状态，新增写入前检查必填', () => {
  const sql = readFileSync('supabase/migrations/20261228021000_add_lease_start_month.sql', 'utf8');
  const original = readFileSync('supabase/migrations/20261215063000_quarterly_publish_and_lease_family_active_view.sql', 'utf8');
  const merge = 'current_row:=jsonb_populate_record(prior,patch);';
  expect(original.split(merge)).toHaveLength(2);
  expect(sql).toContain("merge_step constant text:='" + merge + "'");
  expect(sql).toContain('revision:=replace(revision,merge_step,$guard$');
  const [before, after] = sql.split('$guard$')[1].split(merge);
  expect(before).toContain("(patch ? 'lease_start_month') <> (patch ? 'is_lease_start_unknown')");
  expect(after).toContain('current_row.lease_start_month is not null and current_row.is_lease_start_unknown');
  expect(after).toMatch(/if current_row.lease_start_month is null and not current_row.is_lease_start_unknown\s+and \(prior.lease_start_month is not null or prior.is_lease_start_unknown\)\s+then raise exception 'LEASE_START_CANNOT_CLEAR'/);
  const forward = readFileSync('supabase/migrations/20261229021000_lease_start_compatibility.sql','utf8');
  expect(forward).toContain('revision:=replace(revision,entry_step,normalize||entry_step)');
  expect(forward).toContain('revision:=replace(revision,pair_step,pair_step||strict_month)');
  expect(forward).toContain('private.ih_ai_lease_research_snapshot');
  expect(forward).not.toMatch(/alter table|create (?:or replace )?view|add column/i);
  const p0 = readFileSync('supabase/migrations/20261229014000_p0_workspace_editors.sql','utf8');
  const draft = p0.split('function public.submit_lease_transaction_draft_v1')[1];
  expect(draft.split('return saved;')[1].split('insert into public.lease_transactions')[0])
    .toMatch(/if item.lease_start_month is null and not item.is_lease_start_unknown\s+then raise exception 'LEASE_START_REQUIRED'/);
});
