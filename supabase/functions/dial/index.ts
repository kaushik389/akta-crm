// Supabase edge function: GET /functions/v1/dial?t=<token> -> 302 to tel: or wa.me.
// Deploy with --no-verify-jwt: the one-time token (2 minutes, single use) is the proof.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handleDial } from "../_shared/dial-core.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

Deno.serve((req) =>
  handleDial(req, {
    rpc: async (fn, args) => {
      const { data, error } = await db.rpc(fn, args);
      return { data, error: error ? { message: error.message, code: error.code } : null };
    },
  }),
);
