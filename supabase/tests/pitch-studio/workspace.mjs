import "./load-app.cjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { createPitchDatabase, OWNER, OTHER, ADMIN, VIEWER, sessionFor } from "./database.mjs";
import { checkPitchTeamSlides } from "./team-slides.mjs";
import { TEST_SCOPE as scope } from "./business-fixtures.mjs";
import { installPitchDataFixture } from "./business-data-fixture.mjs";
import { installPitchInventoryFixture, grantPitchInventory, insertPitchInventoryBuilding, insertPitchInventoryMaterial,
  pitchInventoryPin, pitchInventorySource } from "./inventory-fixture.mjs";
import { grantQuery } from "../ai-query-authority/database.mjs";

const require = createRequire(import.meta.url);
const render = require("../../../src/lib/pitch/data/renderWorkflow.ts");
const { layoutSlides } = require("../../../src/lib/pitch/layout/engine.ts");
const { STUDIO_THEME } = require("../../../src/lib/pitch/design/theme.ts");
const { digest } = require("../../../src/lib/pitch-shared/data/store.ts");
const db = await createPitchDatabase();
const files = new Map();
const denied = error => error.code === "42501";
const conflict = error => error.code === "23505";
const project = (actor, projectId) => db.rpc(actor, { action:"workspace_get", projectId });
const context = { language:"zh", buildingIds:[], client:"", business:"", period:"2026-Q3", notes:"" };
const themeId = "colliers-default-v1", themeVersion = 2;
const create = async (actor, title, workspaceScope = scope) => {
  const projectId = randomUUID();
  await db.rpc(actor, { action:"workspace_create", projectId, title, scope:workspaceScope, themeId, themeVersion, context });
  return project(actor, projectId);
};
const save = (detail, changes = {}) => ({
  action:"workspace_save", projectId:detail.project.id, expectedVersion:detail.project.version,
  title:detail.project.title, themeId:detail.project.theme_id, themeVersion:detail.project.theme_version,
  context:detail.workspace.context, activeSlide:detail.workspace.active_slide, settings:detail.workspace.page_settings,
  slides:detail.slides.map(slide => ({ id:slide.id, assetId:slide.asset_id, assetVersion:slide.asset_version,
    templateId:slide.template_id, templateVersion:slide.template_version, content:slide.content, scene:slide.scene })),
  ...changes,
});
const ctx = actor => ({
  identity: { actorId:actor, effectiveUserId:actor, sessionId:sessionFor(actor), expiresAt:Date.now()+600_000 },
  signal: new AbortController().signal,
  client: {
    rpc(name, args) {
      return { async abortSignal() {
        assert.equal(name, "pitch_studio_access");
        try { return { data:await db.rpc(actor, args.p_input), error:null }; }
        catch (error) { return { data:null, error:{ code:error.code, message:error.message } }; }
      } };
    },
    storage: { from: () => ({
      async upload(path, bytes) {
        if (files.has(path)) return { error:{ message:"exists" } };
        files.set(path, new Uint8Array(bytes));
        return { error:null };
      },
      async download(path) {
        return files.has(path) ? { data:new Blob([files.get(path)]), error:null } : { data:null, error:{ message:"missing" } };
      },
    }) },
  },
});
let count = 0;
const check = async (name, test) => { await test(); count++; console.log("PASS " + name); };

