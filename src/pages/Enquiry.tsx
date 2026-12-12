// Public enquiry form (no sign-in): /enquiry?src=ig  — English, ગુજરાતી, हिंदी.
// Sends to the enquiry edge function, which rate-limits, checks and saves (fix 9).
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { cfg, type Option } from "@/lib/config";
import { SUPABASE_URL } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { Button, Input, Textarea } from "@/components/ui";

type Lang = "en" | "gu" | "hi";
const T = {
  step: { en: "Step {n} of 4", gu: "પગલું {n} / 4", hi: "चरण {n} / 4" },
  s1: { en: "Tell us about you", gu: "તમારા વિશે જણાવો", hi: "अपने बारे में बताइए" },
  s1sub: { en: "An Akta Wealth expert will call you back.", gu: "Akta Wealth ના નિષ્ણાત તમને પાછો કૉલ કરશે.", hi: "Akta Wealth के विशेषज्ञ आपको वापस कॉल करेंगे।" },
  name: { en: "Your name", gu: "તમારું નામ", hi: "आपका नाम" },
  mobile: { en: "Mobile number", gu: "મોબાઇલ નંબર", hi: "मोबाइल नंबर" },
  s2: { en: "Who are you?", gu: "તમે શું કરો છો?", hi: "आप क्या करते हैं?" },
  income: { en: "Monthly income", gu: "માસિક આવક", hi: "मासिक आय" },
  s3: { en: "What would you like help with?", gu: "તમને શેમાં મદદ જોઈએ છે?", hi: "आपको किसमें मदद चाहिए?" },
  pickAll: { en: "Pick all that apply", gu: "લાગુ પડે તે બધું પસંદ કરો", hi: "जो लागू हों, सभी चुनें" },
  other: { en: "Something else? (optional)", gu: "બીજું કંઈ? (વૈકલ્પિક)", hi: "कुछ और? (वैकल्पिक)" },
  s4: { en: "Anything you'd like to ask?", gu: "કંઈ પૂછવું છે?", hi: "कुछ पूछना है?" },
  optional: { en: "Optional", gu: "વૈકલ્પિક", hi: "वैकल्पिक" },
  consent: { en: "By sending, you agree that Akta Wealth may call or WhatsApp you about this enquiry.",
             gu: "મોકલીને, તમે સંમત થાઓ છો કે Akta Wealth આ પૂછપરછ વિશે તમને કૉલ અથવા WhatsApp કરી શકે છે.",
             hi: "भेजकर, आप सहमत हैं कि Akta Wealth इस पूछताछ के बारे में आपको कॉल या WhatsApp कर सकता है।" },
  next: { en: "Next", gu: "આગળ", hi: "आगे" },
  back: { en: "Back", gu: "પાછળ", hi: "पीछे" },
  send: { en: "Send", gu: "મોકલો", hi: "भेजें" },
  thanks: { en: "Thank you, {name}!", gu: "આભાર, {name}!", hi: "धन्यवाद, {name}!" },
  thanksSub: { en: "Our team will call you within one working day.", gu: "અમારી ટીમ એક કામકાજના દિવસમાં તમને કૉલ કરશે.", hi: "हमारी टीम एक कार्यदिवस के भीतर आपको कॉल करेगी।" },
  errName: { en: "Please enter your name.", gu: "કૃપા કરીને તમારું નામ લખો.", hi: "कृपया अपना नाम लिखें।" },
  errPhone: { en: "Please enter a valid 10-digit mobile number.", gu: "કૃપા કરીને સાચો 10 અંકનો મોબાઇલ નંબર લખો.", hi: "कृपया सही 10 अंकों का मोबाइल नंबर लिखें।" },
  errSend: { en: "Could not send. Please check your internet and try again.", gu: "મોકલી શકાયું નહીં. ઇન્ટરનેટ તપાસીને ફરી પ્રયાસ કરો.", hi: "भेज नहीं सके। इंटरनेट जाँचकर फिर से कोशिश करें।" },
} satisfies Record<string, Record<Lang, string>>;
const ICON: Record<string, string> = { sip: "📈", child: "🎓", tax: "🧾", insurance: "🛡️", retirement: "🌴", hni: "💼", review: "🔍" };

