import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADVOCATE, CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { ORDER_ID } from "./fixtures";
import { mocksFor } from "./design1920/data";
import { ADMIN_DETAIL_IMP, ADMIN_REVIEW, SECURITY, SELLER_PROPOSALS } from "./fixtures/dec03";
import { ACTIVITY_ROUTES, AI_CHAT_ROUTES, AI_RESULT, AUTHOR_PROGRESS, FILES_ROUTES, NOTICE, PREVIEW, PRIVILEGE_PREVIEW, REC_BLOB_PATH, V2_ITEMS, V2_ORDER, WORKSPACE_TREE, checklistAnswer, financialsV2, silentWav } from "./fixtures/dec03b";

// TEZKOR_HIMOYA_PAYOUTS_AI_FEEDBACK_RECORDINGS_ACTIVITY_2026_12_03.md
// (part 2), against a mocked backend: checklist sections and the section
// payout toast, the mandatory completion warning, rating an AI answer, the
// recording player with its transcript, the journal's server filters and
// export, and the reviewer's privilege choice.

test.setTimeout(90_000);
const dialog = (page: Page) => page.locator(".amodal__c[role=dialog]").last();
const toasts = (page: Page) => page.locator(".ntf");

async function prep(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    for (const id of ["u-client", "u-adv", "u-admin"]) localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
  });
}

// ── §1 Payouts ──
function orderRoutes(state: { items: Record<string, unknown>[]; part1: string }, extra: Routes = {}): Routes {
  return {
    [`/marketplace/me/orders/${ORDER_ID}`]: () => V2_ORDER(),
    [`/marketplace/me/orders/${ORDER_ID}/financials`]: () => financialsV2(state.part1),
    [`/marketplace/me/orders/${ORDER_ID}/timeline`]: { items: [] },
    [`/marketplace/me/orders/${ORDER_ID}/completion-preview`]: PREVIEW,
    [`/marketplace/orders/${ORDER_ID}/checklist`]: () => checklistAnswer(state.items),
    "/marketplace/me/orders": { items: [], total: 0 },
    ...extra,
  };
}

test("seller: the checklist is grouped by payout section, and finishing a section says its money was sent", async ({ page }) => {
  await prep(page);
  const state = { items: V2_ITEMS(), part1: "scheduled" };
  const mock = await mockBackend(
    page,
    await signIn(
      page,
      ADVOCATE,
      orderRoutes(state, {
        [`PATCH /marketplace/orders/${ORDER_ID}/checklist/([a-z0-9]+)`]: (body: unknown, url: URL) => {
          const id = url.pathname.split("/").pop() as string;
          const b = body as { status: string };
          state.items = state.items.map((i) => (i.id === id ? { ...i, status: b.status } : i));
          state.part1 = "released";
          return { item: { id, status: b.status }, section_payouts: [{ id: "l-p1", stage: "section", section_key: "part1", title: "1-bosqich: hujjatlar", percent: 30, gross_amount: 300000, payable_amount: 300000, status: "released" }] };
        },
      }),
    ),
  );
  await page.goto(`/uz/portal/advocate/marketplace-orders/${ORDER_ID}`);
  const part1 = page.locator('.cps[data-section="part1"]');
  const final = page.locator('.cps[data-section="final"]');
  await expect(part1).toBeVisible({ timeout: 30_000 });
  await expect(part1.locator(".cps__t b")).toHaveText("1-bosqich: hujjatlar");
  await expect(part1.locator(".cps__count")).toContainText("1 / 2 bajarildi");
  await expect(part1).toHaveAttribute("data-section-state", "open");
  await expect(final).toHaveAttribute("data-release", "after_completion_window");
  await expect(final.locator(".mck-item")).toHaveCount(2);

  await page.getByRole("button", { name: "«Talabnoma loyihasini tayyorlash» bandini o'zgartirish" }).click();
  await page.locator(".mck-editor").getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => mock.calls.some((c) => c.method === "PATCH")).toBe(true);
  await expect(toasts(page)).toContainText("«1-bosqich: hujjatlar» yakunlandi");
  await expect(toasts(page)).toContainText("300 000 so'm hisobingizga o'tkazishga yuborildi");
  await expect(part1).toHaveAttribute("data-section-state", /reached|released/);
});

