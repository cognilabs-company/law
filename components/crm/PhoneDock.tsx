"use client";

import { useCallback } from "react";
import { phoneDock } from "@/lib/phone/dock";

// The place for the phone's launcher in a page's own top bar (the operator
// workspace): while it is mounted the launcher sits here, among the bar's
// tools, instead of floating over the page. It takes no room of its own.
export default function PhoneDock() {
  const ref = useCallback((el: HTMLSpanElement | null) => {
    if (!el) return;
    phoneDock.set(el);
    return () => phoneDock.release(el);
  }, []);
  return <span ref={ref} className="thp-dock" style={{ display: "contents" }} />;
}
