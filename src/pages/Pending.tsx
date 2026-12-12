import { Clock } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { cfg } from "@/lib/config";
import { Button, Card } from "@/components/ui";

export default function Pending() {
  const { me, session, signOut } = useAuth();
  const qc = useQueryClient();
  return (
    <div className="grid min-h-dvh place-items-center bg-page p-6">
      <Card className="w-full max-w-md p-8 text-center">
        <img src="/brand/akta-logo.png" alt={cfg.company.name} className="mx-auto mb-8 w-[170px]" />
        <div className="mx-auto grid size-12 place-items-center rounded-full bg-sky-pale text-sky-ink"><Clock className="size-6" /></div>
        <h1 className="mt-4 text-[19px] font-bold">Waiting for approval</h1>
        <p className="mt-2 leading-relaxed text-muted">
          You are signed in as <b className="text-ink">{me?.email ?? session?.user.email}</b>. The owner will switch your access on in Team.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Button onClick={() => qc.invalidateQueries({ queryKey: ["me"] })}>Check again</Button>
          <Button variant="ghost" onClick={() => signOut()}>Sign out</Button>
        </div>
      </Card>
    </div>
  );
}
