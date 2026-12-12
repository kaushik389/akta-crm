# Akta Wealth CRM

Sales and client CRM for Akta Wealth (mutual funds, insurance, PMS, AIF, SIF), South Gujarat.
Stack: Supabase (Postgres, Auth, Storage, Edge Functions; Mumbai region) + React web app on Vercel.

## What is here (Phase 1 foundation)

| Path | What it is |
|---|---|
| `config/business.json` | **The one settings file**: company, ARN, products, time zone, +91, phone check, enquiry options (EN/ગુજ/हिं), call target, monthly goals, approver role. |
| `supabase/migrations/…01_core_tables.sql` | Tables and who-sees-what (row level security). Phone numbers live in `lead_contacts`, which no browser can read. |
| `supabase/migrations/…02_actions.sql` | Every write: add lead, move stage, after the call, record / approve / reject investment, import, KYC, check-in, dial token, enquiry. |
| `supabase/migrations/…03_views_and_access.sql` | Leads list (priority sort), investments with approved totals, Today list, today's numbers, stuck leads, grants. |
| `supabase/functions/dial` | Call / WhatsApp: one-time token → 302 to `tel:` or `wa.me`. |
| `supabase/functions/enquiry` | Public enquiry form: 20 KB cap while reading, honeypot, 5/hour per visitor, 300/day. |
| `src/lib/csv.ts` | CSV reading for Import (column detection). |
| `tests/` | Tests on a throwaway Postgres. |

Screens are not built yet: they wait for approval of the UI mockups.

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
