"use client";

import ClientHelp from "@/components/support/ClientHelp";
import { App } from "../../kit/kit";
import type { NativeProps } from "../../native";
import SiteInWindow from "./SiteInWindow";
import "./client.css";

// The help centre on the desktop: the same one conversation as the page.
export default function HelpApp({ route, openLink }: NativeProps) {
  const id = /\/support\/([^/?#]+)/.exec(route)?.[1] ?? new URLSearchParams(route.split("?")[1] ?? "").get("ticket") ?? "";
  return (
    <App name="chelp">
      <SiteInWindow openLink={openLink}>
        <ClientHelp key={id} ticketId={decodeURIComponent(id)} />
      </SiteInWindow>
    </App>
  );
}
