"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ApiError, errorCode } from "@/lib/http";
import { listMarketplaceOrdersPage, type MarketOrder } from "@/lib/services/marketplace";
import { toneOfStatus, wouldCycle, type Tone } from "@/lib/agentControls/rules";
import type { Dependencies, ExecutionPolicy } from "@/lib/services/agentWorkflows";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import { IconCheck, IconSearch } from "@/components/icons";

// Shared bits of the advocate agent controls: the status pill, error codes
// in words, the lawyer's own orders, the order picker, the order-of-work
// fields and the idempotency keys.

export function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`agc-pill agc-pill--${tone}`}>{children}</span>;
}

// "agentControls" texts plus readers: a status, a backend code, an action.
export function useAgentText() {
  const t = useTranslations("agentControls");
  const status = useCallback((s: string) => (t.has(`status.${s}`) ? t(`status.${s}`) : s ? t("status.other") : ""), [t]);
  const code = useCallback(
    (c: string) => {
      if (!c) return "";
      if (t.has(`codes.${c}`)) return t(`codes.${c}`);
      if (c.startsWith("authority_")) return t("codes.authority_other");
      if (c.startsWith("package_")) return t("codes.package_other");
      if (c.startsWith("dependency_")) return t("codes.dependency_failed");
      return t("codes.other");
    },
    [t],
  );
  // A refusal without a known code still says what to do: check the
  // connection (no answer), sign in again (401) or check the fields (422).
  const failure = useCallback(
    (e: unknown) => {
      const c = errorCode(e);
      if (e instanceof ApiError && e.status === 0) return t("codes.network");
      if (c && (t.has(`codes.${c}`) || /^(authority|package|dependency)_/.test(c))) return code(c);
      if (e instanceof ApiError && e.status === 401) return t("codes.signin");
      if (e instanceof ApiError && e.status === 422) return t("codes.validation");
      return code(c || "other");
    },
    [code, t],
  );
  // An agent action in words; one this version does not know keeps its own
  // name beside "another action", so a grant never hides what it allows.
  const tool = useCallback((x: string) => (!x.includes(".") && t.has(`tools.${x}`) ? t(`tools.${x}`) : t("tools.other", { name: x.replace(/[._]+/g, " ") })), [t]);
  const statusPill = useCallback((s: string) => <Pill tone={toneOfStatus(s)}>{status(s)}</Pill>, [status]);
  return { t, status, code, failure, tool, statusPill };
}

const PAGE = 50;
// Pages read on their own to name an order that a list mentions.
const LOOKUP_PAGES = 4;

export type SellerOrders = ReturnType<typeof useSellerOrders>;

// The lawyer's own orders (seller view), loaded a page at a time; the
// backend checks ownership again on every agent request.
export function useSellerOrders() {
  const t = useTranslations("agentControls");
  const [orders, setOrders] = useState<MarketOrder[]>([]);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const count = useRef(0);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setFailed(false);
    try {
      const offset = count.current;
      const page = await listMarketplaceOrdersPage("seller", { limit: PAGE, offset });
      count.current = offset + page.items.length;
      setOrders((prev) => {
        const seen = new Set<string>();
        return [...prev, ...page.items].filter((o) => (seen.has(o.id) ? false : (seen.add(o.id), true)));
      });
      setMore(page.items.length === PAGE && page.count > offset + page.items.length);
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // An order outside the loaded pages: read on (a few pages at most).
  const need = useCallback(
    (ids: string[]) => {
      if (loading || failed || !more || count.current >= PAGE * LOOKUP_PAGES) return;
      if (ids.some((id) => !orders.some((o) => o.id === id))) void load();
    },
    [orders, loading, failed, more, load],
  );

  const labelOf = useCallback(
    (id: string) => {
      const o = orders.find((x) => x.id === id);
      // Never the raw record id: a short tail tells two unknown orders apart.
      return { code: o?.workId || t("orderShort", { id: id.replace(/[^\p{L}\p{N}]/gu, "").slice(-5) }), title: o?.serviceTitle || "", client: o?.clientName || "" };
    },
    [orders, t],
  );
  return { orders, more, loading, failed, load, need, labelOf };
}

// One list of orders for all four panels.
const OrdersContext = createContext<SellerOrders | null>(null);
export const OrdersProvider = OrdersContext.Provider;
export function useAgentOrders(): SellerOrders {
  const v = useContext(OrdersContext);
  if (!v) throw new Error("OrdersProvider is missing");
  return v;
}

// One idempotency key per exact request: the same request (after a lost
// answer) reuses it; any change of content gets a fresh one, because the
// backend refuses a reused key with a changed body.
export function useRequestKeys() {
  const keys = useRef(new Map<string, string>());
  return {
    keyFor(signature: string) {
      const k = keys.current.get(signature) ?? (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
      keys.current.set(signature, k);
      return k;
    },
    done(signature: string) {
      keys.current.delete(signature);
    },
  };
}

// Arrow keys inside a tab list or a radio group: move to the neighbour,
// focus it and choose it (the roles promise exactly that).
export function arrowKeys(e: React.KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step && e.key !== "Home" && e.key !== "End") return;
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab],[role=radio]")].filter((b) => !b.disabled);
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  e.preventDefault();
  const next = e.key === "Home" ? all[0] : e.key === "End" ? all[all.length - 1] : all[(at + step! + all.length) % all.length];
  next.focus();
  next.click();
}

