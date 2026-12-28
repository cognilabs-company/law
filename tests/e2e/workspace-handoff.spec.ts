import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CALL_CENTER, CLIENT, mockBackend, signIn, type Routes, type Who } from "./mock";

// The administrator, marketing and CRM handoff of 2026-12-28, §5: who sees
// what, the stores' totals, and who answers a client, against a mocked backend.
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const metric = (key: string, label: string, value: number | null, rows: unknown[] = []) => ({ key, label, section: "Ilovalar", value, previous: null, rows, unit: "ta" });
const overview = (metrics: unknown[], spaces: string[]) => ({ layout: { revision: 0, config: {} }, spaces, developer: false, requests: [], metrics });
const REGISTERED = metric("registered", "Yangi akkauntlar", 184);
const ADMINISTRATOR: Who = { ...ADMIN, id: "u-adm", name: "Test Administrator", backendRole: "admin", primary: false, permissions: ["workspace.admin"] };
const MARKETER: Who = { ...ADMIN, id: "u-mkt", name: "Test Marketing", backendRole: "marketing", primary: false, permissions: ["workspace.marketing"] };
const nav = (page: Page) => page.locator(".psb__nav a");
const hrefs = async (page: Page) => (await nav(page).evaluateAll((all) => all.map((a) => a.getAttribute("href") ?? ""))).join(" ");

const card = (page: Page, k: string) => page.locator(`[data-metric="${k}"]`);
const stores = (over: Routes = {}): Routes => ({ "/workspace/spaces": { spaces: ["admin"] }, "/workspace/overview": overview([REGISTERED, metric("installs", "Do‘kondan yuklashlar", null, [{ label: "iOS", value: 12, previous: null }, { label: "Android", value: null, previous: null }]), metric("uninstalls", "Ilovani o‘chirishlar", null)], ["admin"]), ...over });

test("an ordinary administrator reads the reports, with no developer or payroll page", async ({ page }) => {
  await mockBackend(page, await signIn(page, ADMINISTRATOR, stores()));
  await page.goto("/uz/admin/reports");
  await expect(card(page, "registered")).toBeVisible({ timeout: 30_000 });
  const all = await hrefs(page);
  expect(all).toContain("/admin/reports");
  expect(all).not.toMatch(/developer|payroll|\/admin\/crm/);
});

test("a marketer lands on marketing's first page and sees no CRM or legal page", async ({ page }) => {
  const mock = await mockBackend(page, await signIn(page, MARKETER, { "/workspace/spaces": { spaces: ["marketing"] }, "/workspace/overview": overview([REGISTERED], ["marketing"]), "/workspace/inbox": { threads: [], policies: [], channels: [] } }));
  await page.goto("/uz/admin");
  await expect(page).toHaveURL(/\/uz\/marketing(\?.*)?$/, { timeout: 30_000 });
  await expect(nav(page).first()).toBeVisible();
  expect(await hrefs(page)).not.toMatch(/\/admin\/(crm|call-center|legal|payroll|developer)/);
  expect(mock.count("GET", /^\/(crm|call-center)\//)).toBe(0);
});

test("a second role adds its department: a client who also does marketing, a head of sales who does too", async ({ browser }) => {
  for (const who of [
    { ...MARKETER, id: "u-two", backendRole: "client", roles: ["client", "marketing"] },
    { ...MARKETER, id: "u-rop", backendRole: "sales_head", roles: ["sales_head", "marketing"], permissions: ["workspace.marketing", "crm.leads.view", "crm.analytics.global", "callcenter.access"] },
  ] as Who[]) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await mockBackend(page, await signIn(page, who, { "/workspace/spaces": { spaces: ["marketing"] }, "/workspace/inbox": { threads: [], policies: [], channels: [{ channel: "web", connected: true }] } }));
    await page.goto("/uz/admin/marketing-inbox");
    await expect(page.locator(".ws-chans"), who.backendRole).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/uz\/marketing$/);
    await ctx.close();
  }
});

