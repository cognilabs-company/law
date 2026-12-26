"use client";

import { useEffect } from "react";
import { track } from "./productAnalytics";

// "service_viewed" for the executive funnel: once each time a service's own
// screen opens. One opening often passes the same service through several
// screens (its row, its preview, its builder, its order sheet): that is one
// view, so the same service is not sent again within a minute of the last.
const SAME_VIEW_MS = 60_000;
let last = { id: "", at: 0 };

// Is this a new view of the service, or the one just counted?
export function isNewServiceView(id: string, now = Date.now()): boolean {
  const same = last.id === id && now - last.at < SAME_VIEW_MS;
  last = { id, at: now };
  return !same;
}

// "" while no service is open.
export function useServiceViewed(serviceId: string) {
  useEffect(() => {
    if (serviceId && isNewServiceView(serviceId)) track("service_viewed", { properties: { service_id: serviceId } });
  }, [serviceId]);
}
