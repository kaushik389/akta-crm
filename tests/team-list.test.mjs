// The real team (migration 7): adding people from the team list, the invite edge function,
// branches and designations, and the loans head's read-only view of loan leads.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { freshDb, codeOf } from "./db.mjs";
import { handleInvite, tempPassword } from "../supabase/functions/_shared/invite-core.ts";

let db, owner, admin, caller;
const j = (o) => JSON.stringify(o);
const signUp = async (email) => {
  const id = randomUUID();
  await db.sql("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  return id;
};
const rosterId = async (name) => (await db.sql("select id from team_roster where full_name = $1", [name]))[0].id;

// The edge function, wired to the test database.
const named = (who) => async (fn, args) => {
  try {
    const k = Object.keys(args);
    const data = await db.as(who, async (q) =>
      (await q(`select public.${fn}(${k.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as v`,
               k.map((n) => (typeof args[n] === "object" ? j(args[n]) : args[n]))))[0].v);
    return { data, error: null };
  } catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
};
const deps = {
  allowOrigin: "https://crm.test.invalid",
  userRpc: (jwt, fn, args) => named(jwt)(fn, args),      // the "JWT" here is the person's id
  rpc: named("service"),
  createUser: async (email) => {
    if ((await db.sql("select 1 from auth.users where lower(email) = $1", [email])).length) return { error: "User already registered" };
    return { id: await signUp(email) };
  },
};
const invite = async (who, body) => {
  const r = await handleInvite(new Request("http://x/functions/v1/invite", {
    method: "POST", headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, body: j(body) }), deps);
  return { status: r.status, body: await r.json() };
};

before(async () => {
  db = await freshDb("akta_test_teamlist");
  await db.sql(readFileSync(new URL("../supabase/seed/team.sql", import.meta.url), "utf8"));
  owner = await signUp("kaushik@test.invalid");                 // first sign-in: owner
  admin = await db.person("Asha Admin", "admin");
  caller = await db.person("Riya Caller", "caller");
});
after(async () => { await db?.end(); });

test("the team list is loaded and only managers can read it", async () => {
  const all = await db.sql("select count(*)::int n, count(*) filter (where not needs_login)::int nologin from team_roster");
  assert.ok(all[0].n >= 23); assert.equal(all[0].nologin, 3, "the three office boys have no CRM login");
  assert.equal((await db.as(admin, (q) => q("select * from team_roster"))).length, all[0].n);
  assert.equal((await db.as(caller, (q) => q("select * from team_roster"))).length, 0);
  assert.equal(await codeOf(db.as("anon", (q) => q("select * from team_roster"))), "42501");
  const p = await db.sql("select role, branch, product_scope, email from team_roster where full_name = 'Prashant Naik'");
  assert.deepEqual(p[0], { role: "caller", branch: "Head office", product_scope: ["LOAN"], email: "prashant@aktawealth.com" });
  const e = await db.sql("select count(*)::int n, count(*) filter (where email like '%@aktawealth.com')::int akta from team_roster where needs_login");
  assert.deepEqual(e[0], { n: 20, akta: 20 }, "everyone with a login has a first-name email");
  // Add with the email already on the list (what the Add button sends).
  const y = await invite(owner, { roster_id: await rosterId("Yaxesh Tavde"), email: "yaxesh@aktawealth.com" });
  assert.equal(y.status, 200);
  assert.equal((await db.sql("select email from profiles where id = (select profile_id from team_roster where full_name = 'Yaxesh Tavde')"))[0].email, "yaxesh@aktawealth.com");
});

test("adding from the list: email only; the new person is on with role, branch and designation", async () => {
  const r = await invite(owner, { roster_id: await rosterId("Nikhil Desai"), email: " Nikhil.D@Test.Invalid " });
  assert.equal(r.status, 200);
  assert.match(r.body.temp_password, /^[a-km-zA-HJ-NP-Z2-9]{4}-[a-km-zA-HJ-NP-Z2-9]{4}-[a-km-zA-HJ-NP-Z2-9]{4}$/);
  const [p] = await db.sql("select p.role, p.is_active, p.branch, p.title, p.must_change_password, p.email from profiles p join team_roster r on r.profile_id = p.id where r.full_name = 'Nikhil Desai'");
  assert.deepEqual(p, { role: "caller", is_active: true, branch: "Head office", title: "Relationship Executive", must_change_password: true, email: "nikhil.d@test.invalid" });

  const nik = (await db.sql("select profile_id from team_roster where full_name = 'Nikhil Desai'"))[0].profile_id;
  assert.equal((await db.rpc(nik, "me")).must_change_password, true);
  await db.rpc(nik, "password_changed");
  assert.equal((await db.rpc(nik, "me")).must_change_password, false);

  assert.equal((await invite(owner, { roster_id: await rosterId("Nikhil Desai"), email: "x@test.invalid" })).status, 400, "already added");
  assert.equal((await invite(owner, { roster_id: await rosterId("Dev Desai"), email: "nikhil.d@test.invalid" })).status, 400, "email in use");
  assert.equal((await invite(owner, { roster_id: await rosterId("Dev Desai"), email: "not-an-email" })).status, 400);
});

test("who may add whom", async () => {
  assert.equal((await invite(caller, { roster_id: await rosterId("Dev Desai"), email: "dev@test.invalid" })).status, 403);
  assert.equal((await invite(admin, { roster_id: await rosterId("Rakshit Joshi"), email: "rakshit@test.invalid" })).status, 403,
               "only the owner adds an admin");
  assert.equal((await invite(admin, { roster_id: await rosterId("Dev Desai"), email: "dev@test.invalid" })).status, 200);
  assert.equal((await invite(owner, { full_name: "No Role Yet", email: "norole@test.invalid" })).status, 400, "no role: pick one");
  assert.equal((await invite(owner, { full_name: "No Role Yet", email: "norole@test.invalid", role: "ops" })).status, 200);
  assert.equal(await codeOf(db.rpc(owner, "finish_invite", [1, owner])), "42501", "the browser cannot finish an invite");
  // Not on the list: added by name.
  const r = await invite(owner, { full_name: "New Joiner", role: "caller", branch: "Valsad", title: "Relationship Executive", email: "nj@test.invalid" });
  assert.equal(r.status, 200);
  assert.equal((await invite(owner, { full_name: "New Joiner", role: "caller", email: "nj2@test.invalid" })).status, 400, "no duplicates by name");
  assert.equal((await invite(owner, { full_name: "Other", role: "caller", branch: "Mumbai", email: "o@test.invalid" })).status, 400, "unknown branch");
});

test("signing up yourself with a listed email gives no access; an existing sign-in is linked", async () => {
  // The owner puts Hemangi's email on the list, then a stranger signs up with it before the Add finishes.
  await db.rpc(owner, "prepare_invite", [j({ roster_id: await rosterId("Hemangi Prajapati"), email: "hemangi@test.invalid" })]);
  const stranger = await signUp("hemangi@test.invalid");
  assert.equal((await db.rpc(stranger, "me")).is_active, false, "self sign-up stays switched off");

  // The second owner already has a sign-in: Add links it and applies the list's details.
  const gautam = await signUp("gautam@test.invalid");
  const r = await invite(owner, { roster_id: await rosterId("Gautam Desai"), email: "gautam@test.invalid" });
  assert.deepEqual([r.status, r.body.linked], [200, true]);
  const g = await db.rpc(gautam, "me");
  assert.deepEqual([g.role, g.is_active, g.title, g.can_approve], ["owner", true, "Owner", true]);
  // And the owner can link themselves to their own row.
  const me = await invite(owner, { roster_id: await rosterId("Kaushik Patel"), email: "kaushik@test.invalid" });
  assert.equal(me.body.linked, true);
  assert.equal((await db.rpc(owner, "me")).branch, "Head office");
});

test("the loans head sees every loan lead, read only, and nothing else", async () => {
  const r = await invite(owner, { roster_id: await rosterId("Prashant Naik"), email: "prashant@test.invalid" });
  const pr = (await db.sql("select id from profiles where email = 'prashant@test.invalid'"))[0].id;
  assert.equal(r.status, 200);

  const loanLead = (await db.rpc(caller, "add_lead", [j({ name: "Wants Home Loan", phone: "9876533331", products: ["LOAN"] })])).id;
  const mfLead = (await db.rpc(caller, "add_lead", [j({ name: "Only SIP", phone: "9876533332", products: ["MF_SIP"] })])).id;
  const proposed = (await db.rpc(caller, "add_lead", [j({ name: "Loan Proposed", phone: "9876533333" })])).id;
  await db.rpc(caller, "move_stage", [proposed, "proposal", j({ product: "LOAN", amount: 3000000, provider: "SBI" })]);

  const seen = (await db.as(pr, (q) => q("select name, owner_branch from leads_list order by name"))).map((x) => x.name);
  assert.deepEqual(seen, ["Loan Proposed", "Wants Home Loan"]);
  assert.ok(!seen.includes("Only SIP"));
  assert.equal(await codeOf(db.rpc(pr, "add_note", [loanLead, "trying to edit"])), "42501", "read only on others' leads");
  assert.equal((await db.as(caller, (q) => q("select count(*)::int n from leads_list where id = $1", [mfLead])))[0].n, 1);
});

test("branch and designation are set from Team; the temporary password is random and readable", async () => {
  await db.rpc(owner, "set_member", [caller, j({ branch: "Surat", title: "Relationship Executive" })]);
  const c = await db.rpc(caller, "me");
  assert.deepEqual([c.branch, c.title], ["Surat", "Relationship Executive"]);
  assert.equal(await codeOf(db.rpc(owner, "set_member", [caller, j({ branch: "Mumbai" })])), "P0001");
  const a = tempPassword(), b = tempPassword();
  assert.notEqual(a, b); assert.equal(a.length, 14);
});
