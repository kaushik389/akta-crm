// Demo data for the local test stack ONLY. Every person and number here is made up.
// Never run this against the real Supabase project.
import { randomUUID } from "node:crypto";

export const DEMO_PASSWORD = "demo-pass-1";

// Demo staff use the real team's names so the screens read naturally; their emails stay @akta.test.
export const PEOPLE = [
  { key: "owner",  email: "owner@akta.test",  name: "Kaushik Patel", role: "owner" },   // first sign-in → owner
  { key: "admin",  email: "admin@akta.test",  name: "Rakshit Joshi", role: "admin" },
  { key: "riya",   email: "riya@akta.test",   name: "Riya Pabari",   role: "caller" },
  { key: "arjun",  email: "arjun@akta.test",  name: "Hiral Desai",   role: "caller" },
  { key: "ops",    email: "ops@akta.test",    name: "Drashti Kamli", role: "ops" },
  { key: "newbie", email: "new@akta.test",    name: "Dev Desai",     role: "caller", pending: true },
];

// [name, owner, stage, heat, products, city, source, nextStep, nextIn(days, null = none), createdAgo, stageAgo, contactedAgo]
const LEADS = [
  ["Hetal Desai", "riya", "proposal", "hot", ["MF_SIP", "TERM"], "Adajan, Surat", "Instagram", "Send SIP mandate link", -2, 12, 3, 3],
  ["Jignesh & Komal Patel", "riya", "talking", "warm", ["HEALTH"], "Navsari", "Referral", "Compare family floater ₹10L vs ₹25L", -1, 9, 5, 2],
  ["Mehul Shah", "owner", "meeting", "hot", ["PMS"], "Vesu, Surat", "Referral", "Confirm 4 pm meeting", 0, 20, 2, 1],
  ["Krupa Naik", "riya", "talking", null, ["ELSS"], "Valsad", "Investor seminar", "Tax-saving query before March", 0, 15, 6, 7],
  ["Dr. Nirav Mehta", "owner", "proposal", "hot", ["SIF", "MF_LUMPSUM"], "Athwa, Surat", "Referral", "Ask for KYC documents", 2, 25, 2, 2],
  ["Parth Chauhan", "arjun", "talking", "cold", ["MF_SIP"], "Bardoli", "Facebook", "", null, 14, 4, 4],
  ["Bhavna Rana", "arjun", "meeting", "warm", ["MF_SIP", "TERM"], "Bharuch", "Website", "", null, 18, 3, 3],
  ["Sanjay Gandhi", "arjun", "new", null, ["TERM"], "Surat", "Referral", "", null, 2, 2, null],
  ["Tejal Parmar", "riya", "new", null, ["ELSS"], "Navsari", "Investor seminar", "", null, 1, 1, null],
  ["Amit Thakkar", "owner", "invested", null, ["AIF"], "Piplod, Surat", "Referral", "", null, 60, 2, 2],
  ["Pooja Vyas", "riya", "invested", null, ["MF_SIP", "HEALTH"], "Vapi", "Instagram", "", null, 40, 4, 4],
  ["Rakesh Soni", "arjun", "not_now", null, ["MF_SIP"], "Ankleshwar", "Facebook", "Call again", 24, 30, 6, 6],
  ["Nisha Kapadia", "riya", "not_now", null, ["HEALTH"], "Surat", "Website", "Call again", 8, 22, 10, 10],
  ["Vipul Rathod", "arjun", "lost", null, ["MF_LUMPSUM"], "Bharuch", "Website", "", null, 35, 12, 12],
  ["Kunal Bhatt", "riya", "talking", "warm", ["MF_SIP"], "Adajan, Surat", "Instagram", "Share 3-fund SIP plan", 1, 6, 1, 1],
  ["Rohan Parekh", "owner", "talking", "hot", ["HEALTH", "TERM"], "Ghod Dod Road, Surat", "Referral", "Send health cover quotes", 0, 30, 3, 1],
  ["Meera Chokshi", "arjun", "new", null, ["MF_SIP"], "Valsad", "SIP calculator", "", null, 0, 0, null],
  ["Harsh Vora", "arjun", "meeting", "warm", ["MF_LUMPSUM"], "Navsari", "Investor seminar", "Office meeting with father", 3, 10, 1, 1],
  ["Falguni Trivedi", "riya", "proposal", "warm", ["ELSS"], "Vapi", "Website", "Follow up on ELSS proposal", -1, 16, 5, 5],
  ["Yash Sheth", "arjun", "talking", null, ["MF_SIP"], "Surat", "Instagram", "", null, 8, 3, 3],
  ["Dipika Solanki", "riya", "new", null, ["HEALTH"], "Bardoli", "Facebook", "", null, 3, 3, null],
  ["Chintan Modi", "owner", "new", null, ["PMS", "AIF"], "Vesu, Surat", "Referral", "", null, 1, 1, null],
  ["Alpesh Prajapati", "arjun", "proposal", "hot", ["MF_SIP"], "Ankleshwar", "Referral", "Collect cancelled cheque", 1, 9, 2, 2],
  ["Jayesh Dholakia", "riya", "lost", null, ["TERM"], "Surat", "Facebook", "", null, 28, 9, 9],
  ["Neha Agarwal", "arjun", "invested", null, ["MF_LUMPSUM"], "City Light, Surat", "Website", "", null, 21, 1, 1],
];