test("seller: completing shows the backend's warning with the amounts and acknowledges it", async ({ page }) => {
  await prep(page);
  const state = { items: V2_ITEMS().map((i) => ({ ...i, status: "done" })), part1: "released" };
  const mock = await mockBackend(page, await signIn(page, ADVOCATE, orderRoutes(state, { [`POST /marketplace/orders/${ORDER_ID}/complete-v2`]: () => ({ order_id: ORDER_ID, status: "completed", completion_notice: NOTICE }) })));
  await page.goto(`/uz/portal/advocate/marketplace-orders/${ORDER_ID}`);
  const btn = page.locator('[data-ai-id$=".complete"]').first();
  await expect(btn).toBeVisible({ timeout: 30_000 });
  await btn.click();
  const dlg = dialog(page);
  await expect(dlg.locator(".mkc__notice")).toContainText("15 daqiqalik tekshiruv muddati tugagach");
  await expect(dlg.locator(".mkc__sums")).toContainText("700 000");
  await expect(dlg.locator(".mkc__sums")).toContainText("120 000");
  expect(mock.calls.some((c) => c.path.endsWith("/completion-preview"))).toBe(true);
  await dlg.locator("textarea").fill("Talabnoma yuborildi, hisobot ilova qilindi.");
  await dlg.locator('[data-ai-id="advocate.marketplace-orders.complete.submit"]').click();
  await expect.poll(() => mock.calls.find((c) => c.method === "POST" && c.path.endsWith("/complete-v2"))?.body).toMatchObject({ acknowledge_completion_notice: true });
  expect(NOTICE).toContain("15 daqiqalik");
});

// ── §2 AI feedback ──
test("client: an AI answer is rated 👎 with a reason and a comment, thanked, and can be changed", async ({ page }) => {
  await prep(page);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...AI_CHAT_ROUTES, "POST /api/ai/feedback/results": (b: unknown) => ({ ...(b as object), ask: false }) }));
  await page.goto("/uz/portal/client/ai");
  await page.getByText("Ishdan bo'shatish").first().click();
  const rate = page.locator('[data-ai-id="ai.rating.client_chat"]');
  await expect(rate).toBeVisible({ timeout: 30_000 });
  await expect(rate).toContainText("Javob foydali bo'ldimi?");
  await rate.getByRole("button", { name: "Foydali emas" }).click();
  await expect(rate.getByRole("radio")).toHaveCount(7);
  await expect(rate.getByRole("button", { name: "Yuborish" })).toBeDisabled();
  await rate.getByRole("radio", { name: "Chala" }).click();
  await rate.locator("textarea").fill("Muddatlar haqida yozilmagan");
  await rate.getByRole("button", { name: "Yuborish" }).click();
  await expect(rate).toContainText("Rahmat!");
  const post = mock.calls.find((c) => c.method === "POST" && c.path === "/api/ai/feedback/results");
  expect(post?.body).toEqual({ feature_key: "client_chat", result_id: AI_RESULT, verdict: "down", reason_code: "incomplete", comment: "Muddatlar haqida yozilmagan" });
  await rate.getByRole("button", { name: "O'zgartirish" }).click();
  await expect(rate.getByRole("radio", { name: "Chala" })).toHaveAttribute("aria-checked", "true");
});

test("client: an answer rated before shows as given after a reload", async ({ page }) => {
  await prep(page);
  await mockBackend(page, await signIn(page, CLIENT, { ...AI_CHAT_ROUTES, [`/api/ai/feedback/results/client_chat/${AI_RESULT}`]: { feature_key: "client_chat", result_id: AI_RESULT, rating: { verdict: "up", reason_code: "helpful", comment: "" } } }));
  await page.goto("/uz/portal/client/ai");
  await page.getByText("Ishdan bo'shatish").first().click();
  const rate = page.locator('[data-ai-id="ai.rating.client_chat"]');
  await expect(rate).toHaveAttribute("data-verdict", "up", { timeout: 30_000 });
  await expect(rate).toContainText("Rahmat!");
});

