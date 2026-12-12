// The public enquiry form's server side (fix 9). Plain TypeScript with no Deno or Node
// specifics, so the Supabase edge function and the tests run the very same code.
//
// Order of checks: method (405) -> size while reading (413) -> JSON (400) -> honeypot
// (pretend success) -> quick input check (400, not counted) -> rate limits (429) -> save.
// The answer never carries lead data or a phone number.

export type RpcResult = { data: unknown; error: { message: string; code?: string } | null };
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;

export interface EnquiryDeps {
  rpc: Rpc;
  /** TRUST_PROXY=1: count visitors by the first x-forwarded-for address. Otherwise by the socket address. */
  trustProxy: boolean;
  /** The connecting socket's address (Deno.serve's info.remoteAddr.hostname). */
  remoteAddr: string | null;
  maxBodyBytes: number;
  allowOrigin?: string;
}

const json = (status: number, body: unknown, origin?: string) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(origin ? { "access-control-allow-origin": origin, vary: "origin" } : {}),
    },
  });

/** Reads the body but stops as soon as it passes `max` bytes, so a chunked upload (no content-length) cannot get round the cap. */
export async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}

/** Who is asking, for the per-visitor limit. Never the phone number. */
export function visitorKey(req: Request, deps: Pick<EnquiryDeps, "trustProxy" | "remoteAddr">): string {
  if (deps.trustProxy) {
    const first = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim();
    if (first) return "ip:" + first.slice(0, 64);
  }
  return "ip:" + (deps.remoteAddr ?? "unknown").slice(0, 64);
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export async function handleEnquiry(req: Request, deps: EnquiryDeps): Promise<Response> {
  const origin = deps.allowOrigin;
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      ...(origin ? { "access-control-allow-origin": origin, vary: "origin" } : {}),
      "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type, apikey, authorization" } });
  }
  if (req.method !== "POST") return json(405, { error: "Use POST." }, origin);

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > deps.maxBodyBytes) return json(413, { error: "Too large." }, origin);
  const text = await readCapped(req, deps.maxBodyBytes);
  if (text === null) return json(413, { error: "Too large." }, origin);

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch { return json(400, { error: "Please send the form again." }, origin); }

  // Bots fill every field, including this hidden one. Pretend it worked; save nothing.
  if (str(body.website, 50).trim()) return json(200, { ok: true }, origin);

  const name = str(body.name, 80).trim();
  const digits = str(body.phone, 20).replace(/\D/g, "");
  if (name.length < 2) return json(400, { error: "Please enter your name." }, origin);
  if (digits.length < 10) return json(400, { error: "Please enter your mobile number." }, origin);

  const allow = await deps.rpc("enquiry_allow", { p_visitor: visitorKey(req, deps) });
  if (allow.error) return json(500, { error: "Something went wrong. Please try again." }, origin);
  if (allow.data !== "ok") return json(429, { error: "Too many tries. Please try again in a while." }, origin);

  const payload = {
    name, phone: digits,
    who: str(body.who, 40), income: str(body.income, 40),
    wants: Array.isArray(body.wants) ? body.wants.slice(0, 10).map((w) => str(w, 40)) : [],
    wants_other: str(body.wantsOther, 160), question: str(body.question, 600), src: str(body.src, 8),
  };
  const saved = await deps.rpc("enquiry_submit", { p: payload });
  if (saved.error) {
    if (saved.error.code === "P0001") return json(400, { error: saved.error.message }, origin);
    return json(500, { error: "Something went wrong. Please try again." }, origin);
  }
  const first = (saved.data as { first?: string } | null)?.first ?? "";
  return json(200, { ok: true, first }, origin);
}
