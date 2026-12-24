// The `ui` object of every agent request (section C): what this web build
// can open, focus and render. `screens` comes from the page registry
// (lib/agent/registry.ts), minus screens this account cannot open (a page its
// role profile hides) and minus what the server's contract does not know.
import pkg from "@/package.json";
import { SCREEN_DEFS, SCREEN_KEYS, screenPath } from "./registry";
import type { AgentFeature, AgentRoleTree, AgentUi, AgentUiContract, ScreenKey } from "./types";

export const APP_VERSION: string = (pkg as { version?: string }).version || "0.0.0";

// Implemented on the web, in the order of the contract.
export const WEB_FEATURES: AgentFeature[] = ["navigate", "filters", "focus", "cards", "prefill", "tour", "back", "toast"];

export function supportedScreens(role: AgentRoleTree, canOpen: (path: string) => boolean = () => true, contract: AgentUiContract | null = null): ScreenKey[] {
  const known = contract && contract.screens.length ? new Set(contract.screens) : null;
  return SCREEN_KEYS.filter((k) => {
    if (!SCREEN_DEFS[k]) return false;
    if (known && !known.has(k)) return false;
    const path = screenPath(k, role);
    return Boolean(path) && canOpen(path);
  });
}

export function buildUi(o: { role: AgentRoleTree; locale: string; canOpen?: (path: string) => boolean; contract?: AgentUiContract | null }): AgentUi {
  const known = o.contract && o.contract.features.length ? new Set(o.contract.features) : null;
  return {
    platform: "web",
    app_version: APP_VERSION,
    role_tree: o.role,
    screens: supportedScreens(o.role, o.canOpen, o.contract ?? null),
    features: WEB_FEATURES.filter((f) => !known || known.has(f)),
    locale: o.locale === "ru" || o.locale === "en" ? o.locale : "uz",
  };
}