export function OrderChip({ code, title }: { code: string; title?: string }) {
  return (
    <>
      <b>{code}</b>
      {title ? <span>{title}</span> : null}
    </>
  );
}

const SEARCH_FROM = 8;

// The lawyer's orders to choose from: a bounded scrolling list with a
// search once there are many, and its own loading, empty and error states.
export function OrderPicker({ label, max, value, onToggle, disabled, error }: {
  label: string;
  max: number;
  value: string[];
  onToggle: (id: string) => void;
  disabled?: boolean;
  error?: string;
}) {
  const { t } = useAgentText();
  const { orders, more, loading, failed, load, labelOf } = useAgentOrders();
  const [query, setQuery] = useState("");
  const errId = useId();
  const words = query.trim().toLowerCase();
  const shown = words ? orders.filter((o) => [o.workId, o.serviceTitle, o.clientName].join(" ").toLowerCase().includes(words)) : orders;
  return (
    <fieldset className="agc-field agc-fs" disabled={disabled} aria-describedby={error ? errId : undefined}>
      <legend className="agc-lbl">{label}</legend>
      {orders.length > SEARCH_FROM ? (
        <div className="agc-search">
          <IconSearch aria-hidden="true" />
          <input className="agc-in" type="search" value={query} placeholder={t("orderSearch")} aria-label={t("orderSearch")} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
        </div>
      ) : null}
      {orders.length ? (
        <div className="agc-orders" data-err={error ? "" : undefined}>
          <div className="agc-picks">
            {shown.map((o) => {
              const on = value.includes(o.id);
              return (
                <button type="button" className="agc-pick agc-pick--row" key={o.id} aria-pressed={on} disabled={value.length >= max && !on} onClick={() => onToggle(o.id)}>
                  <i className="agc-pick__box" aria-hidden="true">{on ? <IconCheck /> : null}</i>
                  <OrderChip code={labelOf(o.id).code} title={o.serviceTitle} />
                </button>
              );
            })}
          </div>
          {!shown.length ? <p className="agc-hint">{t("orderNotFound")}</p> : null}
          {more && !failed ? (
            <button type="button" className="btn btn--line btn--sm agc-more" disabled={loading} onClick={() => void load()}>
              {loading ? t("loading") : t("moreOrders")}
            </button>
          ) : null}
        </div>
      ) : loading ? (
        <Skeleton rows={2} height={44} label={t("loading")} />
      ) : !failed ? (
        <EmptyState size="sm" title={t("noOrders")} text={t("noOrdersText")} />
      ) : null}
      {failed ? <ErrorState compact title={t("ordersFailed")} onRetry={load} /> : null}
      {error ? <p className="agc-hint is-err" id={errId} role="alert">{error}</p> : null}
    </fieldset>
  );
}

// How the chosen orders run: one after another or independently, and which
// order waits for which. The same fields for a workflow and a saved command.
export function FlowFields({ selected, policy, deps, onPolicy, onDeps, disabled }: {
  selected: string[];
  policy: ExecutionPolicy;
  deps: Dependencies;
  onPolicy: (p: ExecutionPolicy) => void;
  onDeps: (d: Dependencies) => void;
  disabled?: boolean;
}) {
  const { t } = useAgentText();
  const { labelOf } = useAgentOrders();
  const id = useId();
  function toggle(order: string, prereq: string) {
    const cur = deps[order] ?? [];
    onDeps({ ...deps, [order]: cur.includes(prereq) ? cur.filter((x) => x !== prereq) : [...cur, prereq] });
  }
  return (
    <>
      <div className="agc-field">
        <span className="agc-lbl" id={id}>{t("wf.policy")}</span>
        <div className="agc-policy" role="radiogroup" aria-labelledby={id} onKeyDown={arrowKeys}>
          {(["serial", "independent"] as const).map((p) => (
            <button type="button" role="radio" key={p} aria-checked={policy === p} tabIndex={policy === p ? 0 : -1} disabled={disabled} onClick={() => onPolicy(p)}>
              <b>{t(`wf.policies.${p}`)}</b>
              <small>{t(`wf.policies.${p}Hint`)}</small>
            </button>
          ))}
        </div>
      </div>
      {selected.length >= 2 ? (
        <div className="agc-field">
          <span className="agc-lbl">{t("wf.deps")}</span>
          <p className="agc-hint">{t("wf.depsHint")}</p>
          <div className="agc-deps">
            {selected.map((order) => (
              <div className="agc-dep" key={order} role="group" aria-label={t("wf.depWaits", { order: labelOf(order).code })}>
                <b>{t("wf.depWaits", { order: labelOf(order).code })}</b>
                <div className="agc-picks">
                  {selected.filter((p) => p !== order).map((p) => {
                    const on = (deps[order] ?? []).includes(p);
                    return (
                      <button type="button" className="agc-pick" key={p} aria-pressed={on} disabled={disabled || (!on && wouldCycle(deps, order, p))} onClick={() => toggle(order, p)}>
                        <b>{labelOf(p).code}</b>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
