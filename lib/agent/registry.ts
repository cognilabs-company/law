// The screen registry of the agent contract (section F) on the web: where
// each canonical screen key lives under /portal/{advocate|lawyer}, which
// query parameters its page reads, and the data-ai-id its items carry so the
// agent can focus one. Pure: used by the request builder, the executor and
// the cards' Open buttons alike.
import type { AgentCard, AgentRoleTree, ScreenKey } from "./types";

type Def = {
  path: string | Record<AgentRoleTree, string>;
  params: string[];
  // data-ai-id prefix of one item of this screen (the id is appended).
  item?: string;
};

export const SCREEN_DEFS: Record<ScreenKey, Def | null> = {
  home: { path: "", params: [] },
  files: { path: "/files", params: ["folder", "case", "client", "file", "q", "type"], item: "advocate.files.item" },
  client_folder: { path: "/files", params: ["folder", "client", "file", "q", "type"], item: "advocate.files.item" },
  file: { path: "/files", params: ["folder", "file", "page", "range"], item: "advocate.files.item" },
  clients: { path: "/clients", params: ["q", "focus"], item: "advocate.clients.item" },
  client: { path: "/clients", params: ["client"], item: "advocate.clients.item" },
  orders: { path: "/marketplace-orders", params: ["status", "payment_status", "date", "date_from", "date_to", "client", "q", "focus"], item: "advocate.marketplace-orders.item" },
  order: { path: "/marketplace-orders/{order}", params: ["order"], item: "advocate.marketplace-orders.item" },
  order_offers: { path: { advocate: "/opportunities", lawyer: "/marketplace" }, params: ["status"] },
  tasks: { path: "/tasks", params: ["status", "client", "case", "q", "focus"], item: "advocate.tasks.item" },
  task: { path: "/tasks", params: ["focus"], item: "advocate.tasks.item" },
  calendar: { path: "/calendar", params: ["day", "date_from", "date_to", "case", "focus"], item: "advocate.calendar.event" },
  notifications: { path: "/notifications", params: ["focus"], item: "advocate.notifications.item" },
  chats: { path: { advocate: "/messages", lawyer: "/chat" }, params: ["client", "room"], item: "advocate.messages.item" },
  chat: { path: { advocate: "/messages", lawyer: "/chat" }, params: ["room"], item: "advocate.messages.item" },
  doc_requests: { path: "/document-requests", params: ["client", "focus"], item: "advocate.document-requests.item" },
  meetings: { path: "/meetings", params: [] },
  cases: { path: "/cases", params: ["client", "case"], item: "advocate.cases.item" },
  case: { path: "/cases", params: ["case"], item: "advocate.cases.item" },
  ai: { path: { advocate: "/assistant", lawyer: "/ai" }, params: ["q"] },
  // The lawyer's own "Natijalarim" page exists on mobile only.
  results: null,
  settings: { path: "/profile", params: [] },
};

export const SCREEN_KEYS = Object.keys(SCREEN_DEFS) as ScreenKey[];

export function isScreenKey(v: string): v is ScreenKey {
  return Object.prototype.hasOwnProperty.call(SCREEN_DEFS, v);
}

// /portal/{role}{path} for a screen; "" when the screen is not on the web.
export function screenPath(key: string, role: AgentRoleTree, params: Record<string, string> = {}): string {
  if (!isScreenKey(key)) return "";
  const def = SCREEN_DEFS[key];
  if (!def) return "";
  const raw = typeof def.path === "string" ? def.path : def.path[role];
  if (raw.includes("{order}")) {
    const id = params.order || params.focus || "";
    if (!id) return `/portal/${role}/marketplace-orders`;
    return `/portal/${role}${raw.replace("{order}", encodeURIComponent(id))}`;
  }
  return `/portal/${role}${raw}`;
}

// A locale-neutral href for a screen with its parameters (only the ones the
// page understands are kept).
export function screenHref(key: string, role: AgentRoleTree, params: Record<string, string> = {}): string {
  const path = screenPath(key, role, params);
  if (!path || !isScreenKey(key)) return "";
  const def = SCREEN_DEFS[key];
  const qs = new URLSearchParams();
  for (const p of def?.params ?? []) {
    if (p === "order") continue;
    const v = params[p];
    if (v != null && String(v).trim()) qs.set(p, String(v).trim());
  }
  const q = qs.toString();
  return q ? `${path}?${q}` : path;
}

export function itemTarget(key: string, id: string): string {
  if (!isScreenKey(key) || !id) return "";
  const prefix = SCREEN_DEFS[key]?.item;
  return prefix ? `${prefix}.${seg(id)}` : "";
}

