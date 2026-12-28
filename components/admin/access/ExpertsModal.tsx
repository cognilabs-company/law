"use client";

import "./access.css";
import { useCallback, useEffect, useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import CheckBox from "@/components/CheckBox";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import StatusNote from "@/components/ui/StatusNote";
import { ArrowLeft, Award, ChevronRight, FileText, Search } from "lucide-react";
import { Face, Ring } from "@/components/ui/fresh";
import { dateOnly, fmtNum } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { lookupSellers, type ConvOption } from "@/lib/services/crm";
import { downloadExperienceEvidence, listExperienceQueue, type ExperienceItem } from "@/lib/services/experience";
import { marketErrorCode } from "@/lib/services/marketplace";
import { decideExpert, getExpertState, type ExpertState } from "@/lib/services/serviceAccessAdmin";
import { notify } from "@/lib/toast";

type Service = { id: string; name: string };
const NEED = 7;
const YEAR = 365.25 * 864e5;
type Span = [number, number];
const spanOf = (r: ExperienceItem, now: number): Span | null => {
  const a = Date.parse(r.startedAt);
  const b = r.endedAt ? Date.parse(r.endedAt) : now;
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? [a, b] : null;
};
// Years the ticked records cover; two jobs at once are counted once.
const yearsOf = (spans: Span[]) => {
  let sum = 0;
  let end = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b > end) sum += b - Math.max(a, end);
    end = Math.max(end, b);
  }
  return sum / YEAR;
};

// Who is an expert in one service (guide 2026-12-26 §5). The administrator
// picks a specialist who offers it and the approved work records that prove
// seven years in it; the backend checks them and decides. A level given for
// one service says nothing about another.
export default function ExpertsModal({ service, onClose }: { service: Service; onClose: () => void }) {
  const t = useTranslations("svc.experts");
  const [who, setWho] = useState<ConvOption | null>(null);
  return (
    <Modal open onClose={onClose} title={t("title")} size="lg">
      <div className="xpt" data-ai-id="admin.service.experts">
        <p className="acs-of">{service.name}</p>
        {who ? <One key={who.id} service={service} who={who} onBack={() => setWho(null)} /> : <Pick service={service} onPick={setWho} />}
      </div>
    </Modal>
  );
}

