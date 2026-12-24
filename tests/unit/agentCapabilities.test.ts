import { describe, expect, it } from "vitest";
import { APP_VERSION, WEB_FEATURES, buildUi, supportedScreens } from "@/lib/agent/capabilities";
import { screenHref, screenPath } from "@/lib/agent/registry";
import pkg from "@/package.json";

// LexGo Agent web guide §C / §I.1: the `ui` object of every agent request.
describe("agent ui capabilities", () => {
  it("sends the web platform, the role tree, the app version and the locale", () => {
    const ui = buildUi({ role: "advocate", locale: "ru" });
    expect(ui).toMatchObject({ platform: "web", role_tree: "advocate", app_version: pkg.version, locale: "ru" });
    expect(APP_VERSION).toBe(pkg.version);
    expect(buildUi({ role: "lawyer", locale: "de" }).locale).toBe("uz");
  });

  it("lists every web screen of the registry, never the mobile-only results page", () => {
    const s = supportedScreens("advocate");
    expect(s).toEqual(expect.arrayContaining(["home", "files", "client_folder", "file", "clients", "client", "orders", "order", "order_offers", "tasks", "task", "calendar", "notifications", "chats", "chat", "doc_requests", "meetings", "cases", "case", "ai", "settings"]));
    expect(s).not.toContain("results");
  });

  it("drops screens this account cannot open and screens the server contract does not know", () => {
    const hidden = supportedScreens("lawyer", (path) => !path.endsWith("/chat") && !path.endsWith("/calendar"));
    expect(hidden).not.toContain("chats");
    expect(hidden).not.toContain("chat");
    expect(hidden).not.toContain("calendar");
    expect(hidden).toContain("orders");
    const known = supportedScreens("advocate", () => true, { version: "1", screens: ["orders", "files", "results"], actionTypes: [], features: [], maxFilters: 16 });
    expect(known).toEqual(["files", "orders"]);
  });

  it("sends only the features the web implements (and the server knows)", () => {
    expect(buildUi({ role: "advocate", locale: "uz" }).features).toEqual(["navigate", "filters", "focus", "cards", "prefill", "tour", "back", "toast"]);
    expect(buildUi({ role: "advocate", locale: "uz", contract: { version: "1", screens: [], actionTypes: [], features: ["navigate", "cards"], maxFilters: 16 } }).features).toEqual(["navigate", "cards"]);
    expect(WEB_FEATURES).toHaveLength(8);
  });

  it("maps the two route trees: messages vs chat, assistant vs ai, opportunities vs marketplace", () => {
    expect(screenPath("chats", "advocate")).toBe("/portal/advocate/messages");
    expect(screenPath("chats", "lawyer")).toBe("/portal/lawyer/chat");
    expect(screenPath("ai", "advocate")).toBe("/portal/advocate/assistant");
    expect(screenPath("ai", "lawyer")).toBe("/portal/lawyer/ai");
    expect(screenPath("order_offers", "advocate")).toBe("/portal/advocate/opportunities");
    expect(screenPath("order_offers", "lawyer")).toBe("/portal/lawyer/marketplace");
    expect(screenPath("home", "lawyer")).toBe("/portal/lawyer");
    expect(screenPath("results", "lawyer")).toBe("");
    expect(screenPath("order", "advocate", { order: "o 1" })).toBe("/portal/advocate/marketplace-orders/o%201");
    expect(screenHref("orders", "advocate", { date: "today", date_from: "2026-12-07", date_to: "2026-12-07", junk: "x" })).toBe("/portal/advocate/marketplace-orders?date=today&date_from=2026-12-07&date_to=2026-12-07");
  });
});
