import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";

// The 2026-12-06 agent handoff on the website: urgent direction tree,
// 2FA step-up (428), organization invitations, the streamed AI answer with
// legal sources, and the lawyer agent's approvals. Mocked backend only.

const TREE = {
  version: "2026-12-05.1",
  unknown_key: "bilmayman",
  unknown_title: "Bilmayman",
  max_depth: 5,
  required: true,
  nodes: [
    {
      key: "jinoiy",
      title: "Jinoiy ishlar",
      children: [
        { key: "jinoiy_ushlangan", title: "Yaqinim ushlandi" },
        { key: "jinoiy_tergov", title: "Tergovga chaqirildim" },
        { key: "bilmayman", title: "Bilmayman" },
      ],
    },
    { key: "ytx", title: "Yo'l-transport hodisasi", children: [{ key: "ytx_tovon_puli", title: "Tovon puli" }, { key: "bilmayman", title: "Bilmayman" }] },
    { key: "bilmayman", title: "Bilmayman" },
  ],
};

async function prep(page: Page, id: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((uid) => localStorage.setItem(`lexgo_onboarding_v1:${uid}`, "1"), id);
}

test("urgent request sends the picked direction path, down to a leaf", async ({ page }) => {
  await prep(page, CLIENT.id);
  let sent: Record<string, unknown> | null = null;
  const routes = await signIn(page, CLIENT, {
    ...mocksFor("client"),
    "/urgent-advokat/directions": TREE,
    "/urgent-advokat/requests/me": { items: [] },
    "POST /urgent-advokat/requests": (body: unknown) => {
      sent = body as Record<string, unknown>;
      return { id: "ur-1", status: "pending", service_kind: "chat_consultation", direction_path: [{ key: "jinoiy", title: "Jinoiy ishlar" }, { key: "jinoiy_tergov", title: "Tergovga chaqirildim" }] };
    },
  });
  await mockBackend(page, routes);
  await page.goto("/uz/portal/client/urgent");
  const card = page.locator('[data-ai-id*="chat-consultation"], [data-ai-id*="chat_consultation"]').first();
  await card.click();
  const picker = page.locator("#ua-dirs");
  await picker.getByRole("button", { name: "Jinoiy ishlar" }).click();
  // The narrower situations of the picked area appear under it.
  await expect(picker.getByRole("button", { name: "Tergovga chaqirildim" })).toBeVisible();
  await page.locator("#ua-need").fill("Meni ertaga tergovchi chaqirdi, nima qilishim kerak?");
  // Stopping at the main area is not enough: the path must end on a leaf.
  await page.locator('[data-ai-id="urgent_advokat.request.submit"]').click();
  await expect(page.locator("#ua-dirs-bad")).toBeVisible();
  expect(sent).toBeNull();
  await picker.getByRole("button", { name: "Tergovga chaqirildim" }).click();
  await page.locator('[data-ai-id="urgent_advokat.request.submit"]').click();
  await expect.poll(() => sent?.direction_path).toEqual(["jinoiy", "jinoiy_tergov"]);
  expect(sent).not.toHaveProperty("directions");
});