test("a right taken away clears the figures that were on screen", async ({ page }) => {
  let open = true;
  await mockBackend(page, await signIn(page, ADMINISTRATOR, stores({ "/workspace/overview": () => (open ? overview([REGISTERED], ["admin"]) : { status: 403, json: { detail: "Ruxsat yo‘q" } }) })));
  await page.goto("/uz/admin/reports");
  await expect(card(page, "registered")).toContainText("184", { timeout: 30_000 });
  open = false;
  await page.getByRole("button", { name: /^Davr/ }).click();
  await page.getByRole("option").filter({ hasText: /7/ }).first().click();
  await expect(card(page, "registered")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("184");
});

test("the stores' totals: a file is read, a wrong day is not sent, the same file changes nothing", async ({ page }) => {
  const had = new Set<string>();
  const mock = await mockBackend(page, await signIn(page, ADMINISTRATOR, stores({
    "PUT /workspace/store-reports": (b: unknown) => {
      const rows = (b as { rows: unknown[] }).rows.map((r) => JSON.stringify(r));
      const changed = rows.filter((r) => !had.has(r)).length;
      rows.forEach((r) => had.add(r));
      return { changed };
    },
  })));
  await page.goto("/uz/admin/reports");
  // One store's days are in, the other's are not: neither a total nor a zero.
  await expect(card(page, "installs")).toContainText("Davr to‘liq kiritilmagan", { timeout: 30_000 });
  await expect(card(page, "uninstalls")).toContainText("Ma’lumot yo‘q");
  const csv = (days: string) => ({ name: "installs.csv", mimeType: "text/csv", buffer: Buffer.from(`Date,Daily Device Installs,Daily Device Uninstalls\n${days}`) });
  const modal = page.locator(".amodal__c");
  const send = async () => {
    await card(page, "installs").getByRole("button", { name: "Hisobotni kiritish" }).click();
    await modal.getByRole("radio", { name: "Google Play" }).click();
  };
  await send();
  await modal.locator("[data-store-file]").setInputFiles({ name: "x.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2") });
  await expect(modal.getByRole("alert")).toContainText("ustuni topilmadi");
  await modal.locator("[data-store-file]").setInputFiles(csv("2026-12-01,40,7\n2099-01-01,1,1"));
  await expect(modal.locator("[data-bad=future]")).toContainText("Bu kun hali kelmagan");
  await modal.getByRole("button", { name: "Kiritish", exact: true }).click();
  await expect(modal.getByRole("alert")).toContainText("Qizil bilan belgilangan");
  expect(mock.count("PUT", /store-reports/)).toBe(0);
  await modal.locator("[data-bad=future]").getByRole("button", { name: /olib tashlash/ }).click();
  await modal.getByRole("button", { name: "Kiritish", exact: true }).click();
  await expect(modal).toHaveCount(0);
  expect(mock.calls.find((c) => c.method === "PUT")?.body).toEqual({ rows: [{ platform: "android", day: "2026-12-01", installs: 40, uninstalls: 7 }] });
  await send();
  await modal.locator("[data-store-file]").setInputFiles(csv("2026-12-01,40,7"));
  await modal.getByRole("button", { name: "Kiritish", exact: true }).click();
  await expect(page.getByText("Bu sonlar avval kiritilgan").first()).toBeVisible();
});

test("the stores' totals refused: said in words, and marketing is not offered them", async ({ page, browser }) => {
  await mockBackend(page, await signIn(page, ADMINISTRATOR, stores({ "PUT /workspace/store-reports": { status: 403, json: { detail: "forbidden_x" } } })));
  await page.goto("/uz/admin/reports");
  await page.getByRole("button", { name: "Do‘kon hisobotini kiritish" }).click({ timeout: 30_000 });
  const modal = page.locator(".amodal__c");
  await modal.getByRole("textbox", { name: /: Yuklab olishlar$/ }).first().fill("5");
  await modal.getByRole("button", { name: "Kiritish", exact: true }).click();
  await expect(modal.getByRole("alert")).toHaveText("Do‘kon hisobotini kiritishga ruxsatingiz yo‘q.");
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await mockBackend(other, await signIn(other, MARKETER, { "/workspace/spaces": { spaces: ["marketing"] }, "/workspace/overview": overview([REGISTERED, metric("installs", "Do‘kondan yuklashlar", null)], ["marketing"]) }));
  await other.goto("/uz/admin/reports");
  await expect(card(other, "installs")).toBeVisible({ timeout: 30_000 });
  await expect(other.getByRole("button", { name: /isobotini? kiritish/ })).toHaveCount(0);
  await ctx.close();
});

