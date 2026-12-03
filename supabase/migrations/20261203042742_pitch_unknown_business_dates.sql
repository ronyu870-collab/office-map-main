begin;

-- A fixed evidence snapshot may have a read time without a business date.
alter table public.pitch_projects alter column data_as_of drop not null;
alter table public.pitch_content_assets alter column data_as_of drop not null;
alter table public.pitch_source_references alter column data_as_of drop not null;

commit;
