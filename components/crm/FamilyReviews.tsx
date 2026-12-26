"use client";

import "@/components/family/family.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { FileText, RotateCw, UserRoundX } from "lucide-react";
import Modal from "@/components/admin/Modal";
import CheckBox from "@/components/CheckBox";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import StatusNote from "@/components/ui/StatusNote";
import { useAuth } from "@/lib/auth";
import { dateOnly, shortDateTime } from "@/lib/date";
import { ApiError, asDict, asStr, isAborted, logApiError } from "@/lib/http";
import { PROOF_OF, ageOn, decideFamily, listFamilyReviews, memberName, type FamilyReview } from "@/lib/services/family";
import { marketErrorCode } from "@/lib/services/marketplace";
import { readServiceFile } from "@/lib/services/serviceFiles";
import { prettyLine } from "@/lib/supportLine";
import { notify } from "@/lib/toast";
import { setFamilyReviewer } from "@/lib/useFamilyReviewer";

// The assigned reviewer's queue of family documents (guide 2026-12-26). The
// document is read only when a request is opened, is never offered as a link,
// and is dropped the moment the request closes, is decided, or the right to
// see it is taken away.
type State = "loading" | "ready" | "denied" | "failed";

export default function FamilyReviews() {
  const t = useTranslations("svc.reviews");
  const tf = useTranslations("svc.family");
  const locale = useLocale();
  const { session } = useAuth();
  const me = session?.id ?? "";
  const [state, setState] = useState<State>("loading");
  const [rows, setRows] = useState<FamilyReview[]>([]);
  const [open, setOpen] = useState<FamilyReview | null>(null);

  // 403: nothing of the queue stays on the screen.
  const revoked = useCallback(() => {
    setOpen(null);
    setRows([]);
    setState("denied");
    setFamilyReviewer(me, false);
  }, [me]);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const l = await listFamilyReviews(signal);
        if (signal?.aborted) return;
        setRows(l);
        setState("ready");
        setFamilyReviewer(me, true, l.length);
        setOpen((cur) => (cur && l.some((r) => r.id === cur.id) ? cur : null));
      } catch (e) {
        if (isAborted(e) || signal?.aborted) return;
        if (e instanceof ApiError && (e.status === 403 || e.status === 401)) return revoked();
        logApiError("family.reviews", e);
        setState((s) => (s === "ready" ? s : "failed"));
      }
    },
    [me, revoked],
  );
  useEffect(() => {
    const c = new AbortController();
    void Promise.resolve().then(() => load(c.signal));
    const iv = window.setInterval(() => document.visibilityState === "visible" && void load(c.signal), 60_000);
    return () => {
      c.abort();
      window.clearInterval(iv);
    };
  }, [load]);

  return (
    <div className="fam" data-ai-id="crm.family-reviews" data-ai-private>
      <section className="fam__card" aria-label={t("title")}>
        <div className="fam__h">
          <div>
            <h2 className="fam__t">{t("title")}</h2>
            <p className="fam__l">{t("lead")}</p>
          </div>
          {state === "ready" ? (
            <button type="button" className="btn btn--line btn--sm" onClick={() => void load()}>
              <RotateCw aria-hidden="true" />
              {t("refresh")}
            </button>
          ) : null}
        </div>
        {state === "loading" ? (
          <Skeleton rows={3} />
        ) : state === "denied" ? (
          <EmptyState icon={<UserRoundX />} title={t("denied")} text={t("deniedText")} />
        ) : state === "failed" ? (
          <ErrorState onRetry={() => (setState("loading"), void load())} compact />
        ) : !rows.length ? (
          <EmptyState icon={<FileText />} title={t("empty")} text={t("emptyText")} />
        ) : (
          <ul className="fam__list">
            {rows.map((r) => (
              <li key={r.id} className="fam__i">
                <div className="fam__m">
                  <b>{memberName(r) || tf("someone")}</b>
                  <span>{[r.relation ? tf(`relation.${r.relation}`) : "", r.birthDate ? dateOnly(r.birthDate, locale) : "", t("owner", { name: r.ownerName || "—" })].filter(Boolean).join(" · ")}</span>
                </div>
                <button type="button" className="btn btn--pri btn--sm" onClick={() => setOpen(r)} aria-label={t("openAria", { name: memberName(r) })}>
                  {t("open")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {open ? <Review key={open.id} r={open} onClose={() => setOpen(null)} onDone={load} onRevoked={revoked} /> : null}
    </div>
  );
}

function Proof({ id, onRevoked }: { id: string; onRevoked: () => void }) {
  const t = useTranslations("svc.reviews");
  const [got, setGot] = useState<{ url: string; type: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    let url = "";
    readServiceFile(id, c.signal).then(
      ({ blob }) => {
        if (c.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setGot({ url, type: blob.type });
      },
      (e) => {
        if (isAborted(e) || c.signal.aborted) return;
        if (e instanceof ApiError && e.status === 403) return onRevoked();
        logApiError("family.proof", e);
        setFailed(true);
      },
    );
    return () => {
      c.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, tick, onRevoked]);
  if (failed)
    return (
      <StatusNote tone="err" title={t("proofFailed")}>
        <button type="button" className="btn btn--line btn--sm" onClick={() => (setFailed(false), setTick((n) => n + 1))}>{t("retry")}</button>
      </StatusNote>
    );
  return (
    <div className="famq__view" aria-busy={!got}>
      {!got ? (
        <span role="status">{t("proofLoading")}</span>
      ) : got.type.startsWith("image/") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={got.url} alt={t("proof")} />
      ) : (
        <iframe src={got.url} title={t("proof")} />
      )}
    </div>
  );
}

function Review({ r, onClose, onDone, onRevoked }: { r: FamilyReview; onClose: () => void; onDone: () => Promise<void>; onRevoked: () => void }) {
  const t = useTranslations("svc.reviews");
  const tf = useTranslations("svc.family");
  const locale = useLocale();
  const uid = useId();
  const [reason, setReason] = useState("");
  const [bad, setBad] = useState(false);
  const [cooldown, setCooldown] = useState<string | null>(null);
  const [exception, setException] = useState(false);
  const [busy, setBusy] = useState<"" | "approve" | "reject">("");
  const [err, setErr] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const age = ageOn(r.birthDate);

  async function decide(action: "approve" | "reject") {
    // A refusal, and an exception to the waiting time, are both explained.
    const needs = action === "reject" || (cooldown !== null && exception);
    if (needs && !reason.trim()) {
      setBad(true);
      box.current?.focus();
      return;
    }
    if (busy) return;
    setBusy(action);
    setErr("");
    try {
      await decideFamily(r.id, action, { reason: needs ? reason : "", exception: action === "approve" && cooldown !== null && exception });
      notify.success(t(action === "approve" ? "approved" : "rejected"), { id: "family-review" });
      onClose();
      await onDone();
    } catch (e) {
      const code = marketErrorCode(e);
      if (code === "assigned_reviewer_required" || (e instanceof ApiError && e.status === 403 && code !== "self_review")) return onRevoked();
      if (code === "replacement_cooldown") {
        const d = asDict(e instanceof ApiError ? e.data : null);
        setCooldown(asStr(asDict(d.detail).until ?? d.until));
        setBusy("");
        return;
      }
      logApiError("family.decision", e);
      setErr(code && t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.failed"));
      setBusy("");
      if (code === "member_changed" || code === "review_not_pending" || code === "relative_missing") await onDone();
    }
  }

  const until = cooldown ? shortDateTime(cooldown, locale) : "";
  return (
    <Modal
      open
      onClose={onClose}
      title={memberName(r) || tf("someone")}
      wide
      footer={
        <>
          <button type="button" className="btn btn--line" disabled={!!busy} onClick={() => void decide("reject")}>{busy === "reject" ? t("saving") : t("reject")}</button>
          <button type="button" className="btn btn--pri" disabled={!!busy || (cooldown !== null && !exception)} onClick={() => void decide("approve")}>{busy === "approve" ? t("saving") : t(cooldown !== null ? "approveException" : "approve")}</button>
        </>
      }
    >
      <div className="fam__form" data-ai-private>
        <dl className="famq__dl">
          <div>
            <dt>{t("f.relation")}</dt>
            <dd>{r.relation ? tf(`relation.${r.relation}`) : "—"}</dd>
          </div>
          <div>
            <dt>{t("f.born")}</dt>
            <dd>{r.birthDate ? `${dateOnly(r.birthDate, locale)}${age !== null && age >= 0 ? ` · ${t("age", { n: age })}` : ""}` : "—"}</dd>
          </div>
          <div>
            <dt>{t("f.owner")}</dt>
            <dd>{r.ownerName || "—"}</dd>
          </div>
          <div>
            <dt>{t("f.phone")}</dt>
            <dd>{r.phone ? prettyLine(r.phone) : t("noPhone")}</dd>
          </div>
        </dl>
        <div className="famq__proof">
          <span className="fam__lb">{r.relation ? t(`proofOf.${PROOF_OF[r.relation]}`) : t("proof")}</span>
          {r.proofId ? <Proof id={r.proofId} onRevoked={onRevoked} /> : <StatusNote tone="warn" title={t("noProof")} />}
        </div>
        {cooldown !== null ? (
          <StatusNote tone="warn" title={until ? t("cooldown", { until }) : t("cooldownNoDate")}>
            <CheckBox checked={exception} onChange={setException}>{t("exception")}</CheckBox>
          </StatusNote>
        ) : null}
        <div className="fam__f">
          <label htmlFor={`${uid}-r`}>{t("reason")}</label>
          <textarea ref={box} id={`${uid}-r`} className="fam__in fam__in--area" rows={3} maxLength={500} value={reason} aria-invalid={bad || undefined} aria-describedby={`${uid}-rh`} onChange={(e) => (setReason(e.target.value), setBad(false))} />
          <small id={`${uid}-rh`}>{t("reasonHint")}</small>
          {bad ? <p className="field-err" role="alert">{t("reasonNeeded")}</p> : null}
        </div>
        {err ? <p className="field-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
