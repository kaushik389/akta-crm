// Test helper: builds a fresh throwaway database for each test file and lets a test act
// as a signed-in person exactly the way Supabase's API does (role + JWT claims per transaction).
// Never point TEST_DATABASE_URL at a real database.
import pg from "pg";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/postgres";

export async function freshDb(name) {
  if (!/^akta_test_[a-z0-9_]+$/.test(name)) throw new Error("Test databases must be named akta_test_*");
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();

  const url = new URL(ADMIN_URL); url.pathname = "/" + name;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 4 });
  await pool.query(readFileSync(join(root, "tests/supabase-shim.sql"), "utf8"));
  for (const f of readdirSync(join(root, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort())
    await pool.query(readFileSync(join(root, "supabase/migrations", f), "utf8"));
  await pool.query(readFileSync(join(root, "supabase/seed/settings.sql"), "utf8"));
  return new TestDb(pool);
}

class TestDb {
  constructor(pool) { this.pool = pool; }

  /** Creates a sign-in and its profile. Returns its id. */
  async person(fullName, role, opts = {}) {
    const id = randomUUID();
    await this.pool.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@test.invalid`]);
    await this.pool.query(
      "insert into public.profiles (id, full_name, initials, role, sells, is_active) values ($1, $2, $3, $4, $5, $6) " +
      "on conflict (id) do update set full_name = excluded.full_name, initials = excluded.initials, role = excluded.role, " +
      "sells = excluded.sells, is_active = excluded.is_active",
      [id, fullName, fullName.split(" ").map((w) => w[0]).join("").slice(0, 2), role, opts.sells ?? true, opts.active ?? true]);
    return id;
  }

  /** Runs fn(query) as a signed-in person (role 'authenticated'), anon, or the service role. */
  async as(who, fn) {
    const c = await this.pool.connect();
    try {
      await c.query("begin");
      if (who === "anon") await c.query("set local role anon");
      else if (who === "service") await c.query("set local role service_role");
      else {
        await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who, role: "authenticated" })]);
        await c.query("set local role authenticated");
      }
      const q = async (sql, params) => (await c.query(sql, params)).rows;
      const out = await fn(q);
      await c.query("commit");
      return out;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally { c.release(); }
  }

  /** Calls an RPC as a person and returns its single value (like supabase.rpc()). */
  async rpc(who, fn, args = []) {
    const ph = args.map((_, i) => `$${i + 1}`).join(", ");
    return this.as(who, async (q) => { const r = await q(`select public.${fn}(${ph}) as v`, args); return r[0].v; });
  }

  async sql(text, params) { return (await this.pool.query(text, params)).rows; }
  async end() { await this.pool.end(); }
}

/** Runs a promise and returns the Postgres error code it failed with (or null). */
export async function codeOf(p) {
  try { await p; return null; } catch (e) { return e.code ?? String(e.message); }
}
