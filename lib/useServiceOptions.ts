"use client";

import { useEffect, useState } from "react";
import { logApiError } from "@/lib/http";
import { getServiceOptions, normServiceOptions, type ServiceOptions } from "@/lib/services/serviceSelection";
import { SUPPORT_LINE } from "@/lib/supportLine";

// GET /service-options, asked once per page load and shared. Until it answers
// (or when it fails) the catalogue flags are off and the phone is the
// centre's published number.
const START: ServiceOptions = { ...normServiceOptions({}), phone: SUPPORT_LINE };
let shared: Promise<ServiceOptions> | null = null;

const load = () =>
  (shared ??= getServiceOptions()
    .then((o) => ({ ...o, phone: o.phone || SUPPORT_LINE }))
    .catch((e) => {
      logApiError("service-options", e);
      shared = null;
      return START;
    }));

export function useServiceOptions(enabled = true): { options: ServiceOptions; ready: boolean } {
  const [got, setGot] = useState<ServiceOptions | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void load().then((o) => alive && setGot(o));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return { options: got ?? START, ready: got !== null };
}