// ── §3 Call recordings ──
async function openRecording(page: Page, extra: Routes = {}) {
  await prep(page);
  const mock = await mockBackend(page, await signIn(page, ADVOCATE, { ...FILES_ROUTES, ...extra }));
  await page.route(`**/api/backend${REC_BLOB_PATH}`, (r) => r.fulfill({ status: 200, contentType: "audio/wav", body: silentWav(10) }));
  await page.goto("/uz/portal/advocate/files");
  await page.getByRole("button", { name: "Mijozlarim" }).first().click();
  await page.getByRole("button", { name: "Dilshod Karimov" }).first().click();
  const card = page.locator(".ffcard--audio");
  await expect(card).toBeVisible({ timeout: 30_000 });
  return { mock, card };
}

test("lawyer: a filed call recording plays with its transcript, and a timestamp seeks the player", async ({ page }) => {
  const { card } = await openRecording(page);
  await expect(card.locator(".ffcard__tr")).toHaveText("Matn tayyor");
  await card.locator(".ffcard__hit").click();
  const dlg = dialog(page);
  await expect(dlg).toContainText("Mijoz: Dilshod Karimov");
  await expect(dlg).toContainText("Davomiyligi: 12:04");
  await expect(dlg.locator("audio")).toHaveCount(1, { timeout: 15_000 });
  await expect(dlg.locator(".rcp__segs li")).toHaveCount(3);
  await expect(dlg.locator(".rcp__badge")).toHaveText("Tayyor");
  await dlg.getByRole("button", { name: "0:04 dan tinglash" }).click();
  await expect.poll(() => dlg.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(3.5);
  await expect(dlg.locator('[data-ai-id="ai.rating.transcription"]')).toContainText("Matn to'g'ri chiqdimi?");
});

test("lawyer: a recording without a transcript starts one and shows it is being made", async ({ page }) => {
  const tree = { ...WORKSPACE_TREE, files: WORKSPACE_TREE.files.map((f) => (f.id === "f-rec" ? { ...f, transcript: { status: "failed", error_code: "asr_failed" } } : f)) };
  let status = "failed";
  const { mock, card } = await openRecording(page, {
    "/workspace/tree": tree,
    "/workspace/files/f-rec/transcript": () => ({ status, error_code: status === "failed" ? "asr_failed" : null }),
    "POST /secure-chats/room-1/calls/call-1/recording/transcript": () => ((status = "queued"), { json: { status }, status: 202 }),
  });
  await expect(card.locator(".ffcard__tr")).toHaveText("Matn chiqmadi");
  await card.locator(".ffcard__hit").click();
  const dlg = dialog(page);
  await expect(dlg).toContainText("Matnga aylantirib bo'lmadi.");
  await dlg.getByRole("button", { name: "Qayta urinish" }).click();
  await expect(dlg.locator(".rcp__badge")).toHaveText("Navbatda");
  await expect(dlg).toContainText("Matnga aylantirish tez orada boshlanadi");
  expect(mock.calls.some((c) => c.method === "POST" && c.path === "/secure-chats/room-1/calls/call-1/recording/transcript")).toBe(true);
});

// ── §4 Activity journal ──
test("journal: the section filter and the search go to the server, and Excel exports the same filters", async ({ page }) => {
  await prep(page);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone }, ...SECURITY, ...ACTIVITY_ROUTES }));
  await page.route("**/api/backend/users/me/activity/export.xlsx*", (r) => r.fulfill({ status: 200, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers: { "content-disposition": 'attachment; filename="faoliyat.xlsx"' }, body: Buffer.from("x") }));
  await page.goto("/uz/portal/client/profile?tab=security");
  const panel = page.locator('[data-ai-target="profile:account-audit"]');
  await expect(panel.locator(".ajr-row").first()).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator(".ajr-row")).toHaveCount(4);
  const filtered = page.waitForRequest((r) => r.url().includes("/users/me/activity?") && r.url().includes("section=fayllar"));
  await panel.locator(".ppfilters").getByRole("button", { name: /Bo'lim|Barchasi/ }).first().click();
  await page.getByRole("option", { name: /Fayllar/ }).click();
  await filtered;
  await expect(panel.locator(".ajr-row")).toHaveCount(1);
  const exported = page.waitForRequest((r) => r.url().includes("/users/me/activity/export.xlsx") && r.url().includes("section=fayllar"));
  await panel.locator(".ajr__xls").click();
  await exported;
  expect(mock.refused).toEqual([]);
});

