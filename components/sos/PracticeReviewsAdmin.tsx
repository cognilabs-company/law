"use client";

import "./wsos.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { BadgeCheck, CloudOff, RotateCcw, ShieldCheck, UserCheck } from "lucide-react";
import { ApiError, errDetail, isAborted, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { useAuth } from "@/lib/auth";
import { initials } from "@/lib/lawyers";
import { getPracticeReviews, reviewPending, savePracticeReview, type Direction, type PracticeReview } from "@/lib/services/workspaceSos";
import { WsxEmpty, WsxSkeleton } from "./WsxState";

type Pick = "approved" | "rejected" | "";
type Load = { state: "loading" | "ready" | "missing"; items: PracticeReview[] };

// Staff with lawyers.verify review every practice area an advocate or lawyer
// chose (2026-12-21 web guide §3): each area is approved or rejected on its
// own, and the decision is saved for all of them at once with the record's
// revision. Ordinary orders and SOS reach a professional only for approved
// areas while on duty — until someone decides here, nothing does.
export default function PracticeReviewsAdmin() {
  const t = useTranslations("wsos");
  const td = useTranslations("wsos.dir");
  const tc = useTranslations("wsos.common");
  const me = useAuth().session?.id ?? "";
  const [load, setLoad] = useState<Load>({ state: "loading", items: [] });
  const [tab, setTab] = useState<"pending" | "all">("pending");

  const read = useCallback(async (signal?: AbortSignal) => {
    try {
      const items = await getPracticeReviews(signal);
      setLoad({ state: "ready", items });
    } catch (e) {
      if (isAborted(e)) return;
      logApiError("practice.reviews", e);
      setLoad((cur) => (cur.items.length ? cur : { state: "missing", items: [] }));
    }
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => read(ctl.signal));
    return () => ctl.abort();
  }, [read]);

  const pending = useMemo(() => load.items.filter(reviewPending), [load.items]);
  const shown = tab === "pending" ? pending : load.items;

  return (
    <div className="wsx-admin" data-ai-id="admin.practice-reviews">
      <header className="wsx-ahead">
        <span className="wsx-ahead__ic" aria-hidden>
          <ShieldCheck />
        </span>
        <div className="wsx-ahead__m">
          <h1 className="wsx-ahead__t">{t("review.title")}</h1>
          <p className="wsx-lead">{t("review.lead")}</p>
        </div>
      </header>

      {load.state === "loading" ? (
        <WsxSkeleton label={tc("loading")} rows={3} />
      ) : load.state === "missing" ? (
        <WsxEmpty icon={<CloudOff />} tone="err" title={tc("unavailableTitle")}>
          <button type="button" className="btn btn--line btn--sm" onClick={() => void read()}>
            <RotateCcw />
            {tc("retry")}
          </button>
        </WsxEmpty>
      ) : (
        <section className="wsx-asec">
          <div className="wsx-prv__tabs" role="tablist" aria-label={t("review.title")}>
            {(["pending", "all"] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={`wsx-chip${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>
                <span>{k === "pending" ? t("review.tabPending") : t("review.tabAll")}</span>
                <b className="wsx-prv__n">{k === "pending" ? pending.length : load.items.length}</b>
              </button>
            ))}
          </div>
          {!shown.length ? (
            <WsxEmpty icon={<BadgeCheck />} title={tab === "pending" ? t("review.empty") : t("review.emptyAll")} />
          ) : (
            <div className="wsx-prv__list">
              {shown.map((r) => (
                <ReviewCard key={`${r.userId}:${r.revision}`} r={r} self={!!me && r.userId === me} td={td} onSaved={() => void read()} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function ReviewCard({ r, self, td, onSaved }: { r: PracticeReview; self: boolean; td: (k: string) => string; onSaved: () => void }) {
  const t = useTranslations("wsos");
  const initial = (d: Direction): Pick => (r.approved.includes(d) ? "approved" : r.rejected.includes(d) ? "rejected" : "");
  const [picks, setPicks] = useState<Record<string, Pick>>(() => Object.fromEntries(r.directions.map((d) => [d, initial(d)])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const done = r.directions.every((d) => picks[d]);
  const changed = r.directions.some((d) => picks[d] !== initial(d));

  async function save() {
    if (busy || !done || self) {
      if (!done) setErr(t("review.needAll"));
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await savePracticeReview(r.userId, {
        approved: r.directions.filter((d) => picks[d] === "approved"),
        rejected: r.directions.filter((d) => picks[d] === "rejected"),
        revision: r.revision,
      });
      notify.success(t("review.saved"));
      onSaved();
    } catch (e) {
      // 409: the profile changed, or its licence is not verified yet — the
      // backend's own sentence says which; the list is read again.
      const conflict = e instanceof ApiError && e.status === 409;
      setErr(errDetail(e) || (conflict ? t("review.conflict") : t("review.needAll")));
      if (conflict) onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="wsx-prv" data-user={r.userId}>
      <div className="wsx-prv__who">
        <span className="wsx-prv__av" aria-hidden>
          {initials(r.name || "?")}
        </span>
        <div className="wsx-prv__m">
          <b className="wsx-prv__name">{r.name}</b>
          <span className="wsx-prv__meta">
            <span className="wsx-pill wsx-pill--gray">{r.role === "lawyer" ? t("review.lawyer") : t("review.advocate")}</span>
            <span className={`wsx-pill ${r.onDuty ? "wsx-pill--ok" : "wsx-pill--gray"}`}>{r.onDuty ? t("review.onDuty") : t("review.offDuty")}</span>
            {r.sos ? <span className="wsx-pill wsx-pill--blue">{t("review.sos")}</span> : null}
            {r.active ? <span className="wsx-pill wsx-pill--ok">{t("review.activeNow")}</span> : null}
          </span>
          {r.specialties.length ? <span className="wsx-prv__spec">{t("review.specialties", { list: r.specialties.join(", ") })}</span> : null}
        </div>
      </div>

      <ul className="wsx-prv__areas">
        {r.directions.map((d) => {
          const p = picks[d];
          return (
            <li key={d} className="wsx-prv__area" data-direction={d} data-pick={p || "pending"}>
              <span className="wsx-prv__dir">{td(d)}</span>
              <div className="wsx-prv__seg" role="radiogroup" aria-label={td(d)}>
                {(["approved", "rejected"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={p === k}
                    className={`wsx-prv__opt wsx-prv__opt--${k}${p === k ? " on" : ""}`}
                    disabled={busy || self}
                    onClick={() => {
                      setErr("");
                      setPicks((cur) => ({ ...cur, [d]: k }));
                    }}
                  >
                    {k === "approved" ? t("review.approve") : t("review.reject")}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>

      {self ? <p className="wsx-note">{t("review.self")}</p> : null}
      {err ? (
        <p className="wsx-err" role="alert">
          {err}
        </p>
      ) : null}

      {self ? null : (
        <div className="wsx-prv__acts">
          <button
            type="button"
            className="btn btn--line btn--sm"
            disabled={busy}
            onClick={() => {
              setErr("");
              setPicks(Object.fromEntries(r.directions.map((d) => [d, "approved"])));
            }}
          >
            <UserCheck />
            {t("review.approveAll")}
          </button>
          <button type="button" className="btn btn--pri btn--sm" disabled={busy || !changed} aria-busy={busy || undefined} onClick={() => void save()}>
            {busy ? t("review.saving") : t("review.save")}
          </button>
        </div>
      )}
    </article>
  );
}
