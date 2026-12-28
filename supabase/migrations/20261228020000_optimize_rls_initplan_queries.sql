-- Only replace calls in audited, exact policy bodies. Leave missing, changed
-- and already wrapped policies intact. ALTER preserves roles and policy mode.
DO $migration$
DECLARE
  target record;
  wrapped text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('admin_issue_comments', 'admin manage issue comments', $expr$private.is_admin()$expr$, true),
    ('admin_issues', 'admin manage issues', $expr$private.is_admin()$expr$, true),
    ('app_settings', 'admin manage app settings', $expr$private.is_admin()$expr$, true),
    ('building_assignments', 'admin manage building assignments', $expr$private.is_admin()$expr$, true),
    ('building_assignments', 'users read own building assignments', $expr$(private.is_admin() OR (user_id = (auth.uid())::text))$expr$, false),
    ('building_brochure_data', 'admin manage building brochure data', $expr$private.is_admin()$expr$, true),
    ('building_current_data', 'admin manage building current data', $expr$private.is_admin()$expr$, true),
    ('building_display_overrides', 'admin manage display overrides', $expr$private.is_admin()$expr$, true),
    ('building_field_provenance', 'admin read building field provenance', $expr$private.is_admin()$expr$, false),
    ('changelog', 'admin manage changelog', $expr$private.is_admin()$expr$, true),
    ('future_supplies', 'admin manage future supplies', $expr$private.is_admin()$expr$, true),
    ('future_supply_assignments', 'admin manage future assignments', $expr$private.is_admin()$expr$, true),
    ('future_supply_assignments', 'users read own future assignments', $expr$(private.is_admin() OR (user_id = auth.uid()))$expr$, false),
    ('future_supply_submissions', 'users read own future submissions', $expr$(private.is_admin() OR (user_id = auth.uid()))$expr$, false),
    ('memo_versions', 'admin manage memo versions', $expr$private.is_admin()$expr$, true),
    ('memos', 'admin manage memos', $expr$private.is_admin()$expr$, true),
    ('pitch_asset_categories', 'pitch_asset_categories_read', $expr$private.pitch_access(auth.uid(), private.pitch_session())$expr$, false),
    ('pitch_asset_links', 'pitch_asset_links_read', $expr$(private.pitch_version_visible(auth.uid(), private.pitch_session(), target_id, ( SELECT pitch_content_assets.current_version
   FROM pitch_content_assets
  WHERE (pitch_content_assets.id = pitch_asset_links.target_id))) AND private.pitch_version_visible(auth.uid(), private.pitch_session(), source_id, source_version))$expr$, false),
    ('pitch_asset_media', 'pitch_asset_media_read', $expr$private.pitch_version_visible(auth.uid(), private.pitch_session(), asset_id, asset_version)$expr$, false),
    ('pitch_asset_versions', 'pitch_asset_versions_read', $expr$private.pitch_version_visible(auth.uid(), private.pitch_session(), asset_id, version)$expr$, false),
    ('pitch_business_generations', 'pitch_business_generation_read', $expr$private.pitch_project_visible(auth.uid(), private.pitch_session(), project_id)$expr$, false),
    ('pitch_business_profiles', 'pitch_business_profile_read', $expr$(EXISTS ( SELECT 1
   FROM pitch_content_assets a
  WHERE ((a.id = pitch_business_profiles.asset_id) AND private.pitch_version_visible(auth.uid(), private.pitch_session(), a.id, pitch_business_profiles.asset_version) AND private.pitch_access(auth.uid(), private.pitch_session(), a.organization_id, a.region, a.city, a.business_line, 'maintain'::text))))$expr$, false),
    ('pitch_business_templates', 'pitch_business_template_read', $expr$private.pitch_access(auth.uid(), private.pitch_session())$expr$, false),
    ('pitch_content_assets', 'pitch_content_assets_read', $expr$private.pitch_asset_visible(auth.uid(), private.pitch_session(), id)$expr$, false),
    ('pitch_design_themes', 'pitch_design_themes_read', $expr$private.pitch_access(auth.uid(), private.pitch_session())$expr$, false),
    ('pitch_exports', 'pitch_exports_read', $expr$private.pitch_project_visible(auth.uid(), private.pitch_session(), project_id)$expr$, false),
    ('pitch_jobs', 'pitch_jobs_read', $expr$private.pitch_project_visible(auth.uid(), private.pitch_session(), project_id)$expr$, false),
    ('pitch_layout_definitions', 'pitch_layout_definitions_read', $expr$private.pitch_access(auth.uid(), private.pitch_session())$expr$, false),
    ('pitch_media_assets', 'pitch_media_assets_read', $expr$private.pitch_media_visible(auth.uid(), private.pitch_session(), id, version)$expr$, false),
    ('pitch_media_occurrences', 'pitch_occurrences_read', $expr$(private.pitch_media_visible(auth.uid(), private.pitch_session(), media_id, media_version) AND (EXISTS ( SELECT 1
   FROM pitch_source_pages sp
  WHERE (sp.id = pitch_media_occurrences.page_id))))$expr$, false),
    ('pitch_parse_jobs', 'pitch_parse_jobs_read', $expr$(EXISTS ( SELECT 1
   FROM pitch_source_documents d
  WHERE ((d.id = pitch_parse_jobs.document_id) AND private.pitch_document_visible(auth.uid(), private.pitch_session(), d.id) AND private.pitch_access(auth.uid(), private.pitch_session(), d.organization_id, d.region, d.city, d.business_line, 'maintain'::text))))$expr$, false),
    ('pitch_projects', 'pitch_projects_read', $expr$private.pitch_project_visible(auth.uid(), private.pitch_session(), id)$expr$, false),
    ('pitch_source_documents', 'pitch_source_documents_read', $expr$private.pitch_document_visible(auth.uid(), private.pitch_session(), id)$expr$, false),
    ('pitch_source_pages', 'pitch_source_pages_read', $expr$(private.pitch_document_visible(auth.uid(), private.pitch_session(), document_id) AND (EXISTS ( SELECT 1
   FROM pitch_source_documents d
  WHERE ((d.id = pitch_source_pages.document_id) AND (private.pitch_access(auth.uid(), private.pitch_session(), d.organization_id, d.region, d.city, d.business_line, 'maintain'::text) OR ((NOT pitch_source_pages.hidden) AND ((NOT d.library_managed) OR (EXISTS ( SELECT 1
           FROM pitch_content_assets a
          WHERE ((a.id = pitch_source_pages.asset_id) AND (a.state = 'published'::text) AND private.pitch_version_visible(auth.uid(), private.pitch_session(), a.id, a.current_version)))))))))))$expr$, false),
    ('pitch_source_references', 'pitch_source_references_read', $expr$private.pitch_version_visible(auth.uid(), private.pitch_session(), asset_id, asset_version)$expr$, false),
    ('pitch_template_versions', 'pitch_template_versions_read', $expr$private.pitch_access(auth.uid(), private.pitch_session())$expr$, false),
    ('pitch_templates', 'pitch_templates_read', $expr$private.pitch_access(auth.uid(), private.pitch_session())$expr$, false),
    ('pitch_theme_versions', 'pitch_theme_versions_read', $expr$private.pitch_access(auth.uid(), private.pitch_session())$expr$, false),
    ('pitch_workspace_states', 'pitch_workspace_owner_read', $expr$private.pitch_project_visible(auth.uid(), private.pitch_session(), project_id)$expr$, false),
    ('quarterly_submissions', 'users read own quarterly submissions', $expr$(private.is_admin() OR (user_id = auth.uid()))$expr$, false),
    ('quarterly_updates', 'admin manage quarterly updates', $expr$private.is_admin()$expr$, true),
    ('site_system_config', 'site_config_read', $expr$(auth.uid() IS NOT NULL)$expr$, false),
    ('site_system_config', 'site_config_write', $expr$private.is_admin()$expr$, true),
    ('update_drafts', 'users read own update drafts', $expr$(private.is_admin() OR (user_id = auth.uid()))$expr$, false),
    -- Clean historical replay still resolves draft ownership by name.
    ('update_drafts', 'users read own update drafts', $expr$(private.is_admin() OR (EXISTS ( SELECT 1
   FROM user_roles r
  WHERE ((r.user_id = auth.uid()) AND (((update_drafts.user_name = r.full_name) OR (update_drafts.user_name = r.chinese_name)) OR (update_drafts.user_name = r.email))))))$expr$, false)
  ) AS policies(tbl, policy_name, predicate, has_check)
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'public' AND tablename = target.tbl
        AND policyname = target.policy_name AND qual = target.predicate
        AND with_check IS NOT DISTINCT FROM
          (CASE WHEN target.has_check THEN target.predicate END)
    ) THEN
      wrapped := replace(replace(target.predicate,
        'private.is_admin()', '(SELECT private.is_admin())'),
        'auth.uid()', '(SELECT auth.uid())');
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)%s',
        target.policy_name, target.tbl, wrapped,
        CASE WHEN target.has_check THEN format(' WITH CHECK (%s)', wrapped) ELSE '' END);
    END IF;
  END LOOP;
END
$migration$;
