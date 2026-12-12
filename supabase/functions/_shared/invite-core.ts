// Team screen → "Add": creates a staff member's sign-in without email (Supabase's built-in
// mailer only reaches the project's own team, so invite emails would not arrive).
//   1. prepare_invite, as the signed-in manager: checks who may add whom, saves the email.
//   2. creates the sign-in with a one-time temporary password (service role).
//   3. finish_invite (service role): switches it on with the role, branch and designation.
// The temporary password is shown once to the person who pressed Add; the new person must
// set their own the first time they sign in.
import type { Rpc, RpcResult } from "./enquiry-core.ts";

export interface InviteDeps {
  userRpc: (jwt: string, fn: string, args: Record<string, unknown>) => Promise<RpcResult>;
  rpc: Rpc;
  createUser: (email: string, password: string, fullName: string) => Promise<{ id?: string; error?: string }>;
  allowOrigin: string;
  randomBytes?: (n: number) => Uint8Array;
}

const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/l/I
export function tempPassword(bytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const out: string[] = [];
  while (out.length < 12) for (const b of bytes(24)) if (b < 4 * ALPHABET.length && out.length < 12) out.push(ALPHABET[b % ALPHABET.length]);
  return `${out.slice(0, 4).join("")}-${out.slice(4, 8).join("")}-${out.slice(8).join("")}`;
}

const STATUS: Record<string, number> = { "42501": 403, "23505": 409, P0001: 400, P0002: 404, "22P02": 400 };

export async function handleInvite(req: Request, deps: InviteDeps): Promise<Response> {
  const cors = {
    "access-control-allow-origin": deps.allowOrigin,
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
    vary: "origin",
  };
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json(405, { error: "Use the Team screen." });
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json(401, { error: "Sign in first." });

  const text = await req.text();
  if (text.length > 4096) return json(413, { error: "Too long." });
  let body: Record<string, unknown>;
  try { body = JSON.parse(text || "{}"); } catch { return json(400, { error: "Not valid JSON." }); }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return json(400, { error: "Not valid JSON." });

  const prep = await deps.userRpc(jwt, "prepare_invite", { p: body });
  if (prep.error) return json(STATUS[prep.error.code ?? ""] ?? 500, { error: prep.error.message });
  const p = prep.data as { linked: boolean; roster_id: number; full_name: string; email: string };
  if (p.linked) return json(200, { linked: true, full_name: p.full_name, email: p.email });

  const password = tempPassword(deps.randomBytes);
  const u = await deps.createUser(p.email, password, p.full_name);
  if (!u.id) {
    const already = /already|registered|exists/i.test(u.error ?? "");
    return json(already ? 409 : 500, { error: already ? "That email already has a sign-in. Ask them to sign in, then set their role here." : "Could not create the sign-in. Try again." });
  }
  const fin = await deps.rpc("finish_invite", { p_roster: p.roster_id, p_user: u.id });
  if (fin.error) return json(500, { error: "The sign-in was made but not switched on. Switch it on in Team." });
  return json(200, { linked: false, full_name: p.full_name, email: p.email, temp_password: password });
}
