"use client";

import "@/components/portal/sosIntake1920.css";
import "@/components/sos/wsos.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, CircleCheck, FileText, Gavel, Headset, MessageSquareText, PencilLine, Phone, RotateCcw, Siren, TriangleAlert, Zap } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { createSosRequest, getClientProfile, type SosRequest, type SosUsage } from "@/lib/services/backend";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { fmtDate } from "@/lib/date";
import { useHotline } from "@/lib/contact";
import { initials } from "@/lib/lawyers";
import { useUrlTab } from "@/lib/useUrlTab";
import { getCheckoutProviders } from "@/lib/services/paymentProviders";
import {
  getAttendance,
  getUrgentDocs,
  isLiveAttendance,
  isLiveDoc,
  type Attendance,
  type UrgentDocs,
} from "@/lib/services/workspaceSos";
import { isLiveCase, isSosEvent, listMySos, withPlan, type SosRecord } from "@/lib/services/clientSos";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { usePoll } from "@/lib/useSupportEvents";
import type { PickOption } from "@/components/payments/PayProviderPicker";
import ClientCaseCards from "@/components/sos/ClientCaseCards";
import ClientCaseHistory, { type ClosedCase } from "@/components/sos/ClientCaseHistory";
import ConsentCards, { useConsents } from "@/components/sos/ConsentCards";
import UrgentDocOrder from "@/components/sos/UrgentDocOrder";
import AttendanceStart from "@/components/sos/AttendanceStart";
import { forgetCase, pendingCase } from "@/components/sos/pending";
import { WsxSkeleton } from "@/components/sos/WsxState";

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
// The three SOS journeys of the 2026-12-21 contract (§4); the operator
// intake (POST /sos, unchanged) stays the first and default one.
const FLOWS = ["operator", "document", "attendance"] as const;
const FLOW_ICON = { operator: Headset, document: FileText, attendance: Gavel } as const;
type Load<T> = { state: "loading" | "ready" | "missing"; data: T | null };
const PAYING = ["payment_pending", "attendance_payment"];
const artStyle = (src: string) => ({ "--art": `url(${src})` }) as CSSProperties;

