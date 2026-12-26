import type { Page, Route, WebSocketRoute } from "@playwright/test";

// The backend, mocked. Every request the page makes to the API (through
// the /api/backend proxy or straight to the API host) is answered here;
// none reaches the real backend. Unknown GETs answer 404, and any other
// method is refused (and recorded) unless a test handles it, so a flow can
// never write real data or move money.

export type Handler = (body: unknown, url: URL) => { status?: number; json: unknown } | unknown;
export type Routes = Record<string, Handler | unknown>;
export type Mock = {
  calls: { method: string; path: string; body: unknown; headers: Record<string, string> }[];
  refused: string[];
  sent: string[];
  // Open realtime sockets, and ways to play the server: push an event to
  // the user socket, or drop every socket (the app must reconnect and resync).
  sockets: { url: string; ws: WebSocketRoute }[];
  push: (event: Record<string, unknown>) => Promise<void>;
  drop: () => Promise<void>;
  count: (method: string, path: RegExp) => number;
};

const API = /\/api\/backend\/|lexgo\.api\.cognilabs\.org/;

// Background pings any signed-in page may send at any moment; answered so a
// test does not depend on their timing. A test's own routes take precedence.
const BACKGROUND: Routes = {
  "POST /internal/live-office/heartbeat": {},
  "POST /studio/constructors/[^/]+/visits": {},
  "POST /studio/activity/heartbeat": {},
  // Telephony is off unless a test turns it on (tests/e2e/phoneServer.ts).
  "POST /phone/presence": { enabled: false },
  "POST /analytics/product/events": {},
};

// What a client may be offered (guide 2026-12-26): the lists of specialists
// are closed, as they are on the real backend. A spec about the directory and
// the order placed from it, which stay in the code behind the backend's own
// switch, calls openDirectory(page) first.
const SERVICE_OPTIONS = {
  phone: "+998555040111",
  hours: "24/7",
  contact_speeds: { asap: "Iloji boricha tez", today: "Kun davomida" },
  contact_channels: ["chat", "audio", "video"],
  max_mb: { image: 10, audio: 20, document: 20, video: 50 },
  show_specialist_catalog: false,
  show_urgent_catalog: false,
  priorities: ["experience", "results", "rating", "speed", "nearby"],
  max_priorities: 2,
};
const directory = new WeakSet<Page>();
export function openDirectory(page: Page): void {
  directory.add(page);
}

// Every spec runs as a visitor who has already accepted all cookies, so the
// cookie banner (components/legal/CookieConsent.tsx) stays out of the way and
// the maps load as before. A spec about the banner itself passes
// { cookieChoice: false } to start with no choice made. A choice the page
// saves during the test is kept across its reloads.
export async function mockBackend(page: Page, routes: Routes, opts: { cookieChoice?: boolean } = {}): Promise<Mock> {
  if (opts.cookieChoice !== false) {
    await page.addInitScript(() => {
      if (!localStorage.getItem("lexgo_cookie_consent")) {
        localStorage.setItem("lexgo_cookie_consent", JSON.stringify({ v: 1, at: Date.now(), choices: { functional: true, analytics: true, marketing: true } }));
      }
    });
  }
  const mock: Mock = {
    calls: [],
    refused: [],
    sent: [],
    sockets: [],
    push: async (event) => {
      const users = mock.sockets.filter((s) => s.url.includes("/ws/users/me"));
      if (!users.length) throw new Error("no user socket is open");
      for (const s of users) s.ws.send(JSON.stringify(event));
    },
    drop: async () => {
      const open = mock.sockets.splice(0);
      for (const s of open) await s.ws.close({ code: 1012, reason: "test restart" });
    },
    count: (method, path) => mock.calls.filter((c) => c.method === method && path.test(c.path)).length,
  };
  routes = { ...BACKGROUND, "/service-options": { ...SERVICE_OPTIONS, show_specialist_catalog: directory.has(page) }, ...routes };
  // Realtime sockets open against no server: what the page sends is
  // recorded, nothing comes back. Next's own dev socket is not touched.
  await page.routeWebSocket(/\/ws\//, (ws) => {
    mock.sockets.push({ url: ws.url(), ws });
    ws.onMessage((m) => {
      const text = typeof m === "string" ? m : m.toString("utf8");
      mock.sent.push(text);
      // The backend's keepalive answer (2026-11-21 §7.1).
      if (text === '{"event":"ping"}') ws.send(JSON.stringify({ event: "pong" }));
    });
  });
  await page.route(API, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/backend/, "");
    const method = req.method();
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = req.postData();
    }
    mock.calls.push({ method, path, body, headers: req.headers() });
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.includes(" ") ? k.split(" ") : ["GET", k];
      return m === method && new RegExp(`^${p}$`).test(path);
    });
    if (key) {
      const h = routes[key];
      const out = typeof h === "function" ? (h as Handler)(body, url) : h;
      const r = out && typeof out === "object" && "json" in (out as object) ? (out as { status?: number; json: unknown }) : { json: out };
      return route.fulfill({ status: r.status ?? 200, contentType: "application/json", body: JSON.stringify(r.json) });
    }
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"Not Found"}' });
    mock.refused.push(`${method} ${path}`);
    return route.fulfill({ status: 503, contentType: "application/json", body: '{"detail":"mocked: not handled"}' });
  });
  return mock;
}

