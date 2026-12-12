import { useState } from "react";
import { KeyRound } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { act } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cfg } from "@/lib/config";
import { Button, Card, Field, Input } from "@/components/ui";

/** Shown after signing in with a temporary password, and from the account menu. */
export function PasswordForm({ onDone, submitLabel = "Save my password" }: { onDone: () => void; submitLabel?: string }) {
  const qc = useQueryClient();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (a.length < 8) return setErr("Use at least 8 characters.");
    if (a !== b) return setErr("The two passwords are not the same.");
    setBusy(true); setErr(null);
    try {
      const { error } = await supabase.auth.updateUser({ password: a });
      if (error) throw error;
      await act.passwordChanged();
      await qc.invalidateQueries({ queryKey: ["me"] });
      toast.success("Password saved.");
      onDone();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-3 text-left">
      <Field label="New password"><Input type="password" autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} autoFocus /></Field>
      <Field label="Type it again"><Input type="password" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} /></Field>
      {err && <div className="rounded-lg bg-bad-pale px-3 py-2 text-[12.5px] font-medium text-bad">{err}</div>}
      <Button type="submit" variant="primary" size="lg" busy={busy}>{submitLabel}</Button>
    </form>
  );
}

export default function SetPassword() {
  const { me, signOut } = useAuth();
  return (
    <div className="grid min-h-dvh place-items-center bg-page p-6">
      <Card className="w-full max-w-md p-8">
        <img src="/brand/akta-logo.png" alt={cfg.company.name} className="mx-auto mb-7 w-[170px]" />
        <div className="mx-auto grid size-12 place-items-center rounded-full bg-sky-pale text-sky-ink"><KeyRound className="size-6" /></div>
        <h1 className="mt-4 text-center text-[19px] font-bold">Welcome, {me?.full_name.split(" ")[0]}</h1>
        <p className="mb-5 mt-1.5 text-center leading-relaxed text-muted">You signed in with a temporary password. Set your own to continue.</p>
        <PasswordForm onDone={() => {}} />
        <button type="button" onClick={() => signOut()} className="mx-auto mt-4 block text-[12.5px] text-muted hover:text-ink">Sign out</button>
      </Card>
    </div>
  );
}
