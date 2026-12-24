"use client";

import { useEffect, useState } from "react";
import { CAPS_OFF, loadFlowCaps, type FlowCaps } from "@/lib/services/serviceWorkflow";

// What the 2026-12-15 workflow may show (acceptance, agreements, travel):
// everything off until the backend says on. A tiny module of its own, so the
// purchase dialog and the service form ask without loading the order page.
export function useFlowCaps(): FlowCaps {
  const [caps, setCaps] = useState<FlowCaps>(CAPS_OFF);
  useEffect(() => {
    let alive = true;
    void loadFlowCaps().then((c) => alive && setCaps(c));
    return () => {
      alive = false;
    };
  }, []);
  return caps;
}