function Pick({ service, onPick }: { service: Service; onPick: (w: ConvOption) => void }) {
  const t = useTranslations("svc.experts");
  const [q, setQ] = useState("");
  const [list, setList] = useState<{ items: ConvOption[]; hasMore: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    const h = setTimeout(() => {
      lookupSellers(service.id, q, 0, c.signal).then(
        (r) => !c.signal.aborted && (setList(r), setFailed(false)),
        (e) => {
          if (isAborted(e) || c.signal.aborted) return;
          logApiError("experts.sellers", e);
          setFailed(true);
        },
      );
    }, q ? 300 : 0);
    return () => (clearTimeout(h), c.abort());
  }, [service.id, q, round]);

  async function next() {
    if (!list || more) return;
    setMore(true);
    try {
      const r = await lookupSellers(service.id, q, list.items.length);
      setList((cur) => (cur ? { items: [...cur.items, ...r.items.filter((x) => !cur.items.some((y) => y.id === x.id))], hasMore: r.hasMore } : r));
    } catch (e) {
      logApiError("experts.sellers", e);
      setFailed(true);
    } finally {
      setMore(false);
    }
  }
  return (
    <>
      <label className="xpt__q">
        <Search aria-hidden="true" />
        <span className="sr-only">{t("search")}</span>
        <input type="search" value={q} maxLength={80} placeholder={t("search")} onChange={(e) => setQ(e.target.value)} />
      </label>
      {failed ? (
        <ErrorState onRetry={() => (setFailed(false), setList(null), setRound((n) => n + 1))} compact />
      ) : !list ? (
        <Skeleton rows={4} />
      ) : list.items.length ? (
        <ul className="xpt__list" aria-label={t("who")}>
          {list.items.map((w) => (
            <li key={w.id}>
              <button type="button" className="xpt__who" onClick={() => onPick(w)}>
                <Face name={w.title} px={42} />
                <span><b>{w.title}</b>{w.sub ? <small>{w.sub}</small> : null}</span>
                <ChevronRight aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <StatusNote tone="neutral" title={t("none")} />
      )}
      {list?.hasMore && !failed ? <button type="button" className="btn btn--line btn--sm xpt__more" disabled={more} onClick={() => void next()}>{t("more")}</button> : null}
    </>
  );
}

function One({ service, who, onBack }: { service: Service; who: ConvOption; onBack: () => void }) {
  const t = useTranslations("svc.experts");
  const locale = useLocale();
  const uid = useId();
  const [state, setState] = useState<ExpertState | null>(null);
  const [failed, setFailed] = useState(false);
  // null = this account may not read work records.
  const [records, setRecords] = useState<ExperienceItem[] | null | undefined>(undefined);
  const [ids, setIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"" | "approve" | "revoke">("");
  const [err, setErr] = useState("");
  const [now] = useState(() => Date.now());

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const [s, r] = await Promise.allSettled([getExpertState(service.id, who.id, signal), listExperienceQueue({ status: "approved", sellerUserId: who.id, limit: 100 }, signal)]);
      if (signal?.aborted) return;
      if (s.status === "rejected" || (r.status === "rejected" && !(r.reason instanceof ApiError && r.reason.status === 403))) {
        logApiError("experts.state", s.status === "rejected" ? s.reason : (r as PromiseRejectedResult).reason);
        setFailed(true);
        return;
      }
      // Only this person's records, whatever the list came back with.
      const own = r.status === "fulfilled" ? r.value.items.filter((x) => x.status === "approved" && (!x.sellerUserId || x.sellerUserId === who.id)) : null;
      setState(s.value);
      setRecords(own);
      setIds(s.value.status === "approved" ? s.value.experienceIds.filter((id) => own?.some((x) => x.id === id)) : []);
    },
    [service.id, who.id],
  );
  useEffect(() => {
    const c = new AbortController();
    void Promise.resolve().then(() => load(c.signal));
    return () => c.abort();
  }, [load]);

  async function decide(action: "approve" | "revoke") {
    if (busy) return;
    if (action === "approve" && !ids.length) return setErr(t("need.records"));
    if (!reason.trim()) return setErr(t("need.reason"));
    setBusy(action);
    setErr("");
    try {
      const s = await decideExpert(service.id, who.id, action === "approve" ? { action, experienceIds: ids, reason } : { action, reason });
      setState(s);
      setReason("");
      if (s.status !== "approved") setIds([]);
      notify.success(t(action === "approve" ? "approved" : "revoked"), { id: "expert" });
    } catch (e) {
      logApiError("experts.decide", e);
      const code = marketErrorCode(e);
      setErr(t(code && t.has(`errors.${code}`) ? `errors.${code}` : e instanceof ApiError && e.status === 403 ? "errors.denied" : "errors.failed"));
      // Someone else decided first: what is true now is shown beside it.
      if (code === "expert_not_approved") void load();
    } finally {
      setBusy("");
    }
  }

  const given = state?.status === "approved";
  const spans = (records ?? []).map((r) => ({ id: r.id, at: spanOf(r, now) }));
  const from = Math.min(now - NEED * YEAR, ...spans.flatMap((s) => (s.at ? [s.at[0]] : [])));
  const years = yearsOf(spans.flatMap((s) => (s.at && ids.includes(s.id) ? [s.at] : [])));
  return (
    <>
      <div className="xpt__h">
        <button type="button" className="xpt__back" onClick={onBack} disabled={!!busy} aria-label={t("back")} title={t("back")}><ArrowLeft aria-hidden="true" /></button>
        <Face name={who.title} px={52} badge={given ? <Award /> : undefined} badgeTone={state?.evidenceValid ? "green" : "amber"} />
        <div>
          <h3>{who.title}</h3>
          {state ? <span className={`fx-pill t-${given ? (state.evidenceValid ? "green" : "amber") : state.status === "revoked" ? "rose" : "slate"}`}>{t(`state.${state.status}`)}</span> : null}
        </div>
      </div>
      {failed ? (
        <ErrorState onRetry={() => (setFailed(false), void load())} compact />
      ) : !state || records === undefined ? (
        <Skeleton rows={4} />
      ) : (
        <>
          {given || state.status === "revoked" || state.reason ? (
            <p className="xpt__facts">
              {given || state.status === "revoked" ? <span>{t(state.evidenceValid ? "valid" : "invalid")}</span> : null}
              {state.reason ? <span>{t("why", { text: state.reason })}</span> : null}
              {state.reviewedAt ? <span>{t("when", { date: dateOnly(state.reviewedAt, locale) })}</span> : null}
            </p>
          ) : null}
          <fieldset className="xpt__rec">
            <legend>{t("records")}</legend>
            {records === null ? (
              <StatusNote tone="warn" title={t("noAccess")} />
            ) : records.length ? (
              <>
                <div className="xpt__sum">
                  <Ring value={years / NEED} tone={years >= NEED ? "green" : "amber"} px={104} width={10}>{fmtNum(years, locale, 1)}</Ring>
                  <p><b>{t("years", { n: NEED })}</b><span>{t("recordsHint")}</span></p>
                </div>
                {records.map((r) => {
                  const s = spanOf(r, now);
                  return (
                  <div key={r.id} className="xpt__r" data-on={ids.includes(r.id) || undefined}>
                    <CheckBox checked={ids.includes(r.id)} disabled={!!busy} onChange={(on) => (setErr(""), setIds((x) => (on ? [...x, r.id] : x.filter((y) => y !== r.id))))}>
                      <b>{r.workplace || r.positions.map((p) => p.title).filter(Boolean).join(", ")}</b>
                      <small>
                        {[r.workplace ? r.positions.map((p) => p.title).filter(Boolean).join(", ") : "", r.startedAt ? `${dateOnly(r.startedAt, locale)} – ${r.endedAt ? dateOnly(r.endedAt, locale) : t("now")}` : ""].filter(Boolean).join(" · ")}
                      </small>
                    </CheckBox>
                    {s ? <span className="xpt__line" aria-hidden><i style={{ left: `${((s[0] - from) * 100) / (now - from)}%`, width: `${((s[1] - s[0]) * 100) / (now - from)}%` }} /></span> : null}
                    {r.evidence.map((ev) => (
                      <button key={ev.id} type="button" className="xpt__file" aria-label={t("file", { name: ev.fileName })} onClick={() => void downloadExperienceEvidence(ev).catch((e) => (logApiError("experts.file", e), setErr(t("errors.failed"))))}>
                        <FileText aria-hidden="true" />{ev.fileName}
                      </button>
                    ))}
                  </div>
                  );
                })}
              </>
            ) : (
              <StatusNote tone="neutral" title={t("noRecords")} />
            )}
          </fieldset>
          <div className="xpt__why">
            <label htmlFor={`${uid}-r`}>{t("reason")}</label>
            <textarea id={`${uid}-r`} rows={3} maxLength={500} value={reason} disabled={!!busy} placeholder={t(given ? "reasonOff" : "reasonPh")} onChange={(e) => (setReason(e.target.value), setErr(""))} />
          </div>
          {err ? <p className="field-err" role="alert">{err}</p> : null}
          <div className="xpt__acts">
            {given ? <button type="button" className="btn btn--line" disabled={!!busy} onClick={() => void decide("revoke")}>{busy === "revoke" ? t("saving") : t("revoke")}</button> : null}
            <button type="button" className="btn btn--pri" disabled={!!busy || !records?.length} onClick={() => void decide("approve")}>{busy === "approve" ? t("saving") : t(given ? "update" : "approve")}</button>
          </div>
        </>
      )}
    </>
  );
}