// ── Who answers the client ──────────────────────────────────────────────
const TID = "9d2f4c1e-aaaa-4bbb-8ccc-000000000001";
const OP_A: Who = { ...CALL_CENTER, id: "op-a", name: "Olim Saidov", permissions: ["callcenter.access", "leads.manage", "crm.analytics.self"] };
const OP_B: Who = { ...OP_A, id: "op-b", name: "Barno Yusupova", phone: "+998900000009" };
type Ticket = Record<string, unknown> & { assigned_operator_user_id: string };
const ticket = (over: Record<string, unknown> = {}): Ticket => ({ id: TID, work_id: "SUP-1042", subject: "To‘lov o‘tmadi", status: "claimed", category: "payment", priority: "normal", last_message: "Salom", last_message_at: ago(8), client: { id: "u-c1", name: "Dilnoza Karimova" }, client_user_id: "u-c1", assigned_operator_user_id: OP_A.id, assigned_operator_name: OP_A.name, unread_count: 0, created_at: ago(45), ...over });
type Desk = { ticket: Ticket; pause: { status: string; paused_until: string | null }; act?: (b: { action: string; text?: string; minutes?: number | null }) => unknown };
const WORDS = "Kartamdan pul yechildi";
const desk = (at: Desk, who: Who): Routes => {
  const mine = () => at.ticket.assigned_operator_user_id === who.id;
  const no = { status: 403, json: { detail: "Ruxsat yo‘q" } };
  return {
    "/call-center/support/tickets": (_b: unknown, url: URL) => {
      const want = url.searchParams.get("status");
      const seen = mine() || at.ticket.status === "transferred";
      const ok = seen && (!want || want === "active" || want === at.ticket.status);
      return { items: ok ? [at.ticket] : [], total: ok ? 1 : 0 };
    },
    "/support/meta": { categories: [], priorities: [], statuses: [] },
    [`/support/tickets/${TID}/messages`]: () => (mine() ? { items: [{ id: "m1", sender_role: "client", sender_user_id: "u-c1", content: WORDS, created_at: ago(8) }], total: 1, ticket: at.ticket } : no),
    [`/support/tickets/${TID}`]: () => (mine() ? at.ticket : no),
    "/workspace/inbox": () => ({ threads: mine() ? [{ id: TID, channel: "web", title: "x", messages: [], ...at.pause }] : [], policies: [], channels: [] }),
    [`POST /workspace/inbox/${TID}`]: (b: unknown) => at.act?.(b as { action: string }) ?? { id: "m-new", sender_role: "operator", sender_user_id: who.id, content: (b as { text?: string }).text ?? "", created_at: new Date().toISOString() },
  };
};
const openTicket = async (page: Page) => {
  await page.goto("/uz/admin/call-center?view=support");
  await page.getByRole("button", { name: /Menga biriktirilgan/ }).click({ timeout: 15_000 });
  await page.locator(".opx-sx-item").filter({ hasText: "Dilnoza Karimova" }).first().click({ timeout: 15_000 });
  await expect(page.getByText(WORDS).last()).toBeVisible();
};

test("operator A's ticket goes to B in two separate browsers: nothing of it stays with A, and B can answer", async ({ browser }) => {
  const at: Desk = { ticket: ticket(), pause: { status: "active", paused_until: null } };
  const [a, b] = await Promise.all([browser.newContext(), browser.newContext()]);
  const pa = await a.newPage();
  const pb = await b.newPage();
  await pa.clock.install();
  await mockBackend(pa, await signIn(pa, OP_A, desk(at, OP_A)));
  const mb = await mockBackend(pb, await signIn(pb, OP_B, desk(at, OP_B)));
  await openTicket(pa);
  // The server sends A nothing about it.
  at.ticket = ticket({ assigned_operator_user_id: OP_B.id, assigned_operator_name: OP_B.name });
  await pa.clock.fastForward(35_000);
  await expect(pa.getByText(WORDS)).toHaveCount(0);
  await expect(pa.locator(".opx-sx-item")).toHaveCount(0);
  await expect(pa.getByText("Chat boshqa operatorga o'tkazildi").first()).toBeVisible();
  await openTicket(pb);
  await pb.locator(".opx-sx-compose textarea").fill("Tekshiryapman");
  await pb.locator(".opx-sx-send").click();
  await expect.poll(() => mb.calls.find((c) => c.method === "POST" && c.path.endsWith(TID))?.body).toEqual({ action: "reply", text: "Tekshiryapman" });
  await Promise.all([a.close(), b.close()]);
});

