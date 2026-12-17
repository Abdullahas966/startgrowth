// Small database layer with a D1-like shape: db.prepare(sql).bind(...args).first() / .all() / .run(), db.batch([...]).
// SQL is written with "?" placeholders and converted to Postgres "$1, $2, ...".
// Production: Neon Postgres over HTTP (DATABASE_URL, set by the Vercel Neon integration).
// Local development and tests: PGlite in memory (PGLITE=1).

import { SCHEMA } from "./schema.js";

let clientPromise = null;
let schemaPromise = null;

function toPg(sql) {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

async function client(env) {
  if (!clientPromise) {
    clientPromise = (async () => {
      if (env.PGLITE) {
        const { PGlite } = await import("@electric-sql/pglite");
        const pg = new PGlite(env.PGLITE === "1" ? undefined : env.PGLITE);
        return {
          query: async (text, params) => (await pg.query(text, params)).rows,
          tx: async (list) => pg.transaction(async (t) => { for (const [text, params] of list) await t.query(text, params); }),
          exec: async (text) => pg.exec(text),
        };
      }
      const url = env.DATABASE_URL || env.POSTGRES_URL;
      if (!url) throw new Error("DATABASE_URL is not set");
      const { neon } = await import("@neondatabase/serverless");
      const sql = neon(url);
      return {
        query: (text, params) => sql.query(text, params),
        tx: (list) => sql.transaction(list.map(([text, params]) => sql.query(text, params))),
        exec: async (text) => {
          const statements = text.split(/;\s*$/m).map((s) => s.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean);
          await sql.transaction(statements.map((s) => sql.query(s)));
        },
      };
    })();
    clientPromise.catch(() => { clientPromise = null; });
  }
  return clientPromise;
}

export async function getDb(env) {
  const c = await client(env);
  if (!schemaPromise) {
    schemaPromise = c.exec(SCHEMA);
    schemaPromise.catch(() => { schemaPromise = null; });
  }
  await schemaPromise;

  const stmt = (sql, args = []) => ({
    sql: toPg(sql),
    args,
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: await c.query(toPg(sql), args) }),
    first: async () => (await c.query(toPg(sql), args))[0] || null,
    run: async () => { await c.query(toPg(sql), args); return { ok: true }; },
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (stmts) => { if (stmts.length) await c.tx(stmts.map((s) => [s.sql, s.args])); },
  };
}
