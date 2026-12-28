"use client";

import "@/components/portal/sosIntake1920.css";
import "@/components/sos/wsos.css";
import "@/components/sos/clientSos.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, ArrowDown, Phone, Siren } from "lucide-react";
import { Ring } from "@/components/ui/fresh";
import { getClientProfile, type SosUsage } from "@/lib/services/backend";
import { isAborted, logApiError } from "@/lib/http";
import { fmtDate } from "@/lib/date";
import { useHotline } from "@/lib/contact";
import { syncFollowed } from "@/lib/sosCall";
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
import ActiveCases, { type ActiveCase } from "@/components/sos/ActiveCases";
import ClientCaseCards from "@/components/sos/ClientCaseCards";
import ClientCaseHistory, { type ClosedCase } from "@/components/sos/ClientCaseHistory";
import ConsentCards, { useConsents } from "@/components/sos/ConsentCards";
import UrgentDocOrder from "@/components/sos/UrgentDocOrder";
import AttendanceStart from "@/components/sos/AttendanceStart";
import AttendanceOver from "@/components/sos/AttendanceOver";
import { SOS_CHANGED } from "@/components/sos/OfferActions";
import { forgetCase, pendingCase } from "@/components/sos/pending";
import { WsxSkeleton } from "@/components/sos/WsxState";

// The two SOS journeys (user, 2026-12-28): an urgent document, and an advocate
// at an investigation or in court. The call to the operator is the hotline in
// the banner; the page has no operator form of its own.
const FLOWS = ["document", "attendance"] as const;
type Flow = (typeof FLOWS)[number];
const FLOW_ART = { document: "/img/xizmatlar/Hujjat_tayyor.webp", attendance: "/img/sos/Sud_jarayoni.webp" } as const;
// A finished document stays beside the page for a day, then it is history.
const FRESH_MS = 24 * 3600 * 1000;
// Nobody could take the call: offered again for this long.
const MISSED_MS = 2 * 3600 * 1000;
type Load<T> = { state: "loading" | "ready" | "missing"; data: T | null };
const PAYING = ["payment_pending", "attendance_payment"];
const artStyle = (src: string) => ({ "--art": `url(${src})` }) as CSSProperties;

function toFlow(block: ScrollLogicalPosition) {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.requestAnimationFrame(() => document.getElementById("wsx-flow")?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block }));
}

