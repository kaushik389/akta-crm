// Supabase edge function: POST /functions/v1/invite (Team screen → Add).
// Deploy WITH JWT verification: only a signed-in owner or admin gets past prepare_invite.
// Only the CRM's own address may call it; INVITE_ALLOW_ORIGIN overrides it (for example a custom domain).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handleInvite } from "../_shared/invite-core.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const err = (e: { message: string; code?: string } | null) => (e ? { message: e.message, code: e.code } : null);

Deno.serve((req) =>
  handleInvite(req, {
    allowOrigin: Deno.env.get("INVITE_ALLOW_ORIGIN") ?? "https://akta-crm.vercel.app",
    userRpc: async (jwt, fn, args) => {
      const asUser = createClient(URL_, ANON, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });
      const { data, error } = await asUser.rpc(fn, args);
      return { data, error: err(error) };
    },
    rpc: async (fn, args) => {
      const { data, error } = await admin.rpc(fn, args);
      return { data, error: err(error) };
    },
    createUser: async (email, password, fullName) => {
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } });
      return { id: data?.user?.id, error: error?.message };
    },
  }),
);
