import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { cfg } from "@/lib/config";
import { Button, Field, Input } from "@/components/ui";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "link">("password");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); setBusy(true);
    const addr = email.trim().toLowerCase();
    const { error } = mode === "password"
      ? await supabase.auth.signInWithPassword({ email: addr, password })
      : await supabase.auth.signInWithOtp({ email: addr, options: { shouldCreateUser: false, emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (error) setMsg({ ok: false, text: /invalid/i.test(error.message) ? "That email and password do not match." : error.message });
    else if (mode === "link") setMsg({ ok: true, text: "Check your email for a sign-in link." });
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_520px]">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-navy p-12 text-white lg:flex">
        <img src="/brand/akta-logo-white.png" alt={cfg.company.name} className="w-[220px]" />
        <div>
          <div className="text-[34px] font-extrabold leading-tight tracking-tight">Call the right person,<br />at the right time.</div>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-[#D3CFEA]">Leads, calls, investments and client follow-ups for the {cfg.company.name} team in {cfg.company.region}.</p>
        </div>
        <div className="text-[11.5px] text-navy-ink">AMFI-registered Mutual Fund Distributor · {cfg.company.arn}</div>
        <div className="pointer-events-none absolute -right-24 -top-24 size-[420px] rounded-full bg-sky/10" />
        <div className="pointer-events-none absolute -bottom-32 right-24 size-[360px] rounded-full bg-leaf/10" />
      </div>
      <div className="flex flex-col justify-center px-6 py-10 sm:px-14">
        <img src="/brand/akta-logo.png" alt={cfg.company.name} className="mb-10 w-[190px] lg:hidden" />
        <h1 className="text-[24px] font-extrabold">Sign in</h1>
        <p className="mt-1 text-muted">Use the email the owner added you with.</p>
        <form onSubmit={submit} className="mt-7 flex flex-col gap-4">
          <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          {mode === "password" && (
            <Field label="Password"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          )}
          {msg && <div className={msg.ok ? "rounded-lg bg-go-pale px-3 py-2 font-medium text-go" : "rounded-lg bg-bad-pale px-3 py-2 font-medium text-bad"}>{msg.text}</div>}
          <Button type="submit" variant="primary" size="lg" busy={busy}>{mode === "password" ? "Sign in" : "Email me a sign-in link"}</Button>
          <button type="button" className="text-[12.5px] font-semibold text-sky-ink hover:underline" onClick={() => { setMode(mode === "password" ? "link" : "password"); setMsg(null); }}>
            {mode === "password" ? "Forgot password? Email me a sign-in link instead" : "Sign in with password"}
          </button>
        </form>
      </div>
    </div>
  );
}
