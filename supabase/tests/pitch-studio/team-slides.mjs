import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ADMIN, OTHER, OWNER, VIEWER, sessionFor } from "./database.mjs";

export async function checkPitchTeamSlides(db) {
  const id = randomUUID();
  const outside = randomUUID();
  const rated = randomUUID();
  const invalid = randomUUID();
  const slide = { id: "team-template", kind: "cover", variant: "minimal-center", title: "公开样页", recommendation: "核对候选楼宇",
    image: { src: "/pitch-studio/cover-headquarters-facade.webp", alt: "公开图库" } };
  const select = "select slide from public.pitch_v2_team_slides where id=$1";
  const save = "select public.pitch_v2_team_save($1,$2,$3,$4) result";
  const saveReference = "select public.pitch_v2_team_save($1,$2,$3,$4,$5) result";
  const profiles = `select scenario,slide_kind,layout_variant,structure_summary,reference_tags,reference_score
    from public.pitch_v2_team_slides where scenario=$1 and reference_score>=85 order by reference_score desc`;
  const remove = "select public.pitch_v2_team_remove($1,$2,$3) result";
  const denied = error => error.code === "42501";
  const teamIds = [id, outside, rated, invalid];
  const reference = { scenario: "site-selection", slide_kind: "cover", layout_variant: "minimal-center",
    structure_summary: "opening", reference_tags: ["decision"], reference_score: 100 };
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
    await assert.rejects(() => db.asUser(OWNER, saveReference, [OWNER, sessionFor(OWNER), rated, slide, reference]), denied);
    await assert.rejects(() => create(OWNER, id, slide, sessionFor(OTHER)), denied);
    await assert.rejects(() => create(VIEWER, id), denied);
    assert.deepEqual(await create(OWNER, id), { id, created: true });
    assert.deepEqual(await create(OWNER, id), { id, created: false });
    assert.deepEqual((await db.asUser(OTHER, select, [id])).rows[0].slide, slide);
    await db.setup.query(`insert into public.pitch_v2_team_slides
      (id,organization_id,created_by,slide,scenario,slide_kind,layout_variant,structure_summary,reference_tags,reference_score)
      values($1,'another-test-org',$2,$3,'site-selection','cover','minimal-center','opening',array['market'],100)`, [outside, OWNER, slide]);
    assert.equal((await db.asUser(OWNER, select, [outside])).rowCount, 0);
    assert.equal((await db.asUser(OWNER, profiles, ["site-selection"])).rowCount, 0);
    const createReference = (profile, id = rated, actor = OWNER) =>
      asService(saveReference, [actor, sessionFor(actor), id, slide, profile]);
    await assert.rejects(() => createReference(reference, rated, VIEWER), denied);
    assert.deepEqual(await createReference(reference), { id: rated, created: true });
    assert.deepEqual(await createReference(reference), { id: rated, created: false });
    assert.deepEqual((await db.asUser(OTHER, profiles, ["site-selection"])).rows, [reference]);
    assert.equal((await db.asUser(OWNER, profiles, ["leasing-agency"])).rowCount, 0);
    await assert.rejects(() => createReference({ ...reference, reference_tags: ["market"] }),
      error => error.code === "23505");
    for (const bad of [
      { ...reference, structure_summary: "Historical customer and secret quote" },
      { ...reference, reference_tags: ["client-number-123"] },
      { ...reference, layout_variant: "forged-variant" },
      { ...reference, source: "unsolicited-file" },
      { ...reference, reference_score: 84 },
    ]) await assert.rejects(() => createReference(bad, invalid), error => error.code === "23514");
    const ratedEvents = await db.setup.query(
      "select actor_id,session_id,after_value from private.pitch_events where target_id=$1", [rated]);
    assert.deepEqual(ratedEvents.rows, [{ actor_id: OWNER, session_id: sessionFor(OWNER),
      after_value: { organizationId: "synthetic-org", kind: "cover", reference } }]);
    assert.equal((await db.setup.query("select 1 from private.pitch_events where target_id=$1", [invalid])).rowCount, 0);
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

    for (let i = 2; i < 60; i++) {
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