// The same normalisation lib/ai/ids aiSeg() applies to ids inside data-ai-id.
export function seg(v: string): string {
  return String(v ?? "")
    .trim()
    .replace(/[\s.:/\\]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const LOCALE = /^\/(uz|ru|en)(?=\/|$)/;

export function stripLocale(path: string): string {
  const p = (path || "").split(/[?#]/)[0].replace(LOCALE, "").replace(/\/+$/, "");
  return p || "/";
}

// Pathname (+ query) → the registry screen the lawyer is on, with the entity
// the URL itself names. null outside the lawyer cabinet.
export function screenOfPath(pathname: string, search: string, role: AgentRoleTree): { screen: ScreenKey | null; selected: { type: string; id: string } | null } {
  const path = stripLocale(pathname);
  const base = `/portal/${role}`;
  if (path !== base && !path.startsWith(`${base}/`)) return { screen: null, selected: null };
  const rest = path.slice(base.length);
  const sp = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const head = "/" + (rest.split("/")[1] ?? "");
  const tail = rest.split("/").slice(2);
  const pick = (screen: ScreenKey, selected: { type: string; id: string } | null = null) => ({ screen, selected });
  if (!rest) return pick("home");
  switch (head) {
    case "/files": {
      const file = sp.get("file");
      if (file) return pick("file", { type: "file", id: file });
      const folder = sp.get("folder");
      return folder ? pick("client_folder", { type: "folder", id: folder }) : pick("files");
    }
    case "/clients": {
      const c = sp.get("client");
      return c ? pick("client", { type: "client", id: c }) : pick("clients");
    }
    case "/marketplace-orders":
      return tail[0] ? pick("order", { type: "order", id: decodeURIComponent(tail[0]) }) : pick("orders");
    case "/opportunities":
    case "/marketplace":
      return pick("order_offers");
    case "/tasks":
      return pick("tasks");
    case "/calendar":
      return pick("calendar");
    case "/notifications":
      return pick("notifications");
    case "/messages":
    case "/chat": {
      const room = sp.get("room");
      return room ? pick("chat", { type: "chat", id: room }) : pick("chats");
    }
    case "/document-requests":
      return pick("doc_requests", tail[0] ? { type: "doc_request", id: decodeURIComponent(tail[0]) } : null);
    case "/meetings":
      return pick("meetings");
    case "/cases": {
      const c = sp.get("case");
      return c ? pick("case", { type: "case", id: c }) : pick("cases");
    }
    case "/assistant":
      return pick("ai");
    case "/ai":
      return role === "lawyer" ? pick("ai") : { screen: null, selected: null };
    case "/profile":
      return pick("settings");
    default:
      return { screen: null, selected: null };
  }
}

// Where a card's Open button goes (section D, "Cards"): the registry screen
// with the parameters that open and focus that one item.
export function cardHref(card: AgentCard, role: AgentRoleTree): string {
  switch (card.kind) {
    case "file":
      return card.folderId ? screenHref("client_folder", role, { folder: card.folderId, client: card.clientId, file: card.id }) : screenHref("file", role, { file: card.id });
    case "order":
      return screenHref("order", role, { order: card.id });
    case "client":
      return screenHref("client", role, { client: card.id });
    case "task":
      return screenHref("task", role, { focus: card.id });
    default:
      return "";
  }
}

// The item an href asks to be focused, as a data-ai-id: `focus` on list
// screens, `file` on the files screen, `client` / `case` / `room` on the
// screens that open one.
export function focusOfHref(href: string, role: AgentRoleTree): string {
  const qi = href.indexOf("?");
  const { screen } = screenOfPath(qi >= 0 ? href.slice(0, qi) : href, qi >= 0 ? href.slice(qi) : "", role);
  if (!screen) return "";
  const sp = new URLSearchParams(qi >= 0 ? href.slice(qi + 1) : "");
  if (screen === "file" || screen === "client_folder" || screen === "files") return itemTarget("files", sp.get("file") ?? "");
  if (screen === "client") return itemTarget("clients", sp.get("client") ?? "");
  if (screen === "case") return itemTarget("cases", sp.get("case") ?? "");
  if (screen === "chat") return itemTarget("chats", sp.get("room") ?? "");
  return itemTarget(screen, sp.get("focus") ?? "");
}

// Items a page draws under another id than the registry names: a seller's
// new request sits in its own strip (advocate.marketplace-orders.new.{id}).
export function targetAliases(id: string): string[] {
  const m = /^advocate\.marketplace-orders\.item\.(.+)$/.exec(id);
  return m ? [id, `advocate.marketplace-orders.new.${m[1]}`] : [id];
}
