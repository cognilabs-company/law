import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn, type Routes } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";
import { APPROVAL_MSG, CLIENT_DRAFT, ORDER_A, ORDER_C, TEMPLATES, WF_ATTENTION, WORKFLOWS, agentRoutes } from "./agentControls.data";

// Advocate Agent web handoff (2026-12-12, backend a0eb1ba) against a mocked
// backend: workflow progress, a lawyer question and an approval parked in a
// workflow, resume of an attention workflow, refusals that need a refresh or
// a manual review, older pages, and saved commands with bounded schedules.
// Nothing reaches the real API; no client message is ever sent.

type Body = Record<string, unknown>;

async function open(page: Page, extra: Routes = {}) {
  await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
  const mock = await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...agentRoutes(), ...extra }));
  await page.goto("/uz/portal/advocate/assistant");
  return mock;
}
const dialogOk = (page: Page, name: string) => page.getByRole("dialog").last().getByRole("button", { name, exact: true }).click();

test.describe("advocate agent handoff", () => {
  test("attention workflow: progress, the agent's question, approval with the exact hash, resume", async ({ page }) => {
    const decided: Body[] = [];
    let resumed = 0;
    const mock = await open(page, {
      "POST /agent/approvals/ap2/decision": (b: unknown) => (decided.push(b as Body), { ...APPROVAL_MSG, status: "approved" }),
      "/agent/workflows/wf3": WF_ATTENTION,
      "/agent/workflows": () => (resumed ? { ...WORKFLOWS, items: WORKFLOWS.items.map((w) => (w.id === "wf3" ? { ...w, status: "running" } : w)) } : WORKFLOWS),
      "POST /agent/workflows/wf3/resume": () => (++resumed, { ...WF_ATTENTION, status: "running" }),
    });
    const wf = page.locator("#agc-workflows .agc-wf").filter({ hasText: "Sud majlisiga tayyorgarlik" });
    await expect(wf.getByText("Bajarildi: 1/3")).toBeVisible();
    await expect(wf.getByText("Agent savoli: Mijoz pasport nusxasini yubordimi", { exact: false })).toBeVisible();
    await expect(wf.getByText("2-urinish")).toBeVisible();
    // Pause is not offered on an attention workflow; resume is.
    await expect(wf.getByRole("button", { name: "Pauza" })).toHaveCount(0);

    const item = wf.locator(".agc-item").filter({ hasText: "MP-10368" });
    await item.getByRole("button", { name: "Tasdiqni ko'rish" }).click();
    await expect(item.getByText("pasport nusxasini ertaga yuboring", { exact: false })).toBeVisible();
    await expect(item.getByText("Mijozga xabar faqat tasdiqlaganingizdan keyin yuboriladi", { exact: false })).toBeVisible();
    await item.getByRole("button", { name: "Tasdiqlash", exact: true }).click();
    await dialogOk(page, "Tasdiqlash");
    await expect.poll(() => decided.length).toBe(1);
    expect(decided[0]).toEqual({ decision: "approve", payload_hash: APPROVAL_MSG.payload_hash, channel: "in_app" });
    await expect(item.getByText("Tasdiq holati: Tasdiqlangan")).toBeVisible();

    await wf.getByRole("button", { name: "Davom ettirish" }).click();
    await expect.poll(() => resumed).toBe(1);
    await expect(wf.getByText("Bajarilmoqda")).toBeVisible();
    expect(mock.refused).toEqual([]);
  });

  test("a list asked for before an action does not bring the old state back", async ({ page }) => {
    await open(page, {
      "/agent/workflows/wf3": WF_ATTENTION,
      "POST /agent/workflows/wf3/resume": { ...WF_ATTENTION, status: "running" },
    });
    const wf = page.locator("#agc-workflows .agc-wf").filter({ hasText: "Sud majlisiga tayyorgarlik" });
    await expect(wf.getByRole("button", { name: "Davom ettirish" })).toBeVisible();
    // Hold the next list request; it will answer with the state before "resume".
    let release = () => {};
    const gate = new Promise<void>((done) => (release = done));
    let held = 0;
    await page.route(/\/api\/backend\/agent\/workflows(\?|$)/, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      held += 1;
      if (held === 1) await gate;
      return held > 1 ? undefined : route.fulfill({ json: { items: [WF_ATTENTION], has_more: false } });
    });
    await expect.poll(() => held, { timeout: 30_000 }).toBe(1);
    await wf.getByRole("button", { name: "Davom ettirish" }).click();
    await expect(wf.getByText("Bajarilmoqda")).toBeVisible();
    const answered = page.waitForResponse(/\/agent\/workflows(\?|$)/);
    release();
    await answered;
    await page.waitForTimeout(500);
    await expect(wf.getByText("Bajarilmoqda")).toBeVisible();
  });

  test("the agent's question is answered in place; an unanswered form sends nothing", async ({ page }) => {
    const replies: Body[] = [];
    await open(page, {
      "/agent/workflows/wf3": WF_ATTENTION,
      "POST /agent/runs/run-q/reply": (b: unknown) => (replies.push(b as Body), { id: "run-q", status: "waiting_lawyer", waiting: { kind: "lawyer_reply" } }),
    });
    const item = page.locator("#agc-workflows .agc-item").filter({ hasText: "Agent savoli" });
    await item.getByRole("button", { name: "Javob berish" }).click();
    await item.getByRole("button", { name: "Yuborish" }).click();
    await expect(item.getByText("Javob matnini yozing.")).toBeVisible();
    expect(replies).toHaveLength(0);
    await item.getByRole("textbox").fill("Ha, nusxa bor");
    await item.getByRole("button", { name: "Yuborish" }).click();
    await expect.poll(() => replies).toEqual([{ message: "Ha, nusxa bor" }]);
    await expect(item.getByText("Javob yuborildi", { exact: false })).toBeVisible();
  });

  test("a client message cannot be approved while its text is missing or has changed", async ({ page }) => {
    let draft: unknown = { status: 500, json: {} };
    await open(page, { "/agent/client-updates/drafts/dr1": () => draft });
    const item = page.locator("#agc-workflows .agc-item").filter({ hasText: "MP-10368" }).first();
    await item.getByRole("button", { name: "Tasdiqni ko'rish" }).click();
    await expect(item.getByText("Xabar matni yuklanmadi", { exact: false })).toBeVisible();
    await expect(item.getByRole("button", { name: "Tasdiqlash", exact: true })).toBeDisabled();
    draft = { ...CLIENT_DRAFT, content_hash: "other" };
    await item.getByRole("button", { name: "Qayta urinish" }).click();
    await expect(item.getByText("Xabar matni so'rovdan keyin o'zgargan", { exact: false })).toBeVisible();
    await expect(item.getByRole("button", { name: "Tasdiqlash", exact: true })).toBeDisabled();
    await expect(item.getByRole("button", { name: "Rad etish" })).toBeEnabled();
  });

  test("a failed list offers a retry instead of loading forever", async ({ page }) => {
    let up = false;
    await open(page, {
      "/agent/workflow-templates": () => (up ? TEMPLATES : { status: 500, json: {} }),
      "/agent/document-packages/files": { status: 500, json: {} },
    });
    await page.getByRole("tab", { name: "Saqlangan buyruqlar" }).click();
    const panel = page.locator("#agc-templates");
    await expect(panel.getByText("Ro'yxat yuklanmadi")).toBeVisible();
    up = true;
    await panel.getByRole("button", { name: /Qayta/ }).click();
    await expect(panel.getByText("Haftalik hujjatlar tekshiruvi")).toBeVisible();
    await page.getByRole("tab", { name: "Hujjat to'plamlari" }).click();
    const pk = page.locator("#agc-packages");
    await pk.getByRole("button", { name: /Buyurtmani tanlang/ }).click();
    await page.getByRole("option", { name: /MP-10390/ }).click();
    await expect(pk.getByText("Fayllar yuklanmadi")).toBeVisible();
    // The order's packages stay usable.
    await expect(pk.getByText("Sudga topshirish uchun to'plam")).toBeVisible();
  });

  test("a retry that could repeat an effect is never offered again; a stale action refreshes", async ({ page }) => {
    const failedWf = {
      ...WORKFLOWS.items[1],
      status: "attention",
      dependencies: {},
      items: [
        { order_id: ORDER_A, attempt: 1, run_id: "run-a", status: "failed", error_code: "tool_failed" },
        { order_id: ORDER_C, attempt: 3, run_id: "run-c", status: "failed", error_code: "tool_failed" },
      ],
    };
    let reads = 0;
    const retried: Body[] = [];
    await open(page, {
      "/agent/workflows": { items: [failedWf, { ...WF_ATTENTION, status: "running" }], has_more: false },
      "/agent/workflows/wf1": () => (++reads, failedWf),
      "/agent/workflows/wf3": () => (++reads, { ...WF_ATTENTION, status: "paused" }),
      "POST /agent/workflows/wf1/retry": (b: unknown) => (retried.push(b as Body), { status: 409, json: { detail: { code: "workflow_retry_side_effect" } } }),
      "POST /agent/workflows/wf3/pause": { status: 409, json: { detail: { code: "workflow_transition_invalid" } } },
    });
    const wf = page.locator("#agc-workflows .agc-wf").first();
    // The third attempt was the last.
    const spent = wf.locator(".agc-item").filter({ hasText: "MP-10368" });
    await expect(spent.getByText("Urinishlar tugadi (3/3).")).toBeVisible();
    await expect(spent.getByRole("button", { name: "Qayta urinish" })).toHaveCount(0);

    const item = wf.locator(".agc-item").filter({ hasText: "MP-10390" });
    await item.getByRole("button", { name: "Qayta urinish" }).click();
    await expect.poll(() => retried.length).toBe(1);
    await expect(page.getByText("Qayta urinish to'xtatildi", { exact: false })).toBeVisible();
    await expect(item.getByText("Qayta urinish xavfli", { exact: false })).toBeVisible();
    await expect(item.getByRole("button", { name: "Qayta urinish" })).toHaveCount(0);
    expect(reads).toBe(1);

    const running = page.locator("#agc-workflows .agc-wf").filter({ hasText: "Sud majlisiga tayyorgarlik" });
    await running.getByRole("button", { name: "Pauza" }).click();
    await expect(page.getByText("Ish jarayonining holati o'zgargan", { exact: false })).toBeVisible();
    await expect(running.getByText("Pauzada")).toBeVisible();
    expect(reads).toBe(2);
  });

  test("cancelling waits without actions; older workflows load on request", async ({ page }) => {
    await open(page, {
      "/agent/workflows": (_b: unknown, url: URL) =>
        url.searchParams.get("offset") === "50"
          ? { items: [{ id: "wf0", goal: "Eski ishlar bo'yicha hujjatlar ro'yxati", status: "cancelled", items: [] }], has_more: false }
          : { items: [{ ...WF_ATTENTION, status: "cancelling" }], has_more: true },
    });
    const wf = page.locator("#agc-workflows .agc-wf").first();
    await expect(wf.getByText("Bekor qilinmoqda")).toBeVisible();
    await expect(wf.getByText("Bekor qilish so'raldi", { exact: false })).toBeVisible();
    await expect(wf.getByRole("button", { name: /Bekor qilish|Pauza|Davom ettirish/ })).toHaveCount(0);
    await page.locator("#agc-workflows").getByRole("button", { name: "Yana ko'rsatish" }).click();
    await expect(page.getByText("Eski ishlar bo'yicha hujjatlar ro'yxati")).toBeVisible();
    await expect(page.locator("#agc-workflows").getByRole("button", { name: "Yana ko'rsatish" })).toHaveCount(0);
  });

  test("saved commands: save, run with a request id, schedule with an offset, stop", async ({ page }) => {
    const saved: Body[] = [];
    const runs: Body[] = [];
    const schedules: Body[] = [];
    let stopped = 0;
    let list = TEMPLATES;
    const mock = await open(page, {
      "/agent/workflow-templates": () => list,
      "POST /agent/workflow-templates": (b: unknown) => (saved.push(b as Body), { status: 201, json: { id: "tp9", title: (b as Body).title, order_ids: (b as Body).order_ids, goal: (b as Body).goal, schedule: null } }),
      "POST /agent/workflow-templates/tp2/run": (b: unknown) => (runs.push(b as Body), { status: 201, json: { ...WF_ATTENTION, id: "wf-run", status: "queued" } }),
      "POST /agent/workflow-templates/tp2/schedule": (b: unknown) => {
        schedules.push(b as Body);
        list = { ...TEMPLATES, items: TEMPLATES.items.map((x) => (x.id === "tp2" ? { ...x, schedule: { first_at: (b as Body).first_at as string, timezone: "Asia/Tashkent", cadence: "daily", max_runs: 3, runs_count: 0, next_run_at: (b as Body).first_at as string, active: true } } : x)) };
        return { status: 201, json: { ok: true } };
      },
      "DELETE /agent/workflow-templates/tp1/schedule": () => (++stopped, { status: 204, json: null }),
    });
    await page.getByRole("tab", { name: "Saqlangan buyruqlar" }).click();
    const panel = page.locator("#agc-templates");

    await panel.getByRole("button", { name: "Yangi buyruq" }).click();
    await panel.getByRole("button", { name: "Saqlash" }).click();
    await expect(panel.getByText("Buyruq nomini yozing.")).toBeVisible();
    await panel.locator("#agc-tp-title").fill("Har kuni tekshiruv");
    await panel.locator("#agc-tp-goal").fill("Yangi hujjatlarni tekshir");
    await panel.locator(".agc-picks").first().getByRole("button", { name: /MP-10390/ }).click();
    await panel.getByRole("button", { name: "Saqlash" }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ title: "Har kuni tekshiruv", goal: "Yangi hujjatlarni tekshir", order_ids: [ORDER_A], execution_policy: "serial" });
    expect(typeof saved[0].client_request_id).toBe("string");
    await expect(panel.locator(".agc-wf").filter({ hasText: "Har kuni tekshiruv" })).toBeVisible();

    const row = panel.locator(".agc-wf").filter({ hasText: "Sud majlisidan oldin" });
    await row.getByRole("button", { name: "Hozir ishga tushirish" }).click();
    await expect.poll(() => runs.length).toBe(1);
    expect(typeof runs[0].client_request_id).toBe("string");
    await expect(panel.getByText("Ish jarayoni boshlandi", { exact: false })).toBeVisible();

    await row.getByRole("button", { name: "Jadval qo'yish" }).click();
    await row.getByRole("radio", { name: /Har kuni/ }).click();
    await row.locator("#agc-tp-runs").fill("31");
    await row.getByRole("button", { name: "Jadvalni saqlash" }).click();
    await expect(row.getByText("1 dan 30 gacha son kiriting.")).toBeVisible();
    expect(schedules).toHaveLength(0);
    await row.locator("#agc-tp-runs").fill("3");
    await expect(row.getByText("jami 3 marta", { exact: false })).toBeVisible();
    await row.getByRole("button", { name: "Jadvalni saqlash" }).click();
    await expect.poll(() => schedules.length).toBe(1);
    expect(schedules[0]).toMatchObject({ timezone: "Asia/Tashkent", cadence: "daily", max_runs: 3 });
    expect(String(schedules[0].first_at)).toMatch(/^\d{4}-\d{2}-\d{2}T09:00:00\+05:00$/);
    await expect(row.getByText("Har kuni", { exact: true })).toBeVisible();

    const weekly = panel.locator(".agc-wf").filter({ hasText: "Haftalik hujjatlar tekshiruvi" });
    await weekly.getByRole("button", { name: "Jadvalni to'xtatish" }).click();
    await expect(page.getByText("Allaqachon boshlangan ish jarayoni davom etadi", { exact: false })).toBeVisible();
    await dialogOk(page, "Jadvalni to'xtatish");
    await expect.poll(() => stopped).toBe(1);
    await expect(weekly.getByText("Jadval qo'yilmagan")).toBeVisible();
    expect(mock.refused).toEqual([]);
  });

  test("saved commands are hidden when the backend has them off", async ({ page }) => {
    await open(page, { "/agent/workflow-templates": { status: 404, json: { detail: { code: "agent_orchestrator_disabled" } } } });
    await expect(page.getByRole("tab", { name: "Ish jarayonlari" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Saqlangan buyruqlar" })).toHaveCount(0);
  });
});
