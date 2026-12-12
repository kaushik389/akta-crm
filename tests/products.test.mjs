// The real product list (migration 6): loans counted on their own, and the company on each proposal.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { freshDb } from "./db.mjs";

let db, owner;
const j = (o) => JSON.stringify(o);
before(async () => {
  db = await freshDb("akta_test_products");
  owner = randomUUID();
  await db.sql("insert into auth.users (id, email) values ($1, 'boss@test.invalid')", [owner]); // first sign-in: owner
});
after(async () => { await db?.end(); });

test("a loan is its own total and is not counted as money invested", async () => {
  const before = await db.rpc(owner, "money_summary", [null]);
  const lead = (await db.rpc(owner, "add_lead", [j({ name: "Loan Lead", phone: "9876511111" })])).id;
  await db.rpc(owner, "move_stage", [lead, "proposal", j({ product: "LOAN", amount: 2500000, provider: "HDFC Bank" })]);
  await db.rpc(owner, "move_stage", [lead, "invested", j({ entry_amount: 2500000 })]);

  const s = await db.rpc(owner, "money_summary", [null]);
  assert.equal(Number(s.loans), Number(before.loans) + 2500000);
  assert.equal(Number(s.lumpsum), Number(before.lumpsum), "a loan is not a lumpsum");
  assert.equal(Number(s.premium), Number(before.premium));
  const t = await db.rpc(owner, "today_stats", [false]);
  assert.equal(Number(t.invested_today), 0, "loans stay out of 'invested today'");

  const [inv] = await db.as(owner, (q) => q("select kind, provider from investments_list where lead_id = $1", [lead]));
  assert.deepEqual(inv, { kind: "loan", provider: "HDFC Bank" });
});

test("the company is saved with a proposal, trimmed, and shown on entries", async () => {
  const lead = (await db.rpc(owner, "add_lead", [j({ name: "Health Lead", phone: "9876522222" })])).id;
  await db.rpc(owner, "after_call", [lead, j({ outcome: "invested", product: "HEALTH", amount: 22600, provider: "  Care Health ",
                                              entry_amount: 22600, entry_method: "UPI" })]);
  const [e] = await db.as(owner, (q) => q("select product_code, provider, status from entries_list where lead_id = $1", [lead]));
  assert.deepEqual(e, { product_code: "HEALTH", provider: "Care Health", status: "approved" });

  const p = await db.sql("select public.product('PMS_AKTA') as p");
  assert.equal(p[0].p.name, "Akta Flexi Cap PMS (our own)");
  assert.equal(Number(p[0].p.minAmount), 5000000);
});
