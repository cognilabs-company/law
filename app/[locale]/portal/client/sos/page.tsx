"use client";

import "@/components/portal/dash/clientSos.css";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Check,
  CircleCheck,
  CircleHelp,
  Clock,
  FileSignature,
  Gavel,
  MessageSquareText,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { createSosRequest, getClientProfile, type SosRequest, type SosUsage } from "@/lib/services/backend";
import { ApiError } from "@/lib/http";
import { fmtDate } from "@/lib/date";
import { HOTLINE, HOTLINE_TEL } from "@/lib/contact";
import { initials } from "@/lib/lawyers";

const CATS: { key: string; Icon: LucideIcon }[] = [
  { key: "arrest", Icon: ShieldAlert },
  { key: "police", Icon: Siren },
  { key: "court", Icon: Gavel },
  { key: "search", Icon: Search },
  { key: "contract", Icon: FileSignature },
  { key: "other", Icon: CircleHelp },
];
const DIRECTIONS = ["criminal", "administrative", "civil", "economic"];

export default function ClientSos() {
  const t = useTranslations("portal.client.sos");
  const tx = useTranslations("lxSos");
  const router = useRouter();
  const [direction, setDirection] = useState("");
  const [failed, setFailed] = useState(false);
  const [cat, setCat] = useState("");
  const [desc, setDesc] = useState("");
  const [stage, setStage] = useState<"idle" | "connecting" | "connected" | "sent" | "limit">("idle");
  const [req, setReq] = useState<SosRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const locale = useLocale();
  const [usage, setUsage] = useState<SosUsage | null>(null);
  const [resetAt, setResetAt] = useState("");
  useEffect(() => {
    let alive = true;
    getClientProfile()
      .then((p) => alive && setUsage(p.subscription?.sosUsage ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const mins = (sec: number) => Math.max(0, Math.floor(sec / 60));

  async function trigger() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setStage("connecting");
    try {
      const r = await createSosRequest({ category: cat || "other", description: desc.trim(), direction: direction || undefined });
      setReq(r);
      setStage(r.roomId ? "connected" : "sent");
    } catch (e) {
      if (e instanceof ApiError && e.status === 402 && (e.code === "feature_limit_exhausted" || !e.code)) {
        const d = e.data && typeof e.data.detail === "object" && e.data.detail ? (e.data.detail as Record<string, unknown>) : {};
        setResetAt(typeof d.reset_at === "string" ? d.reset_at : usage?.resetAt ?? "");
        setStage("limit");
        return;
      }
      setFailed(true);
      setStage("idle");
    } finally {
      setBusy(false);
    }
  }

  const hotline = (
    <a className="cs-call" href={HOTLINE_TEL} data-ai-target="sos:call">
      <span className="cs-call__ic" aria-hidden="true"><Phone /></span>
      <span className="cs-call__t">
        <span>{t("callNow")}</span>
        <b>{HOTLINE}</b>
      </span>
    </a>
  );

  return (
    <div className="cs">
      <header className="cs-hero">
        <span className="cs-hero__ic" aria-hidden="true"><Siren /></span>
        <div className="cs-hero__b">
          <p className="cs-hero__lead">{t("subtitle")}</p>
          <p className="cs-hero__note">{tx("sos.heroNote")}</p>
        </div>
        {hotline}
      </header>

      <div className="cs-grid">
        <div className="cs-main">
          <nav className="cs-cats" aria-label="Shoshilinch xizmatlar">
            <Link className="cs-cat" href="/workspace/web/urgent-documents"><span className="cs-cat__ic"><FileSignature aria-hidden="true" /></span><span className="cs-cat__t">Shoshilinch hujjat tayyorlash</span></Link>
            <Link className="cs-cat" href="/workspace/web/attendance"><span className="cs-cat__ic"><Gavel aria-hidden="true" /></span><span className="cs-cat__t">Tergov yoki sudga advokat chaqirish</span></Link>
          </nav>
          {stage === "idle" ? (
            <form className="cs-form" onSubmit={(e) => { e.preventDefault(); void trigger(); }}>
              <h2>{t("formTitle")}</h2>

              <fieldset className="cs-step">
                <legend id="cs-cat-l"><span>1</span>{t("catLabel")}</legend>
                <div className="cs-cats" role="group" aria-labelledby="cs-cat-l" data-ai-target="sos:categories">
                  {CATS.map(({ key, Icon }) => (
                    <button key={key} type="button" className={`cs-cat${cat === key ? " on" : ""}`} aria-pressed={cat === key} onClick={() => setCat(key)}>
                      <span className="cs-cat__ic" aria-hidden="true"><Icon /></span>
                      <span className="cs-cat__t">{t(`cat.${key}`)}</span>
                      <span className="cs-cat__ck" aria-hidden="true"><Check /></span>
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="cs-step">
                <label htmlFor="cs-dir" className="cs-lbl"><span>2</span>{t("direction")}</label>
                <select id="cs-dir" className="cs-field" value={direction} onChange={(e) => setDirection(e.target.value)}>
                  <option value="">{t("unsure")}</option>
                  {DIRECTIONS.map((k) => <option key={k} value={k}>{t(k)}</option>)}
                </select>
              </div>

              <div className="cs-step">
                <label htmlFor="cs-desc" className="cs-lbl"><span>3</span>{t("descLabel")}</label>
                <textarea
                  id="cs-desc"
                  className="cs-field"
                  rows={4}
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  placeholder={t("descPh")}
                  data-ai-target="sos:description"
                  data-ai-label={t("descLabel")}
                />
              </div>

              {failed ? <p className="cs-err" role="alert">{t("failed")} <a href={HOTLINE_TEL}>{HOTLINE}</a></p> : null}

              <button className="cs-go" type="submit" disabled={busy} data-ai-target="button:sos-connect">
                <Siren aria-hidden="true" />
                <span>{t("connect")}</span>
              </button>
              <p className="cs-hint">{t("hint")}</p>
            </form>
          ) : null}

          {stage === "connecting" ? (
            <div className="cs-state" role="status">
              <i className="cs-spin" aria-hidden="true" />
              <b>{t("connecting")}</b>
              <span>{t("connectingSub")}</span>
            </div>
          ) : null}

          {stage === "connected" && req ? (
            <div className="cs-state" role="status">
              <CircleCheck className="cs-state__ok" aria-hidden="true" />
              <b>{t("connectedTitle")}</b>
              <div className="cs-duty">
                <span className="cs-duty__av">{initials(req.dutyName || t("dutyLawyer"))}</span>
                <span className="cs-duty__m">
                  <b>{req.dutyName || t("dutyLawyer")}</b>
                  <span>{t("dutyRole")}</span>
                </span>
              </div>
              <button className="cs-go" type="button" onClick={() => req.roomId && router.push(`/portal/chat/${req.roomId}`)}>
                <MessageSquareText aria-hidden="true" />
                <span>{t("openChat")}</span>
              </button>
            </div>
          ) : null}

          {stage === "limit" ? (
            <div className="cs-state" role="alert" data-ai-id="sos.limit">
              <b>{t("limitTitle")}</b>
              <span>{resetAt ? t("limitText", { date: fmtDate(resetAt, locale) }) : t("limitTextNoDate")}</span>
              {hotline}
            </div>
          ) : null}

          {stage === "sent" ? (
            <div className="cs-state" role="status">
              <CircleCheck className="cs-state__ok" aria-hidden="true" />
              <b>{t("sentTitle")}</b>
              <span>{t("sentSub")}</span>
              {hotline}
              <button className="cs-line" type="button" onClick={() => setStage("idle")}>{t("again")}</button>
            </div>
          ) : null}
        </div>

        <aside className="cs-side" data-ai-target="sos:how">
          {usage?.active && usage.limitSeconds > 0 ? (
            <section className="cs-box" data-ai-id="sos.minutes">
              <h3>{t("minutesTitle")}</h3>
              <p className="cs-mins"><b>{t("minutesLeft", { left: mins(usage.remainingSeconds), total: mins(usage.limitSeconds) })}</b></p>
              <span className="cs-bar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, Math.round((usage.remainingSeconds / usage.limitSeconds) * 100))}%` }} />
              </span>
              <p className="cs-sub">{usage.resetAt ? t("minutesReset", { date: fmtDate(usage.resetAt, locale) }) : t("minutesNote")}</p>
            </section>
          ) : null}
          <section className="cs-box">
            <h3>{t("howTitle")}</h3>
            <ol className="cs-steps">
              <li><span>1</span>{t("step1")}</li>
              <li><span>2</span>{t("step2")}</li>
              <li><span>3</span>{t("step3")}</li>
            </ol>
          </section>
          <section className="cs-box">
            <h3>{t("whyTitle")}</h3>
            <ul className="cs-trust">
              <li><Clock aria-hidden="true" />{t("badge247")}</li>
              <li><ShieldCheck aria-hidden="true" />{t("badgePrivate")}</li>
              <li><Zap aria-hidden="true" />{t("badgeFast")}</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
