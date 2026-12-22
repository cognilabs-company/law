import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn, type Routes } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";
import { APPROVAL, ORDER_A, ORDER_B, ORDER_C, PACKAGE, WORKFLOWS, agentRoutes, calendarWithCase } from "./agentControls.data";

// Advocate agent controls (contract "Advocate Agent: Web Backend
// Completion", backend db255a0) against a mocked backend: workflows with
// order mode and dependencies, scoped authority, document packages with an
// exact-manifest approval, and the explicit meeting briefing. Nothing reaches
// the real API; no client message is ever sent.

type Body = Record<string, unknown>;

async function open(page: Page, path: string, extra: Routes = {}) {
  await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
  const mock = await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...agentRoutes(), ...calendarWithCase(), ...extra }));
  await page.goto(path);
  return mock;
}
const dialogOk = (page: Page, name: string) => page.getByRole("dialog").last().getByRole("button", { name, exact: true }).click();

test.describe("advocate agent controls", () => {
  test("workflows: serial stays the default; independent with a dependency is sent as chosen", async ({ page }) => {
    const sent: Body[] = [];
    const mock = await open(page, "/uz/portal/advocate/assistant", {
      "POST /agent/workflows": (b: unknown) => (sent.push(b as Body), { status: 201, json: { ...WORKFLOWS.items[2], id: `wf-new-${sent.length}`, goal: (b as Body).goal } }),
    });
    const panel = page.locator("#agc-workflows");
    await expect(panel.getByRole("heading", { name: "Ish jarayonlari" })).toBeVisible();

    // Nothing goes out until the goal and an order are there.
    await panel.getByRole("button", { name: "Yangi jarayon" }).click();
    await panel.getByRole("button", { name: "Ishni boshlash" }).click();
    await expect(panel.getByText("Agent nima qilishi kerakligini yozing.")).toBeVisible();
    await expect(panel.getByText("1 dan 10 tagacha buyurtma tanlang.")).toBeVisible();
    expect(sent).toHaveLength(0);

    // Default serial, no dependencies key at all.
    await panel.locator("#agc-wf-goal").fill("Hujjatlarni tekshir");
    await panel.locator(".agc-picks").first().getByRole("button", { name: /MP-10390/ }).click();
    await panel.getByRole("button", { name: "Ishni boshlash" }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ order_ids: [ORDER_A], goal: "Hujjatlarni tekshir", execution_policy: "serial" });
    expect(sent[0]).not.toHaveProperty("dependencies");
    expect(String(sent[0].client_request_id)).not.toBe("");

    await panel.getByRole("button", { name: "Yangi jarayon" }).click();
    // Independent + MP-10372 waits for MP-10390; the reverse is then not offered (cycle).
    await panel.locator("#agc-wf-goal").fill("Ikki ish");
    await panel.locator(".agc-picks").first().getByRole("button", { name: /MP-10390/ }).click();
    await panel.locator(".agc-picks").first().getByRole("button", { name: /MP-10372/ }).click();
    await panel.getByRole("radio", { name: /Mustaqil/ }).click();
    await panel.locator(".agc-dep").filter({ hasText: "MP-10372 kutadi" }).getByRole("button", { name: "MP-10390" }).click();
    await expect(panel.locator(".agc-dep").filter({ hasText: "MP-10390 kutadi" }).getByRole("button", { name: "MP-10372" })).toBeDisabled();
    await panel.getByRole("button", { name: "Ishni boshlash" }).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toMatchObject({ order_ids: [ORDER_A, ORDER_B], execution_policy: "independent", dependencies: { [ORDER_B]: [ORDER_A] } });
    expect(sent[1].client_request_id).not.toBe(sent[0].client_request_id);
    expect(mock.refused).toEqual([]);
  });

  test("workflows: waiting, blocked and denied states never read as done", async ({ page }) => {
    let cancelled = 0;
    await open(page, "/uz/portal/advocate/assistant", {
      "POST /agent/workflows/wf1/cancel": () => (++cancelled, { ...WORKFLOWS.items[1], status: "cancelling" }),
    });
    const wf = page.locator("#agc-workflows .agc-wf").filter({ hasText: "hujjatlarni tayyorlash" });
    await expect(wf.getByText("Kutmoqda: 1")).toBeVisible();
    await expect(wf.getByText("To'xtagan: 1")).toBeVisible();
    await expect(wf.getByText("Bajarilmagan: 1")).toBeVisible();
    await expect(wf.getByText("Fayllar qayta ishlanmoqda", { exact: false })).toBeVisible();
    await expect(wf.getByText("MP-10390 tugashini kutmoqda.")).toBeVisible();
    const denied = wf.locator(".agc-item").filter({ hasText: "MP-10368" });
    await expect(denied.getByText("Ruxsatda bu amal yo'q — agent to'xtadi.")).toBeVisible();
    await expect(denied.getByText("Tugadi")).toHaveCount(0);
    // The run's grant on demand: legacy runs say so.
    await denied.getByRole("button", { name: "Ruxsat" }).click();
    await expect(denied.getByText("Alohida ruxsatsiz", { exact: false })).toBeVisible();
    // Cancel asks first and names what happens to started work.
    await wf.getByRole("button", { name: "Bekor qilish" }).click();
    await expect(page.getByText("Allaqachon boshlangan amal orqaga qaytmaydi", { exact: false })).toBeVisible();
    await dialogOk(page, "Bekor qilish");
    await expect.poll(() => cancelled).toBe(1);
  });

  test("workflows: a failed prerequisite is retried before its dependent", async ({ page }) => {
    const failedWf = {
      ...WORKFLOWS.items[1],
      status: "attention",
      items: [
        { order_id: ORDER_A, run_id: "run-a", status: "failed", error_code: "max_steps" },
        { order_id: ORDER_B, run_id: null, status: "failed", error_code: "dependency_failed" },
      ],
    };
    const retried: Body[] = [];
    await open(page, "/uz/portal/advocate/assistant", {
      "/agent/workflows": { items: [failedWf] },
      "POST /agent/workflows/wf1/retry": (b: unknown) => (retried.push(b as Body), failedWf),
    });
    const wf = page.locator("#agc-workflows .agc-wf").first();
    const dependent = wf.locator(".agc-item").filter({ hasText: "MP-10372" });
    await expect(dependent.getByText("Avval MP-10390 ni qayta ishga tushiring.")).toBeVisible();
    await expect(dependent.getByRole("button", { name: "Qayta urinish" })).toHaveCount(0);
    await wf.locator(".agc-item").filter({ hasText: "MP-10390" }).getByRole("button", { name: "Qayta urinish" }).click();
    await expect.poll(() => retried.length).toBe(1);
    expect(retried[0]).toMatchObject({ order_id: ORDER_A });
  });

  test("authority: everything is shown before granting; the grant is offset-aware; revoke and a bound run", async ({ page }) => {
    let created: Body | null = null;
    let revoked = 0;
    const runs: Body[] = [];
    const mock = await open(page, "/uz/portal/advocate/assistant", {
      "POST /agent/authorities": (b: unknown) => ((created = b as Body), { status: 201, json: { id: "ga2", status: "active", title: (b as Body).title, order_ids: (b as Body).order_ids, allowed_tools: (b as Body).allowed_tools, expires_at: (b as Body).expires_at, max_tool_calls: (b as Body).max_tool_calls } }),
      "POST /agent/authorities/ga1/revoke": () => (++revoked, { id: "ga1", status: "revoked", revoked_at: new Date().toISOString() }),
      "POST /agent/runs": (b: unknown) => (runs.push(b as Body), { status: 403, json: { detail: { code: "authority_order_denied" } } }),
    });
    await page.getByRole("tab", { name: "Ruxsatlar" }).click();
    const panel = page.locator("#agc-authorities");
    await panel.getByRole("button", { name: "Yangi ruxsat" }).click();
    await panel.getByRole("button", { name: "Ruxsat berish" }).click();
    await expect(panel.getByText("Ruxsat nomini yozing.")).toBeVisible();
    expect(created).toBeNull();

    await panel.locator("#agc-au-title").fill("Sinov ruxsati");
    await panel.locator(".agc-picks").getByRole("button", { name: /MP-10390/ }).click();
    await panel.locator(".agc-tools").getByText("Qonunchilikdan qidirish").click();
    await panel.locator(".agc-tools").getByText("Ish fayllarini qayta ishlash").click();
    await panel.locator("#agc-au-calls").fill("25");
    const sum = panel.locator(".agc-sum");
    await expect(sum).toContainText("MP-10390");
    await expect(sum).toContainText("Qonunchilikdan qidirish, Ish fayllarini qayta ishlash");
    await expect(sum).toContainText("ko'pi bilan 25 ta amal");
    await panel.getByRole("button", { name: "Ruxsat berish" }).click();
    await expect.poll(() => created).not.toBeNull();
    const c = created as unknown as Body;
    expect(c).toMatchObject({ title: "Sinov ruxsati", order_ids: [ORDER_A], allowed_tools: ["search_law", "index_case_files"], max_tool_calls: 25 });
    expect(String(c.expires_at)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    expect(Date.parse(String(c.expires_at)) - Date.now()).toBeLessThanOrEqual(30 * 86_400_000);
    await expect(panel.locator(".agc-wf").filter({ hasText: "Sinov ruxsati" })).toBeVisible();

    // A run bound to a grant: a denial is shown as a stop, with no other request tried.
    const grant = panel.locator(".agc-wf").filter({ hasText: "Sud hujjatlari bo'yicha ish" });
    await grant.getByRole("button", { name: "Shu ruxsat bilan ishga tushirish" }).click();
    await grant.getByRole("button", { name: "Boshlash" }).click();
    await expect(grant.getByText("Ruxsat bu buyurtmani o'z ichiga olmaydi", { exact: false })).toBeVisible();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ order_id: ORDER_A, authority_id: "ga1" });
    expect(mock.count("POST", /^\/agent\/authorities$/)).toBe(1);

    await grant.getByRole("button", { name: "Bekor qilish" }).click();
    await expect(page.getByText("kutilayotgan tasdiqlar bekor bo'ladi", { exact: false })).toBeVisible();
    await dialogOk(page, "Bekor qilish");
    await expect.poll(() => revoked).toBe(1);
    await expect(grant.getByText("Bekor qilingan")).toBeVisible();
  });

  test("packages: build, review the exact manifest, confirm in the app, download, discard", async ({ page }) => {
    let made: Body | null = null;
    let decision: Body | null = null;
    let confirmed = false;
    let downloads = 0;
    let discarded = 0;
    await page.addInitScript(() => {
      // Count object URLs made and revoked for the download.
      const w = window as unknown as { __urls: { made: number; revoked: number } };
      w.__urls = { made: 0, revoked: 0 };
      const mk = URL.createObjectURL.bind(URL);
      const rv = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (o: Blob | MediaSource) => (w.__urls.made++, mk(o));
      URL.revokeObjectURL = (u: string) => (w.__urls.revoked++, rv(u));
    });
    const mock = await open(page, "/uz/portal/advocate/assistant", {
      "POST /agent/document-packages": (b: unknown) => ((made = b as Body), { status: 201, json: PACKAGE }),
      "/agent/document-packages/pk1": () => (confirmed ? { ...PACKAGE, state: "confirmed" } : PACKAGE),
      "POST /agent/approvals/ap1/decision": (b: unknown) => ((decision = b as Body), (confirmed = true), { ...APPROVAL, status: "executed", execution_state: "done" }),
      "POST /agent/document-packages/pk1/discard": () => (++discarded, { ...PACKAGE, state: "discarded" }),
    });
    await page.route(/\/agent\/document-packages\/pk1\/download$/, (route) => {
      downloads++;
      return route.fulfill({ status: 200, contentType: "application/zip", headers: { "Content-Disposition": 'attachment; filename="paket.zip"', "Cache-Control": "no-store" }, body: "PK\u0003\u0004" });
    });
    await page.getByRole("tab", { name: "Hujjat to'plamlari" }).click();
    const panel = page.locator("#agc-packages");
    await panel.getByRole("button", { name: /Buyurtmani tanlang/ }).click();
    await page.getByRole("option", { name: /MP-10390/ }).click();
    await expect(panel.getByText("Da'vo arizasi.pdf").first()).toBeVisible();
    await panel.locator(".agc-file").filter({ hasText: "Da'vo arizasi.pdf" }).locator("label").click();
    await panel.locator(".agc-file").filter({ hasText: "Shartnoma nusxasi.docx" }).locator("label").click();
    await expect(panel.getByText("Tanlangan: 2/20", { exact: false })).toBeVisible();
    await panel.locator("#agc-pk-title").fill("Sud uchun");
    await panel.getByRole("button", { name: "To'plam tuzish" }).click();
    await expect.poll(() => made).not.toBeNull();
    expect(made).toMatchObject({ order_id: ORDER_A, file_ids: ["f1", "f2"], title: "Sud uchun" });

    // The review opens on the new package: files, their hashes and the manifest hash.
    const row = panel.locator(".agc-wf").filter({ hasText: "Sudga topshirish uchun to'plam" });
    await expect(row.getByText("To'plam nazorat kodi", { exact: false })).toBeVisible();
    await expect(row.getByText(/SHA-256\): a1b2c3d4/)).toBeVisible();
    await expect(row.getByText("Bu sudga topshirish emas", { exact: false })).toBeVisible();
    await row.getByRole("button", { name: "Tasdiqlash" }).click();
    await expect.poll(() => decision).not.toBeNull();
    expect(decision).toEqual({ decision: "approve", payload_hash: APPROVAL.payload_hash, channel: "in_app" });

    await row.getByRole("button", { name: "ZIP yuklab olish" }).click();
    await expect.poll(() => downloads).toBe(1);
    // Every object URL made for the save is revoked again.
    await expect.poll(() => page.evaluate(() => { const u = (window as unknown as { __urls: { made: number; revoked: number } }).__urls; return u.made >= 1 && u.made === u.revoked; })).toBe(true);
    expect(discarded).toBe(0);
    expect(mock.refused).toEqual([]);
  });

  test("packages: an approval for another manifest is not offered; a draft can be discarded", async ({ page }) => {
    let discarded = 0;
    let decided = 0;
    await open(page, "/uz/portal/advocate/assistant", {
      "/agent/approvals/ap1": { ...APPROVAL, payload: { ...APPROVAL.payload, manifest_hash: "0".repeat(64) } },
      "POST /agent/approvals/ap1/decision": () => (++decided, APPROVAL),
      "POST /agent/document-packages/pk1/discard": () => (++discarded, { ...PACKAGE, state: "discarded" }),
    });
    await page.getByRole("tab", { name: "Hujjat to'plamlari" }).click();
    const panel = page.locator("#agc-packages");
    await panel.getByRole("button", { name: /Buyurtmani tanlang/ }).click();
    await page.getByRole("option", { name: /MP-10390/ }).click();
    const row = panel.locator(".agc-wf").filter({ hasText: "Sudga topshirish uchun to'plam" });
    await row.getByRole("button", { name: "Ko'rib chiqish" }).click();
    await expect(row.getByText("To'plam tarkibi o'zgargan", { exact: false })).toBeVisible();
    await expect(row.getByRole("button", { name: "Tasdiqlash" })).toBeDisabled();
    await row.getByRole("button", { name: "Bekor qilish" }).click();
    await dialogOk(page, "Bekor qilish");
    await expect.poll(() => discarded).toBe(1);
    await expect(row.getByRole("button", { name: "ZIP yuklab olish" })).toHaveCount(0);
    expect(decided).toBe(0);
  });

  test("briefing: preview first, then an explicit reminder; a changed request gets a new key; cancel", async ({ page }) => {
    const posts: Body[] = [];
    let cancels = 0;
    await open(page, "/uz/portal/advocate/calendar", {
      "POST /agent/outreach/meetings/e2/briefing": (b: unknown) => {
        posts.push(b as Body);
        if (posts.length === 1) return { status: 409, json: { detail: { code: "idempotency_conflict" } } };
        return { status: 201, json: { created: true, reminder: { id: "rem1", remind_at: new Date(Date.now() + 90 * 60_000).toISOString(), status: "scheduled" }, event_id: "e2", case_id: "case-1", order_id: ORDER_A, event_hash: "x", cancel_path: "/agent/reminders/rem1/cancel" } };
      },
      "POST /agent/reminders/rem1/cancel": () => (++cancels, { id: "rem1", status: "cancelled" }),
    });
    await page.getByRole("tab", { name: "Ro'yxat" }).click();
    // Only case-linked events offer it.
    await expect(page.locator(".calp-main .calev").filter({ hasText: "Mijoz bilan uchrashuv" }).getByRole("button", { name: "Uchrashuv oldidan brifing" })).toHaveCount(0);
    await page.locator(".calp-main .calev").filter({ hasText: "Onlayn uchrashuv" }).getByRole("button", { name: "Uchrashuv oldidan brifing" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText("Manbalar")).toBeVisible();
    await expect(dlg.getByText("Saqlangan nusxa")).toBeVisible();
    await expect(dlg.getByText("Ovozli qism to'liq matndan qisqaroq.")).toBeVisible();
    await expect(dlg.getByText("o'zingiz tekshiring", { exact: false })).toBeVisible();

    await dlg.getByRole("button", { name: "Eslatma qo'yish" }).click();
    await expect(dlg.getByText("Bu so'rov avvalgisidan farq qiladi", { exact: false })).toBeVisible();
    await dlg.getByText("Ovozli qo'ng'iroq bilan eslatish").click();
    await dlg.getByRole("button", { name: "Eslatma qo'yish" }).click();
    await expect(dlg.getByText("Eslatma qo'yildi")).toBeVisible();
    expect(posts[0]).toMatchObject({ lead_minutes: 60, voice: false });
    expect(posts[1]).toMatchObject({ lead_minutes: 60, voice: true });
    expect(posts[1].client_request_id).not.toBe(posts[0].client_request_id);
    await dlg.getByRole("button", { name: "Eslatmani bekor qilish" }).click();
    await expect.poll(() => cancels).toBe(1);
    await expect(dlg.getByText("Eslatma bekor qilindi.")).toBeVisible();
  });

  test("the agent controls stay hidden when the pilot is off", async ({ page }) => {
    await open(page, "/uz/portal/advocate/assistant", {
      "/agent/workflows": { status: 404, json: { detail: { code: "agent_orchestrator_disabled" } } },
      "/agent/authorities": { status: 404, json: { detail: { code: "agent_core_disabled" } } },
    });
    await expect(page.getByRole("heading", { name: "Javob olish" }).or(page.locator(".aiw")).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Agent boshqaruvi" })).toHaveCount(0);
    await expect(page.locator(".agc-tabs")).toHaveCount(0);
    expect(ORDER_C).toBeTruthy();
  });
});
