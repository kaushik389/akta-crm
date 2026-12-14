// Results and the end-of-day report (migration 9).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { freshDb, codeOf } from "./db.mjs";

let db, owner, head, riya, neel, drashti, today, nextDay;
const j = (o) => JSON.stringify(o);
const row = (rows, name) => rows.find((r) => r.full_name === name);

before(async () => {
  db = await freshDb("akta_test_results");
  owner = randomUUID();
  await db.sql("insert into auth.users (id, email) values ($1, 'boss@test.invalid')", [owner]); // first sign-in: owner
  head = await db.person("Rakshit Joshi", "admin");
  riya = await db.person("Riya Pabari", "caller");
  neel = await db.person("Neel Desai", "caller");
  drashti = await db.person("Drashti Kamli", "ops", { sells: false });
  await db.sql("update profiles set branch = 'Surat' where id = $1", [riya]);
  await db.sql("update profiles set branch = 'Valsad' where id = $1", [neel]);
  today = (await db.sql("select public.local_today()::text d"))[0].d;
  nextDay = (await db.sql(`select min(g)::date::text d from generate_series(public.local_today() + 1, public.local_today() + 7, interval '1 day') g
                            where public._working_days(g::date, g::date) = 1`))[0].d;

  // Riya: 3 calls (1 no answer), a meeting fixed for the next working day, one SIP invested.
  const a = (await db.rpc(riya, "add_lead", [j({ name: "Lead A", phone: "9876500011" })])).id;
  const b = (await db.rpc(riya, "add_lead", [j({ name: "Lead B", phone: "9876500012" })])).id;
  const c = (await db.rpc(riya, "add_lead", [j({ name: "Lead C", phone: "9876500013" })])).id;
  await db.rpc(riya, "after_call", [a, j({ outcome: "no_answer", seconds: 0 })]);
  await db.rpc(riya, "after_call", [b, j({ outcome: "meeting_fixed", next_step_at: nextDay, next_step: "Office meeting", seconds: 240 })]);
  await db.rpc(riya, "after_call", [c, j({ outcome: "invested", product: "MF_SIP", amount: 5000, entry_amount: 5000, entry_method: "Mandate", seconds: 300 })]);
  await db.rpc(riya, "check_in", ["Surat office"]);
  // Neel: one proposal, nothing approved yet.
  const d = (await db.rpc(neel, "add_lead", [j({ name: "Lead D", phone: "9876500014" })])).id;
  await db.rpc(neel, "after_call", [d, j({ outcome: "proposal_sent", product: "MF_LUMPSUM", amount: 200000, seconds: 120 })]);
});
after(async () => { await db?.end(); });

const results = (who, from = today, to = today, branch = null) =>
  db.as(who, (q) => q("select * from public.team_results($1, $2, $3)", [from, to, branch]));

test("a manager sees everyone who sells, with the day's numbers", async () => {
  await db.rpc(owner, "decide_entry", [(await db.sql("select id from investment_entries where status = 'pending'"))[0].id, true]);
  const rows = await results(head);
  assert.deepEqual(rows.map((r) => r.full_name).sort(), ["Neel Desai", "Rakshit Joshi", "Riya Pabari", "boss"], "the owner sells too");
  assert.ok(!rows.some((r) => r.full_name === "Drashti Kamli"), "the back office is not in sales results");

  const r = row(rows, "Riya Pabari");
  assert.equal(r.calls, 3);
  assert.equal(r.connected, 2);
  assert.equal(r.talk_seconds, 540);
  assert.equal(r.meetings_fixed, 1);
  assert.equal(r.invested_moves, 1);
  assert.equal(Number(r.sip_per_month), 5000);
  assert.equal(r.money_entries, 1);
  assert.equal(r.days_present, 1);
  assert.equal(r.place, "Surat office");
  assert.equal(r.due_next, 1, "the meeting is on the next working day");
  assert.equal(r.next_day.toISOString?.().slice(0, 10) ?? String(r.next_day), nextDay);
  assert.equal(r.call_target, r.working_days * 40);

  const n = row(rows, "Neel Desai");
  assert.equal(n.proposals, 1);
  assert.equal(Number(n.lumpsum), 0, "a proposal is not money");
  assert.equal(n.days_present, 0);
});

test("a caller sees only their own row; the back office sees no results", async () => {
  const mine = await results(riya);
  assert.deepEqual(mine.map((r) => r.full_name), ["Riya Pabari"]);
  assert.equal(await codeOf(results(drashti)), "42501");
  assert.equal(await codeOf(results("anon")), "42501");
});

test("the branch filter keeps one branch, associate branches included", async () => {
  const valsad = await results(owner, today, today, "Valsad");
  assert.deepEqual(valsad.map((r) => r.full_name), ["Neel Desai"]);
});

test("money waiting for approval shows apart from approved money", async () => {
  const lead = (await db.rpc(neel, "add_lead", [j({ name: "Lead E", phone: "9876500015" })])).id;
  await db.rpc(neel, "after_call", [lead, j({ outcome: "invested", product: "HEALTH", amount: 22600, entry_amount: 22600, entry_method: "UPI" })]);
  const n = row(await results(owner), "Neel Desai");
  assert.equal(Number(n.pending_amount), 22600);
  assert.equal(Number(n.premium), 0);
});

test("a period outside today has no calls; bad periods are refused", async () => {
  const r = row(await results(owner, "2026-01-01", "2026-01-31"), "Riya Pabari");
  assert.equal(r.calls, 0);
  assert.equal(r.open_leads, 2, "the list's state is always as of now");
  assert.equal(await codeOf(results(owner, "2026-02-01", "2026-01-01")), "P0001");
  assert.equal(await codeOf(results(owner, "2024-01-01", "2026-01-01")), "P0001");
});
