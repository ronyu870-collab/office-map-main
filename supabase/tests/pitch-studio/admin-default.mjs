import './load-app.cjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { ADMIN, OTHER, OWNER, VIEWER, createPitchDatabase, sessionFor } from './database.mjs';
import { ensurePitchExecutionMigrations, installPitchDataFixture } from './business-data-fixture.mjs';
import { BUILDINGS } from '../ai-query-authority/snapshot-fixture.mjs';
import { grantQuery } from '../ai-query-authority/database.mjs';

const db = await createPitchDatabase();
const require = createRequire(import.meta.url);
const { composeProject } = require('../../../src/lib/pitch/data/renderWorkflow.ts');
const { digest } = require('../../../src/lib/pitch-shared/data/store.ts');
const { getWorkspace } = require('../../../src/lib/pitch/workspace/workflow.ts');
const load = name => readFile(new URL('../../migrations/' + name, import.meta.url), 'utf8');
const session = sessionFor(ADMIN);
const scope = { organizationId: 'colliers-china', region: '华北', city: '北京', businessLine: '研究' };
const denied = error => error.code === '42501';

async function service(name, args) {
  const placeholders = args.map((_, index) => '$' + (index + 1));
  await db.setup.query('begin');
  try {
    await db.setup.query('set local role service_role');
    const result = await db.setup.query(`select public.${name}(${placeholders.join(',')}) result`, args);
    await db.setup.query('commit');
    return result.rows[0].result;
  } catch (error) {
    await db.setup.query('rollback');
    throw error;
  }
}
const authority = (actor = ADMIN, effective = actor, sessionId = sessionFor(actor)) =>
  service('pitch_query_authority', [actor, effective, sessionId]);
const context = {
  identity: { actorId: ADMIN, effectiveUserId: ADMIN, sessionId: session, expiresAt: Date.now() + 600_000 },
  signal: new AbortController().signal,
  client: { rpc: (_name, args) => ({ abortSignal: async () => ({ data: await db.rpc(ADMIN, args.p_input), error: null }) }) },
};