export default function ClientSos() {
  const { hotline, hotlineTel } = useHotline();
  const t = useTranslations("portal.client.sos");
  const tw = useTranslations("wsos");
  const [flow, pickFlow] = useUrlTab(FLOWS, "document");
  // The document the client is looking at; none: the order form.
  const [openDoc, setOpenDoc] = useState("");
  const locale = useLocale();
  // 2026-11-21 contract §9: the plan's SOS call minutes (30 per 30 days from
  // the plan start; chat does not count), from GET /clients/me.
  const [usage, setUsage] = useState<SosUsage | null>(null);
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
  // "unavailable" state with the hotline as the way out.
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
  // The visit case seen open here: when the advocate closes it, the client who
  // was told to wait for the decision reads it in the same place.
  const [watched, setWatched] = useState("");
  const loadAtt = useCallback(async (signal?: AbortSignal) => {
    try {
      const a = await getAttendance(signal);
      setAtt({ state: "ready", data: a });
      // The call this client made goes on to the next advocate: so do they.
      syncFollowed(a.items);
      const live = a.items.find((x) => isLiveAttendance(x.status));
      if (live) setWatched(live.uid);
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
  const [loadedAt] = useState(() => Date.now());
  const shownDoc = (d: { status: string; result: string; createdAt: string }) =>
    isLiveDoc(d.status) || (d.status === "completed" && !!d.result && new Date(d.createdAt).getTime() > loadedAt - FRESH_MS);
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
    // The call this client was in is over (IncomingCallWatcher).
    window.addEventListener(SOS_CHANGED, again);
    return () => {
      window.clearTimeout(soon);
      off();
      offSync();
      window.removeEventListener(SOS_CHANGED, again);
    };
  }, [loadAll]);
  // An advocate is being asked, or is on the line: seconds matter.
  const hot = liveAtt.some((a) => ["calling", "consulting", "lawyer_offered"].includes(a.status)) || liveDocs.some((d) => d.status === "lawyer_offered");
  usePoll(() => void loadAll(), hot ? 4_000 : 20_000, caseCount > 0 && !checking);

  // Come with a call or a visit under way: that is what opens first.
  const chose = useRef(false);
  const visiting = liveAtt.length > 0;
  useEffect(() => {
    if (chose.current || att.state === "loading") return;
    chose.current = true;
    if (visiting && !new URLSearchParams(window.location.search).has("tab")) pickFlow("attendance");
  }, [att.state, visiting, pickFlow]);

  const missed = attItems.find((a) => a.status === "expired" && a.operatorHelp && new Date(a.createdAt).getTime() > loadedAt - MISSED_MS && a === attItems.reduce((x, y) => (x.createdAt > y.createdAt ? x : y))) ?? null;
  const docOpen = liveDocs.find((d) => d.key === openDoc) ?? null;
  const active: ActiveCase[] = [
    ...liveAtt.map((a): ActiveCase => ({ kind: "att", id: a.uid, rec: { kind: "attendance", status: a.status, category: "", title: "" }, until: a.status === "calling" ? a.ringUntil : a.holdUntil, since: a.createdAt })),
    ...liveDocs.map((d): ActiveCase => ({ kind: "doc", id: d.key, rec: { kind: "document", status: d.status, category: "", title: d.title }, until: d.status === "completed" || d.status === "payment_pending" ? "" : d.deadlineAt, since: d.createdAt })),
    ...liveSos.map((x): ActiveCase => ({ kind: "sos", id: x.id, rec: x, until: "", since: x.createdAt })),
  ];
  function show(f: Flow, doc = "") {
    pickFlow(f);
    setOpenDoc(doc);
    toFlow("nearest");
  }
  const over = liveAtt.length ? null : (attItems.find((a) => a.uid === watched && a.status === "completed") ?? null);
  const overId = over?.uid ?? "";
  useEffect(() => {
    if (overId) toFlow("start");
  }, [overId]);
  const cards = { providers, checking, onChanged: loadAll };
  const wait = (
    <div className="lx-card wsx-flow">
      <WsxSkeleton label={tw("common.loading")} />
    </div>
  );

  return (
    <div className="sos2 sosi wsx-hub">
      <section className="sh" aria-label={t("title")}>
        <span className="sh__ic fx-live" aria-hidden><Siren /></span>
        <p className="sh__t">{t("subtitle")}</p>
        {usage?.active && usage.limitSeconds > 0 ? (
          <div className="sh__min" data-ai-id="sos.minutes" title={usage.resetAt ? t("minutesReset", { date: fmtDate(usage.resetAt, locale) }) : t("minutesNote")}>
            <Ring value={usage.remainingSeconds / usage.limitSeconds} px={58} width={10}>{mins(usage.remainingSeconds)}</Ring>
            {t("minutesLeft", { left: mins(usage.remainingSeconds), total: mins(usage.limitSeconds) })}
          </div>
        ) : null}
        <a className="sh__call" href={hotlineTel} aria-label={`${t("callNow")}: ${hotline}`} data-ai-target="sos:call">
          <span aria-hidden><Phone /></span>
          <b>{hotline}</b>
        </a>
      </section>

      <ConsentCards items={consents.items} reload={consents.reload} />

      {active.length ? (
        <a className="sx-jump" href="#sos-active" data-ai-id="sos.jump">
          <i className="fx-live" aria-hidden />
          {tw("hub.activeTitle")} · {active.length}
          <ArrowDown aria-hidden />
        </a>
      ) : null}

      <div className={`sx-grid${active.length || closed.length ? "" : " is-one"}`}>
        <div className="wsx-main">
          {/* One tab stop; the arrow keys, Home and End move between the two. */}
          <div
            className="sw"
            role="tablist"
            aria-label={tw("hub.choiceTitle")}
            data-ai-target="sos:journeys"
            onKeyDown={(e) => {
              const to = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key) ? FLOWS[1 - FLOWS.indexOf(flow)] : e.key === "Home" ? FLOWS[0] : e.key === "End" ? FLOWS[1] : null;
              if (!to) return;
              e.preventDefault();
              pickFlow(to);
              document.getElementById(`wsx-tab-${to}`)?.focus();
            }}
          >
            {FLOWS.map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                id={`wsx-tab-${f}`}
                aria-selected={flow === f}
                tabIndex={flow === f ? 0 : -1}
                aria-controls="wsx-flow"
                className={`sw__b sw__b--${f}${flow === f ? " on" : ""}`}
                onClick={() => pickFlow(f)}
                data-ai-id={`sos.flow.${f}`}
              >
                <i style={artStyle(FLOW_ART[f])} aria-hidden />
                <b>{tw(`hub.${f}.t`)}</b>
              </button>
            ))}
          </div>

          <div id="wsx-flow" key={`${flow}${docOpen?.key ?? ""}`} role="tabpanel" aria-labelledby={`wsx-tab-${flow}`} className="wsx-flowwrap sx-flow" data-ai-target="sos:flow">
            {flow === "attendance" ? (
              att.state === "loading" ? (
                wait
              ) : liveAtt.length ? (
                <ClientCaseCards {...cards} docs={[]} att={liveAtt} sos={[]} />
              ) : over ? (
                <AttendanceOver id={over.uid} trial={over.trial} onNew={() => setWatched("")} />
              ) : (
                <AttendanceStart
                  catalog={att.data?.catalog ?? []}
                  usage={att.data?.usage ?? { active: false, remainingSeconds: null, limitSeconds: null, resetAt: "" }}
                  providers={providers}
                  unavailable={att.state === "missing"}
                  missed={missed}
                  onReload={async () => (await loadAtt()).catalog}
                  onStarted={async () => {
                    await loadAll();
                    // The long form gives way to a short card: keep it in view.
                    toFlow("start");
                  }}
                />
              )
            ) : docs.state === "loading" ? (
              wait
            ) : docOpen ? (
              <>
                <button type="button" className="sx-back" onClick={() => setOpenDoc("")} data-ai-id="sos.doc.new">
                  <ArrowLeft aria-hidden />
                  {tw("hub.newDoc")}
                </button>
                <ClientCaseCards {...cards} docs={[docOpen]} att={[]} sos={[]} />
              </>
            ) : (
              <UrgentDocOrder
                catalog={docs.data?.catalog ?? []}
                providers={providers}
                unavailable={docs.state === "missing"}
                onReload={async () => (await loadDocs()).catalog}
                onOrdered={async (key) => {
                  await loadAll();
                  show("document", key);
                }}
              />
            )}
          </div>
        </div>
        {active.length || closed.length ? (
          <aside className="sx-side">
            <ActiveCases items={active} current={flow === "attendance" ? liveAtt[0]?.uid : docOpen?.key} onPick={(c) => show(c.kind === "att" ? "attendance" : "document", c.kind === "doc" ? c.id : "")} />
            <ClientCaseHistory items={closed} />
          </aside>
        ) : null}
      </div>
    </div>
  );
}
