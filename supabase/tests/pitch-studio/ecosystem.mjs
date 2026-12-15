import './load-app.cjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { createPitchDatabase, OWNER, OTHER } from './database.mjs';
const require = createRequire(import.meta.url);
const library = require('../../../src/lib/pitch/library/workflow.ts');
const business = require('../../../src/lib/pitch/business/workflow.ts');
const foundation = require('../../../src/lib/pitch/data/workflow.ts');
const { ECOSYSTEM_TEMPLATES } = require('../../../src/lib/pitch/templates/ecosystem.ts');
const db = await createPitchDatabase(), files = new Map();
let count = 0;
const check = async (name, run) => { await run(); console.log('PASS ' + name); count++; };
const context = uid => ({ identity: { actorId: uid, effectiveUserId: uid, sessionId: uid.replace(/^[1-4]/, 'a'), expiresAt: Date.now() + 600000 }, signal: AbortSignal.timeout(120000), client: { rpc(name, args) { return { async abortSignal() { assert.equal(name, 'pitch_studio_access'); try {
                return { data: await db.rpc(uid, args.p_input), error: null };
            }
            catch (e) {
                return { data: null, error: { code: e.code, message: e.message } };
            } } }; }, storage: { from() { return { async upload(path, bytes) { if (files.has(path))
                    return { error: { message: 'exists' } }; files.set(path, new Uint8Array(bytes)); return { error: null }; }, async download(path) { return files.has(path) ? { data: new Blob([files.get(path)]), error: null } : { data: null, error: { message: 'missing' } }; } }; } } } });
const ctx = context(OWNER), scope = { organizationId: 'synthetic-org', region: 'test-region', city: 'test-city', businessLine: 'test-line' };
try {
    await db.setup.query('update private.pitch_control set enabled=true');
    await db.grant(OWNER);
    await db.grant(OTHER);
    await check('all additive layouts and business definitions are actually registered; old template version preserved', async () => { const catalog = await db.rpc(OWNER, { action: 'business_catalog' }); assert.equal(catalog.recipes.length, 95); for (const t of ECOSYSTEM_TEMPLATES)
        assert.ok(catalog.recipes.some(r => r.id === t.id && r.layoutId === t.patternId)); assert.equal((await db.setup.query("select count(*)::int n from public.pitch_layout_definitions where version=2")).rows[0].n, 60); const config = (await db.setup.query("select config from public.pitch_template_versions where template_id='studio-content' and version=1")).rows[0].config; assert.equal(config.layouts.length, 12); });
    await check('all eighty registered business templates consume published, permission-checked custom assets', async () => {
        await db.setup.query('update private.pitch_grants set maintainer=true where user_id=$1', [OWNER]);
        const assetIds = new Map();
        for (const template of ECOSYSTEM_TEMPLATES) {
            const sample = await foundation.createSample(ctx, randomUUID(), scope, undefined, 'zh', { templateId: template.id, page: 0 });
            // Link the synthetic original/page as an imported fixture. Actual parser
            // ingestion is exercised separately by library.mjs and HTTP regressions.
            await db.setup.query('update public.pitch_content_assets a set imported_from_page=(select r.page_id from public.pitch_source_references r where r.asset_id=a.id and r.asset_version=1 limit 1) where a.id=$1', [sample.assetId]);
            await db.setup.query("update public.pitch_source_pages set asset_id=$1,parse_state='completed' where id=(select imported_from_page from public.pitch_content_assets where id=$1)", [sample.assetId]);
            const original = await library.assetContext(ctx, sample.assetId);
            await business.saveBusinessProfile(ctx, { assetId: sample.assetId, expectedVersion: 1, profile: { kind: 'custom', typeCode: template.id, content: original.version.content } });
            const current = await library.assetContext(ctx, sample.assetId), asset = library.assetInput(current.asset, current.version.content);
            asset.state = 'published';
            await library.saveLibraryAsset(ctx, { action: 'save_asset', assetId: sample.assetId, expectedVersion: 2, asset, acknowledgePartial: true });
            const command = { action: 'generate', projectId: randomUUID(), title: template.names.zh, scope, language: 'zh', themeId: 'colliers-default-v1', themeVersion: 2, parts: [{ mode: 'static', templateId: template.id, assetIds: [sample.assetId], length: 'brief', allowFallback: false, variant: 'standard' }] };
            const result = await business.generateBusinessProject(ctx, command);
            assert.ok(result.pages > 0);
            assetIds.set(template.id, sample.assetId);
        }
        const sample = assetIds.get('mandate-summary');
        assert.ok(sample);
        assert.equal((await db.rpc(OWNER, { action:'get_asset', assetId:sample })).asset.id, sample);
        await db.setup.query("update private.pitch_grants set enabled=false where user_id=$1", [OWNER]);
        await assert.rejects(db.rpc(OWNER, { action:'get_asset', assetId:sample }), e => e.code === '42501');
    });
    console.log(`Pitch ecosystem: ${count} execution groups passed`);
}
finally {
    await db.close();
}