export default function ClientSos() {
  const { hotline, hotlineTel } = useHotline();
  const t = useTranslations("portal.client.sos");
  const tx = useTranslations("lxSos");
  const router = useRouter();
  const [cat, setCat] = useState("");
  const [desc, setDesc] = useState("");
  const tw = useTranslations("wsos");
  const [flow, pickFlow] = useUrlTab(FLOWS, "operator");
  const [stage, setStage] = useState<"idle" | "connecting" | "connected" | "sent" | "limit" | "failed">("idle");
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

  // The client's cases and catalogs. Each source is read on its own, so a
  // server without one route still shows the others; a missing route is an
  // "unavailable" state with the operator as the way out.
  const [docs, setDocs] = useState<Load<UrgentDocs>>({ state: "loading", data: null });
  const [att, setAtt] = useState<Load<Attendance>>({ state: "loading", data: null });
  const [records, setRecords] = useState<SosRecord[]>([]);
  const [providers, setProviders] = useState<PickOption[] | null>(null);
  const [checking, setChecking] = useState("");
  const consents = useConsents(true);
  const loadDocs = useCallback(async (signal?: AbortSignal) => {
    try {
      const d = await getUrgentDocs(signal);
      setDocs({ state: "ready", data: d });
      return d;
    } catch (e) {
      if (isAborted(e)) throw e;
      logApiError("sos.docs", e);
      setDocs((cur) => (cur.data ? cur : { state: "missing", data: null }));
      throw e;
    }
  }, []);
  const loadAtt = useCallback(async (signal?: AbortSignal) => {
    try {
      const a = await getAttendance(signal);
      setAtt({ state: "ready", data: a });
      return a;
    } catch (e) {
      if (isAborted(e)) throw e;
      logApiError("sos.attendance", e);
      setAtt((cur) => (cur.data ? cur : { state: "missing", data: null }));
      throw e;
    }
  }, []);
  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      await Promise.allSettled([
        loadDocs(signal),
        loadAtt(signal),
        listMySos(signal).then(setRecords, (e) => !isAborted(e) && logApiError("sos.me", e)),
      ]);
    },
    [loadDocs, loadAtt],
  );
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => loadAll(ctl.signal));
    getCheckoutProviders(ctl.signal).then(
      (p) => setProviders(p.items.filter((x) => x.enabled).map((x) => ({ provider: x.provider, label: x.label }))),
      // Unknown list: the forms fall back to the default provider.
      () => setProviders(null),
    );
    return () => ctl.abort();
  }, [loadAll]);

  // Back from a payment page: the same case reads "Checking payment" and is
  // re-read every 5 s for two minutes, or until it leaves the paying state.
  const docItems = useMemo(() => docs.data?.items ?? [], [docs]);
  // A visit case paid with plan minutes is known from its record (GET
  // /sos/me): only such a case may be cancelled while it waits.
  const attItems = useMemo(() => withPlan(att.data?.items ?? [], records), [att, records]);
  const polls = useRef(0);
  useEffect(() => {
    const p = pendingCase();
    if (p) void Promise.resolve().then(() => setChecking(p.key));
  }, []);
  useEffect(() => {
    if (!checking) return;
    const it = [...docItems.map((d) => ({ key: d.key, status: d.status })), ...attItems.map((a) => ({ key: a.uid, status: a.status })), ...records.map((x) => ({ key: x.id, status: x.status }))].find((x) => x.key === checking);
    if ((it && !PAYING.includes(it.status)) || polls.current >= 24) {
      forgetCase();
      void Promise.resolve().then(() => setChecking(""));
      return;
    }
    const id = window.setTimeout(() => {
      polls.current += 1;
      void loadAll();
    }, 5000);
    return () => window.clearTimeout(id);
  }, [checking, docItems, attItems, records, loadAll]);
  const shownDoc = (d: { status: string; result: string }) => isLiveDoc(d.status) || (d.status === "completed" && !!d.result);
  const liveDocs = docItems.filter(shownDoc);
  const liveAtt = attItems.filter((a) => isLiveAttendance(a.status));
  // Documents and visits have cards of their own, from their own lists.
  const liveSos = records.filter((x) => x.kind === "call" && isLiveCase(x));
  const caseCount = liveDocs.length + liveAtt.length + liveSos.length;
  // What is over, newest first: from the records, and from the two lists for
  // anything the records did not bring.
  const known = new Set(records.map((x) => x.id));
  const onTop = new Set([...liveDocs.map((d) => d.key), ...liveAtt.map((a) => a.uid)]);
  const reasonOf = new Map([...docItems.map((d) => [d.key, d.reason] as const), ...attItems.map((a) => [a.uid, a.reason] as const)]);
  const closed: ClosedCase[] = [
    ...records.filter((x) => !isLiveCase(x) && !onTop.has(x.id)).map((x) => ({ ...x, reason: reasonOf.get(x.id) })),
    ...docItems.filter((d) => !shownDoc(d) && !known.has(d.key)).map((d) => ({ id: d.key, kind: "document" as const, status: d.status, category: "urgent_document", title: d.title, createdAt: d.createdAt, reason: d.reason })),
    ...attItems.filter((a) => !isLiveAttendance(a.status) && !known.has(a.uid)).map((a) => ({ id: a.uid, kind: "attendance" as const, status: a.status, category: "urgent_attendance", title: "", createdAt: a.createdAt, reason: a.reason })),
  ].sort((x, y) => (y.createdAt || "").localeCompare(x.createdAt || ""));

  // A case moves without the client: an operator takes it, sends a payment
  // (sos.payment_requested), an advocate answers. The cases are read again on
  // every such event, after a lost connection, and every 20 s while one is open.
  useEffect(() => {
    let soon = 0;
    const again = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(() => void loadAll(), 300);
    };
    const off = subscribeUserEvents((ev) => isSosEvent(ev) && again());
    const offSync = onUserSocketResync(again);
    return () => {
      window.clearTimeout(soon);
      off();
      offSync();
    };
  }, [loadAll]);
  usePoll(() => void loadAll(), 20_000, caseCount > 0 && !checking);

  async function trigger() {
    if (busy) return;
    setBusy(true);
    setStage("connecting");
    try {
      const r = await createSosRequest({ category: cat || "other", description: desc.trim() });
      setReq(r);
      setStage(r.roomId ? "connected" : "sent");
      void listMySos().then(setRecords, () => undefined);
    } catch (e) {
      // §9: no SOS minutes left this period — say so, and when they return.
      if (e instanceof ApiError && e.status === 402 && (e.code === "feature_limit_exhausted" || !e.code)) {
        const d = e.data && typeof e.data.detail === "object" && e.data.detail ? (e.data.detail as Record<string, unknown>) : {};
        setResetAt(typeof d.reset_at === "string" ? d.reset_at : usage?.resetAt ?? "");
        setStage("limit");
        return;
      }
      // §4 A: a failed request is "unavailable", with a retry and the hotline —
      // never shown as sent.
      setStage("failed");
    } finally {
      setBusy(false);
    }
  }

  // The page is the dashboard's vocabulary: the shell's header names it, the
  // banner is the flat SOS red with the emergency picture in a white circle,
  // the cards are .lx-card cards. Order (§4): an operator's permission
  // request, the client's live cases, then the three journeys; the side
  // stays beside every state, so the column never jumps.
  const operatorForm = (
    <>
      {stage === "idle" ? (
        <div className="sos2__form lx-card sosi-form">
          <h2 className="sos2__h2 cx-h3">{tw("op.formTitle")}</h2>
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
            <span>{tw("op.send")}</span>
          </button>
          <p className="sos2__hint sosi-hint">{tw("op.hint")}</p>
        </div>
      ) : null}

      {stage === "connecting" ? (
        <div className="sos2__status lx-card sosi-state" role="status">
          <span className="sosi-state__art" style={artStyle(HERO_ART)} aria-hidden>
            <i className="sos2__spin sosi-state__ring" />
          </span>
          <b className="sosi-state__t">{tw("op.sending")}</b>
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
          <a className="sos2__call sosi-hot" href={hotlineTel}>
            <span className="sosi-hot__i"><Phone /></span>
            <span className="sosi-hot__t">
              <span>{t("callNow")}</span>
              <b>{hotline}</b>
            </span>
          </a>
        </div>
      ) : null}

      {stage === "sent" || stage === "failed" ? (
        <div className="sos2__panel lx-card sosi-state" role={stage === "failed" ? "alert" : "status"} data-ai-id={`sos.operator.${stage}`}>
          {stage === "sent" ? (
            <span className="sos2__ok sosi-state__ok"><CircleCheck /></span>
          ) : (
            <span className="sos2__ok sosi-state__ok wsx-state-err" aria-hidden><TriangleAlert /></span>
          )}
          <b className="sosi-state__t">{stage === "sent" ? tw("op.sentTitle") : tw("op.failTitle")}</b>
          <span className="sos2__psub sosi-state__s">{stage === "sent" ? tw("op.sentSub") : tw("op.failSub")}</span>
          {stage === "sent" ? <span className="sosi-state__s wsx-note">{tw("op.notCall")}</span> : null}
          <a className="sos2__call sosi-hot" href={hotlineTel}>
            <span className="sosi-hot__i"><Phone /></span>
            <span className="sosi-hot__t">
              <span>{t("callNow")}</span>
              <b>{hotline}</b>
            </span>
          </a>
          {stage === "failed" ? (
            <button className="btn btn--pri sosi-state__btn" type="button" onClick={trigger} disabled={busy} data-ai-id="sos.operator.retry">
              <RotateCcw />
              {tw("common.retry")}
            </button>
          ) : null}
          {/* Back to the form; the situation and the text stay as typed. */}
          <button className="btn btn--line sosi-state__btn" type="button" onClick={() => setStage("idle")} data-ai-id={`sos.operator.${stage === "failed" ? "edit" : "again"}`}>
            {stage === "failed" ? <PencilLine /> : null}
            {stage === "failed" ? tw("op.edit") : t("again")}
          </button>
        </div>
      ) : null}
    </>
  );

  return (
    <div className="sos2 sosi wsx-hub">
      <section className="sos2__hero sosi-hero" aria-label={t("title")}>
        <span className="sosi-hero__art" style={artStyle(HERO_ART)} aria-hidden />
        <div className="sos2__heromain sosi-hero__main">
          <p className="sos2__sub sosi-hero__lead">{t("subtitle")}</p>
          <p className="sosi-hero__note">{tx("sos.heroNote")}</p>
        </div>
        <a className="sos2__herocall sosi-call" href={hotlineTel} data-ai-target="sos:call">
          <span className="sos2__calli sosi-call__i"><Phone /></span>
          <span className="sos2__callt sosi-call__t">
            <span className="sos2__calll">{t("callNow")}</span>
            <b>{hotline}</b>
          </span>
        </a>
      </section>

      <ConsentCards items={consents.items} reload={consents.reload} />

      <div className="sos2__grid sosi-grid">
        <div className="wsx-main">
          {caseCount ? (
            <section className="wsx-active lx-card" aria-labelledby="wsx-active-h" data-ai-id="sos.active">
              <h2 className="cx-h3" id="wsx-active-h">
                {tw("hub.activeTitle")} <span className="cx-count">{caseCount}</span>
              </h2>
              <ClientCaseCards
                docs={liveDocs}
                att={liveAtt}
                sos={liveSos}
                providers={providers}
                checking={checking}
                onChanged={async () => {
                  await loadAll();
                }}
              />
            </section>
          ) : null}

          <section className="wsx-choices" aria-labelledby="wsx-choice-h">
            <h2 className="cx-h3 wsx-choices__h" id="wsx-choice-h">{tw("hub.choiceTitle")}</h2>
            {/* One tab stop; the arrow keys, Home and End move between the journeys. */}
            <div
              className="wsx-choices__row"
              role="tablist"
              aria-labelledby="wsx-choice-h"
              onKeyDown={(e) => {
                const i = FLOWS.indexOf(flow);
                const n = FLOWS.length;
                const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
                if (to < 0) return;
                e.preventDefault();
                pickFlow(FLOWS[to]);
                document.getElementById(`wsx-tab-${FLOWS[to]}`)?.focus();
              }}
            >
              {FLOWS.map((f) => {
                const Ic = FLOW_ICON[f];
                return (
                  <button
                    key={f}
                    type="button"
                    role="tab"
                    id={`wsx-tab-${f}`}
                    aria-selected={flow === f}
                    tabIndex={flow === f ? 0 : -1}
                    aria-controls="wsx-flow"
                    className={`wsx-choice${flow === f ? " on" : ""}`}
                    onClick={() => pickFlow(f)}
                    data-ai-id={`sos.flow.${f}`}
                  >
                    <span className="wsx-choice__ic" aria-hidden><Ic /></span>
                    <span className="wsx-choice__m">
                      <b className="wsx-choice__t">{tw(`hub.${f}.t`)}</b>
                      <span className="wsx-choice__s">{tw(`hub.${f}.s`)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <div id="wsx-flow" role="tabpanel" aria-labelledby={`wsx-tab-${flow}`} className="wsx-flowwrap">
            {flow === "operator" ? operatorForm : null}
            {flow === "document" ? (
              docs.state === "loading" ? (
                <div className="lx-card wsx-flow">
                  <WsxSkeleton label={tw("common.loading")} />
                </div>
              ) : (
                <UrgentDocOrder
                  catalog={docs.data?.catalog ?? []}
                  providers={providers}
                  unavailable={docs.state === "missing"}
                  onReload={async () => (await loadDocs()).catalog}
                />
              )
            ) : null}
            {flow === "attendance" ? (
              att.state === "loading" ? (
                <div className="lx-card wsx-flow">
                  <WsxSkeleton label={tw("common.loading")} />
                </div>
              ) : (
                <AttendanceStart
                  catalog={att.data?.catalog ?? []}
                  usage={att.data?.usage ?? { active: false, remainingSeconds: null, limitSeconds: null, resetAt: "" }}
                  providers={providers}
                  unavailable={att.state === "missing"}
                  onReload={async () => (await loadAtt()).catalog}
                  onStarted={async () => {
                    await loadAll();
                    // The new case now leads "Faol ishlarim" at the top: show it.
                    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                    window.requestAnimationFrame(() => document.querySelector('[data-ai-id="sos.active"]')?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }));
                  }}
                />
              )
            ) : null}
          </div>
          <ClientCaseHistory items={closed} />
        </div>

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
            <h3 className="sos2__h3 cx-h3">{tw("hub.howTitle")}</h3>
            <ol className="sos2__steps sosi-steps">
              <li><span className="cx-count">1</span>{tw("hub.step1")}</li>
              <li><span className="cx-count">2</span>{tw("hub.step2")}</li>
              <li><span className="cx-count">3</span>{tw("hub.step3")}</li>
            </ol>
          </div>
          <div className="sos2__how lx-card sosi-how wsx-quick">
            <span className="wsx-quick__ic" aria-hidden><Zap /></span>
            <p className="wsx-quick__t">{tw("hub.quick")}</p>
            <Link className="cx-link" href="/portal/client/urgent">{tw("hub.quickLink")}</Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
