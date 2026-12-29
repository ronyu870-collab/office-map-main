-- Autocommit only. Send each statement separately.
create unique index concurrently if not exists pitch_v2_drafts_audit_id on public.pitch_v2_drafts(audit_draft_id);
create index concurrently if not exists pitch_v2_drafts_archived on public.pitch_v2_drafts(owner_id,organization_id,archived_at desc)
  where archived_at is not null;
