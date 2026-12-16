import { readdir, readFile } from "node:fs/promises";

const directory = new URL("../../migrations/", import.meta.url);
const cloudMigration = "20261210234651_pitch_v2_cloud_drafts_and_references.sql";

// Pitch owns these migrations. Other business modules set up their own
// prerequisites separately, including the real-estate source fixtures.
export async function loadPitchMigrations(client) {
  const names = (await readdir(directory)).filter(name => /^\d{14}_pitch_.+\.sql$/.test(name)).sort();
  for (const name of names) {
    if (name === '20261215201500_pitch_delivery_share_bridge.sql') {
      // The bridge depends on the cross-module share contract, not the legacy cleanup.
      const source = await readFile(new URL('20261215133000_phase2_clear_legacy_ai_and_share_contracts.sql', directory), 'utf8');
      const end = source.indexOf('-- Only the retired');
      if (end < 0) throw new Error('Missing client share contract boundary');
      await client.query(source.slice(0, end) + 'commit;');
    }
    await client.query(await readFile(new URL(name, directory), 'utf8'));
  }
}

export async function reapplyPitchCloudMigration(client) {
  await client.query(await readFile(new URL(cloudMigration, directory), "utf8"));
  await client.query(await readFile(new URL("20261213055000_pitch_private_draft_sources.sql", directory), "utf8"));
  await client.query(await readFile(new URL("20261213140243_pitch_personal_workspace.sql", directory), "utf8"));
}
