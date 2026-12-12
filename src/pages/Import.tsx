import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileUp } from "lucide-react";
import { act, api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { cfg } from "@/lib/config";
import { rowsForImport, type ImportField, type ImportRow } from "@/lib/csv";
import { shortDate, todayISO } from "@/lib/format";
import { Page } from "@/components/shell";
import { Button, Card, Chip, Field, Input, Label, Select } from "@/components/ui";

type Counts = { rows: number; new: number; merged: number; skipped: number };
const FIELD_LABEL: Record<ImportField, string> = { name: "Name", phone: "Mobile", email: "Email", city: "City", source: "Source", stage: "Stage", notes: "Notes" };
const SAMPLE = "Name,Mobile,Email,City,Source,Status,Notes\nHetal Desai,98250 12345,,Surat,Instagram,Interested,Child education SIP\nMehul Shah,+91 99099 54321,mehul@example.com,Vesu,Referral,Meeting,Wants PMS\n";

export default function ImportPage() {
  const me = useMe();
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ["team"], queryFn: api.team });
  const [file, setFile] = useState("");
  const [parsed, setParsed] = useState<ReturnType<typeof rowsForImport> | null>(null);
  const [preview, setPreview] = useState<Counts | null>(null);
  const [done, setDone] = useState<Counts | null>(null);
  const [owner, setOwner] = useState(me.id);
  const [source, setSource] = useState("");
  const [batch, setBatch] = useState(`Import ${shortDate(todayISO())}`);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(f: File) {
    setErr(null); setPreview(null); setDone(null); setFile(f.name);
    if (f.size > 5 * 1024 * 1024) return setErr("That file is over 5 MB. Split it into smaller files.");
    const p = rowsForImport(await f.text());
    setParsed(p);
    if (p.missingName) return setErr("We could not find a Name column. Rename the column to “Name” and try again.");
    if (p.missingContact) return setErr("We could not find a Mobile or Email column.");
    if (p.rows.length > 5000) return setErr("Import at most 5,000 rows at a time.");
    setBusy(true);
    try { setPreview(await act.importPreview(p.rows)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  async function commit() {
    if (!parsed) return;
    setBusy(true); setErr(null);
    try { setDone(await act.importCommit(parsed.rows, file, source, batch, owner || null)); await qc.invalidateQueries(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Page title="Import leads" search={false}>
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        <Card className="p-5">
          <b className="text-[15px]">1 · Choose a CSV file</b>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            From Excel or Google Sheets: <i>File → Download → CSV</i>. We read these columns by their heading: name, mobile, email, city, source, status, notes.
            Numbers are matched on their last 10 digits, so a person already in Leads is <b>merged</b>, never added twice.
          </p>
          <label className="mt-4 flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line bg-page px-6 py-8 text-center hover:border-sky">
            <FileUp className="size-7 text-muted" />
            <span className="font-semibold">{file || "Tap to choose a .csv file"}</span>
            <span className="text-[12px] text-muted">Up to 5,000 rows</span>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
          <button className="mt-3 text-[12px] font-semibold text-sky-ink hover:underline" onClick={() => {
            const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([SAMPLE], { type: "text/csv" })); a.download = "akta-leads-sample.csv"; a.click();
          }}>Download a sample file</button>
          {parsed && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {(Object.keys(FIELD_LABEL) as ImportField[]).map((f) => parsed.detected[f]
                ? <Chip key={f} tone="green">{FIELD_LABEL[f]} ← “{parsed.detected[f]}”</Chip>
                : <Chip key={f} tone="grey">{FIELD_LABEL[f]}: not found</Chip>)}
            </div>
          )}
        </Card>

        {err && <div className="rounded-xl bg-bad-pale px-4 py-3 font-medium text-bad">{err}</div>}

        {preview && !done && parsed && (
          <Card className="p-5">
            <b className="text-[15px]">2 · Check before adding</b>
            <div className="mt-3 grid grid-cols-3 gap-3">
              <Count label="New leads" n={preview.new} tone="text-go" />
              <Count label="Already in Leads (merged)" n={preview.merged} />
              <Count label="Skipped (no name or number)" n={preview.skipped} tone={preview.skipped ? "text-due" : ""} />
            </div>
            <Sample rows={parsed.rows} />
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <Field label="Give new leads to">
                <Select value={owner} onChange={(e) => setOwner(e.target.value)}>
                  <option value="">Nobody yet</option>
                  {team.data?.filter((p) => p.is_active && p.role !== "ops").map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                </Select>
              </Field>
              <Field label="Source (if the file has none)">
                <Select value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="">Import</option>{Object.values(cfg.enquiry.sources).map((s) => <option key={s}>{s}</option>)}
                </Select>
              </Field>
              <Field label="Batch name" hint="Helps you find this list later"><Input value={batch} onChange={(e) => setBatch(e.target.value)} maxLength={60} /></Field>
            </div>
            <div className="mt-3 text-[12px] text-muted">Rows marked “Not now” come back on Today in {cfg.sales.notNowDefaultDays} days. Rows marked paid / invested start at Talking with a note: add their investment by hand so it goes through approval.</div>
            <Button variant="primary" size="lg" className="mt-5 w-full sm:w-auto" busy={busy} disabled={!preview.new && !preview.merged} onClick={commit}>
              Add {preview.new} new · merge {preview.merged}
            </Button>
          </Card>
        )}

        {done && (
          <Card className="flex flex-col items-center gap-2 p-8 text-center">
            <CheckCircle2 className="size-10 text-go" />
            <b className="text-[17px]">Import done</b>
            <div className="text-muted">{done.new} added · {done.merged} merged · {done.skipped} skipped</div>
            <Link to={`/leads?q=`}><Button variant="primary" className="mt-3">Open Leads</Button></Link>
          </Card>
        )}
      </div>
    </Page>
  );
}

function Count({ label, n, tone = "" }: { label: string; n: number; tone?: string }) {
  return <div className="rounded-xl bg-page px-4 py-3"><Label>{label}</Label><div className={`mt-1 text-[26px] font-extrabold num ${tone}`}>{n}</div></div>;
}

/** A few rows so the owner can see the columns were read right (their own file; numbers shortened). */
function Sample({ rows }: { rows: ImportRow[] }) {
  const show = rows.slice(0, 4);
  return (
    <div className="mt-4 overflow-x-auto rounded-xl border border-line">
      <table className="w-full border-collapse text-[12px]">
        <thead><tr className="[&>th]:border-b [&>th]:border-line [&>th]:px-3 [&>th]:py-2 [&>th]:text-left [&>th]:label-caps"><th>Name</th><th>Mobile</th><th>City</th><th>Status</th></tr></thead>
        <tbody>{show.map((r, i) => (
          <tr key={i} className="[&>td]:whitespace-nowrap [&>td]:border-b [&>td]:border-line [&>td]:px-3 [&>td]:py-2 last:[&>td]:border-0">
            <td className="font-semibold">{r.name || <span className="text-bad">missing</span>}</td>
            <td className="num">{r.phone ? `••••• ${r.phone.replace(/\D/g, "").slice(-4)}` : r.email ? "email only" : <span className="text-bad">missing</span>}</td>
            <td>{r.city}</td><td>{r.stage}</td>
          </tr>))}</tbody>
      </table>
      {rows.length > show.length && <div className="px-3 py-2 text-[11.5px] text-muted">and {rows.length - show.length} more rows</div>}
    </div>
  );
}
