# Akta Wealth CRM

Sales and client CRM for Akta Wealth (mutual funds, insurance, PMS, AIF, SIF), South Gujarat.
Stack: Supabase (Postgres, Auth, Storage, Edge Functions; Mumbai region) + React web app on Vercel.

## What is here (Phase 1 foundation)

| Path | What it is |
|---|---|
| `config/business.json` | **The one settings file**: company, ARN, products with their partner companies, time zone, +91, phone check, enquiry options (EN/ગુજ/हिं), call target, monthly goals, approver role. |
| `supabase/migrations/…01_core_tables.sql` | Tables and who-sees-what (row level security). Phone numbers live in `lead_contacts`, which no browser can read. |
| `supabase/migrations/…02_actions.sql` | Every write: add lead, move stage, after the call, record / approve / reject investment, import, KYC, check-in, dial token, enquiry. |
| `supabase/migrations/…03_views_and_access.sql` | Leads list (priority sort), investments with approved totals, Today list, today's numbers, stuck leads, grants. |
| `supabase/functions/dial` | Call / WhatsApp: one-time token → 302 to `tel:` or `wa.me`. |
| `supabase/functions/enquiry` | Public enquiry form: 20 KB cap while reading, honeypot, 5/hour per visitor, 300/day. |
| `supabase/migrations/…04_hardening.sql` | New functions and tables start closed to the browser. |
| `supabase/migrations/…05_team_and_edits.sql` | First sign-in becomes owner, later ones wait for approval; Team changes; edit lead; notes; alerts. |
| `supabase/migrations/…06_products_and_loans.sql` | Loans as their own total (not counted as investment) and the company on each proposal (Bajaj Life, Care Health, HDFC ERGO...). |
| `src/` | The web app: Today, Leads (table and board), lead profile, After the call, Investments, Import, Team, check-in, public `/enquiry`. |
| `dev/` | A local copy with demo data, for trying the screens (never your real database). |
| `tests/` | Tests on a throwaway Postgres. |

## Adding staff

1. Supabase → Authentication → Users → **Invite user**, enter their email.
2. They open the email and sign in. The **first person ever** to sign in becomes owner; everyone after shows in **Team** as *Waiting*.
3. In Team, pick their role and press **Switch on**. Until then they see nothing.

## Try the screens locally (demo data)

Needs Postgres 16 and PostgREST on the machine. Starts a throwaway database with demo leads, a stand-in for Supabase Auth, and the real edge-function code:

```bash
npm run dev:stack
```

In a second terminal:

```bash
npm run dev
```

Open http://localhost:5173 and sign in as `owner@akta.test`, `riya@akta.test` (caller), `ops@akta.test` (back office) or `new@akta.test` (waiting). The password for all of them is `demo-pass-1`. Phone numbers in the demo are made up.


## Roles

| Role | Sees |
|---|---|
| owner | Everything. Approves investments recorded by others. |
| admin | Everything. Owns new enquiry-form leads. Cannot approve (change `sales.approverRoles`). |
| caller | Only their own leads, calls and numbers. |
| ops | Leads at Proposal or Invested, for KYC and paperwork. No money, no calls. |

## Run the tests

Needs a throwaway Postgres 16 (never a real database):

```bash
npm install
```

```bash
TEST_DATABASE_URL=postgres://postgres@localhost:54329/postgres npm run test:db
```

## Change a setting

Edit `config/business.json`, then:

```bash
npm run settings
```

That regenerates `supabase/seed/settings.sql`; apply it to the database.

## Deploying the edge functions (later)

- Deploy `dial` and `enquiry` with `--no-verify-jwt` (the token / public form are their own checks).
- Set `TRUST_PROXY=1` on `enquiry`: on Supabase the socket address is the platform gateway, and the visitor's address is in `x-forwarded-for`.
- Keys go in Supabase secrets or `.env`, never in code or chat. See `.env.example`.