export type Role = "client" | "lawyer" | "advocate";
export type Who = { id: string; name: string; phone: string; role: Role; backendRole: string; permissions?: string[]; primary?: boolean; roles?: string[] };

export const CLIENT: Who = { id: "u-client", name: "Test Mijoz", phone: "+998900000005", role: "client", backendRole: "client" };
export const ADVOCATE: Who = { id: "u-adv", name: "Test Advokat", phone: "+998900000006", role: "advocate", backendRole: "advokat" };
export const ADMIN: Who = { id: "u-admin", name: "Test Superadmin", phone: "+998900000001", role: "client", backendRole: "superadmin" };
export const CALL_CENTER: Who = { id: "u-cc", name: "Test Operator", phone: "+998900000003", role: "client", backendRole: "call_center", permissions: ["callcenter.access", "leads.manage", "marketplace.experience.review"] };
// An admin who also holds the call_center role: still gets the older
// call-center console with its marketplace queues. A plain operator opens the
// new workspace (components/ccx) instead.
export const CC_ADMIN: Who = { ...CALL_CENTER, id: "u-cc-admin", name: "Test Admin", backendRole: "admin", roles: ["admin", "call_center"] };

// Signs the browser in the way the app keeps a session (lib/auth.tsx), and
// answers /auth/me for it.
export async function signIn(page: Page, who: Who, routes: Routes): Promise<Routes> {
  const permissions = who.permissions ?? (who.backendRole === "superadmin" ? ["*"] : []);
  // The test superadmin is the primary one (gaps closed 2026-10-28 §16).
  const primary = who.primary ?? who.backendRole === "superadmin";
  const session = { role: who.role, name: who.name, phone: who.phone, id: who.id, plan: "free", completeness: 100, token: "test-token", refreshToken: "test-refresh", backendRole: who.backendRole, roles: who.roles ?? [who.backendRole], permissions, canSetSuperadvokat: primary };
  await page.addInitScript((s) => {
    localStorage.setItem("lexgo_session", JSON.stringify(s));
    localStorage.setItem("lexgo_token", "test-token");
    // A returning user: the first-run tour (lib/onboarding/tour.ts) opens 0.9 s
    // after the first visit to the dashboard and covers whatever a test clicks.
    localStorage.setItem(`lexgo_onboarding_v1:${s.id}`, "1");
  }, session);
  return {
    "/auth/me": { id: who.id, name: who.name, phone: who.phone, role: who.backendRole, roles: who.roles ?? [who.backendRole], permissions, is_primary_superadmin: primary, can_set_superadvokat: primary },
    ...routes,
  };
}
