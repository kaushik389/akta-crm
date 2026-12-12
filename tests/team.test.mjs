// Team sign-in rules, lead edits, notes and alerts (migration 5).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { freshDb, codeOf } from "./db.mjs";

let db;
before(async () => { db = await freshDb("akta_test_team"); });
after(async () => { await db?.end(); });

const signUp = async (email, fullName) => {
  const id = randomUUID();
  await db.sql("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)",
               [id, email, JSON.stringify(fullName ? { full_name: fullName } : {})]);
  return id;
};

test("first sign-in becomes the owner; later sign-ins wait for approval", async () => {
  const owner = await signUp("boss@test.invalid", "Kiran Patel");
  const later = await signUp("ravi.shah@test.invalid");

  const o = await db.rpc(owner, "me");
  assert.equal(o.role, "owner"); assert.equal(o.is_active, true); assert.equal(o.initials, "KP");
  assert.equal(o.can_approve, true);

  const w = await db.rpc(later, "me");
  assert.equal(w.role, "caller"); assert.equal(w.is_active, false); assert.equal(w.full_name, "ravi.shah");

  // Not approved yet: sees nothing and can do nothing.
  assert.equal(await codeOf(db.rpc(later, "add_lead", [{ name: "Test Lead", phone: "9876500001" }])), "42501");
  assert.deepEqual(await db.as(later, (q) => q("select id from public.leads")), []);

  // Owner approves.
  await db.rpc(owner, "set_member", [later, { is_active: true, full_name: "Ravi Shah" }]);
  const r = await db.rpc(later, "me");
  assert.equal(r.is_active, true); assert.equal(r.initials, "RS");
  assert.ok((await db.rpc(later, "add_lead", [{ name: "Test Lead", phone: "9876500001" }])).id);
});

test("team rules: who may change whom", async () => {
  const [ownerRow] = await db.sql("select id from public.profiles where role = 'owner'");
  const owner = ownerRow.id;
  const admin = await db.person("Asha Admin", "admin");
  const caller = await db.person("Chirag Caller", "caller");
  const pending = await signUp("new.person@test.invalid", "New Person");

  // A caller cannot change the team.
  assert.equal(await codeOf(db.rpc(caller, "set_member", [pending, { is_active: true }])), "42501");
  // An admin can approve a caller, but cannot create admins or touch the owner.
  await db.rpc(admin, "set_member", [pending, { is_active: true, role: "ops" }]);
  assert.equal((await db.rpc(pending, "me")).role, "ops");
  assert.equal(await codeOf(db.rpc(admin, "set_member", [pending, { role: "admin" }])), "42501");
  assert.equal(await codeOf(db.rpc(admin, "set_member", [owner, { is_active: false }])), "42501");
  // Nobody switches themselves off; the last owner stays.
  assert.equal(await codeOf(db.rpc(owner, "set_member", [owner, { is_active: false }])), "P0001");
  assert.equal(await codeOf(db.rpc(owner, "set_member", [owner, { role: "admin" }])), "P0001");
  // The owner may promote.
  await db.rpc(owner, "set_member", [caller, { role: "admin" }]);
  assert.equal((await db.rpc(caller, "me")).role, "admin");
});

test("update_lead, add_note and alerts follow the same scope", async () => {
  const a = await db.person("Caller A", "caller");
  const b = await db.person("Caller B", "caller");
  const { id } = await db.rpc(a, "add_lead", [{ name: "Meena Desai", phone: "9876500101" }]);

  await db.rpc(a, "update_lead", [id, { city: "Surat", heat: "hot", products: ["MF_SIP", "NOPE"], next_step: "Send SIP plan" }]);
  const [l] = await db.sql("select city, heat, products_interest, next_step, next_step_by_person_at from public.leads where id = $1", [id]);
  assert.equal(l.city, "Surat"); assert.equal(l.heat, "hot"); assert.deepEqual(l.products_interest, ["MF_SIP"]);
  assert.equal(l.next_step, "Send SIP plan"); assert.ok(l.next_step_by_person_at);

  assert.equal(await codeOf(db.rpc(b, "update_lead", [id, { city: "Navsari" }])), "42501");
  assert.equal(await codeOf(db.rpc(b, "add_note", [id, "hello"])), "42501");
  assert.equal(await codeOf(db.rpc(a, "update_lead", [id, { heat: "boiling" }])), "P0001");
  assert.equal(await codeOf(db.rpc(a, "update_lead", [id, { next_step_at: "2020-01-01" }])), "P0001");
  assert.ok((await db.rpc(a, "add_note", [id, "Met at seminar"])).id);

  await db.sql("insert into public.lead_alerts (lead_id, user_id, source) values ($1, $2, 'Website'), ($1, $3, 'Website')", [id, a, b]);
  assert.deepEqual(await db.rpc(a, "alerts_seen"), { seen: 1 });
  const [{ n }] = await db.sql("select count(*)::int n from public.lead_alerts where user_id = $1 and seen_at is null", [b]);
  assert.equal(n, 1);
});
