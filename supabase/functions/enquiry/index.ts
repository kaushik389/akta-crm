// Supabase edge function: POST /functions/v1/enquiry (public, no sign-in).
// Deploy with --no-verify-jwt. Set TRUST_PROXY=1 in the function's secrets: on Supabase the
// socket address is the platform's own gateway, which puts the visitor in x-forwarded-for.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handleEnquiry } from "../_shared/enquiry-core.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

Deno.serve((req, info) =>
  handleEnquiry(req, {
    rpc: async (fn, args) => {
      const { data, error } = await db.rpc(fn, args);
      return { data, error: error ? { message: error.message, code: error.code } : null };
    },
    trustProxy: Deno.env.get("TRUST_PROXY") === "1",
    remoteAddr: (info.remoteAddr as Deno.NetAddr | undefined)?.hostname ?? null,
    maxBodyBytes: Number(Deno.env.get("ENQUIRY_MAX_BYTES") ?? 20480),
    allowOrigin: Deno.env.get("ENQUIRY_ALLOW_ORIGIN") ?? undefined,
  }),
);
