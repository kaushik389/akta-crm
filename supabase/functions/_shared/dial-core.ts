// Call and WhatsApp buttons (fix 8). The browser holds only a one-time token from the
// dial_token() database function and opens /functions/v1/dial?t=<token>. This answers
// with a 302 redirect to tel: or wa.me. No JSON response ever carries the number.
import type { Rpc } from "./enquiry-core.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const page = (status: number, text: string) =>
  new Response(`<!doctype html><meta name="viewport" content="width=device-width"><p style="font-family:sans-serif;padding:24px">${text}</p>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });

export async function handleDial(req: Request, deps: { rpc: Rpc }): Promise<Response> {
  if (req.method !== "GET") return page(405, "Use the Call button in the CRM.");
  const t = new URL(req.url).searchParams.get("t") ?? "";
  if (!UUID.test(t)) return page(400, "This link is not valid. Go back and tap Call again.");
  const r = await deps.rpc("consume_dial_token", { p_token: t });
  if (r.error) return page(500, "Something went wrong. Go back and try again.");
  const d = r.data as { kind: "tel" | "wa"; phone10: string; country_code: string } | null;
  if (!d || !d.phone10) return page(410, "This link has expired. Go back and tap Call again.");
  const cc = String(d.country_code ?? "").replace(/\D/g, "");
  const target = d.kind === "wa" ? `https://wa.me/${cc}${d.phone10}` : `tel:+${cc}${d.phone10}`;
  return new Response(null, { status: 302, headers: { location: target, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