try {
  await db.setup.query("update private.pitch_control set enabled=true");
  for (const actor of [OWNER, OTHER, ADMIN, VIEWER]) {
    await db.grant(actor, "test-region", { maintainer:actor === OWNER || actor === ADMIN, client:true });
  }
  await check("team slides enforce scope, ownership, admin deletion and privacy", () => checkPitchTeamSlides(db));

  await check("owned workspaces enforce RLS, optimistic revision checks and isolation", async () => {
    const initial = await create(OTHER, "隔离工作台提案");
    const projectId = initial.project.id;
    assert.deepEqual(initial.slides, []);
    await assert.rejects(project(OWNER, projectId), denied);
    assert.equal((await db.asUser(OWNER, "select * from pitch_workspace_states")).rowCount, 0);
    await assert.rejects(db.asUser(OTHER, "update pitch_workspace_states set context='{}'"), denied);
    await assert.rejects(create(VIEWER, "禁止访问"), denied);
    await assert.rejects(db.rpc(OTHER, { action:"workspace_admin" }), denied);
    assert.equal((await db.rpc(ADMIN, { action:"workspace_admin" })).projects, 1);
    await db.rpc(OTHER, save(initial, { title:"修订后的隔离提案" }));
    await assert.rejects(db.rpc(OTHER, save(initial, { title:"过期写入" })), conflict);
    const current = await project(OTHER, projectId);
    assert.equal(current.project.version, initial.project.version + 1);
    const revision = await db.rpc(OTHER, { action:"workspace_revision", projectId, revision:initial.project.version });
    assert.equal(revision.project.title, initial.project.title);
    assert.deepEqual(revision.workspace.context, initial.workspace.context);

    await db.rpc(OTHER, { action:"workspace_preferences", value:{ favorites:["team-multiple"], recent:[] } });
    assert.deepEqual(await db.rpc(OWNER, { action:"workspace_preferences" }), {});
    assert.equal((await db.rpc(OTHER, { action:"workspace_list", q:"修订后的隔离提案" })).length, 1);
    const transition = (version, state) => db.rpc(OTHER, { action:"workspace_lifecycle", projectId, expectedVersion:version, state });
    await transition(current.project.version, "archived");
    assert.ok((await db.rpc(OTHER, { action:"workspace_list", filter:"archived" })).some(row => row.id === projectId));
    await transition((await project(OTHER, projectId)).project.version, "deleted");
    await assert.rejects(project(OTHER, projectId), denied);
    const deleted = (await db.rpc(OTHER, { action:"workspace_list", filter:"deleted" })).find(row => row.id === projectId);
    await transition(deleted.version, "draft");
    assert.equal((await project(OTHER, projectId)).project.title, "修订后的隔离提案");
  });

  await check("workspace task claim, cancellation and retries remain atomic and owner scoped", async () => {
    const workspace = await create(OTHER, "隔离任务");
    const projectId = workspace.project.id;
    const taskInput = { projectId, taskId:randomUUID(), expectedVersion:workspace.project.version, sourceProjectId:randomUUID(),
      command:{ part:{ mode:"static", templateId:"corporate-overview", assetIds:[randomUUID()], length:"brief",
        allowFallback:false, variant:"standard" }, replaceIds:[] } };
    const action = (name, args = {}, actor = OTHER) => db.rpc(actor, {
      projectId, taskId:taskInput.taskId, ...args, action:"workspace_task_" + name,
    });
    const queued = await action("start", taskInput);
    assert.equal(queued.state, "queued");
    assert.equal((await action("start", { ...taskInput, sourceProjectId:randomUUID() })).source_project_id, queued.source_project_id);
    await assert.rejects(action("status", {}, OWNER), denied);
    const token = randomUUID();
    assert.equal((await action("claim", { token })).claimed, true);
    assert.equal((await action("claim", { token:randomUUID() })).claimed, false);
    await action("cancel");
    await assert.rejects(action("complete", { token, save:save(workspace) }), conflict);
    assert.equal((await action("status")).state, "cancelled");
    assert.equal((await project(OTHER, projectId)).project.version, workspace.project.version);

    taskInput.taskId = randomUUID();
    taskInput.sourceProjectId = randomUUID();
    await action("start", taskInput);
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal((await action("claim", { token })).claimed, true);
      await db.setup.query("update private.pitch_workspace_tasks set lease_until=now()-interval '1 minute' where id=$1", [taskInput.taskId]);
      const status = await action("status");
      assert.equal(status.state, "failed");
      assert.equal(status.attempts, attempt);
      if (attempt < 3) await action("retry");
    }
    await assert.rejects(action("retry"), conflict);
  });

  await check(
    "named recipients can present only the pinned pages through revision pruning, expiry, and revocation",
    async () => {
      let shared = await create(OTHER, "原共享提案");
      const projectId = shared.project.id;
      const slides = [];
      for (const title of ["获准页", "个人草稿"]) {
        const id = randomUUID(), assetId = randomUUID(), sourceId = randomUUID(), dataAsOf = "2026-09-30";
        const content = {
          protocol:"colliers-pitch/1", locale:"zh", title, dataAsOf, disclosure:"internal", isTestData:false,
          sources:[{ id:sourceId, kind:"record", label:"隔离测试记录", recordId:"workspace:" + projectId,
            locator:"测试记录", version:"1", dataAsOf }],
          blocks:[{ kind:"paragraph", text:"仅用于隔离环境的页面说明。", sourceIds:[sourceId] }],
        };
        await db.rpc(OTHER, { action:"workspace_custom", projectId, assetId, content, sha256:digest(Buffer.from(JSON.stringify(content))) });
        const [scene] = await layoutSlides(content, STUDIO_THEME, "two-columns");
        slides.push({ id, assetId, assetVersion:1, templateId:"studio-content", templateVersion:1, content, scene });
      }
      const [allowed, privatePage] = slides;
      const settings = Object.fromEntries(slides.map(page => [page.id, { manual:true, origin:"user" }]));
      await db.rpc(OTHER, save(shared, { slides, settings, activeSlide:allowed.id }));
      shared = await project(OTHER, projectId);
      const request = { action: "workspace_share_create", projectId: shared.project.id,
        shareId: randomUUID(), expectedVersion: shared.project.version, recipientId: VIEWER, slideIds: [allowed.id] };
      await assert.rejects(db.rpc(OWNER, request), error => error.code === "42501");
      const { recipientId, ...base } = request;
      const recipientEmail = "pitch-reader@example.test";
      const byEmail = { ...base, recipientEmail: "  PITCH-READER@example.test  " };
      await db.setup.query("update auth.users set email=$1 where id=$2", [recipientEmail, recipientId]);
      await assert.rejects(db.rpc(OTHER, byEmail), error => error.code === "42501");
      await db.setup.query("update auth.users set email_confirmed_at=now() where id=$1", [recipientId]);
      await assert.rejects(db.rpc(OWNER, byEmail), error => error.code === "42501");
      await assert.rejects(db.rpc(OTHER, { ...byEmail, recipientId }), error => error.code === "42501");
      await assert.rejects(db.rpc(OTHER, { ...byEmail, recipientEmail: "unknown@example.test" }), error => error.code === "42501");
      await db.setup.query("update auth.users set email=$1,email_confirmed_at=now() where id=$2", [recipientEmail, OTHER]);
      await assert.rejects(db.rpc(OTHER, byEmail), error => error.code === "42501");
      await db.setup.query("update auth.users set email=null,email_confirmed_at=null where id=$1", [OTHER]);
      const receipt = await db.rpc(OTHER, byEmail);
      assert.equal(receipt.recipientId, VIEWER);
      assert.equal(receipt.version, shared.project.version);
      assert.deepEqual(receipt.pageIds, [allowed.id]);
      assert.deepEqual(await db.rpc(OTHER, byEmail), receipt);
      assert.deepEqual(await db.rpc(OTHER, request), receipt);
      assert.deepEqual(await db.rpc(OTHER, { action: "workspace_shares", projectId: shared.project.id }), [receipt]);
      await assert.rejects(db.rpc(OTHER, { ...request, recipientId: ADMIN }), error => error.code === "23505");
      const lookup = { action: "workspace_shared_presentation", shareId: receipt.id };
      await assert.rejects(db.rpc(ADMIN, lookup), error => error.code === "42501");
      const opened = await db.rpc(VIEWER, lookup);
      assert.deepEqual(opened.pages, [{ id: allowed.id, title: "获准页" }]);
      const readSlide = slideId => db.rpc(VIEWER, { action:"workspace_shared_slide", shareId:receipt.id, slideId });
      const openedSlide = await readSlide(allowed.id);
      assert.equal(openedSlide.id, allowed.id);
      await assert.rejects(readSlide(privatePage.id), denied);
      await assert.rejects(project(VIEWER, projectId), denied);
      assert.equal((await db.asUser(VIEWER, "select id from public.pitch_project_slides where project_id=$1", [shared.project.id])).rowCount, 0);
      await assert.rejects(db.asUser(VIEWER, "select id from private.pitch_workspace_shares"), error => error.code === "42501");

      const expired = await db.rpc(OTHER, { ...request, shareId: randomUUID(), expiresAt: "2099-01-01T00:00:00Z" });
      await db.setup.query("update private.pitch_workspace_shares set expires_at=now()-interval '1 second' where id=$1", [expired.id]);
      await assert.rejects(db.rpc(VIEWER, { ...lookup, shareId: expired.id }), error => error.code === "42501");
      // Run enough actual saves to cross the ordinary history retention limit.
      for (let i = 0; i < 31; i++) {
        await db.rpc(OTHER, save(shared, { title:"新编辑版" }));
        shared = await project(OTHER, projectId);
      }
      assert.deepEqual(await db.rpc(VIEWER, lookup), opened);
      assert.deepEqual(await readSlide(allowed.id), openedSlide);
      assert.deepEqual(await db.rpc(OTHER, request), receipt);

      await db.setup.query("update private.pitch_grants set enabled=false where user_id=$1", [VIEWER]);
      await assert.rejects(db.rpc(VIEWER, lookup), error => error.code === "42501");
      await db.setup.query("update private.pitch_grants set enabled=true where user_id=$1", [VIEWER]);
      const revoke = { action: "workspace_share_revoke", projectId: shared.project.id, shareId: receipt.id };
      await assert.rejects(db.rpc(VIEWER, revoke), error => error.code === "42501");
      assert.ok((await db.rpc(OTHER, revoke)).revokedAt);
      await assert.rejects(db.rpc(VIEWER, lookup), error => error.code === "42501");
      await db.rpc(OTHER, save(shared));
      assert.equal((await db.setup.query("select 1 from private.pitch_workspace_revisions where project_id=$1 and version=$2",
        [shared.project.id, receipt.version])).rowCount, 0);
    },
  );
  await check("inventory pins protect proposal save, reopen and ready internal delivery", async () => {
    await installPitchDataFixture(db);
    await db.setup.query("update private.ai_query_control set enabled=true");
    await installPitchInventoryFixture(db);
    await grantQuery(db, ADMIN, { capabilities: ["query:catalog", "export:internal"] });
    await grantPitchInventory(db);
    const admin = ctx(ADMIN);
    const buildingId = await insertPitchInventoryBuilding(db, scope.city);
    const materialId = await insertPitchInventoryMaterial(db, buildingId);
    const deselectedBuildingId = await insertPitchInventoryBuilding(db, scope.city);
    const deselectedMaterialId = await insertPitchInventoryMaterial(db, deselectedBuildingId);
    const parent = await create(ADMIN, "隔离销控核对", scope);
    const input = { action: "proposal_inventory_read", scope, projectId: parent.project.id,
      buildingIds: [buildingId, deselectedBuildingId] };
    const coverage = await db.rpc(ADMIN, input);
    const row = coverage.rows.find(row => row.buildingId === buildingId);
    const omitted = coverage.rows.find(row => row.buildingId === deselectedBuildingId);
    assert.equal(row.materialId, materialId);
    assert.equal(omitted.materialId, deselectedMaterialId);
    const source = pitchInventorySource(row);
    const content = { protocol: "colliers-pitch/1", locale: "zh", title: "隔离现行销控",
      disclosure: "internal", isTestData: true, dataAsOf: row.dataAsOf, sources: [source],
      blocks: [{ kind: "paragraph", text: "隔离单元核对：650 平方米", sourceIds: [source.id] }] };
    const [scene] = await layoutSlides(content, STUDIO_THEME, "two-columns");
    const projectId = randomUUID(), assetId = randomUUID(), slideId = randomUUID();
    const snapshots = [pitchInventoryPin(coverage, row, scope)];
    const commit = { action: "business_generate_commit", projectId, parentProjectId: parent.project.id,
      expectedParentVersion: parent.project.version, title: "隔离销控证据", scope, themeId: STUDIO_THEME.id,
      themeVersion: STUDIO_THEME.version, requestKey: "a".repeat(64), reviewedPlanId: randomUUID(),
      proposalContext: parent.workspace.context, generated: [{ id: assetId, content, sha256: digest(Buffer.from(JSON.stringify(content))) }],
      slides: [{ slideId, assetId, assetVersion: 1, content, scene }],
      snapshots, bindings: [], recipes: [], changes: [] };
    await assert.rejects(db.rpc(ADMIN, { ...commit, snapshots: [] }), error => error.code === "42501");
    const forged = structuredClone(commit);
    forged.snapshots[0].binding.dataVersion = forged.snapshots[0].inventory.version = "f".repeat(64);
    for (const page of [...forged.generated, ...forged.slides]) {
      page.content.sources[0].version = page.content.sources[0].sha256 = "f".repeat(64);
    }
    await assert.rejects(db.rpc(ADMIN, forged), error => error.code === "42501");
    assert.equal((await db.rpc(ADMIN, commit)).projectId, projectId);
    let reopened = await project(ADMIN, projectId);
    assert.deepEqual(reopened.slides[0].content.sources, [source]);
    await db.rpc(ADMIN, save(reopened, { title: "已核对销控证据" }));
    reopened = await project(ADMIN, projectId);
    assert.deepEqual(reopened.slides[0].content.sources, [source]);

    const request = { projectId, exportId: randomUUID(), audience: "internal", format: "pdf" };
    await render.prepareRenderExport(admin, request);
    await render.runRenderExport(admin, request);
    assert.ok((await render.downloadArtifact(admin, request)).bytes.byteLength > 0);
    await db.setup.query("update public.building_sales_materials set status='archived',archived_at=now() where id=$1", [deselectedMaterialId]);
    const persisted = await db.rpc(ADMIN, { action: "business_generation", projectId });
    assert.deepEqual(persisted.snapshots.map(snapshot => snapshot.inventory.materialId), [materialId]);
    assert.ok((await render.downloadArtifact(admin, request)).bytes.byteLength > 0);
    const client = await db.rpc(ADMIN, { action: "export_eligibility", projectId, audience: "client" });
    assert.ok(client.pages[0].reasons.includes("source_permission"));

    await db.setup.query("update private.pitch_proposal_inventory_grants set enabled=false where user_id=$1", [ADMIN]);
    await assert.rejects(project(ADMIN, projectId), denied);
    await assert.rejects(db.rpc(ADMIN, save(reopened)), denied);
    await assert.rejects(render.downloadArtifact(admin, request), /PITCH_DENIED/);
    assert.equal((await db.asUser(ADMIN, "select id from pitch_project_slides where project_id=$1", [projectId])).rowCount, 0);
    await db.setup.query("update private.pitch_proposal_inventory_grants set enabled=true where user_id=$1", [ADMIN]);
    assert.ok((await render.downloadArtifact(admin, request)).bytes.byteLength > 0);
    await db.setup.query("update public.building_sales_materials set details=jsonb_set(details,'{0,area_sqm}','651') where id=$1", [materialId]);
    await assert.rejects(render.downloadArtifact(admin, request), /PITCH_DENIED/);
    await db.setup.query("update public.building_sales_materials set details=jsonb_set(details,'{0,area_sqm}','650') where id=$1", [materialId]);
    assert.ok((await render.downloadArtifact(admin, request)).bytes.byteLength > 0);
    await db.setup.query("update public.building_sales_materials set status='archived',archived_at=now() where id=$1", [materialId]);
    assert.deepEqual((await db.rpc(ADMIN, input)).rows, []);
    await assert.rejects(project(ADMIN, projectId), denied);
    await assert.rejects(render.downloadArtifact(admin, request), /PITCH_DENIED/);
  });
  console.log(`Pitch workspace database checks: ${count} groups passed`);
} finally {
  await db.close();
}
