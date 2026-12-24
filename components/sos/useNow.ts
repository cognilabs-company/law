"use client";

import { useEffect, useState } from "react";

// A clock for countdowns drawn from server times (deadline_at, hold_until,
// expires_at): ticks once a second while `on`, and not at all otherwise, so
// a list with nothing counting down does not re-render.
export function useNow(on: boolean, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(id);
  }, [on, everyMs]);
  return now;
}
