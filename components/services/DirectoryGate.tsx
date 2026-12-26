"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/portal/DataState";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { listMarketplaceOrders } from "@/lib/services/marketplace";
import { orderHref } from "./ServiceCatalog";
import { useServiceOptions } from "@/lib/useServiceOptions";

// The specialist directory is closed to clients (guide 2026-12-26): a client
// picks a service and we assign the person. An old link lands on the
// services, keeping its search. It opens only when the backend turns
// show_specialist_catalog back on, for the map of an order the client
// already has (?route&order), and for the specialist of the client's own
// order (`person`).
export function servicesFor(params: URLSearchParams, inPortal: boolean): string {
  const service = params.get("service") || params.get("buy");
  if (service && inPortal) return orderHref(service);
  const next = new URLSearchParams();
  for (const k of ["q", "area"]) {
    const v = params.get(k);
    if (v) next.set(k, v);
  }
  return `${inPortal ? "/portal/client/services" : "/services"}${next.size ? `?${next}` : ""}`;
}

export default function DirectoryGate({ inPortal, person = "", children }: { inPortal: boolean; person?: string; children: ReactNode }) {
  const { options, ready } = useServiceOptions();
  const { session, ready: known } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const client = session?.role === "client";
  const route = inPortal && !!params.get("route") && !!params.get("order");
  // Whoever sells or runs the platform still sees a profile as clients did.
  const staff = known && !!session && !client;
  const ask = !!person && known && client && ready && !options.showSpecialists;
  const [mine, setMine] = useState<{ person: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!ask) return;
    const c = new AbortController();
    listMarketplaceOrders("client", { signal: c.signal }).then(
      (l) => setMine({ person, ok: l.some((o) => o.lawyerUserId === person) }),
      () => !c.signal.aborted && setMine({ person, ok: false }),
    );
    return () => c.abort();
  }, [ask, person]);

  const open = route || staff || (ready && options.showSpecialists) || (mine?.person === person && !!person && mine.ok);
  const closed = !open && ready && known && (!ask || mine?.person === person);
  const to = servicesFor(new URLSearchParams(params.toString()), inPortal);
  useEffect(() => {
    if (closed) router.replace(to);
  }, [closed, to, router]);
  return open ? <>{children}</> : <Skeleton rows={4} />;
}
