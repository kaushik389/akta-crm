// Local test stack: a stand-in for Supabase on the throwaway Postgres, for clicking through
// the screens with made-up demo data. Never used in production, never touches the real project.
//
//   node dev/stack.mjs        then   npx vite   (reads .env.development.local written here)
//
// What it serves on http://localhost:54321 (same paths as Supabase):
//   /rest/v1/*         → PostgREST (the real thing, run locally)
//   /auth/v1/*         → a tiny password sign-in that issues the same kind of JWT Supabase does
//   /functions/v1/dial, /enquiry, /invite → the real edge-function code from supabase/functions/_shared
import http from "node:http";
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { freshDb } from "../tests/db.mjs";
import { seedDemo, PEOPLE, DEMO_PASSWORD } from "./seed.mjs";
import { handleDial } from "../supabase/functions/_shared/dial-core.ts";
import { handleEnquiry } from "../supabase/functions/_shared/enquiry-core.ts";
import { handleInvite } from "../supabase/functions/_shared/invite-core.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 54321, PGRST_PORT = 54322;
const DB_NAME = "akta_test_dev";
const PG_ADMIN = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/postgres";
const POSTGREST_BIN = process.env.POSTGREST_BIN ?? "postgrest";
// Local-only signing secret. It protects nothing real: this stack only ever holds demo data.
const JWT_SECRET = "akta-local-dev-only-secret-0000000000000000";

const b64u = (b) => Buffer.from(b).toString("base64url");
const sign = (claims) => {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64u(JSON.stringify(claims));
  return `${h}.${p}.${createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url")}`;
};
const verify = (tok) => {
  const [h, p, s] = String(tok ?? "").split(".");
  if (!s || createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null;
  const c = JSON.parse(Buffer.from(p, "base64url").toString());
  return c.exp && c.exp < Date.now() / 1000 ? null : c;
};
const now = () => Math.floor(Date.now() / 1000);
const ANON_KEY = sign({ role: "anon", iss: "akta-local", iat: now(), exp: now() + 10 * 365 * 86400 });

// ---------------------------------------------------------------- database
console.log("Building the throwaway database", DB_NAME, "…");
const db = await freshDb(DB_NAME);
const { ids } = await seedDemo(db);
const users = Object.fromEntries(PEOPLE.map((p) => [p.email, { id: ids[p.key], email: p.email, name: p.name }]));
// The real team list (names, designations, branches only: no emails, no sign-ins) so Team → Add can be tried.
await db.sql(readFileSync(join(root, "supabase/seed/team.sql"), "utf8"));
// Demo people take their row on the team list (designation, branch), as Team → Add would.
for (const p of PEOPLE) {
  if (!ids[p.key] || p.pending) continue;
  const [r] = await db.sql("select title, branch from team_roster where full_name = $1", [p.name]);
  if (!r) continue;
  await db.sql("update profiles set title = $2, branch = $3 where id = $1", [ids[p.key], r.title, r.branch]);
  await db.sql("update team_roster set profile_id = $1, email = $2, added_at = now() where full_name = $3", [ids[p.key], p.email, p.name]);
}
await db.sql(`do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit password 'authenticator-local';
  end if; end $$;
  grant anon, authenticated, service_role to authenticator;`);

const dbUrl = new URL(PG_ADMIN); dbUrl.pathname = "/" + DB_NAME;
const pgrstUri = new URL(dbUrl); pgrstUri.username = "authenticator"; pgrstUri.password = "authenticator-local";
const pgrst = spawn(POSTGREST_BIN, [], {
  env: { ...process.env, PGRST_DB_URI: pgrstUri.toString(), PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon",
         PGRST_JWT_SECRET: JWT_SECRET, PGRST_SERVER_PORT: String(PGRST_PORT), PGRST_LOG_LEVEL: "warn" },
  stdio: ["ignore", "inherit", "inherit"],
});
process.on("exit", () => pgrst.kill());
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(0));

