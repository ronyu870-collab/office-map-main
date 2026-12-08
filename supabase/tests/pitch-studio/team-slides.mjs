import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ADMIN, OTHER, OWNER, VIEWER, sessionFor } from "./database.mjs";

export async function checkPitchTeamSlides(db) {
  const id = randomUUID();
  const outside = randomUUID();
  const slide = { id: "team-template", kind: "cover", variant: "minimal-center", title: "公开样页", recommendation: "核对候选楼宇",
    image: { src: "/pitch-studio/cover-headquarters-facade.webp", alt: "公开图库" } };
  const select = "select slide from public.pitch_v2_team_slides where id=$1";
  const save = "select public.pitch_v2_team_save($1,$2,$3,$4) result";
  const remove = "select public.pitch_v2_team_remove($1,$2,$3) result";
  const denied = error => error.code === "42501";
  const teamIds = [id, outside];
  async function asService(sql, params) {
    await db.setup.query("begin");
    try {
      await db.setup.query("set local role service_role");
      const result = await db.setup.query(sql, params);
      await db.setup.query("commit");
      return result.rows[0].result;
    } catch (error) {
      await db.setup.query("rollback");
      throw error;
    }
  }
  const create = (actor, key, page = slide, session = sessionFor(actor)) => asService(save, [actor, session, key, page]);
  const drop = (actor, key) => asService(remove, [actor, sessionFor(actor), key]);

  try {
    await assert.rejects(() => db.asUser(OWNER,
      "insert into public.pitch_v2_team_slides(id,organization_id,created_by,slide) values($1,'synthetic-org',$2,$3)", [id, OWNER, slide]), denied);
    await assert.rejects(() => db.asUser(OWNER, save, [OWNER, sessionFor(OWNER), id, slide]), denied);
    await assert.rejects(() => create(OWNER, id, slide, sessionFor(OTHER)), denied);
    await assert.rejects(() => create(VIEWER, id), denied);
    assert.deepEqual(await create(OWNER, id), { id, created: true });
    assert.deepEqual(await create(OWNER, id), { id, created: false });
    assert.deepEqual((await db.asUser(OTHER, select, [id])).rows[0].slide, slide);
    await db.setup.query("insert into public.pitch_v2_team_slides(id,organization_id,created_by,slide) values($1,'another-test-org',$2,$3)", [outside, OWNER, slide]);
    assert.equal((await db.asUser(OWNER, select, [outside])).rowCount, 0);
    await assert.rejects(() => drop(ADMIN, outside), denied);
    await assert.rejects(() => db.asUser(OWNER, "delete from public.pitch_v2_team_slides where id=$1", [id]), denied);
    await assert.rejects(() => db.asUser(OTHER, "update public.pitch_v2_team_slides set slide=$2 where id=$1", [id, slide]), denied);
    await assert.rejects(() => drop(OTHER, id), denied);
    for (const unsafe of [
      { ...slide, speakerNotes: "internal marker" },
      { ...slide, image: { src: "https://example.invalid/private.webp", alt: "Private" } },
      { ...slide, recommendation: "客户底线 100" },
      { ...slide, details: { clientLogo: { src: "/pitch-studio/cover-headquarters-facade.webp" } } },
      { ...slide, details: { budget: 100 } },
      { ...slide, kind: "stacking-plan" },
    ]) await assert.rejects(() => create(OWNER, randomUUID(), unsafe), error => error.code === "23514");

    for (let i = 1; i < 60; i++) {
      const key = randomUUID();
      teamIds.push(key);
      await create(i % 2 ? OWNER : OTHER, key);
    }
    await assert.rejects(() => create(OTHER, randomUUID()), /PITCH_TEAM_SLIDES_LIMIT/);
    assert.deepEqual(await create(OWNER, id), { id, created: false });
    assert.deepEqual(await drop(ADMIN, id), { id });
    assert.equal((await db.asUser(OWNER, select, [id])).rowCount, 0);
    const events = await db.setup.query("select action,actor_id,session_id,after_value,before_value from private.pitch_events where target_id=$1 order by id", [id]);
    assert.deepEqual(events.rows.map(row => [row.action, row.actor_id, row.session_id]), [
      ["v2_team_slide_save", OWNER, sessionFor(OWNER)],
      ["v2_team_slide_delete", ADMIN, sessionFor(ADMIN)],
    ]);
    assert.deepEqual(events.rows[0].after_value, { organizationId: "synthetic-org", kind: "cover" });
  } finally {
    await db.setup.query("delete from public.pitch_v2_team_slides where id=any($1::uuid[])", [teamIds]);
    await db.setup.query("delete from private.pitch_events where action in ('v2_team_slide_save','v2_team_slide_delete') and target_id=any($1::text[])", [teamIds]);
  }
}