try {
  await installPitchDataFixture(db);
  await db.setup.query(await load('20261125152942_ai_control_center.sql'));
  await ensurePitchExecutionMigrations(db.setup);
  await ensurePitchExecutionMigrations(db.setup);
  await db.setup.query(await load('20261214073000_studio_admin_internal_export.sql'));
  await db.setup.query("update public.buildings set city='北京' where id=any($1)", [BUILDINGS.slice(0, 3)]);
  await db.setup.query("update public.buildings set city='上海' where id=$1", [BUILDINGS[3]]);
  await db.setup.query(`insert into public.building_metrics(building_id,record_year,record_quarter,total_area,vacant_area,net_effective_rent,is_locked,is_draft)
    values($1,2026,4,10000,5000,999,false,false)`, [BUILDINGS[0]]);
  assert.equal((await authority()).allowed, false);
  await assert.rejects(db.rpc(ADMIN, { action: 'catalog' }), denied);

  await db.setup.query('update private.ai_query_control set enabled=true');
  assert.equal((await authority()).allowed, false);
  await db.setup.query('update private.pitch_control set enabled=true');
  const priorPitchRevision = (await authority()).permission_revision;
  await db.setup.query('update private.pitch_control set enabled=false');
  assert.equal((await authority()).allowed, false);
  await db.setup.query('update private.pitch_control set enabled=true');
  const access = await authority();
  assert.equal(access.allowed, true);
  assert.notEqual(access.permission_revision, priorPitchRevision);
  assert.deepEqual(access.capabilities, ['query:catalog', 'query:quarter', 'export:internal']);
  assert.equal((await service('ai_query_authority', [ADMIN, ADMIN, session])).allowed, false);
  assert.equal((await authority(OWNER)).allowed, false);
  assert.equal((await authority(ADMIN, VIEWER)).allowed, false);
  assert.deepEqual(await authority(ADMIN, ADMIN, sessionFor(OWNER)), { allowed: false, reason: 'session' });
  for (const field of ['banned_until', 'deleted_at']) {
    await db.setup.query(`update auth.users set ${field}=now()+interval '1 day' where id=$1`, [ADMIN]);
    assert.equal((await authority()).allowed, false);
    await assert.rejects(db.rpc(ADMIN, { action: 'catalog' }), denied);
    await db.setup.query(`update auth.users set ${field}=null where id=$1`, [ADMIN]);
  }

  const fields = ['netEffectiveRent', 'totalArea', 'vacantArea'];
  const revision = access.permission_revision;
  const metaArgs = [ADMIN, ADMIN, session, revision, fields, 'tracked', null, BUILDINGS];
  const quarters = [{ year: 2026, quarter: 3 }, { year: 2026, quarter: 4 }];
  const snapshotArgs = [...metaArgs.slice(0, 5), JSON.stringify(quarters), ...metaArgs.slice(5)];
  assert.deepEqual((await service('pitch_query_available_periods', metaArgs)).periods,
    [{ year: 2026, quarter: 2 }, { year: 2026, quarter: 3 }]);
  const snapshot = await service('pitch_query_snapshot_read', snapshotArgs);
  assert.deepEqual(snapshot.rows.map(row => row.id), BUILDINGS.slice(0, 3));
  assert.deepEqual(snapshot.rows[0].metrics.map(metric => metric.values), [
    { netEffectiveRent: '100', totalArea: '10000', vacantArea: '1000' },
  ]);
  await assert.rejects(service('ai_query_snapshot_read', snapshotArgs), denied);
  await assert.rejects(service('pitch_query_snapshot_read', snapshotArgs.with(4, ['height'])), denied);

  const requestId = randomUUID();
  await db.setup.query(`insert into private.ai_query_audit_streams(request_id,actor_id,effective_user_id,identity_valid,policy_version,payload_digest,state)
    values($1,$2,$2,true,'pitch-admin-default/1',repeat('a',64),'running')`, [requestId, ADMIN]);
  const reservation = [ADMIN, session, requestId, 'reserve', {
    attempt: 1, provider: 'deepseek', modelId: 'fixture', reserveUsd: 0.01, permissionRevision: revision,
  }];
  await assert.rejects(db.asUser(ADMIN, 'select public.pitch_model_budget($1,$2,$3,$4,$5)', reservation), denied);
  assert.equal((await service('ai_model_budget', reservation)).allowed, false);
  assert.equal((await service('pitch_model_budget', reservation)).allowed, true);
  assert.equal((await service('pitch_model_budget', reservation)).allowed, false);
  assert.equal((await service('pitch_model_budget', [ADMIN, session, requestId, 'settle',
    { attempt: 1, usageStatus: 'provider_reported', estimateUsd: 0.005 }])).allowed, true);

  await db.grant(ADMIN);
  await db.setup.query("update private.pitch_grants set city='上海' where user_id=$1", [ADMIN]);
  assert.equal((await authority()).allowed, false);
  await assert.rejects(service('pitch_query_snapshot_read', snapshotArgs), denied);
  await db.setup.query("update private.pitch_grants set city='北京' where user_id=$1", [ADMIN]);
  const explicitPitch = await authority();
  assert.equal(explicitPitch.allowed, true);
  assert.notEqual(explicitPitch.permission_revision, revision);
  const draftOrg = await service('pitch_v2_draft_scope', [ADMIN, session]);
  assert.ok(draftOrg);
  for (const [stamp, expected] of [[explicitPitch.permission_revision, 1], [revision, 0]]) {
    const id = randomUUID();
    const owner = [ADMIN, session, draftOrg, id];
    await service('pitch_v2_draft_save', [...owner, randomUUID(), 0,
      { id, title: '来源权限核验', draftAccessRevision: stamp, projectId: randomUUID() }]);
    const query = 'select draft_id from public.pitch_v2_visible_drafts() where draft_id=$1';
    assert.equal((await db.asUser(ADMIN, query, [id])).rowCount, expected);
    assert.equal((await db.asUser(OTHER, query, [id])).rowCount, 0);
    await service('pitch_v2_draft_remove', [...owner, randomUUID(), 1]);
  }
  // Use the current authority and a new attempt to isolate the AI disclosure check.
  assert.equal((await service('pitch_model_budget', reservation.with(4, {
    ...reservation[4], attempt: 2, permissionRevision: explicitPitch.permission_revision,
  }))).allowed, false);
  for (const changes of ['enabled=false', 'can_generate=false', "valid_until=now()-interval '1 hour'"]) {
    await db.setup.query(`update private.pitch_grants set enabled=true,can_generate=true,valid_until=now()+interval '1 day' where user_id=$1`, [ADMIN]);
    await db.setup.query(`update private.pitch_grants set ${changes} where user_id=$1`, [ADMIN]);
    assert.equal((await authority()).allowed, false);
  }
  await db.setup.query('delete from private.pitch_grants where user_id=$1', [ADMIN]);

  const catalog = await db.rpc(ADMIN, { action: 'catalog' });
  assert.deepEqual(catalog.scopes, [{
    organizationId: 'colliers-china', region: null, city: null, businessLine: null,
    canGenerate: true, canMaintain: true, canAdmin: true, canClientExport: true, canExternalAi: true,
  }]);
  assert.equal((await db.rpc(ADMIN, { action: 'workspace_admin' })).grants[0].organization, 'colliers-china');
  const capabilities = await db.rpc(ADMIN, { action: 'workspace_capabilities' });
  assert.equal(capabilities.buildingSearch, true);
  assert.ok(capabilities.allowedDynamic.includes('vacancy-trend'));
  assert.ok(!capabilities.allowedDynamic.includes('stacking-plan'));
  await assert.rejects(db.rpc(VIEWER, { action: 'catalog' }), denied);
  await db.grant(OWNER);
  assert.equal((await db.rpc(OWNER, { action: 'catalog' })).scopes[0].organizationId, 'synthetic-org');

  const teamId = randomUUID();
  const slide = { id: 'team-template', kind: 'cover', variant: 'minimal-center', title: '共享封面' };
  assert.equal(await service('pitch_v2_team_has_access', [ADMIN, session]), true);
  assert.deepEqual(await service('pitch_v2_team_save', [ADMIN, session, teamId, slide]), { id: teamId, created: true });
  assert.equal((await db.asUser(ADMIN, 'select organization_id from public.pitch_v2_team_slides where id=$1', [teamId])).rows[0].organization_id, 'colliers-china');
  assert.equal((await db.asUser(OWNER, 'select id from public.pitch_v2_team_slides where id=$1', [teamId])).rowCount, 0);

  const assetId = randomUUID(), sourceId = randomUUID(), projectId = randomUUID();
  const content = {
    protocol: 'colliers-pitch/1', locale: 'zh', title: '已核准对客页', dataAsOf: '2026-09-30',
    disclosure: 'client_approved', isTestData: false,
    sources: [{ id: sourceId, kind: 'record', label: '审批记录', locator: '测试记录', version: '1', dataAsOf: '2026-09-30' }],
    blocks: [{ kind: 'paragraph', text: '已核准展示的内容', sourceIds: [sourceId] }],
  };
  await db.rpc(ADMIN, { action: 'asset_save', assetId, expectedVersion: 0, sha256: digest(new TextEncoder().encode(JSON.stringify(content))),
    asset: { scope, categoryId: catalog.categories[0].id, tags: [], names: { zh: content.title }, content,
      state: 'published', visibility: 'organization', allowInternalGeneration: true, allowClientExport: true,
      allowExternalAi: false, validFrom: null, validUntil: null } });
  await composeProject(context, { action: 'project_compose', projectId, title: content.title,
    themeId: 'colliers-default-v1', themeVersion: 2, parts: [{ assetId, layoutId: 'two-columns', variant: 'standard' }] });
  const project = await getWorkspace(context, projectId);
  const projectRevision = project.project.version;
  await db.setup.query("update public.user_roles set role='admin' where user_id=$1", [OTHER]);
  const classicShareId = randomUUID();
  const created = await db.rpc(ADMIN, { action: 'workspace_share_create', projectId,
    expectedVersion: projectRevision, shareId: classicShareId, recipientId: OTHER });
  assert.equal(created.id, classicShareId);
  const classic = await db.rpc(OTHER, { action: 'workspace_shared_presentation', shareId: classicShareId });
  assert.equal(classic.title, content.title);
  assert.deepEqual(classic.pages.map(page => page.id), project.slides.map(page => page.id));
  await db.grant(OTHER);
  await assert.rejects(db.rpc(OTHER, { action: 'workspace_shared_presentation', shareId: classicShareId }), denied);
  const frozen = { format: 'pitch-v2-presentation/1', title: content.title,
    slides: project.slides.map(page => ({ id: page.id, marks: [] })) };
  const share = await service('pitch_workspace_v2_share_create', [ADMIN, session, randomUUID(), projectId, projectRevision, 7, frozen, false]);
  assert.equal((await service('pitch_workspace_v2_share_read', [share.id])).status, 'ready');
  const insightArgs = [ADMIN, session, projectId, projectRevision, share.id, 0];
  assert.equal((await service('pitch_v2_share_insights', insightArgs)).activeLink.id, share.id);

  await grantQuery(db, ADMIN, {
    capabilities: ['query:catalog'], fields: [], allBuildings: false, buildingIds: [BUILDINGS[0]],
  });
  const aiWithoutExport = await service('ai_query_authority', [ADMIN, ADMIN, session]);
  assert.equal(aiWithoutExport.allowed, true);
  assert.deepEqual(aiWithoutExport.capabilities, ['query:catalog']);
  const pitchWithExport = await authority();
  assert.deepEqual(pitchWithExport, { ...aiWithoutExport, capabilities: ['query:catalog', 'export:internal'] });
  const scopedRead = [ADMIN, ADMIN, session, pitchWithExport.permission_revision, [], '[]', 'tracked', null];
  assert.equal((await service('pitch_query_snapshot_read', [...scopedRead, [BUILDINGS[0]]])).rows.length, 1);
  await assert.rejects(service('pitch_query_snapshot_read', [...scopedRead, [BUILDINGS[1]]]), denied);
  assert.deepEqual(await service('ai_query_authority', [ADMIN, ADMIN, session]), aiWithoutExport);
  await grantQuery(db, OWNER, { capabilities: ['query:catalog'] });
  assert.equal((await authority(OWNER)).allowed, false);
  await db.setup.query("update private.ai_query_grants set valid_until=now()-interval '1 hour' where user_id=$1", [ADMIN]);
  assert.equal((await authority()).allowed, false);
  await assert.rejects(service('pitch_query_snapshot_read', [...scopedRead, [BUILDINGS[0]]]), denied);

  await grantQuery(db, ADMIN, { capabilities: ['query:catalog', 'export:internal'], fields: [], allBuildings: false, buildingIds: [BUILDINGS[0]] });
  const limited = await authority();
  assert.equal(limited.access_policy, 'admin-only/1');
  assert.deepEqual(limited.building_ids, [BUILDINGS[0]]);
  assert.deepEqual(limited, await service('ai_query_authority', [ADMIN, ADMIN, session]));
  const explicitRead = [ADMIN, ADMIN, session, limited.permission_revision, [], '[]', 'tracked', null, [BUILDINGS[0]]];
  assert.equal((await service('pitch_query_snapshot_read', explicitRead)).rows.length, 1);
  await db.setup.query('update private.pitch_control set enabled=false');
  assert.equal((await authority()).allowed, false);
  await assert.rejects(service('pitch_query_snapshot_read', explicitRead), denied);
  await db.setup.query('update private.pitch_control set enabled=true');
  await db.grant(ADMIN);
  for (const changes of ['enabled=false', 'can_generate=false', "valid_until=now()-interval '1 hour'"]) {
    await db.setup.query('update private.pitch_grants set enabled=true,can_generate=true,valid_until=now()+interval \'1 day\' where user_id=$1', [ADMIN]);
    await db.setup.query(`update private.pitch_grants set ${changes} where user_id=$1`, [ADMIN]);
    assert.equal((await authority()).allowed, false);
    await assert.rejects(service('pitch_query_snapshot_read', explicitRead), denied);
  }
  await db.setup.query('delete from private.pitch_grants where user_id=$1', [ADMIN]);
  await assert.rejects(service('pitch_query_snapshot_read', snapshotArgs), denied);
  await db.setup.query('update private.ai_query_grants set enabled=false where user_id=$1', [ADMIN]);
  assert.equal((await authority()).allowed, false);
  await db.grant(ADMIN);
  assert.equal((await db.rpc(ADMIN, { action: 'catalog' })).scopes[0].organizationId, 'synthetic-org');
  assert.equal((await service('pitch_workspace_v2_share_read', [share.id])).status, 'unavailable');
  await assert.rejects(service('pitch_v2_share_insights', insightArgs), denied);
  await db.setup.query('update private.pitch_grants set enabled=false where user_id=$1', [ADMIN]);
  await assert.rejects(db.rpc(ADMIN, { action: 'catalog' }), denied);
  assert.equal(await service('pitch_v2_team_has_access', [ADMIN, session]), false);
  await assert.rejects(service('pitch_v2_team_save', [ADMIN, session, randomUUID(), slide]), denied);
  await assert.rejects(db.asUser(ADMIN, 'select public.pitch_query_authority($1,$1,$2)', [ADMIN, session]), denied);
  console.log('PASS Pitch defaults, explicit limits, specialist boundaries, formal data, model budgets, team and client sharing');
} finally {
  await db.close();
}
