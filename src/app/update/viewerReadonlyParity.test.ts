import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('quarterly viewer read-only parity', () => {
  it('allows viewer into the quarterly workspace but derives read-only from business write capability', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src/app/update/components/QuarterlyUpdateWorkspace.tsx'),
      'utf8',
    );

    expect(source).toContain("!['viewer', 'editor', 'admin'].includes(role)");
    expect(source).toContain('setUserRole(role)');
    expect(source).toContain('const readOnly = !canWriteBusinessData(userRole) || isPreview || isImpersonating');
    expect(source).toContain("if (!periodReady || !isDraftOperator(draftUserId) || !editingAcknowledged || isPreview || isImpersonating || !canWriteBusinessData(userRole)) return false");
    expect(source).toContain("if (readOnly || submissionLock.current) return");
  });

  it('limits both quarterly tables to controlled writes and removes the legacy RPC grant', () => {
    const migration = fs.readFileSync(path.join(process.cwd(),
      'supabase/migrations/20261215103000_phase1_admin_direct_quarterly_edit.sql'),'utf8');
    expect(migration).toMatch(/revoke insert,update,delete,truncate on public.quarterly_submissions,public.future_supply_submissions\s+from public,anon,authenticated/);
    for (const scope of ['quarterly','future']) {
      expect(migration).toContain('drop policy if exists "admin manage '+scope+' submissions"');
      expect(migration).toContain('drop policy if exists "business writers insert own '+scope+' submissions"');
    }
    expect(migration).toContain('revoke execute on function public.submit_quarterly_batch(');
  });
  it('enforces viewer write denial in RLS rather than relying on disabled inputs', () => {
    const migration = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20260927045505_viewer_readonly_editor_parity.sql'),
      'utf8',
    );

    expect(migration).toContain('private.can_write_business_data()');
    expect(migration).toContain("r.role in ('editor', 'admin')");
    expect(migration).toContain('business writers insert own quarterly submissions');
    expect(migration).toContain('business writers create own update drafts');
    expect(migration).toContain('business writers update own update drafts');
    expect(migration).toContain('business writers insert own future submissions');
    expect(migration).toContain('create or replace function public.save_quarterly_draft');
    expect(migration).toContain("message = 'business_write_forbidden'");
  });
});

