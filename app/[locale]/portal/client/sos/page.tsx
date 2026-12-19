"use client";

import "@/components/portal/sosIntake1920.css";
import { useEffect, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, CircleCheck, Clock, MessageSquareText, Phone, ShieldCheck, Siren, Zap } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { createSosRequest, getClientProfile, type SosRequest, type SosUsage } from "@/lib/services/backend";
import { ApiError } from "@/lib/http";
import { fmtDate } from "@/lib/date";
import { HOTLINE, HOTLINE_TEL } from "@/lib/contact";
import { initials } from "@/lib/lawyers";

// The six situations, each with its black line drawing (public/img/sos), shown
// in a white circle as the dashboard shows its service pictures.
const CATS = [
  { key: "arrest", art: "Hibsga_olindi" },
  { key: "police", art: "Politsiya_chaqirdi" },
  { key: "court", art: "Sud_jarayoni" },
  { key: "search", art: "Tintuv" },
  { key: "contract", art: "Shoshilinch_shartnoma" },
  { key: "other", art: "Boshqa_holat" },
] as const;
const HERO_ART = "/img/xizmatlar/Shoshilinch_yordam.webp";
const artStyle = (src: string) => ({ "--art": `url(${src})` }) as CSSProperties;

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
  // 2026-11-21 contract §9: the plan's SOS call minutes (30 per 30 days from
  // the plan start; chat does not count), from GET /clients/me.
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
      // §9: no SOS minutes left this period — say so, and when they return.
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

  // The page is the dashboard's vocabulary: the shell's header names it, the
  // banner is the flat SOS red with the emergency picture in a white circle,
  // the form and the side are .lx-card cards. The side stays beside every
  // state, so the column never jumps when the request goes out.
  return (
    <div className="sos2 sosi">
      <section className="sos2__hero sosi-hero" aria-label={t("title")}>
        <span className="sosi-hero__art" style={artStyle(HERO_ART)} aria-hidden />
        <div className="sos2__heromain sosi-hero__main">
          <p className="sos2__sub sosi-hero__lead">{t("subtitle")}</p>
          <p className="sosi-hero__note">{tx("sos.heroNote")}</p>
        </div>
        <a className="sos2__herocall sosi-call" href={HOTLINE_TEL} data-ai-target="sos:call">
          <span className="sos2__calli sosi-call__i"><Phone /></span>
          <span className="sos2__callt sosi-call__t">
            <span className="sos2__calll">{t("callNow")}</span>
            <b>{HOTLINE}</b>
          </span>
        </a>
      </section>

      <div className="sos2__grid sosi-grid">
        {stage === "idle" ? (
          <div className="sos2__form lx-card sosi-form">
            <h2 className="sos2__h2 cx-h3">{t("formTitle")}</h2>
            <p className="sos2__lbl sosi-lbl" id="sosi-cat-l">{t("catLabel")}</p>
            <div className="sos2__cats sosi-cats" role="group" aria-labelledby="sosi-cat-l" data-ai-target="sos:categories">
              {CATS.map(({ key, art }) => (
                <button
                  key={key}
                  type="button"
                  className={`sos2__cat sosi-cat${cat === key ? " on" : ""}`}
                  aria-pressed={cat === key}
                  onClick={() => setCat(key)}
                >
                  <span className="sosi-cat__art" style={artStyle(`/img/sos/${art}.webp`)} aria-hidden />
                  <span className="sosi-cat__t">{t(`cat.${key}`)}</span>
                  <span className="sosi-cat__ck" aria-hidden><Check /></span>
                </button>
              ))}
            </div>
              <label style={{display:"grid",gap:8,marginBlock:12}}>
                {t("direction")}
                <select style={{padding:12,borderRadius:12,border:"1px solid currentColor",background:"Canvas",color:"CanvasText"}} value={direction} onChange={e=>setDirection(e.target.value)}>
                  <option value="">{t("unsure")}</option>
                  {["criminal","administrative","civil","economic"].map(k=><option key={k} value={k}>{t(k)}</option>)}
                </select>
              </label>
              {failed && <p role="alert">{t("failed")} <a href={HOTLINE_TEL}>{HOTLINE}</a></p>}
            <label className="sos2__lbl sosi-lbl" htmlFor="sosi-desc">{t("descLabel")}</label>
            <textarea
              id="sosi-desc"
              className="sos2__desc sosi-desc"
              rows={4}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder={t("descPh")}
              data-ai-target="sos:description"
              data-ai-label={t("descLabel")}
            />
            <button className="sos2__btn sosi-go" type="button" onClick={trigger} disabled={busy} data-ai-target="button:sos-connect">
              <Siren />
              <span>{t("connect")}</span>
            </button>
            <p className="sos2__hint sosi-hint">{t("hint")}</p>
          </div>
        ) : null}

        {stage === "connecting" ? (
          <div className="sos2__status lx-card sosi-state" role="status">
            <span className="sosi-state__art" style={artStyle(HERO_ART)} aria-hidden>
              <i className="sos2__spin sosi-state__ring" />
            </span>
            <b className="sosi-state__t">{t("connecting")}</b>
            <span className="sosi-state__s">{t("connectingSub")}</span>
          </div>
        ) : null}

        {stage === "connected" && req ? (
          <div className="sos2__panel lx-card sosi-state" role="status">
            <span className="sos2__ok sosi-state__ok"><CircleCheck /></span>
            <b className="sosi-state__t">{t("connectedTitle")}</b>
            <div className="sos2__duty sosi-duty">
              <span className="sos2__av cx-av sosi-duty__av">{initials(req.dutyName || t("dutyLawyer"))}</span>
              <span className="sosi-duty__m">
                <span className="sosi-duty__n">{req.dutyName || t("dutyLawyer")}</span>
                <span className="sosi-duty__r">{t("dutyRole")}</span>
              </span>
            </div>
            <button
              className="btn btn--pri sosi-state__btn"
              type="button"
              onClick={() => req.roomId && router.push(`/portal/chat/${req.roomId}`)}
            >
              <MessageSquareText />
              {t("openChat")}
            </button>
          </div>
        ) : null}

        {stage === "limit" ? (
          <div className="sos2__panel lx-card sosi-state" role="alert" data-ai-id="sos.limit">
            <b className="sosi-state__t">{t("limitTitle")}</b>
            <span className="sos2__psub sosi-state__s">{resetAt ? t("limitText", { date: fmtDate(resetAt, locale) }) : t("limitTextNoDate")}</span>
            <a className="sos2__call sosi-hot" href={HOTLINE_TEL}>
              <span className="sosi-hot__i"><Phone /></span>
              <span className="sosi-hot__t">
                <span>{t("callNow")}</span>
                <b>{HOTLINE}</b>
              </span>
            </a>
          </div>
        ) : null}

        {stage === "sent" ? (
          <div className="sos2__panel lx-card sosi-state" role="status">
            <span className="sos2__ok sosi-state__ok"><CircleCheck /></span>
            <b className="sosi-state__t">{t("sentTitle")}</b>
            <span className="sos2__psub sosi-state__s">{t("sentSub")}</span>
            <a className="sos2__call sosi-hot" href={HOTLINE_TEL}>
              <span className="sosi-hot__i"><Phone /></span>
              <span className="sosi-hot__t">
                <span>{t("callNow")}</span>
                <b>{HOTLINE}</b>
              </span>
            </a>
            <button className="btn btn--line sosi-state__btn" type="button" onClick={() => setStage("idle")}>
              {t("again")}
            </button>
          </div>
        ) : null}

        <aside className="sos2__side sosi-side" data-ai-target="sos:how">
          {usage?.active && usage.limitSeconds > 0 ? (
            <div className="sos2__how lx-card sosi-how sosi-mins" data-ai-id="sos.minutes">
              <h3 className="sos2__h3 cx-h3">{t("minutesTitle")}</h3>
              <p className="sosi-mins__v">
                <b>{t("minutesLeft", { left: mins(usage.remainingSeconds), total: mins(usage.limitSeconds) })}</b>
              </p>
              <span className="sosi-mins__bar" aria-hidden>
                <i style={{ width: `${Math.min(100, Math.round((usage.remainingSeconds / usage.limitSeconds) * 100))}%` }} />
              </span>
              <p className="sosi-mins__s">{usage.resetAt ? t("minutesReset", { date: fmtDate(usage.resetAt, locale) }) : t("minutesNote")}</p>
            </div>
          ) : null}
          <div className="sos2__how lx-card sosi-how">
            <h3 className="sos2__h3 cx-h3">{t("howTitle")}</h3>
            <ol className="sos2__steps sosi-steps">
              <li><span className="cx-count">1</span>{t("step1")}</li>
              <li><span className="cx-count">2</span>{t("step2")}</li>
              <li><span className="cx-count">3</span>{t("step3")}</li>
            </ol>
          </div>
          <div className="sos2__how lx-card sosi-how">
            <h3 className="sos2__h3 cx-h3">{t("whyTitle")}</h3>
            <ul className="sos2__trust sosi-trust">
              <li><span className="sosi-trust__i"><Clock /></span>{t("badge247")}</li>
              <li><span className="sosi-trust__i"><ShieldCheck /></span>{t("badgePrivate")}</li>
              <li><span className="sosi-trust__i"><Zap /></span>{t("badgeFast")}</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
