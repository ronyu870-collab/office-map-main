// Optional in-memory PostgreSQL 17 for hosts without System V IPC.
// PGLITE_MODULE points to @electric-sql/pglite@0.3.14/dist/index.js.
import { pathToFileURL } from 'node:url';
import { serialize } from 'pg-protocol';
import { Parser } from 'pg-protocol/dist/parser.js';

export async function openWasmDatabase(path) {
  const entry = pathToFileURL(path);
  const { PGlite } = await import(entry.href);
  const { vector } = await import(new URL('./vector/index.js', entry));
  const { pg_trgm } = await import(new URL('./contrib/pg_trgm.js', entry));
  let db = new PGlite({ extensions: { vector, pg_trgm } });
  await db.waitReady;
  function execute(query) {
    const rows = [];
    const bytes = Buffer.from(db.execProtocolRawSync(serialize.query(query)));
    db.execProtocolRawSync(serialize.sync());
    new Parser().parse(bytes, message => {
      if (message.name === 'error') throw message;
      if (message.name === 'dataRow') rows.push(message.fields.join('|'));
    });
    return rows.join('\n').trim();
  }
  // Each native psql call has a fresh session, including after expected failures.
  function sql(query) {
    execute('rollback');
    execute('reset role; reset all; set search_path = public, extensions; set max_stack_depth = 100');
    return execute(query);
  }
  async function reconnect() {
    const loadDataDir = await db.dumpDataDir('none');
    await db.close();
    db = new PGlite({ extensions: { vector, pg_trgm }, loadDataDir });
    await db.waitReady;
  }
  return { sql, reconnect, close: () => db.close() };
}
