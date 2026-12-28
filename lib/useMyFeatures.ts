"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { PAYMENT_CONFIRMED_EVENT } from "@/lib/services/paymentProviders";
import { PLAN_USAGE_EVENT } from "@/lib/planUsage";
import { getMyFeatures, type FeatureAccess, type MyFeatures } from "@/lib/services/subscriptionContract";

// The signed-in user's plan features as the backend counts them, read again
// after a limited one is spent (planUsageChanged) or a payment is confirmed.

// Several counters on one page share one read.
let running: Promise<MyFeatures> | null = null;
function read(): Promise<MyFeatures> {
  running ??= getMyFeatures().finally(() => {
    running = null;
  });
  return running;
}

const ROLES = ["client", "lawyer", "advocate"];

export function useMyFeatures(): { features: MyFeatures | null; feature: (key: string) => FeatureAccess | null } {
  const { session } = useAuth();
  const uid = session && ROLES.includes(session.role) ? session.id : "";
  const [got, setGot] = useState<{ uid: string; features: MyFeatures } | null>(null);
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    const load = () =>
      read().then(
        (features) => alive && setGot({ uid, features }),
        () => undefined, // no plan data: the counters simply do not show
      );
    void load();
    window.addEventListener(PLAN_USAGE_EVENT, load);
    window.addEventListener(PAYMENT_CONFIRMED_EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(PLAN_USAGE_EVENT, load);
      window.removeEventListener(PAYMENT_CONFIRMED_EVENT, load);
    };
  }, [uid]);
  const features = got && got.uid === uid ? got.features : null;
  return { features, feature: (key) => features?.items.find((f) => f.key === key) ?? null };
}