export default function Enquiry() {
  const [sp] = useSearchParams();
  const [lang, setLang] = useState<Lang>((localStorage.getItem("akta-lang") as Lang) || "en");
  const [step, setStep] = useState(1);
  const [f, setF] = useState({ name: "", phone: "", who: "", income: "", wantsOther: "", question: "", website: "" });
  const [wants, setWants] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [first, setFirst] = useState<string | null>(null);
  const t = (k: keyof typeof T, vars: Record<string, string | number> = {}) => T[k][lang].replace(/\{(\w+)\}/g, (_, v) => String(vars[v] ?? ""));
  const lab = (o: Option) => o[lang] || o.en;
  useEffect(() => { localStorage.setItem("akta-lang", lang); document.documentElement.lang = lang; document.title = cfg.company.name; }, [lang]);

  function next() {
    setErr(null);
    if (step === 1) {
      if (f.name.trim().length < 2) return setErr(t("errName"));
      if (!new RegExp(cfg.locale.phonePattern).test(f.phone.replace(/\D/g, "").slice(-10))) return setErr(t("errPhone"));
    }
    setStep(step + 1);
  }

  async function send() {
    setErr(null); setBusy(true);
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/enquiry`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...f, phone: f.phone.replace(/\D/g, "").slice(-10), wants, src: sp.get("src") ?? "web" }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || t("errSend"));
      setFirst(j.first || f.name.split(" ")[0]);
    } catch (e) { setErr(e instanceof TypeError ? t("errSend") : (e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="min-h-dvh bg-page sm:py-8">
      <div className="mx-auto flex min-h-dvh max-w-[440px] flex-col bg-white sm:min-h-0 sm:rounded-[24px] sm:border sm:border-line sm:shadow-sm">
        <div className="flex items-center gap-2.5 px-5 pb-2 pt-5">
          <img src="/brand/akta-logo.png" alt={cfg.company.name} className="h-[34px]" />
          <div className="ml-auto flex gap-1 text-[12px] font-bold">
            {(["en", "gu", "hi"] as Lang[]).map((l, i) => (
              <span key={l} className="flex items-center gap-1">{i > 0 && <span className="text-line">·</span>}
                <button onClick={() => setLang(l)} className={cn("rounded px-1 py-0.5", lang === l ? "text-navy" : "text-muted")} aria-pressed={lang === l}>{{ en: "EN", gu: "ગુજ", hi: "हिं" }[l]}</button>
              </span>
            ))}
          </div>
        </div>

        {first ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-16 text-center">
            <CheckCircle2 className="size-14 text-go" />
            <div className="text-[22px] font-extrabold">{t("thanks", { name: first })}</div>
            <div className="text-[14px] text-muted">{t("thanksSub")}</div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col">
            <div className="px-5 pt-3">
              <div className="flex gap-[5px]">{[1, 2, 3, 4].map((i) => <span key={i} className={cn("h-[5px] flex-1 rounded", i <= step ? "bg-go" : "bg-grey-pale")} />)}</div>
              <div className="mt-3.5 label-caps">{t("step", { n: step })}</div>
              <h1 className="mt-1 text-[20px] font-extrabold leading-tight">{t(step === 1 ? "s1" : step === 2 ? "s2" : step === 3 ? "s3" : "s4")}</h1>
              {step === 1 && <div className="mt-1 text-muted">{t("s1sub")}</div>}
              {step === 3 && <div className="mt-1 text-muted">{t("pickAll")}</div>}
            </div>

            <div className="flex flex-col gap-2.5 px-5 py-4">
              {step === 1 && (<>
                <label className="flex flex-col gap-1.5"><span className="text-[12.5px] font-semibold">{t("name")}</span>
                  <Input value={f.name} autoComplete="name" onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={80} className="h-12 text-[15px]" /></label>
                <label className="flex flex-col gap-1.5"><span className="text-[12.5px] font-semibold">{t("mobile")}</span>
                  <div className="flex items-center gap-2"><span className="grid h-12 place-items-center rounded-[10px] border border-line bg-page px-3 font-semibold text-muted">+{cfg.locale.countryCode}</span>
                    <Input value={f.phone} inputMode="tel" autoComplete="tel-national" onChange={(e) => setF({ ...f, phone: e.target.value })} maxLength={14} className="h-12 text-[15px]" /></div></label>
                {/* Bots fill this; people never see it. */}
                <input tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute left-[-9999px] h-0 w-0 opacity-0" name="website" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
              </>)}
              {step === 2 && (<>
                <div className="grid grid-cols-2 gap-2">
                  {cfg.enquiry.whoAreYou.map((o) => <Opt key={o.key} on={f.who === o.key} onClick={() => setF({ ...f, who: o.key })}>{lab(o)}</Opt>)}
                </div>
                <div className="mt-3 text-[12.5px] font-semibold">{t("income")}</div>
                <div className="grid grid-cols-2 gap-2">
                  {cfg.enquiry.incomeBands.map((o) => <Opt key={o.key} on={f.income === o.key} onClick={() => setF({ ...f, income: o.key })}>{lab(o)}</Opt>)}
                </div>
              </>)}
              {step === 3 && (<>
                {cfg.enquiry.helpOptions.map((o) => (
                  <Opt key={o.key} icon={ICON[o.key]} on={wants.includes(o.key)} onClick={() => setWants((w) => w.includes(o.key) ? w.filter((x) => x !== o.key) : [...w, o.key])}>{lab(o)}</Opt>
                ))}
                <Input placeholder={t("other")} value={f.wantsOther} onChange={(e) => setF({ ...f, wantsOther: e.target.value })} maxLength={160} className="mt-1 h-11" />
              </>)}
              {step === 4 && (<>
                <Textarea placeholder={t("optional")} value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} maxLength={600} className="min-h-[120px] text-[14px]" />
                <p className="text-[11.5px] leading-relaxed text-muted">{t("consent")}</p>
              </>)}
              {err && <div className="rounded-lg bg-bad-pale px-3 py-2 font-medium text-bad">{err}</div>}
            </div>

            <div className="mt-auto flex gap-2 px-5 pb-2">
              {step > 1 && <Button size="lg" className="h-12 flex-1" onClick={() => { setErr(null); setStep(step - 1); }}>{t("back")}</Button>}
              {step < 4
                ? <Button size="lg" variant="primary" className="h-12 flex-[2]" onClick={next}>{t("next")} ›</Button>
                : <Button size="lg" variant="go" className="h-12 flex-[2]" busy={busy} onClick={send}>{t("send")}</Button>}
            </div>
          </div>
        )}
        <div className="px-5 pb-5 pt-3 text-center text-[10px] leading-relaxed text-muted">
          AMFI-registered Mutual Fund Distributor · {cfg.company.arn}<br />{cfg.company.amfiDisclaimer}
        </div>
      </div>
    </div>
  );
}

function Opt({ on, onClick, icon, children }: { on: boolean; onClick: () => void; icon?: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={cn("flex items-center gap-[11px] rounded-[13px] border-[1.5px] border-line bg-white p-3 text-left text-[13px] font-semibold", on && "border-go bg-go-pale")}>
      {icon && <span className="grid size-[34px] flex-none place-items-center rounded-[10px] bg-sky-pale text-[15px]">{icon}</span>}
      {children}
    </button>
  );
}