test("a 428 asks for a fresh code and finishes the action", async ({ page }) => {
  await prep(page, CLIENT.id);
  let deletes = 0;
  let verified: unknown = null;
  const routes = await signIn(page, CLIENT, {
    ...mocksFor("client"),
    "DELETE /auth/2fa": () => {
      deletes += 1;
      return deletes === 1
        ? { status: 428, json: { detail: { code: "step_up_required", message: "Muhim amal uchun 2FA tasdig'ini yangilang", max_age_seconds: 900, step_up_start_url: "/auth/step-up/start" } } }
        : { two_factor_enabled: false };
    },
    "POST /auth/step-up/start": { verification_id: "v1", phone: "+99890*****05", expires_at: new Date(Date.now() + 120000).toISOString(), purpose: "step_up_2fa", delivery_method: "telegram", delivery_status: "sent" },
    "POST /auth/step-up/verify": (body: unknown) => {
      verified = body;
      return { access_token: "fresh-token", token_type: "bearer", expires_in_seconds: 900, step_up_valid_for_seconds: 900 };
    },
  });
  routes["/auth/me"] = { ...(routes["/auth/me"] as object), two_factor_enabled: true, two_factor_method: "telegram" };
  const mock = await mockBackend(page, routes);
  await page.goto("/uz/portal/client/profile?tab=security");
  await page.locator('[data-ai-id="profile.two-factor.disable"]').click();
  // Some flows confirm the switch-off first.
  const sure = page.locator('[role="alertdialog"] .btn--pri, [role="dialog"] [data-confirm="ok"]').first();
  if (await sure.isVisible().catch(() => false)) await sure.click();
  const dialog = page.locator('[data-ai-id="security.step-up"]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("+99890*****05");
  // A second code waits for its pause; the sixth digit confirms by itself.
  await expect(dialog.getByRole("button", { name: /Qayta yuborish: \d:\d\d/ })).toBeDisabled();
  await page.keyboard.type("123456");
  await expect(dialog).toBeHidden();
  expect(verified).toEqual({ verification_id: "v1", code: "123456" });
  // The original request ran once more, with the new token.
  await expect.poll(() => deletes).toBe(2);
  const replay = mock.calls.filter((c) => c.method === "DELETE" && c.path === "/auth/2fa").at(-1);
  expect(replay?.headers.authorization).toBe("Bearer fresh-token");
});

test("an advocate accepts an organization invitation", async ({ page }) => {
  await prep(page, ADVOCATE.id);
  let accepted = "";
  const routes = await signIn(page, ADVOCATE, {
    ...mocksFor("advocate"),
    "/organizations": { items: [] },
    "/organizations/invitations/mine": () =>
      accepted ? [] : [{ id: "m1", organization_id: "org-1", organization_name: "Adolat advokatlik firmasi", user_id: "u-adv", title: "Katta advokat", status: "invited", created_at: "2026-12-06T09:00:00+00:00" }],
    "POST /organizations/org-1/members/u-adv/accept": () => {
      accepted = "yes";
      return { id: "m1", organization_id: "org-1", user_id: "u-adv", status: "active" };
    },
  });
  await mockBackend(page, routes);
  await page.goto("/uz/portal/advocate/organization");
  const card = page.locator('[data-ai-id="organization.invitations"]');
  await expect(card).toContainText("Adolat advokatlik firmasi");
  await expect(card).toContainText("Lavozim: Katta advokat");
  await card.getByRole("button", { name: "Qabul qilish" }).click();
  await expect(card).toBeHidden();
  expect(accepted).toBe("yes");
});

const CARD = {
  type: "legal_source",
  id: "c1",
  n: 1,
  title: "Mehnat kodeksi, 161-modda",
  url: "https://lex.uz/docs/6257288#1",
  document_title: "Mehnat kodeksi",
  article_number: "161",
  article_title: "Ish beruvchining tashabbusi bilan bekor qilish",
  status_effective: "in_force",
  version_date: "2024-01-01",
  excerpt: "Mehnat shartnomasi ish beruvchining tashabbusi bilan bekor qilinishi mumkin…",
};
const REPEALED = { ...CARD, id: "c2", n: 2, title: "Mehnat kodeksi, 100-modda", url: "", status_effective: "repealed" };
const ANSWER = {
  request_id: "r1",
  session_id: "s1",
  intent: "answer",
  answer: "Ish beruvchi shartnomani faqat qonundagi asoslar bilan bekor qiladi [1].",
  confidence: 0.4,
  actions: [],
  sources: [CARD, REPEALED],
  tool_results: [],
  metadata: { provider: "legal_rag", route: "rag", grounded: false, missing_facts: ["Ish beruvchi sizni qachon ogohlantirgan?"] },
  verification: { status: "warning", route: "rag", unresolved_article_mentions: ["165"] },
  route: "rag",
  feedback: { ask: true },
};
const sse = (events: [string, unknown][]) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");

test("the AI answer streams in with its legal sources and an honest label", async ({ page }) => {
  await prep(page, CLIENT.id);
  const routes = await signIn(page, CLIENT, { ...mocksFor("client"), "/api/ai/capabilities": { role: "client", permissions: [], tools: [], pages: [] } });
  const mock = await mockBackend(page, routes);
  await page.route(/\/api\/ai\/assistant\/stream/, (r) =>
    r.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8" },
      body: sse([
        ["meta", { request_id: "r1", mode: "client_copilot", provider: "local" }],
        ["meta", { route: "rag", request_id: "r1" }],
        ["sources", { sources: [CARD, REPEALED], missing_facts: ["Ish beruvchi sizni qachon ogohlantirgan?"], route: "rag" }],
        ["delta", { text: "Ish beruvchi shartnomani " }],
        ["delta", { text: "faqat qonundagi asoslar bilan bekor qiladi [1]." }],
        ["done", { response: ANSWER }],
      ]),
    }),
  );
  await page.goto("/uz/portal/client/complaints");
  await page.locator('[data-ai-id="complaints.copilot"]').first().click();
  const input = page.locator("#lexgo-copilot textarea").first();
  await input.fill("Ishdan bo'shatilsam qaysi modda?");
  await input.press("Enter");
  const legal = page.locator('[data-ai-id="copilot.answer.0.legal"]');
  await expect(legal).toBeVisible();
  await expect(legal).toContainText("Qisman tasdiqlangan");
  await expect(legal).toContainText("165");
  await expect(legal).toContainText("Kuchini yo'qotgan / o'zgargan");
  await expect(legal).toContainText("Ish beruvchi sizni qachon ogohlantirgan?");
  // A card with a url opens lex.uz; one without is plain text.
  await expect(legal.locator('a[href="https://lex.uz/docs/6257288#1"]')).toHaveCount(1);
  await expect(legal.locator("a")).toHaveCount(1);
  // Streamed: the JSON endpoint was never asked.
  expect(mock.count("POST", /^\/api\/ai\/assistant$/)).toBe(0);
});

