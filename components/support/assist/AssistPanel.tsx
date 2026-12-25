"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ComponentType, type KeyboardEvent, type ReactNode, type SVGProps } from "react";
import { useLocale, useTranslations } from "next-intl";
import { isAborted } from "@/lib/http";
import { errorText } from "@/lib/errorText";
import { aiId } from "@/lib/ai/ids";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import type { BackendPlan } from "@/lib/services/backend";
import { isClosedStatus, type SupportTicket } from "@/lib/services/support";
import {
  assistBlockOf,
  assistLiveOf,
  assistUrgentRoute,
  getAssistContext,
  loadAssistPlans,
  probeAssistUrgentRoute,
  subscribeAssistUrgentRoute,
  type AssistBlock,
  type AssistCapabilities,
  type AssistContext,
  type AssistUrgentRoute,
} from "@/lib/services/supportAssist";
import { IconAlert, IconBolt, IconBriefcase, IconCard, IconCoins, IconFileText, IconHeadset, IconInfo, IconLock, IconRefresh, IconUser } from "@/components/icons";
import { AssistAiHistory, AssistClientCard, AssistOverview } from "./AssistSummary";
import AssistPlan, { type AssistPlansState } from "./AssistPlan";
import AssistDoc from "./AssistDoc";
import AssistMarket from "./AssistMarket";
import AssistSupplemental from "./AssistSupplemental";
import AssistUrgent, { type AssistUrgentState } from "./AssistUrgent";
import { AssistNote } from "./bits";
import AssistConsent from "./AssistConsent";
import { isConsentRequired, type ConsentAction } from "@/lib/services/workspaceSos";

type Tab = "plan" | "doc" | "market" | "supplement" | "urgent";
const TABS: Tab[] = ["plan", "doc", "market", "supplement", "urgent"];
const AI_TAB: Record<Tab, string> = { plan: "subscription", doc: "document", market: "marketplace", supplement: "marketplace-additional-payment", urgent: "urgent-advokat" };
const TAB_ICON: Record<Tab, ComponentType<SVGProps<SVGSVGElement>>> = { plan: IconCard, doc: IconFileText, market: IconBriefcase, supplement: IconCoins, urgent: IconBolt };
const LIVE_SETTLE_MS = 600;
// The permission each action takes from the client (workspaces/consent.py
// consume); additional payments take none.
const CONSENT_ACTION: Partial<Record<Tab, ConsentAction>> = { plan: "plan", doc: "document", market: "service", urgent: "urgent" };

type Load = { ticketId: string; key: string; ctx: AssistContext | null; error: unknown; at: number };
type Plans = { locale: string; status: "ready" | "error"; all: BackendPlan[]; sellable: BackendPlan[] };
type Lock = "claim" | "other" | "closed" | "notClient" | "missing" | "unavailable";
type Known = { client: string; ids: Set<string> };

const LOCK_OF: Record<AssistBlock, Lock> = {
  closed: "closed",
  notClient: "notClient",
  notAssigned: "other",
  missing: "missing",
  unavailable: "unavailable",
};
const RELOADABLE = new Set<AssistBlock>(["unavailable", "notAssigned"]);
const serverRoute = (): AssistUrgentRoute => "unknown";

function knownOf(ctx: AssistContext | null): Known {
  if (!ctx) return { client: "", ids: new Set() };
  const ids = [
    ...ctx.recentDocuments.flatMap((d) => [d.id, d.workId]),
    ...ctx.recentOrders.flatMap((o) => [o.id, o.workId]),
    ...ctx.pendingRequests.flatMap((p) => [p.id, p.workId]),
  ].filter(Boolean);
  return { client: ctx.client?.id ?? "", ids: new Set(ids) };
}