test("a pause of an hour becomes the operator's own, and one that runs out gives the AI back by itself", async ({ page }) => {
  const at: Desk = { ticket: ticket(), pause: { status: "active", paused_until: null } };
  const acts: unknown[] = [];
  at.act = (b) => {
    acts.push(b);
    at.pause = b.action === "resume" ? { status: "active", paused_until: null } : { status: "paused", paused_until: b.minutes ? new Date(Date.now() + b.minutes * 60_000).toISOString() : null };
    return { paused: b.action !== "resume" };
  };
  await page.clock.install();
  await mockBackend(page, await signIn(page, OP_A, desk(at, OP_A)));
  await openTicket(page);
  const bar = page.locator(".ws-take");
  await bar.getByRole("button", { name: "1 soatga to‘xtatish" }).click();
  await expect(bar).toContainText("gacha to‘xtatilgan");
  await expect(bar.getByRole("button", { name: "1 soatga to‘xtatish" })).toHaveCount(0);
  await bar.getByRole("button", { name: "O‘zim javob beraman" }).click();
  await expect(bar).toContainText("Siz javob beryapsiz");
  await expect(bar.getByRole("button")).toHaveText(["AI’ga qaytarish"]);
  await bar.getByRole("button", { name: "AI’ga qaytarish" }).click();
  await expect(bar).toContainText("AI javob beryapti");
  await bar.getByRole("button", { name: "1 soatga to‘xtatish" }).click();
  await expect(bar).toContainText("gacha to‘xtatilgan");
  at.pause = { status: "active", paused_until: null };
  await page.clock.fastForward(61 * 60_000);
  await expect(bar).toContainText("AI javob beryapti");
  expect(acts).toEqual([{ action: "pause", minutes: 60 }, { action: "pause", minutes: null }, { action: "resume" }, { action: "pause", minutes: 60 }]);
});

test("an urgent case is never offered back to the AI; one that became urgent says why", async ({ browser }) => {
  for (const urgent of [true, false]) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const at: Desk = { ticket: ticket(urgent ? { priority: "urgent" } : {}), pause: { status: "paused", paused_until: null }, act: () => ({ status: 409, json: { detail: "human_required" } }) };
    await mockBackend(page, await signIn(page, OP_A, desk(at, OP_A)));
    await openTicket(page);
    const bar = page.locator(".ws-take");
    await expect(bar).toContainText("Siz javob beryapsiz");
    if (urgent) await expect(bar.getByRole("button")).toHaveCount(0);
    else {
      await bar.getByRole("button", { name: "AI’ga qaytarish" }).click();
      await expect(page.getByText("Bu murojaatga faqat operator javob beradi").first()).toBeVisible();
    }
    await ctx.close();
  }
});

test("a client asks for an operator again after the AI was given the conversation back", async ({ page }) => {
  const now = new Date().toISOString();
  const row = () => ({ ...ticket({ client_user_id: CLIENT.id, client: { id: CLIENT.id, name: CLIENT.name } }), title: "To‘lov" });
  const mock = await mockBackend(page, await signIn(page, CLIENT, {
    "/support/tickets/me": (_b: unknown, url: URL) => ({ items: url.searchParams.get("status") === "closed" ? [] : [row()], total: 1 }),
    "/support/tickets/[^/]+": () => row(),
    "/support/tickets/[^/]+/messages": () => ({ items: [{ id: "x1", sender_role: "operator", sender_user_id: OP_A.id, sender_name: OP_A.name, content: "Tekshiramiz", created_at: ago(9) }, { id: "x2", sender_role: "ai", content: "Buyurtma raqamini yozing.", created_at: now }], total: 2 }),
    "POST /support/tickets/[^/]+/messages": { id: "x3", sender_role: "client", sender_user_id: CLIENT.id, content: "Operator", created_at: now },
  }));
  await page.goto("/uz/portal/client/support");
  // The open conversation is the page itself.
  await expect(page.getByText("Buyurtma raqamini yozing.").first()).toBeVisible({ timeout: 30_000 });
  const ask = page.locator('[data-ai-id="support.operator-handoff.button"]');
  for (const n of [1, 2]) {
    await expect(ask).toBeEnabled();
    await ask.click();
    await expect.poll(() => mock.count("POST", /\/support\/tickets\/.+\/messages$/)).toBe(n);
  }
  expect(mock.calls.filter((c) => c.method === "POST" && /messages$/.test(c.path)).map((c) => (c.body as { operator_requested?: boolean }).operator_requested)).toEqual([true, true]);
});
