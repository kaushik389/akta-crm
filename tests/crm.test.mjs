// Akta Wealth CRM · database and server tests (Sales Kit fixes, section 15).
// Runs on a throwaway Postgres only (see tests/db.mjs). Run: npm run test:db
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { freshDb, codeOf } from "./db.mjs";
import { handleEnquiry } from "../supabase/functions/_shared/enquiry-core.ts";
import { handleDial } from "../supabase/functions/_shared/dial-core.ts";

let db, owner, admin, callerA, callerB, ops, today;
const PHONES = [];                       // every full number used, to prove none leaks
const responses = [];                    // every RPC / view answer, scanned at the end
const phone = (n) => { const p = `98765${String(n).padStart(5, "0")}`; PHONES.push(p); return p; };
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return iso(x); };

const rpc = async (who, fn, args) => { const v = await db.rpc(who, fn, args); responses.push(v); return v; };
const rows = async (who, sql, params) => { const r = await db.as(who, (q) => q(sql, params)); responses.push(r); return r; };
const j = (o) => JSON.stringify(o);
const addLead = async (who, name, n, extra = {}) => (await rpc(who, "add_lead", [j({ name, phone: phone(n), ...extra })])).id;
const stageOf = async (id) => (await db.sql("select stage from leads where id = $1", [id]))[0].stage;

