// Back office processes what sales entered (migration 8).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { freshDb, codeOf } from "./db.mjs";

let db, owner, head, riya, neel, drashti;
const j = (o) => JSON.stringify(o);
let entryRiya, entryNeel, invRiya;

before(async () => {
  db = await freshDb("akta_test_back_office");
  owner = randomUUID();
  await db.sql("insert into auth.users (id, email) values ($1, 'boss@test.invalid')", [owner]); // first sign-in: owner
  head = await db.person("Rakshit Joshi", "admin");
  riya = await db.person("Riya Pabari", "caller");
  neel = await db.person("Neel Desai", "caller");          // associate partner, Valsad
  drashti = await db.person("Drashti Kamli", "ops", { sells: false });
  await db.sql("update profiles set branch = 'Surat' where id = $1", [riya]);
  await db.sql("update profiles set branch = 'Valsad' where id = $1", [neel]);

  const sell = async (who, name, phone, product, amount) => {
    const lead = (await db.rpc(who, "add_lead", [j({ name, phone })])).id;
    await db.rpc(who, "after_call", [lead, j({ outcome: "invested", product, amount, entry_amount: amount, entry_method: "Cheque" })]);
    const [e] = await db.sql("select e.id, e.investment_id from investment_entries e join investments i on i.id = e.investment_id where i.lead_id = $1", [lead]);
    return e;
  };
  const a = await sell(riya, "Surat Client", "9876500001", "MF_LUMPSUM", 500000);
  entryRiya = a.id; invRiya = a.investment_id;
  entryNeel = (await sell(neel, "Valsad Client", "9876500002", "MF_LUMPSUM", 200000)).id;
});
after(async () => { await db?.end(); });

test("the back office sees what sales entered, with amounts, and starts with 'to do'", async () => {
  const rows = await db.as(drashti, (q) => q("select id, amount, recorded_by_name, process_status, owner_branch from entries_list order by id"));
  assert.deepEqual(rows.map((r) => [Number(r.amount), r.recorded_by_name, r.process_status, r.owner_branch]),
    [[500000, "Riya Pabari", "to_do", "Surat"], [200000, "Neel Desai", "to_do", "Valsad"]]);
  const inv = await db.as(drashti, (q) => q("select count(*)::int n from investments_list"));
  assert.equal(inv[0].n, 2);
  const calls = await db.as(drashti, (q) => q("select count(*)::int n from calls"));
  assert.equal(calls[0].n, 0, "the back office still sees no calls");
});

test("the back office cannot enter a transaction; only sales can", async () => {
  assert.equal(await codeOf(db.rpc(drashti, "record_entry", [invRiya, j({ amount: 1000, done_on: "2026-12-12" })])), "42501");
});

test("sales cannot process; the back office marks done with a reference, or a problem with a reason", async () => {
  assert.equal(await codeOf(db.rpc(riya, "process_entry", [entryRiya, j({ status: "done", ref: "123" })])), "42501");
  assert.equal(await codeOf(db.rpc(drashti, "process_entry", [entryRiya, j({ status: "done" })])), "P0001", "reference needed");
  assert.equal(await codeOf(db.rpc(drashti, "process_entry", [entryNeel, j({ status: "problem" })])), "P0001", "reason needed");

  await db.rpc(drashti, "process_entry", [entryRiya, j({ status: "done", ref: " Folio 9988776 " })]);
  await db.rpc(drashti, "process_entry", [entryNeel, j({ status: "problem", note: "Cheque signature does not match" })]);

  const [r] = await db.as(riya, (q) => q("select process_status, process_ref, processed_by_name from entries_list where id = $1", [entryRiya]));
  assert.deepEqual(r, { process_status: "done", process_ref: "Folio 9988776", processed_by_name: "Drashti Kamli" });
  const [n] = await db.as(neel, (q) => q("select process_status, process_note from entries_list where id = $1", [entryNeel]));
  assert.deepEqual(n, { process_status: "problem", process_note: "Cheque signature does not match" });
  const mine = await db.as(riya, (q) => q("select id from entries_list"));
  assert.deepEqual(mine.map((x) => x.id), [entryRiya], "each sales person still sees only their own");

  const audit = await db.sql("select count(*)::int n from audit_log where action = 'process_entry'");
  assert.equal(audit[0].n, 2);
});

test("an entry the owner rejected cannot be processed", async () => {
  await db.rpc(owner, "decide_entry", [entryNeel, false, "Wrong amount"]);
  assert.equal(await codeOf(db.rpc(drashti, "process_entry", [entryNeel, j({ status: "done", ref: "X1" })])), "P0001");
});

test("the sales head sees each branch's numbers, associate branches included", async () => {
  await db.rpc(owner, "decide_entry", [entryRiya, true]);
  const all = await db.rpc(head, "money_summary", [null, null]);
  const surat = await db.rpc(head, "money_summary", [null, "Surat"]);
  const valsad = await db.rpc(head, "money_summary", [null, "Valsad"]);
  assert.equal(Number(all.lumpsum), 500000);
  assert.equal(Number(surat.lumpsum), 500000);
  assert.equal(Number(valsad.lumpsum), 0);
  const old = await db.rpc(head, "money_summary", [null]);
  assert.equal(Number(old.lumpsum), 500000, "the one-argument call still works");
});