const PHONE_BASE = 9898000000;

export async function seedDemo(db) {
  const ids = {};
  for (const p of PEOPLE) {
    const id = randomUUID();
    await db.sql("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)",
                 [id, p.email, JSON.stringify({ full_name: p.name })]);
    if (!p.pending) await db.sql("update public.profiles set role = $2, is_active = true where id = $1", [id, p.role]);
    ids[p.key] = id;
  }

  const today = (await db.sql("select public.local_today()::text d"))[0].d;
  const day = (n) => { const d = new Date(today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const leadIds = {};

  let i = 0;
  for (const [name, owner, stage, heat, products, city, source, next, nextIn, createdAgo, stageAgo, contactedAgo] of LEADS) {
    i++;
    const { id } = await db.rpc(ids.owner, "add_lead", [{ name, phone: String(PHONE_BASE + i * 137), city, source, products, owner_id: ids[owner] }]);
    leadIds[name] = id;
    const who = ids[owner];
    if (stage === "talking" || stage === "meeting") await db.rpc(who, "move_stage", [id, "talking", {}]);
    if (stage === "meeting") await db.rpc(who, "move_stage", [id, "meeting", {}]);
    if (stage === "proposal") {
      const amt = { MF_SIP: 15000, SIF: 2500000, ELSS: 5000 }[products[0]] ?? 10000;
      await db.rpc(who, "move_stage", [id, "talking", {}]);
      await db.rpc(who, "move_stage", [id, "proposal", { product: products[0], amount: amt, note: "Sent plan on WhatsApp" }]);
    }
    if (stage === "not_now") await db.rpc(who, "move_stage", [id, "not_now", { try_again_on: day(nextIn), note: "Busy till next month" }]);
    if (stage === "lost") await db.rpc(who, "move_stage", [id, "lost", { note: "Went with bank RM" }]);

    await db.sql(`update public.leads set heat = $2, next_step = $3, next_step_at = $4::date,
                    created_at = now() - make_interval(days => $5), stage_changed_at = now() - make_interval(days => $6),
                    last_contact_at = case when $7::int is null then null else now() - make_interval(days => $7::int) end,
                    last_contact_how = case when $7::int is null then '' else 'Call' end
                  where id = $1`,
                 [id, heat, next, nextIn == null ? null : day(nextIn), createdAgo, stageAgo, contactedAgo]);
    await db.sql("update public.stage_history set at = now() - make_interval(days => $2) where lead_id = $1 and stage = 'new'", [id, createdAgo]);
  }

  // Money: approved and waiting for approval.
  const L = (n) => leadIds[n];
  await db.rpc(ids.owner, "move_stage", [L("Amit Thakkar"), "invested", { product: "AIF", entry_amount: 10000000, entry_method: "Cheque", note: "Cat III AIF" }]);
  await db.rpc(ids.riya, "move_stage", [L("Pooja Vyas"), "invested", { product: "MF_SIP", entry_amount: 8000, entry_method: "Mandate" }]);
  await db.rpc(ids.owner, "decide_entry", [(await db.sql("select id from public.investment_entries where status='pending' order by id desc limit 1"))[0].id, true, ""]);
  await db.rpc(ids.riya, "after_call", [L("Pooja Vyas"), { outcome: "invested", product: "HEALTH", amount: 22600, entry_amount: 22600, entry_method: "UPI", note: "Family floater paid" }]);
  await db.rpc(ids.arjun, "move_stage", [L("Neha Agarwal"), "invested", { product: "MF_LUMPSUM", entry_amount: 500000, entry_method: "NEFT" }]);
  // The back office has already processed the AIF; the rest wait for it.
  const [aif] = await db.sql("select e.id from public.investment_entries e join public.investments i on i.id = e.investment_id where i.lead_id = $1", [L("Amit Thakkar")]);
  await db.rpc(ids.ops, "process_entry", [aif.id, { status: "done", ref: "AIF-APP-20412", note: "Units allotted" }]);

  // A day of calling for Riya (today's numbers) and a few for others.
  const callsToday = [
    ["Hetal Desai", 382, true], ["Kunal Bhatt", 240, true], ["Krupa Naik", 0, false], ["Jignesh & Komal Patel", 410, true],
    ["Tejal Parmar", 0, false], ["Dipika Solanki", 95, true], ["Falguni Trivedi", 180, true], ["Pooja Vyas", 300, true],
    ["Nisha Kapadia", 0, false], ["Kunal Bhatt", 60, true], ["Hetal Desai", 0, false], ["Krupa Naik", 120, true],
  ];
  let m = 9 * 60 + 50;
  for (const [n, secs, conn] of callsToday) {
    m += 17;
    await db.sql(`insert into public.calls (lead_id, user_id, at, seconds, connected, outcome, source, status)
                  values ($1, $2, public.day_start(public.local_today()) + make_interval(mins => $3), $4, $5, $6, 'crm', 'done')`,
                 [L(n), ids.riya, m, secs, conn, conn ? "interested" : "no_answer"]);
  }
  await db.sql(`insert into public.lead_notes (lead_id, by_user, outcome, note, created_at)
                values ($1, $2, 'meeting_fixed', 'Meeting at office with husband', now()), ($3, $2, 'meeting_fixed', 'Home visit', now())`,
               [L("Jignesh & Komal Patel"), ids.riya, L("Kunal Bhatt")]);

  // Notes for the profile timeline.
  const notes = [
    ["Hetal Desai", "riya", "interested", "Saving for son Aarav's education. Liked the ₹15,000 SIP split across 3 funds. Will start once husband agrees. Compared with bank FD.", 9, ["Child goal", "Compared to FD", "Spouse decides"]],
    ["Hetal Desai", "riya", "meeting_fixed", "Office meeting with Kunal (husband). 45 min.", 6, []],
    ["Mehul Shah", "owner", "interested", "Wants ₹75L in PMS, currently with a bank PMS. Unhappy with fees.", 4, []],
    ["Jignesh & Komal Patel", "riya", "call_back", "Asked for family floater comparison. Two kids.", 2, ["Price concern"]],
    ["Parth Chauhan", "arjun", "interested", "Thinking about ₹3,000 SIP. Not sure yet.", 4, []],
  ];
  for (const [n, who, outcome, note, ago, tags] of notes)
    await db.sql(`insert into public.lead_notes (lead_id, by_user, outcome, note, tags, created_at)
                  values ($1, $2, $3, $4, $5, now() - make_interval(days => $6))`, [L(n), ids[who], outcome, note, tags, ago]);

  // An enquiry from the website form, and attendance.
  await db.as("service", (q) => q("select public.enquiry_submit($1)", [{ name: "Dhruvi Joshi", phone: "9825012345", who: "salaried", income: "50k_1l",
    wants: ["sip", "child"], question: "Want to start SIP for my daughter's education", src: "ig" }]));
  await db.sql(`update public.leads set city = 'Vapi', created_at = now() - interval '40 minutes' where name = 'Dhruvi Joshi'`);
  for (const k of ["owner", "admin", "riya", "ops"])
    await db.sql(`insert into public.attendance (user_id, day, check_in_at, place) values ($1, public.local_today(),
                  public.day_start(public.local_today()) + interval '9 hours 41 minutes' + make_interval(mins => $2), 'Surat office')`,
                 [ids[k], k.length]);
  return { ids, leadIds };
}