export default function AssistPanel({
  ticket,
  mine,
  readOnly = false,
  missing = false,
  refreshKey = 0,
  onCall,
  calling = "",
  onActed,
  onCapabilities,
}: {
  ticket: SupportTicket;
  mine: boolean;
  readOnly?: boolean;
  missing?: boolean;
  refreshKey?: number;
  onCall?: (type: "audio" | "video") => void;
  calling?: "audio" | "video" | "";
  onActed?: (ticketId: string) => void;
  onCapabilities?: (ticketId: string, caps: AssistCapabilities) => void;
}) {
  const t = useTranslations("support.assist");
  const tc = useTranslations("common");
  const locale = useLocale();
  const uid = useId();
  const ticketId = ticket.id;
  const closed = isClosedStatus(ticket.status);
  const viewOnly = readOnly && !mine;
  const active = (mine || viewOnly) && !missing && Boolean(ticketId) && Boolean(ticket.operatorUserId) && !closed;
  const [tick, setTick] = useState(0);
  const [load, setLoad] = useState<Load>({ ticketId: "", key: "", ctx: null, error: null, at: 0 });
  const [hard, setHard] = useState<{ ticketId: string; block: AssistBlock } | null>(null);
  const [plans, setPlans] = useState<Plans | null>(null);
  const [planTick, setPlanTick] = useState(0);
  const [tab, setTab] = useState<Tab>("plan");
  const [consentNudge, setConsentNudge] = useState(0);
  const [seen, setSeen] = useState<Record<Tab, boolean>>({ plan: true, doc: false, market: false, supplement: false, urgent: false });
  const route = useSyncExternalStore(subscribeAssistUrgentRoute, assistUrgentRoute, serverRoute);
  const plansFor = useRef("");
  const capsCb = useRef(onCapabilities);
  const known = useRef<Known>(knownOf(null));
  const reqKey = `${ticketId}|${refreshKey}|${tick}`;
  const planKey = `${locale}|${planTick}`;

  useEffect(() => {
    capsCb.current = onCapabilities;
  });

  useEffect(() => {
    if (!active) return;
    const c = new AbortController();
    const at = Date.now();
    getAssistContext(ticketId, c.signal)
      .then((ctx) => {
        if (c.signal.aborted) return;
        setLoad({ ticketId, key: reqKey, ctx, error: null, at });
        setHard(null);
        capsCb.current?.(ticketId, ctx.capabilities);
      })
      .catch((e: unknown) => {
        if (isAborted(e) || c.signal.aborted) return;
        setLoad((cur) => (cur.ticketId === ticketId ? { ...cur, key: reqKey, error: e } : { ticketId, key: reqKey, ctx: null, error: e, at: 0 }));
      });
    return () => c.abort();
  }, [active, ticketId, reqKey]);

  useEffect(() => {
    if (!active || plansFor.current === planKey) return;
    let alive = true;
    const lang = locale;
    loadAssistPlans(lang)
      .then((r) => {
        if (!alive) return;
        plansFor.current = planKey;
        setPlans({ locale: lang, status: "ready", all: r.all, sellable: r.sellable });
      })
      .catch(() => {
        if (alive) setPlans({ locale: lang, status: "error", all: [], sellable: [] });
      });
    return () => {
      alive = false;
    };
  }, [active, locale, planKey]);

  useEffect(() => {
    if (!active) return;
    let timer = 0;
    const kick = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTick((n) => n + 1), LIVE_SETTLE_MS);
    };
    const offEvents = subscribeUserEvents((raw) => {
      const e = assistLiveOf(raw);
      // Assist creation events carry the client_user_id and must refresh the
      // client's overview immediately; payment lifecycle events are handled
      // by the result cards once an operator has created the record.
      if (!e) return;
      const k = known.current;
      if ((k.client && e.clientIds.includes(k.client)) || e.ids.some((id) => k.ids.has(id))) kick();
    });
    const offSync = onUserSocketResync(kick);
    return () => {
      offEvents();
      offSync();
      window.clearTimeout(timer);
    };
  }, [active, ticketId]);

  const current = load.ticketId === ticketId ? load : null;
  const ctx = current?.ctx ?? null;
  const error = current?.error ?? null;
  const block = (hard && hard.ticketId === ticketId ? hard.block : null) ?? assistBlockOf(error);
  const refreshing = active && current !== null && current.key !== reqKey;
  const plansNow = plans && plans.locale === locale ? plans : null;
  const plansState: AssistPlansState = {
    status: plansNow ? plansNow.status : "loading",
    sellable: plansNow?.sellable ?? [],
    retry: () => {
      setPlans(null);
      setPlanTick((n) => n + 1);
    },
  };
  const urgentCap = ctx ? ctx.capabilities.urgentAdvokatRequest : null;
  const wantProbe = active && !viewOnly && ctx !== null && urgentCap === null && route === "unknown";
  const urgentState: AssistUrgentState = route === "missing" ? "soon" : urgentCap === true || route === "open" ? "open" : "checking";

  useEffect(() => {
    known.current = knownOf(ctx);
  });

  useEffect(() => {
    if (wantProbe) probeAssistUrgentRoute(ticketId);
  }, [wantProbe, ticketId]);

  const reload = () => setTick((n) => n + 1);
  const done = () => {
    onActed?.(ticketId);
    reload();
  };
  const onBlock = (e: unknown) => {
    // No permission from the client for this action: the strip above the
    // form says so and offers to ask — not a raw error, not a locked panel.
    if (isConsentRequired(e)) {
      setConsentNudge((n) => n + 1);
      return true;
    }
    const b = assistBlockOf(e);
    if (!b || b === "unavailable") return false;
    setHard({ ticketId, block: b });
    return true;
  };

  const pick = (k: Tab) => {
    setTab(k);
    setSeen((s) => (s[k] ? s : { ...s, [k]: true }));
  };
  // Only the actions the ticket's capabilities allow are offered (owner law
  // 2026-11-08: an action the operator may not do is not shown at all).
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>, shown: Tab[], cur: Tab) => {
    if (!shown.length) return;
    const i = Math.max(0, shown.indexOf(cur));
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % shown.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + shown.length) % shown.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = shown.length - 1;
    if (next < 0) return;
    e.preventDefault();
    pick(shown[next]);
    document.getElementById(`${uid}-tab-${shown[next]}`)?.focus();
  };

  const lockOf = (): Lock => (closed ? "closed" : ticket.operatorUserId ? "other" : "claim");
  const lockIcon = (k: Lock) => (k === "notClient" ? <IconUser /> : k === "missing" || k === "unavailable" ? <IconInfo /> : <IconLock />);
  const lockView = (k: Lock, extra?: ReactNode) => (
    <AssistNote icon={lockIcon(k)} title={t(`locked.${k}Title`)} text={t(`locked.${k}Text`)}>
      {extra}
    </AssistNote>
  );
  const retry = (
    <button type="button" className="btn btn--line btn--sm" onClick={reload} disabled={refreshing}>
      <IconRefresh />
      {tc("retry")}
    </button>
  );
  const skeleton = (
    <div className="sasst__sk" aria-busy="true">
      <i />
      <i />
      <i />
    </div>
  );

  let body: ReactNode;
  if (missing) {
    body = lockView("missing");
  } else if (!active) {
    body = ticket.status ? lockView(lockOf()) : skeleton;
  } else if (block) {
    body = lockView(LOCK_OF[block], RELOADABLE.has(block) ? retry : null);
  } else if (!ctx && !error) {
    body = skeleton;
  } else if (!ctx) {
    body = (
      <AssistNote icon={<IconAlert />} title={t("locked.errorTitle")} text={errorText(error, tc)}>
        {retry}
      </AssistNote>
    );
  } else {
    const caps = ctx.capabilities;
    const allowed: Record<Tab, boolean> = {
      plan: caps.subscriptionCheckout,
      doc: caps.documentLawyerRequest,
      market: caps.marketplacePurchaseRequest,
      supplement: caps.marketplacePurchaseRequest || ctx.supplementals.length > 0,
      urgent: caps.urgentAdvokatRequest !== false,
    };
    const shown = TABS.filter((k) => allowed[k]);
    const cur: Tab = shown.includes(tab) ? tab : (shown[0] ?? tab);
    const supOpen = ctx.supplementals.filter((s) => s.status === "pending" || s.status === "escalated").length;
    const soon = (k: Tab) => k === "urgent" && allowed.urgent && urgentState === "soon";
    const hint = (k: Tab) => (soon(k) ? t("tabs.soon") : k === "supplement" && supOpen ? t("tabs.hint.supplementOpen", { n: supOpen }) : t(`tabs.hint.${k}`));
    const section = (k: Tab) => {
      const common = { ticketId, client: ctx.client, clientName: ticket.clientName, ctx, ctxAt: current?.at ?? 0, onDone: done, onBlock };
      if (k === "plan") return <AssistPlan key={ticketId} {...common} plans={plansState} />;
      if (k === "doc") return <AssistDoc key={ticketId} {...common} />;
      if (k === "urgent") return <AssistUrgent key={ticketId} {...common} state={urgentState} />;
      if (k === "supplement") return <AssistSupplemental key={ticketId} {...common} />;
      return <AssistMarket key={ticketId} {...common} />;
    };
    body = (
      <>
        {error ? (
          <div className="sasst__staleb" role="status">
            <span>{t("stale")}</span>
            <button type="button" className="sasst__link" onClick={reload} disabled={refreshing}>
              {tc("retry")}
            </button>
          </div>
        ) : null}
        {viewOnly ? (
          <p className="sasst__view" role="note">
            <IconInfo aria-hidden="true" />
            <span>{t("viewOnly")}</span>
          </p>
        ) : null}
        <AssistClientCard ctx={ctx} ticket={ticket} onCall={viewOnly ? undefined : onCall} calling={calling} />
        <AssistAiHistory key={ticketId} history={ctx.aiHistory} />
        <AssistOverview ctx={ctx} plans={plansNow?.all ?? []} plansReady={plansNow !== null} />
        {viewOnly || !shown.length ? null : (
          <div className="sasst__card sasst__acard">
            <h4 className="sasst__h4" id={`${uid}-acts`}>
              {t("tabs.label")}
            </h4>
            <div className="sasst__menu" role="tablist" aria-labelledby={`${uid}-acts`} onKeyDown={(e) => onTabKey(e, shown, cur)}>
              {shown.map((k) => {
                const Icon = TAB_ICON[k];
                return (
                  <button
                    key={k}
                    id={`${uid}-tab-${k}`}
                    type="button"
                    role="tab"
                    aria-selected={cur === k}
                    aria-controls={seen[k] || cur === k ? `${uid}-panel-${k}` : undefined}
                    tabIndex={cur === k ? 0 : -1}
                    className={`sasst__mi${soon(k) ? " is-soon" : ""}`}
                    onClick={() => pick(k)}
                    data-ai-id={aiId("call_center.support.ticket", ticketId, "assist", AI_TAB[k])}
                  >
                    <span className="sasst__mic" aria-hidden="true">
                      <Icon />
                    </span>
                    <span className="sasst__mit">
                      <b>{t(`tabs.${k}`)}</b>
                      <small>{hint(k)}</small>
                    </span>
                  </button>
                );
              })}
            </div>
            {shown.map((k) =>
              seen[k] || cur === k ? (
                <div key={k} id={`${uid}-panel-${k}`} role="tabpanel" aria-labelledby={`${uid}-tab-${k}`} hidden={cur !== k} className="sasst__sec">
                  {/* 2026-12-21 web guide §4A: acting for the client needs their permission. */}
                  {CONSENT_ACTION[k] ? <AssistConsent ticketId={ticketId} action={CONSENT_ACTION[k]!} nudge={consentNudge} /> : null}
                  {section(k)}
                </div>
              ) : null,
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <section
      className="sasst"
      data-ai-target="support:assist"
      aria-label={t("title")}
      data-ai-id={ticketId ? aiId("call_center.support.ticket", ticketId, "assist") : undefined}
      data-ai-label={t("title")}
    >
      <header className="sasst__h">
        <span className="sasst__hic" aria-hidden="true">
          <IconHeadset />
        </span>
        <div className="sasst__ht">
          <b>{t("title")}</b>
          <small>{t("lead")}</small>
        </div>
        {active && (!block || RELOADABLE.has(block)) && (ctx || error) ? (
          <button
            type="button"
            className={`sasst__re${refreshing ? " is-spin" : ""}`}
            onClick={reload}
            disabled={refreshing}
            aria-label={t("refresh")}
            title={t("refresh")}
          >
            <IconRefresh />
          </button>
        ) : null}
      </header>
      <div className="sasst__body">{body}</div>
    </section>
  );
}