// Edge functions use the service role, like on Supabase.
const svc = new pg.Pool({ connectionString: dbUrl.toString(), max: 3 });
const rpc = async (fn, args) => {
  const c = await svc.connect();
  try {
    await c.query("begin"); await c.query("set local role service_role");
    const names = Object.keys(args);
    const r = await c.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as v`, names.map((n) => args[n]));
    await c.query("commit");
    return { data: r.rows[0].v, error: null };
  } catch (e) { await c.query("rollback").catch(() => {}); return { data: null, error: { message: e.message, code: e.code } }; }
  finally { c.release(); }
};

// ---------------------------------------------------------------- http
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, prefer, range, x-client-info, accept-profile, content-profile, x-supabase-api-version",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-expose-headers": "content-range, x-total-count",
};
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...cors, ...headers });
  res.end(body == null ? "" : JSON.stringify(body));
};
const readJson = (req) => new Promise((ok) => { let s = ""; req.on("data", (d) => (s += d)); req.on("end", () => { try { ok(JSON.parse(s || "{}")); } catch { ok({}); } }); });
const userObj = (u) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: { provider: "email" },
                         user_metadata: { full_name: u.name }, created_at: new Date().toISOString() });
const session = (u) => {
  const exp = now() + 3600;
  return { access_token: sign({ sub: u.id, role: "authenticated", email: u.email, aud: "authenticated", iat: now(), exp }),
           token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: `refresh:${u.id}:${randomUUID()}`, user: userObj(u) };
};
const byId = (id) => Object.values(users).find((u) => u.id === id);

async function auth(req, res, url) {
  const path = url.pathname.replace(/^\/auth\/v1/, "");
  if (path === "/token" && req.method === "POST") {
    const body = await readJson(req);
    if (url.searchParams.get("grant_type") === "password") {
      const u = users[String(body.email ?? "").toLowerCase()];
      if (!u || body.password !== (u.password ?? DEMO_PASSWORD)) return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials", msg: "Invalid login credentials", code: "invalid_credentials" });
      return send(res, 200, session(u));
    }
    if (url.searchParams.get("grant_type") === "refresh_token") {
      const u = byId(String(body.refresh_token ?? "").split(":")[1]);
      return u ? send(res, 200, session(u)) : send(res, 400, { error: "invalid_grant", msg: "Invalid Refresh Token" });
    }
  }
  if (path === "/user") {
    const c = verify((req.headers.authorization ?? "").replace(/^Bearer /, ""));
    const u = c?.sub && byId(c.sub);
    if (!u) return send(res, 401, { msg: "Invalid token" });
    if (req.method === "PUT") { const b = await readJson(req); if (typeof b.password === "string" && b.password.length >= 6) u.password = b.password; }
    return send(res, 200, userObj(u));
  }
  if (path === "/logout") return send(res, 204, null);
  if (path === "/otp" || path === "/recover") { await readJson(req); return send(res, 200, {}); }
  return send(res, 404, { msg: "Not here in the local stack" });
}

function toRequest(req, url) {
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : Readable.toWeb(req);
  return new Request(url, { method: req.method, headers: req.headers, body, duplex: "half" });
}
async function sendResponse(res, r, extra = {}) {
  const h = Object.fromEntries(r.headers.entries());
  res.writeHead(r.status, { ...h, ...extra });
  res.end(Buffer.from(await r.arrayBuffer()));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (req.method === "OPTIONS") return send(res, 204, null);
  try {
    if (url.pathname.startsWith("/auth/v1")) return await auth(req, res, url);
    if (url.pathname === "/functions/v1/dial")
      return await sendResponse(res, await handleDial(toRequest(req, url), { rpc }), cors);
    if (url.pathname === "/functions/v1/invite")
      return await sendResponse(res, await handleInvite(toRequest(req, url), {
        allowOrigin: "*", rpc,
        userRpc: async (jwt, fn, args) => {
          const c = verify(jwt);
          if (!c?.sub) return { data: null, error: { message: "Sign in first.", code: "42501" } };
          const cl = await svc.connect();
          try {
            await cl.query("begin");
            await cl.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: c.sub, role: "authenticated" })]);
            await cl.query("set local role authenticated");
            const names = Object.keys(args);
            const r = await cl.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as v`,
                                     names.map((n) => (typeof args[n] === "object" ? JSON.stringify(args[n]) : args[n])));
            await cl.query("commit");
            return { data: r.rows[0].v, error: null };
          } catch (e) { await cl.query("rollback").catch(() => {}); return { data: null, error: { message: e.message, code: e.code } }; }
          finally { cl.release(); }
        },
        createUser: async (email, password, fullName) => {
          if (users[email]) return { error: "User already registered" };
          const id = randomUUID();
          await db.sql("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)", [id, email, JSON.stringify({ full_name: fullName })]);
          users[email] = { id, email, name: fullName, password };
          return { id };
        },
      }));
    if (url.pathname === "/functions/v1/enquiry")
      return await sendResponse(res, await handleEnquiry(toRequest(req, url), {
        rpc, trustProxy: false, remoteAddr: req.socket.remoteAddress ?? null, maxBodyBytes: 20480, allowOrigin: "*" }));
    if (url.pathname.startsWith("/rest/v1/")) {
      const headers = { ...req.headers, host: `localhost:${PGRST_PORT}` };
      if (!headers.authorization) headers.authorization = `Bearer ${ANON_KEY}`;
      const up = http.request({ host: "127.0.0.1", port: PGRST_PORT, method: req.method, headers,
                                path: url.pathname.replace(/^\/rest\/v1/, "") + url.search }, (r) => {
        res.writeHead(r.statusCode ?? 502, { ...r.headers, ...cors }); r.pipe(res);
      });
      up.on("error", (e) => send(res, 502, { message: "PostgREST is not up yet: " + e.message }));
      return req.pipe(up);
    }
    send(res, 404, { msg: "Unknown path" });
  } catch (e) { console.error(e); send(res, 500, { msg: String(e?.message ?? e) }); }
}).listen(PORT, () => {
  const env = `# Written by dev/stack.mjs for the LOCAL test stack only (demo data). Not a real key.\n` +
              `VITE_SUPABASE_URL=http://localhost:${PORT}\nVITE_SUPABASE_ANON_KEY=${ANON_KEY}\n`;
  writeFileSync(join(root, ".env.development.local"), env);
  console.log(`Local stack ready on http://localhost:${PORT} · sign in as ${PEOPLE.map((p) => p.email).join(", ")} · password ${DEMO_PASSWORD}`);
  if (!existsSync(join(root, ".env.development.local"))) process.exit(1);
});