// ── §6 Privileges ──
test("staff: approving an improvement can grant the privilege to a chosen seller", async ({ page }) => {
  await prep(page);
  const detail = { ...ADMIN_DETAIL_IMP, proposer_is_service_author: false, privilege_preview: PRIVILEGE_PREVIEW };
  const mock = await mockBackend(
    page,
    await signIn(page, ADMIN, {
      ...ADMIN_REVIEW,
      "/admin/service-proposals/p-imp": detail,
      "POST /admin/service-proposals/p-imp/approve": { ...detail, status: "approved", lock_version: 4, privilege: { id: "pv1", granted: true, user_id: "u-adv", commission_percent: 16, previous_commission_percent: 17, reason: "reviewer_granted", floor_percent: 15 } },
    }),
  );
  await page.goto("/uz/admin/service-proposals");
  await page.locator(".aq-row").filter({ hasText: "Ajrashish" }).getByRole("button", { name: "Ko'rib chiqish" }).click();
  const dlg = dialog(page);
  await dlg.locator(".spx-decide").getByRole("button", { name: "Tasdiqlash" }).click();
  const box = dlg.locator('[data-ai-id="admin.serviceProposals.privilege"]');
  await box.getByText("Imtiyoz berish", { exact: true }).click();
  await expect(box.getByRole("radio", { name: /Dilnoza Misolova/ })).toHaveAttribute("aria-checked", "true");
  await box.getByRole("radio", { name: /Sardor Misolov/ }).click();
  await expect(box).toContainText("Natija: Sardor Misolov uchun komissiya 16%");
  await dlg.locator(".spx-decide").getByRole("button", { name: "Tasdiqlash" }).last().click();
  await expect.poll(() => mock.calls.find((c) => c.path.endsWith("/p-imp/approve"))?.body).toEqual({ lock_version: 3, grant_privilege: true, privilege_user_id: "u-adv" });
  await expect(toasts(page)).toContainText("Imtiyoz berildi — komissiya endi 16%");
});

test("staff: a service author's own improvement says so and gives nothing automatically", async ({ page }) => {
  await prep(page);
  const detail = { ...ADMIN_DETAIL_IMP, proposer_is_service_author: true, proposer_is_service_author_label: "Bu xizmatni ushbu advokat/yuristning o'zi 0 dan yaratgan", privilege_preview: PRIVILEGE_PREVIEW };
  await mockBackend(page, await signIn(page, ADMIN, { ...ADMIN_REVIEW, "/admin/service-proposals/p-imp": detail }));
  await page.goto("/uz/admin/service-proposals");
  await page.locator(".aq-row").filter({ hasText: "Ajrashish" }).getByRole("button", { name: "Ko'rib chiqish" }).click();
  const dlg = dialog(page);
  await expect(dlg.locator(".spx-kv").first()).toContainText("Bu xizmatni ushbu advokat/yuristning o'zi 0 dan yaratgan");
  await dlg.locator(".spx-decide").getByRole("button", { name: "Tasdiqlash" }).click();
  await expect(dlg.locator('[data-ai-id="admin.serviceProposals.privilege"]')).toContainText("avtomatik berilmaydi");
});

test("seller: the author share shows its progress on each own service", async ({ page }) => {
  await prep(page);
  await mockBackend(page, await signIn(page, ADVOCATE, { ...mocksFor("advocate"), ...SELLER_PROPOSALS, "/marketplace/me/service-contributions": { author_share_progress: AUTHOR_PROGRESS } }));
  await page.goto("/uz/portal/advocate/services?tab=proposals");
  const share = page.locator('[data-ai-id="seller.proposals.author-share"]');
  await expect(share).toBeVisible({ timeout: 30_000 });
  await expect(share).toContainText("Ijara shartnomasini tekshirish");
  await expect(share.locator(".sxa__bar").first()).toContainText("6 / 10");
  await expect(share.locator(".sxa__bar").nth(1)).toContainText("3 / 10");
  await expect(share.locator(".sxa__track").first()).toHaveAttribute("aria-valuenow", "6");
});
