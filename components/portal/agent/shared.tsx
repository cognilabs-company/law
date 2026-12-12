"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ApiError, errorCode } from "@/lib/http";
import { listMarketplaceOrdersPage, type MarketOrder } from "@/lib/services/marketplace";
import { toneOfStatus, type Tone } from "@/lib/agentControls/rules";

// Shared bits of the advocate agent controls: the status pill, error codes
// in words, the lawyer's own orders and the idempotency keys.

export function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`agc-pill agc-pill--${tone}`}>{children}</span>;
}

// "agentControls" texts plus two readers: a status and a backend code.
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
  // A refusal without a known code still says what to do: sign in again
  // (401) or check the fields (422).
  const failure = useCallback(
    (e: unknown) => {
      const c = errorCode(e);
      if (c && (t.has(`codes.${c}`) || /^(authority|package|dependency)_/.test(c))) return code(c);
      if (e instanceof ApiError && e.status === 401) return t("codes.signin");
      if (e instanceof ApiError && e.status === 422) return t("codes.validation");
      return code(c || "other");
    },
    [code, t],
  );
  const statusPill = useCallback((s: string) => <Pill tone={toneOfStatus(s)}>{status(s)}</Pill>, [status]);
  return { t, status, code, failure, statusPill };
}

const PAGE = 50;

// The lawyer's own orders (seller view), loaded a page at a time; the
// backend checks ownership again on every agent request.
export function useSellerOrders(autoload = true) {
  const [orders, setOrders] = useState<MarketOrder[]>([]);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(false);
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
    if (autoload) void load();
  }, [autoload, load]);

  const labelOf = useCallback(
    (id: string) => {
      const o = orders.find((x) => x.id === id);
      return { code: o?.workId || id, title: o?.serviceTitle || "", client: o?.clientName || "" };
    },
    [orders],
  );
  return { orders, more, loading, failed, load, labelOf };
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

export function OrderChip({ code, title }: { code: string; title?: string }) {
  return (
    <>
      <b>{code}</b>
      {title ? <span>{title}</span> : null}
    </>
  );
}