// The edge functions, wired to the test database as the service role (as on Supabase).
const serviceRpc = async (fn, args) => {
  try {
    const keys = Object.keys(args);
    const data = await db.as("service", async (q) =>
      (await q(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as v`,
               keys.map((k) => (typeof args[k] === "object" ? j(args[k]) : args[k]))))[0].v);
    return { data, error: null };
  } catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
};
const enquiryDeps = (over = {}) => ({ rpc: serviceRpc, trustProxy: false, remoteAddr: "10.0.0.1", maxBodyBytes: 20480, ...over });
const post = (body, headers = {}) => new Request("http://x/enquiry", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : j(body) });

before(async () => {
  db = await freshDb("akta_test_crm");
  owner = await db.person("Owner Akta", "owner");
  admin = await db.person("Sales Admin", "admin");
  callerA = await db.person("Riya Patel", "caller");
  callerB = await db.person("Arjun Kansara", "caller");
  ops = await db.person("Ops Desk", "ops", { sells: false });
  today = iso(new Date((await db.sql("select public.local_today() d"))[0].d));
});
after(async () => { await db?.end(); });

// ------------------------------------------------------------------ 1 · role scoping
test("fix 1 · two callers never see or change each other's leads", async () => {
  const la = await addLead(callerA, "Hetal Desai", 1);
  const lb = await addLead(callerB, "Jignesh Patel", 2);

  assert.deepEqual((await rows(callerA, "select id from leads order by id")).map((r) => Number(r.id)), [la]);
  assert.deepEqual((await rows(callerB, "select id from leads order by id")).map((r) => Number(r.id)), [lb]);
  assert.equal((await rows(owner, "select id from leads")).length, 2);
  assert.equal((await rows(admin, "select id from leads")).length, 2);
  assert.equal((await rows(ops, "select id from leads")).length, 0, "ops sees only Proposal/Invested leads");
  assert.equal((await rows(callerA, "select id from leads_list")).length, 1);
  assert.equal((await rows(callerA, "select * from stage_history where lead_id = $1", [lb])).length, 0);

  // Every write on someone else's lead answers 403 (42501).
  assert.equal(await codeOf(db.rpc(callerA, "move_stage", [lb, "talking", "{}"])), "42501");
  assert.equal(await codeOf(db.rpc(callerA, "after_call", [lb, j({ outcome: "no_answer" })])), "42501");
  assert.equal(await codeOf(db.rpc(callerA, "dial_token", [lb, "tel"])), "42501");
  assert.equal(await codeOf(db.rpc(callerA, "set_kyc", [lb, "verified", null])), "42501");
  assert.equal(await codeOf(db.rpc(callerA, "reassign_lead", [lb, callerA])), "42501");
  assert.equal(await codeOf(db.rpc(callerA, "move_stage", [999999, "talking", "{}"])), "42501", "unknown ids look the same as others' ids");

  // No direct table writes, and the private contacts table is closed.
  assert.equal(await codeOf(db.as(callerA, (q) => q("update leads set name = 'x' where id = $1", [la]))), "42501");
  assert.equal(await codeOf(db.as(callerA, (q) => q("insert into leads (name) values ('x')"))), "42501");
  assert.equal(await codeOf(db.as(callerA, (q) => q("select * from lead_contacts"))), "42501");
  assert.equal(await codeOf(db.as(owner, (q) => q("select * from lead_contacts"))), "42501", "even the owner's browser cannot read numbers");
  assert.equal(await codeOf(db.as("anon", (q) => q("select * from leads"))), "42501");
  assert.equal(await codeOf(db.rpc("anon", "add_lead", [j({ name: "Bot", phone: "9999999999" })])), "42501");

  // Ops sees a lead once it reaches Proposal, and its proposal (to process it), but no calls.
  await rpc(callerA, "move_stage", [la, "proposal", j({ product: "MF_SIP", amount: 15000 })]);
  assert.equal((await rows(ops, "select id from leads")).length, 1);
  assert.equal((await rows(ops, "select * from investments")).length, 1);
  assert.equal((await rows(ops, "select * from calls")).length, 0);
  await rpc(ops, "set_kyc", [la, "verified", "Moderately high"]);
  assert.equal((await db.sql("select kyc_status from leads where id = $1", [la]))[0].kyc_status, "verified");

  // Reassigning moves visibility with it.
  await rpc(owner, "reassign_lead", [lb, callerA]);
  assert.equal((await rows(callerB, "select id from leads")).length, 0);
  assert.equal((await rows(callerA, "select id from leads")).length, 2);
  await rpc(owner, "reassign_lead", [lb, callerB]);
});

// ------------------------------------------------------------------ 2 · duplicate check
test("duplicate check · same last 10 digits or same email is refused", async () => {
  await addLead(callerA, "Krupa Naik", 3, { email: "krupa@example.com" });
  assert.equal(await codeOf(db.rpc(callerB, "add_lead", [j({ name: "Krupa N", phone: "+91 98765-00003" })])), "23505");
  assert.equal(await codeOf(db.rpc(callerB, "add_lead", [j({ name: "Krupa N", phone: "0 9876500003" })])), "23505");
  assert.equal(await codeOf(db.rpc(callerB, "add_lead", [j({ name: "Krupa N", email: "KRUPA@example.com" })])), "23505");
  assert.equal(await codeOf(db.rpc(callerB, "add_lead", [j({ name: "No contact", phone: "123" })])), "P0001");
  assert.equal(await codeOf(db.rpc(ops, "add_lead", [j({ name: "Ops lead", phone: phone(4) })])), "42501");
});

// ------------------------------------------------------------------ 3 · import preview
test("fix 10 · import preview counts new, merged (incl. duplicates inside the file) and skipped", async () => {
  const fileRows = [
    { name: "Imp One", phone: "98765 11111" },                 // new
    { name: "Imp One Again", phone: "+91 9876511111" },        // same file, same number -> merged
    { name: "Existing", phone: "9876500001" },                 // already a lead -> merged
    { name: "", phone: "9876522222" },                         // no name -> skipped
    { name: "No Contact", phone: "123" },                      // no usable contact -> skipped
    { name: "Email Only", email: "only@example.com", stage: "Not now" },  // new, parked with a date
    { name: "Sheet Client", phone: "9876533333", stage: "Paid" },        // new; sheet word mapped safely
  ];
  PHONES.push("9876511111", "9876522222", "9876533333");
  const before = (await db.sql("select count(*)::int n from leads"))[0].n;
  const preview = await rpc(owner, "import_preview", [j(fileRows)]);
  assert.deepEqual(preview, { rows: 7, new: 3, merged: 2, skipped: 2 });
  assert.equal((await db.sql("select count(*)::int n from leads"))[0].n, before, "preview writes nothing");
  assert.equal(await codeOf(db.rpc(callerA, "import_preview", [j(fileRows)])), "42501");

  const done = await rpc(owner, "import_commit", [j(fileRows), "december.csv", "Seminar", "Surat seminar Dec", null]);
  assert.deepEqual(done, { rows: 7, new: 3, merged: 2, skipped: 2 });
  assert.equal((await db.sql("select count(*)::int n from leads"))[0].n, before + 3);
  const batch = await db.sql("select * from import_batches order by id desc limit 1");
  assert.equal(batch[0].batch, "Surat seminar Dec");
  const parked = (await db.sql("select stage, next_step, next_step_at from leads where name = 'Email Only'"))[0];
  assert.equal(parked.stage, "not_now");
  assert.equal(iso(parked.next_step_at), addDays(today, 7), "a parked import comes back after the default days");
  assert.equal(await stageOf((await db.sql("select id from leads where name = 'Sheet Client'"))[0].id), "talking");
});

// ------------------------------------------------------------------ 4 · after the call
test("fix 4 · every After the call outcome moves the stage as specified", async () => {
  const mk = async (n) => addLead(callerA, `Outcome ${n}`, 100 + n);
  const after = (id, p) => rpc(callerA, "after_call", [id, j(p)]);
  const bad = (id, p) => codeOf(db.rpc(callerA, "after_call", [id, j(p)]));

  let id = await mk(1); await after(id, { outcome: "interested", seconds: 120, note: "Keen" });
  assert.equal(await stageOf(id), "talking");

  id = await mk(2);
  assert.equal(await bad(id, { outcome: "meeting_fixed" }), "P0001");
  await after(id, { outcome: "meeting_fixed", next_step_at: addDays(today, 2) });
  assert.equal(await stageOf(id), "meeting");
  assert.equal((await db.sql("select next_step from leads where id = $1", [id]))[0].next_step, "Meeting");

  id = await mk(3);
  assert.equal(await bad(id, { outcome: "call_back", next_step: "Call at 6" }), "P0001");
  await after(id, { outcome: "call_back", next_step: "Call at 6 pm", next_step_at: addDays(today, 1) });
  const cb = (await db.sql("select stage, next_step, next_step_by_person_at from leads where id = $1", [id]))[0];
  assert.equal(cb.stage, "new"); assert.equal(cb.next_step, "Call at 6 pm"); assert.ok(cb.next_step_by_person_at);

  id = await mk(4);
  assert.equal(await bad(id, { outcome: "proposal_sent" }), "P0001", "asks the product");
  assert.equal(await bad(id, { outcome: "proposal_sent", product: "NOPE", amount: 1 }), "P0001");
  // fix 3: a product with list amount 0 is still valid; the name/code is the test.
  await after(id, { outcome: "proposal_sent", product: "MF_SIP", amount: 15000 });
  assert.equal(await stageOf(id), "proposal");
  assert.equal((await db.sql("select count(*)::int n from investments where lead_id = $1 and status = 'open'", [id]))[0].n, 1);

  id = await mk(5);
  assert.equal(await bad(id, { outcome: "invested", entry_amount: 5000 }), "P0001", "no open investment: asks the product, never invents one");
  await after(id, { outcome: "invested", product: "MF_SIP", entry_amount: 5000 });
  assert.equal(await stageOf(id), "invested");
  assert.equal((await db.sql("select product_name from investments where lead_id = $1", [id]))[0].product_name, "Mutual fund SIP");

  id = await mk(6);
  assert.equal(await bad(id, { outcome: "not_now" }), "P0001");
  assert.equal(await bad(id, { outcome: "not_now", try_again_on: today }), "P0001");
  await after(id, { outcome: "not_now", try_again_on: addDays(today, 7) });
  const nn = (await db.sql("select stage, next_step, next_step_at from leads where id = $1", [id]))[0];
  assert.equal(nn.stage, "not_now"); assert.equal(nn.next_step, "Call again"); assert.equal(iso(nn.next_step_at), addDays(today, 7));

  id = await mk(7); await after(id, { outcome: "not_interested" }); assert.equal(await stageOf(id), "lost");
  id = await mk(8); await after(id, { outcome: "wrong_number" }); assert.equal(await stageOf(id), "lost");

  id = await mk(9); const r = await after(id, { outcome: "no_answer" });
  assert.equal(await stageOf(id), "new");
  assert.equal((await db.sql("select connected from calls where id = $1", [r.call_id]))[0].connected, false);

  assert.equal(await bad(id, { outcome: "maybe" }), "P0001");
  assert.equal(await bad(id, { outcome: "call_back", next_step: "x", next_step_at: addDays(today, -1) }), "P0001");

  // The note is tied to its call by call_id (not by a time window).
  const notes = await db.sql("select n.call_id, c.lead_id from lead_notes n join calls c on c.id = n.call_id where n.lead_id = $1", [id]);
  assert.equal(notes.length, 1); assert.equal(Number(notes[0].lead_id), id);
  const orphan = await db.sql("select count(*)::int n from lead_notes where outcome not in ('import','enquiry') and call_id is null");
  assert.equal(orphan[0].n, 0);
});

// ------------------------------------------------------------------ 5 · approval ledger
test("fix 5 · investments count only when approved; reject sends the lead back to Proposal", async () => {
  const sum = async () => rpc(owner, "money_summary", [null]);
  const base = await sum();

  const l1 = await addLead(callerB, "Ledger One", 201);
  await rpc(callerB, "move_stage", [l1, "proposal", j({ product: "MF_SIP", amount: 10000 })]);
  const r1 = await rpc(callerB, "move_stage", [l1, "invested", j({ entry_amount: 10000, entry_method: "SIP mandate" })]);
  assert.equal(r1.entry_status, "pending");
  let s = await sum();
  assert.equal(Number(s.sip_per_month), Number(base.sip_per_month), "pending money does not count");
  assert.equal(s.needs_approval, base.needs_approval + 1);

  assert.equal(await codeOf(db.rpc(callerB, "decide_entry", [r1.entry_id, true, ""])), "42501");
  assert.equal(await codeOf(db.rpc(admin, "decide_entry", [r1.entry_id, true, ""])), "42501", "only the configured approver role");
  await rpc(owner, "decide_entry", [r1.entry_id, true, ""]);
  s = await sum();
  assert.equal(Number(s.sip_per_month), Number(base.sip_per_month) + 10000);
  assert.equal((await db.sql("select status from investments where lead_id = $1", [l1]))[0].status, "won");
  assert.equal(await codeOf(db.rpc(owner, "decide_entry", [r1.entry_id, false, "late"])), "P0001", "cannot decide twice");

  const l2 = await addLead(callerB, "Ledger Two", 202);
  await rpc(callerB, "move_stage", [l2, "proposal", j({ product: "PMS", amount: 5000000 })]);
  const r2 = await rpc(callerB, "move_stage", [l2, "invested", j({ entry_amount: 5000000 })]);
  assert.equal(await codeOf(db.rpc(owner, "decide_entry", [r2.entry_id, false, ""])), "P0001", "a reason is required");
  await rpc(owner, "decide_entry", [r2.entry_id, false, "Cheque bounced"]);
  assert.equal(await stageOf(l2), "proposal");
  const h = await db.sql("select note from stage_history where lead_id = $1 order by id desc limit 1", [l2]);
  assert.match(h[0].note, /Cheque bounced/);
  assert.equal((await db.sql("select reason from investment_entries where id = $1", [r2.entry_id]))[0].reason, "Cheque bounced");

  // The owner's own entry is approved at once.
  const l3 = await addLead(owner, "Owner Client", 203);
  const r3 = await rpc(owner, "move_stage", [l3, "invested", j({ product: "MF_LUMPSUM", entry_amount: 200000 })]);
  assert.equal(r3.entry_status, "approved");

  // Months start in the business time zone: last month's approved entry is not this month's.
  const inv = (await db.sql("select id from investments where lead_id = $1", [l3]))[0].id;
  const lastMonthEnd = addDays(iso(new Date((await db.sql("select public.local_month_start() d"))[0].d)), -1);
  await db.sql("insert into investment_entries (investment_id, amount, done_on, status) values ($1, 777, $2, 'approved')", [inv, lastMonthEnd]);
  s = await sum();
  assert.equal(Number(s.lumpsum), Number(base.lumpsum) + 200000);

  // Custom amount badge when a product has a list amount.
  await db.sql(`update app_settings set value = jsonb_set(value, '{products,1,listAmount}', '100000') where key = 'business'`);
  const l4 = await addLead(owner, "Custom Amount", 204);
  await rpc(owner, "move_stage", [l4, "proposal", j({ product: "MF_LUMPSUM", amount: 150000 })]);
  const ci = await rows(owner, "select custom_amount, list_amount from investments_list where lead_id = $1", [l4]);
  assert.equal(ci[0].custom_amount, true); assert.equal(Number(ci[0].list_amount), 100000);
  await db.sql(`update app_settings set value = jsonb_set(value, '{products,1,listAmount}', '0') where key = 'business'`);
});

// ------------------------------------------------------------------ 6 · Today and Not now
test("fix 6 · Today order, and a Not now lead returns on its date", async () => {
  const me = await db.person("Queue Tester", "caller");
  const add = (name, n) => addLead(me, name, n);
  const newLead = await add("Q New", 301);
  const talking = await add("Q Talking", 302); await rpc(me, "move_stage", [talking, "talking", "{}"]);
  const proposal = await add("Q Proposal", 303); await rpc(me, "move_stage", [proposal, "proposal", j({ product: "ELSS", amount: 2000 })]);
  const dueToday = await add("Q Due", 304); await db.sql("update leads set next_step = 'Call', next_step_at = $2 where id = $1", [dueToday, today]);
  const overdue = await add("Q Overdue", 305); await db.sql("update leads set next_step = 'Call', next_step_at = $2 where id = $1", [overdue, addDays(today, -3)]);
  const parked = await add("Q Parked", 306); await rpc(me, "after_call", [parked, j({ outcome: "not_now", try_again_on: addDays(today, 7) })]);
  const lost = await add("Q Lost", 307); await rpc(me, "move_stage", [lost, "lost", "{}"]);

  let q = await rows(me, "select lead_id, tag, days_overdue from today_queue(false)");
  assert.deepEqual(q.map((r) => Number(r.lead_id)), [overdue, dueToday, proposal, newLead, talking]);
  assert.equal(q[0].days_overdue, 3);
  assert.ok(!q.some((r) => Number(r.lead_id) === parked), "Not now is hidden until its date");

  await db.sql("update leads set next_step_at = $2 where id = $1", [parked, today]);   // the date arrives
  q = await rows(me, "select lead_id, tag from today_queue(false)");
  assert.equal(q.find((r) => Number(r.lead_id) === parked)?.tag, "due_today");

  // Other callers' leads never appear; managers see the team only when asking for it.
  assert.equal((await rows(callerA, "select * from today_queue(true)")).filter((r) => [overdue, newLead].includes(Number(r.lead_id))).length, 0);
  assert.ok((await rows(owner, "select * from today_queue(true)")).some((r) => Number(r.lead_id) === overdue));

  // Today's numbers.
  const st = await rpc(me, "today_stats", [false]);
  assert.equal(st.calls, 1); assert.equal(st.target, 40);

  // Stuck leads (from IPC): unmoved for 2+ working days.
  await db.sql("update leads set stage_changed_at = now() - interval '6 days' where id = $1", [talking]);
  const stuck = await rows(me, "select lead_id from stuck_leads(false)");
  assert.ok(stuck.some((r) => Number(r.lead_id) === talking));
  assert.ok(!stuck.some((r) => Number(r.lead_id) === newLead));
});

// ------------------------------------------------------------------ 7 · Call and WhatsApp
test("fix 8 · Call and WhatsApp redirect on the server; the browser never gets the number", async () => {
  const id = await addLead(callerA, "Dial Test", 401);
  const tok = (await rpc(callerA, "dial_token", [id, "tel"])).token;
  let res = await handleDial(new Request(`http://x/dial?t=${tok}`), { rpc: serviceRpc });
  assert.equal(res.status, 302); assert.equal(res.headers.get("location"), "tel:+919876500401");
  res = await handleDial(new Request(`http://x/dial?t=${tok}`), { rpc: serviceRpc });
  assert.equal(res.status, 410, "a token works once");

  const wa = (await rpc(callerA, "dial_token", [id, "wa"])).token;
  res = await handleDial(new Request(`http://x/dial?t=${wa}`), { rpc: serviceRpc });
  assert.equal(res.headers.get("location"), "https://wa.me/919876500401");

  const old = (await rpc(callerA, "dial_token", [id, "tel"])).token;
  await db.sql("update dial_tokens set created_at = now() - interval '3 minutes' where token = $1", [old]);
  assert.equal((await handleDial(new Request(`http://x/dial?t=${old}`), { rpc: serviceRpc })).status, 410);
  assert.equal((await handleDial(new Request(`http://x/dial?t=nope`), { rpc: serviceRpc })).status, 400);
  assert.equal((await handleDial(new Request(`http://x/dial?t=${old}`, { method: "POST" }), { rpc: serviceRpc })).status, 405);
  assert.equal(await codeOf(db.rpc(callerA, "consume_dial_token", [tok])), "42501", "only the server may read a token");
  assert.equal((await rows(callerA, "select phone_last4 from leads_list where id = $1", [id]))[0].phone_last4, "0401");
});

// ------------------------------------------------------------------ 8 · enquiry form limits
test("fix 9 · enquiry form: 405, 413 while reading, 400, honeypot, 429 per visitor and per day", async () => {
  assert.equal((await handleEnquiry(new Request("http://x/enquiry"), enquiryDeps())).status, 405);

  // Chunked body with no content-length header, over 20 KB.
  const big = new ReadableStream({ start(c) { for (let i = 0; i < 30; i++) c.enqueue(new TextEncoder().encode("x".repeat(1024))); c.close(); } });
  const chunked = new Request("http://x/enquiry", { method: "POST", body: big, duplex: "half" });
  assert.equal(chunked.headers.get("content-length"), null);
  assert.equal((await handleEnquiry(chunked, enquiryDeps())).status, 413);

  assert.equal((await handleEnquiry(post("{not json"), enquiryDeps())).status, 400);
  assert.equal((await handleEnquiry(post({ name: "A", phone: "9876512345" }), enquiryDeps())).status, 400);
  const badPattern = await handleEnquiry(post({ name: "Bad Number", phone: "5123456789" }), enquiryDeps({ remoteAddr: "10.9.9.9" }));
  assert.equal(badPattern.status, 400, "the configured phone check runs on the server");

  const leadsBefore = (await db.sql("select count(*)::int n from leads"))[0].n;
  const trap = await handleEnquiry(post({ name: "Bot", phone: "9876512345", website: "spam.example" }), enquiryDeps());
  assert.equal(trap.status, 200);
  assert.equal((await db.sql("select count(*)::int n from leads"))[0].n, leadsBefore, "honeypot saves nothing");

  // Five a hour per visitor, counted by socket address; x-forwarded-for is ignored without TRUST_PROXY.
  const visitor = enquiryDeps({ remoteAddr: "10.1.1.1" });
  for (let i = 0; i < 5; i++) {
    const r = await handleEnquiry(post({ name: `Visitor ${i}`, phone: phone(500 + i), wants: ["sip", "tax"], src: "ig" }, { "x-forwarded-for": `1.2.3.${i}` }), visitor);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.deepEqual(Object.keys(body).sort(), ["first", "ok"]);
    responses.push(body);
  }
  const sixth = await handleEnquiry(post({ name: "Visitor Six", phone: phone(506) }, { "x-forwarded-for": "9.9.9.9" }), visitor);
  assert.equal(sixth.status, 429);
  assert.equal((await handleEnquiry(post({ name: "Other Person", phone: phone(507) }), enquiryDeps({ remoteAddr: "10.2.2.2" }))).status, 200);

  // With TRUST_PROXY=1 the first x-forwarded-for address is the visitor.
  const proxied = enquiryDeps({ trustProxy: true, remoteAddr: "10.1.1.1" });
  assert.equal((await handleEnquiry(post({ name: "Behind Proxy", phone: phone(508) }, { "x-forwarded-for": "203.0.113.7, 10.1.1.1" }), proxied)).status, 200);

  // The new lead: owned by the inbound owner (admin), options turned into products and a note.
  const made = (await db.sql("select l.owner_id, l.products_interest, l.source from leads l join lead_contacts c on c.lead_id = l.id where c.phone10 = $1", [phone(500).slice(-10)]))[0];
  assert.equal(made.owner_id, admin); assert.equal(made.source, "Instagram");
  assert.deepEqual([...made.products_interest].sort(), ["ELSS", "MF_SIP"]);
  assert.equal((await db.sql("select count(*)::int n from lead_alerts where user_id = $1", [admin]))[0].n >= 1, true);

  // A repeat number adds a note to the existing lead, never a second lead.
  const n0 = (await db.sql("select count(*)::int n from leads"))[0].n;
  assert.equal((await handleEnquiry(post({ name: "Hetal Again", phone: "9876500001", question: "SIP for my son?" }), enquiryDeps({ remoteAddr: "10.3.3.3" }))).status, 200);
  assert.equal((await db.sql("select count(*)::int n from leads"))[0].n, n0);

  // 300 a day for everyone together.
  await db.sql("insert into enquiry_hits (visitor) select 'ip:bulk' from generate_series(1, 300)");
  assert.equal((await handleEnquiry(post({ name: "Late Comer", phone: phone(509) }), enquiryDeps({ remoteAddr: "10.4.4.4" }))).status, 429);

  // The public page's options carry no lead data and no product mapping.
  const cfg = await db.rpc("anon", "public_enquiry_config", []);
  assert.equal(cfg.company.name, "Akta Wealth");
  assert.ok(cfg.helpOptions.every((o) => !("products" in o)));
  assert.equal(await codeOf(db.rpc("anon", "enquiry_submit", [j({ name: "Direct", phone: "9876512345" })])), "42501");
});

// ------------------------------------------------------------------ 9 · nothing leaks
test("fix 8 · no response holds a phone number or email", async () => {
  // Read every screen's data as the owner (who sees the most) and add it to what was collected.
  for (const v of ["leads_list", "investments_list", "entries_list", "lead_notes", "stage_history", "calls", "profiles"])
    await rows(owner, `select * from ${v}`);
  await rows(owner, "select * from today_queue(true)");
  await rows(owner, "select * from stuck_leads(true)");
  const all = JSON.stringify(responses);
  const leaked = [...new Set(PHONES)].filter((p) => all.includes(p) || all.includes(p.slice(-10)));
  assert.deepEqual(leaked, []);
  assert.ok(!/[A-Za-z0-9._%+-]+@example\.com/i.test(all), "no email in any response");
  assert.ok(responses.length > 50, "the scan covered the whole run");
});

test('hardening: functions and tables added later start closed to the browser', async () => {
  const db = await freshDb('akta_test_hardening');
  try {
    await db.sql(`create function public.zz_new() returns int language sql as $$ select 1 $$;
                  create table public.zz_new_t (id int);`);
    const r = await db.sql(`select has_function_privilege('anon', 'public.zz_new()', 'execute') a,
                                   has_function_privilege('authenticated', 'public.zz_new()', 'execute') b,
                                   has_function_privilege('service_role', 'public.zz_new()', 'execute') s,
                                   has_table_privilege('anon', 'public.zz_new_t', 'select') t,
                                   has_table_privilege('authenticated', 'public.zz_new_t', 'select') u`);
    assert.deepEqual(r[0], { a: false, b: false, s: true, t: false, u: false });
  } finally { await db.end(); }
});
