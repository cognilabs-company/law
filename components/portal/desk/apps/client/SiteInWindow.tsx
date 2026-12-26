"use client";

import type { MouseEvent, ReactNode } from "react";
import type { NativeProps } from "../../native";

// A part of the site drawn inside a desktop window. Its links open the
// desktop's own apps instead of taking the whole desktop to a page.
export default function SiteInWindow({ openLink, children }: { openLink: NativeProps["openLink"]; children: ReactNode }) {
  const follow = (e: MouseEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (!a || a.target === "_blank" || a.origin !== window.location.origin) return;
    const route = a.pathname.replace(/^\/(uz|ru|en)(?=\/)/, "") + a.search;
    if (!route.startsWith("/portal/")) return;
    e.preventDefault();
    e.stopPropagation();
    openLink({ appId: "", route });
  };
  return (
    <div className="dxshop dx-scroll" onClickCapture={follow}>
      {children}
    </div>
  );
}
