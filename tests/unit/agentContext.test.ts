import { describe, expect, it } from "vitest";
import { buildUiContext } from "@/lib/agent/context";
import { cardHref, focusOfHref, screenOfPath, targetAliases } from "@/lib/agent/registry";

// LexGo Agent web guide §C: `ui_context`, the pathname mapped back to a
// registry screen key.
describe("pathname → screen key", () => {
  const at = (path: string, search = "", role: "advocate" | "lawyer" = "advocate") => screenOfPath(path, search, role);

  it("knows every cabinet page, with or without the locale", () => {
    expect(at("/uz/portal/advocate").screen).toBe("home");
    expect(at("/portal/advocate/").screen).toBe("home");
    expect(at("/ru/portal/advocate/files").screen).toBe("files");
    expect(at("/en/portal/advocate/clients").screen).toBe("clients");
    expect(at("/uz/portal/advocate/marketplace-orders").screen).toBe("orders");
    expect(at("/uz/portal/advocate/opportunities").screen).toBe("order_offers");
    expect(at("/uz/portal/lawyer/marketplace", "", "lawyer").screen).toBe("order_offers");
    expect(at("/uz/portal/advocate/tasks").screen).toBe("tasks");
    expect(at("/uz/portal/advocate/calendar").screen).toBe("calendar");
    expect(at("/uz/portal/advocate/notifications").screen).toBe("notifications");
    expect(at("/uz/portal/advocate/messages").screen).toBe("chats");
    expect(at("/uz/portal/lawyer/chat", "", "lawyer").screen).toBe("chats");
    expect(at("/uz/portal/advocate/document-requests").screen).toBe("doc_requests");
    expect(at("/uz/portal/advocate/meetings").screen).toBe("meetings");
    expect(at("/uz/portal/advocate/cases").screen).toBe("cases");
    expect(at("/uz/portal/advocate/assistant").screen).toBe("ai");
    expect(at("/uz/portal/lawyer/ai", "", "lawyer").screen).toBe("ai");
    expect(at("/uz/portal/advocate/profile").screen).toBe("settings");
  });

  it("names the entity the URL opens", () => {
    expect(at("/uz/portal/advocate/marketplace-orders/ord-1")).toEqual({ screen: "order", selected: { type: "order", id: "ord-1" } });
    expect(at("/uz/portal/advocate/files", "?folder=f1")).toEqual({ screen: "client_folder", selected: { type: "folder", id: "f1" } });
    expect(at("/uz/portal/advocate/files", "?folder=f1&file=x")).toEqual({ screen: "file", selected: { type: "file", id: "x" } });
    expect(at("/uz/portal/advocate/messages", "?room=r9")).toEqual({ screen: "chat", selected: { type: "chat", id: "r9" } });
    expect(at("/uz/portal/advocate/clients", "?client=c1").screen).toBe("client");
    expect(at("/uz/portal/advocate/cases", "?case=k1").screen).toBe("case");
  });

  it("is nothing outside the lawyer cabinet or in the other role's tree", () => {
    expect(at("/uz/portal/client").screen).toBeNull();
    expect(at("/uz/portal/lawyer/files").screen).toBeNull();
    expect(at("/uz/portal/advocate/promotion").screen).toBeNull();
    expect(at("/uz/portal/advocate/ai").screen).toBeNull();
  });

  it("builds ui_context: screen, selection, filters (capped) and back", () => {
    const ctx = buildUiContext({ role: "advocate", pathname: "/uz/portal/advocate/marketplace-orders", search: "?status=active&focus=o1&date=today", selected: null, filters: { q: "akhmad", status: "all" }, canGoBack: true });
    expect(ctx).toEqual({ current_screen: "orders", selected: null, filters: { q: "akhmad", status: "active", date: "today" }, can_go_back: true });
    const page = buildUiContext({ role: "advocate", pathname: "/uz/portal/advocate/marketplace-orders/o7", search: "", selected: { type: "order", id: "o8" }, canGoBack: false });
    expect(page.selected).toEqual({ type: "order", id: "o8" });
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}`, "x".repeat(500)]));
    const capped = buildUiContext({ role: "advocate", pathname: "/uz/portal/advocate/tasks", search: "", filters: many, canGoBack: false });
    expect(Object.keys(capped.filters)).toHaveLength(16);
    expect(capped.filters.f0).toHaveLength(200);
    expect(buildUiContext({ role: "advocate", pathname: "/uz/portal/advocate/tasks", search: "", filters: many, canGoBack: false, maxFilters: 4 }).filters).toEqual({ f0: "x".repeat(200), f1: "x".repeat(200), f2: "x".repeat(200), f3: "x".repeat(200) });
  });
});

describe("card and focus targets", () => {
  it("a card's Open goes to its screen with what focuses it", () => {
    expect(cardHref({ kind: "file", id: "fl-1", name: "a.pdf", clientId: "c1", clientName: "", folderId: "f1", folderPath: "", modifiedAt: "", size: 0, mime: "", snippet: "" }, "advocate")).toBe("/portal/advocate/files?folder=f1&client=c1&file=fl-1");
    expect(cardHref({ kind: "order", id: "o1", title: "", status: "", paymentStatus: "", createdAt: "", amount: null }, "lawyer")).toBe("/portal/lawyer/marketplace-orders/o1");
    expect(cardHref({ kind: "client", id: "c1", name: "", activeOrders: null, lastActivity: "" }, "advocate")).toBe("/portal/advocate/clients?client=c1");
    expect(cardHref({ kind: "task", id: "t1", title: "", dueAt: "", status: "", priority: "" }, "advocate")).toBe("/portal/advocate/tasks?focus=t1");
    expect(cardHref({ kind: "other", type: "event", id: "e1", title: "x", subtitle: "", at: "" }, "advocate")).toBe("");
  });

  it("the item an href asks to focus, as a data-ai-id", () => {
    expect(focusOfHref("/portal/advocate/marketplace-orders?date=today&focus=o.1", "advocate")).toBe("advocate.marketplace-orders.item.o-1");
    expect(focusOfHref("/portal/advocate/files?folder=f1&file=fl-1", "advocate")).toBe("advocate.files.item.fl-1");
    expect(focusOfHref("/portal/advocate/clients?client=c1", "advocate")).toBe("advocate.clients.item.c1");
    expect(focusOfHref("/portal/lawyer/chat?room=r1", "lawyer")).toBe("advocate.messages.item.r1");
    expect(focusOfHref("/portal/advocate/calendar?focus=e1", "advocate")).toBe("advocate.calendar.event.e1");
    expect(focusOfHref("/portal/advocate/marketplace-orders", "advocate")).toBe("");
    expect(targetAliases("advocate.marketplace-orders.item.o1")).toEqual(["advocate.marketplace-orders.item.o1", "advocate.marketplace-orders.new.o1"]);
  });
});