test("without the stream route the answer still comes from the JSON endpoint", async ({ page }) => {
  await prep(page, CLIENT.id);
  const routes = await signIn(page, CLIENT, {
    ...mocksFor("client"),
    "/api/ai/capabilities": { role: "client", permissions: [], tools: [], pages: [] },
    "POST /api/ai/assistant/stream": { status: 404, json: { detail: "Not Found" } },
    "POST /api/ai/assistant": { ...ANSWER, sources: [], verification: { status: "no_sources", route: "direct", grounded: false }, metadata: { provider: "local", route: "direct" }, route: "direct", answer: "Umumiy tushuntirish." },
  });
  await mockBackend(page, routes);
  await page.goto("/uz/portal/client/complaints");
  await page.locator('[data-ai-id="complaints.copilot"]').first().click();
  const input = page.locator("#lexgo-copilot textarea").first();
  await input.fill("Jarima haqida");
  await input.press("Enter");
  await expect(page.locator("#lexgo-copilot")).toContainText("Umumiy tushuntirish.");
  await expect(page.locator('[data-ai-id="copilot.legal.sourceless"]')).toBeVisible();
});

const APPROVAL = {
  id: "ap1",
  action_type: "agent.artifact.save",
  risk: "draft",
  summary: "Ish rejasini qoralama sifatida saqlash",
  status: "pending",
  channel: "in_app",
  payload_hash: "3c9b".padEnd(64, "a"),
  requested_by_kind: "agent",
  requested_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
  execution_state: "",
  payload: { action_type: "save_work_plan", title: "Ish rejasi", content: "1. Hujjatlarni yig'ish\n2. Da'vo arizasi", content_hash: "x".repeat(64) },
  result: {},
};

test("an advocate approves what the AI agent asked for, echoing its payload hash", async ({ page }) => {
  await prep(page, ADVOCATE.id);
  let decided: unknown = null;
  const routes = await signIn(page, ADVOCATE, {
    ...mocksFor("advocate"),
    "/agent/approvals": () => (decided ? { items: [], total: 0 } : { items: [APPROVAL], total: 1, limit: 50, offset: 0 }),
    "POST /agent/approvals/ap1/decision": (body: unknown) => {
      decided = body;
      return { ...APPROVAL, status: "executed", execution_state: "done" };
    },
  });
  await mockBackend(page, routes);
  await page.goto("/uz/portal/advocate/assistant");
  const box = page.locator('[data-ai-id="agent.approvals"]');
  await expect(box).toContainText("Ish rejasini qoralama sifatida saqlash");
  // The payload is open from the start (FINAL agent contract §5).
  await expect(box).toContainText("Hujjatlarni yig'ish");
  await expect(box).not.toContainText("x".repeat(64));
  await box.getByRole("button", { name: "Tasdiqlash" }).click();
  await expect(box).toBeHidden();
  expect(decided).toEqual({ decision: "approve", payload_hash: APPROVAL.payload_hash, channel: "in_app", note: "" });
});

test("the approvals stay hidden while the agent is switched off", async ({ page }) => {
  await prep(page, ADVOCATE.id);
  const routes = await signIn(page, ADVOCATE, { ...mocksFor("advocate"), "/agent/approvals": { status: 404, json: { detail: { code: "agent_core_disabled" } } } });
  const mock = await mockBackend(page, routes);
  await page.goto("/uz/portal/advocate/assistant");
  await expect.poll(() => mock.count("GET", /^\/agent\/approvals$/)).toBeGreaterThan(0);
  await expect(page.locator('[data-ai-id="agent.approvals"]')).toHaveCount(0);
  await expect(page.locator(".notify, [data-sonner-toast]")).toHaveCount(0);
});
