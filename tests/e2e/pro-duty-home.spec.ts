import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn } from "./mock";
import { advocatePractice, advocateWorkspaceRoutes, inMin } from "./workspaceSosData";

// The professional's home starts with duty (web guide §2.5, §3): why new work
// does or does not come, the switch, the SOS offers and the SOS work; the
// desktop view has the same offer card, SOS section and duty settings.

test.use({ colorScheme: "light", locale: "uz-UZ" });
const LAWYER = { ...ADVOCATE, id: "u-law-duty", role: "lawyer" as const, backendRole: "yurist" };
const start = (page: Page, id: string, desk = false) =>
  page.addInitScript(
    ([who, on]) => {
      localStorage.setItem(`lexgo_onboarding_v1:${who}`, "1");
      if (!on) return;
      localStorage.setItem("lexgo_desk_mode", "desktop");
      localStorage.setItem("lexgo_desk_os", "win");
    },
    [id, desk] as const,
  );
const practice = (over: Record<string, unknown> = {}) => ({ ...advocatePractice(), ...over });
const offer = { id: "sos-9", category: "urgent_document", status: "lawyer_offered", title: "Prokuror nomiga shikoyat", direction: "criminal", lawyer_accept_deadline_at: inMin(2) };

test("home: duty off is said first, and the switch turns only duty", async ({ page }) => {
  await start(page, ADVOCATE.id);
  let on = false;
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
      "/workspace/practice": () => practice({ on_duty: on, active: on, schedule: [] }),
      "PUT /workspace/practice": (b: unknown) => ((on = (b as { on_duty: boolean }).on_duty), practice({ ...(b as object), active: on })),
      "/workspace/sos": { items: [] },
    }),
  );
  await page.goto("/uz/portal/advocate");
  const card = page.locator('[data-ai-id="home.duty"]');
  await expect(card).toContainText("Navbatchilik o‘chiq", { timeout: 15_000 });
  await card.locator('[data-ai-id="home.duty.on"]').click();
  await expect(card).toContainText("Yangi ish qabul qilinmoqda");
  const body = mock.calls.find((c) => c.method === "PUT" && c.path === "/workspace/practice")?.body as Record<string, unknown>;
  expect(body).toMatchObject({ on_duty: true, sos: true, directions: ["criminal", "civil", "economic", "administrative"], schedule: [] });
});

test("home: no practice area, then areas under review, lead to the settings", async ({ page }) => {
  await start(page, LAWYER.id);
  let step = practice({ role: "yurist", directions: [], approved: [], on_duty: false, sos: false });
  await mockBackend(page, await signIn(page, LAWYER, { ...advocateWorkspaceRoutes({ docs: [], attendance: [] }), "/workspace/practice": () => step }));
  await page.goto("/uz/portal/lawyer");
  const card = page.locator('[data-ai-id="home.duty"]');
  await expect(card).toContainText("Ish toifalaringizni tanlang", { timeout: 15_000 });
  await expect(card.locator('[data-ai-id="home.duty.areas"]')).toHaveAttribute("href", /\/portal\/lawyer\/profile\?tab=work#duty$/);
  await expect(card.getByRole("switch")).toHaveCount(0);
  step = practice({ role: "yurist", directions: ["civil"], approved: [], on_duty: true, sos: false });
  await page.reload();
  await expect(card).toContainText("Ish toifalaringiz tekshirilmoqda", { timeout: 15_000 });
});

test("home: out of hours the next shift is worked out from the schedule (3.8)", async ({ page }) => {
  await start(page, ADVOCATE.id);
  // Monday 2026-12-28, 12:00 in Tashkent; the backend sends no next shift.
  await page.clock.setFixedTime(new Date("2026-12-28T07:00:00Z"));
  await mockBackend(page, await signIn(page, ADVOCATE, { ...advocateWorkspaceRoutes({ docs: [], attendance: [] }), "/workspace/sos": { items: [] } }));
  await page.goto("/uz/portal/advocate");
  await expect(page.locator('[data-ai-id="home.duty"]')).toContainText(/Keyingi smena: 28 .*22:00 – 29 .*06:00/, { timeout: 15_000 });
});

test("home: an SOS offer and SOS work stand before the routine work", async ({ page }) => {
  await start(page, ADVOCATE.id);
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
      "/workspace/sos": { items: [offer, { id: "sos-12", category: "urgent_attendance", status: "consulting", title: "Tergov yoki sudda ishtirok", direction: "criminal", created_at: inMin(-5) }] },
    }),
  );
  await page.goto("/uz/portal/advocate");
  const card = page.locator('[data-ai-id="home.duty"]');
  await expect(card.locator('[data-sos="sos-9"]')).toContainText("Prokuror nomiga shikoyat", { timeout: 15_000 });
  await expect(card.locator('[data-ai-id="home.sos"]')).toContainText("1 ta");
  const top = async (sel: string) => (await page.locator(sel).first().boundingBox())!.y;
  expect(await top('[data-ai-id="home.duty"]')).toBeLessThan(await top(".lxs-kpis"));
  // The same offer is not drawn twice while it is in sight here.
  await expect(page.locator(".wsx-offers")).toBeHidden();
});

test("desktop: the offer reaches the advocate over the windows and opens the SOS section (X3, W06)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page, ADVOCATE.id, true);
  const taken = { on: false };
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
      "/workspace/sos": () => ({ items: [taken.on ? { ...offer, status: "assigned" } : offer] }),
      "POST /marketplace/me/sos/sos-9/offer-response": () => ((taken.on = true), {}),
    }),
  );
  await page.goto("/uz/portal/advocate");
  const card = page.locator('[data-ai-id="sos.offer"]');
  await expect(card).toContainText("Prokuror nomiga shikoyat", { timeout: 20_000 });
  await card.locator('[data-ai-id="sos.offer.accept"]').click();
  await card.getByRole("link", { name: "Ishni ochish" }).click();
  await expect(page.locator('.wd-win [data-ai-id="sos.work"]')).toBeVisible();
  await page.locator(".wd-win").getByRole("link", { name: "Navbatchilik sozlamalari" }).click();
  await expect(page.locator('.wd-win [data-ai-id="profile.duty"]')).toBeVisible();
});

test("desktop home: the duty card opens its settings and the SOS work as windows", async ({ page }) => {
  await start(page, ADVOCATE.id, true);
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
      "/workspace/sos": { items: [{ id: "sos-12", category: "urgent_attendance", status: "consulting", title: "Tergov yoki sudda ishtirok", direction: "criminal", created_at: inMin(-5) }] },
    }),
  );
  await page.goto("/uz/portal/advocate");
  await page.locator(".wd-icon", { hasText: "Boshqaruv paneli" }).dblclick({ timeout: 30_000 });
  const card = page.locator('.dxh [data-ai-id="home.duty"]');
  await expect(card.getByRole("switch")).toBeVisible({ timeout: 30_000 });
  await card.locator('[data-ai-id="home.sos"] button').click();
  await expect(page.locator(".dx-sosfill").first()).toBeVisible({ timeout: 15_000 });
});

test("a specialist with staff work moves between the cabinet and the departments", async ({ page }) => {
  await start(page, ADVOCATE.id);
  await mockBackend(page, await signIn(page, { ...ADVOCATE, permissions: ["crm.leads.view", "crm.analytics.view"] }, { ...advocateWorkspaceRoutes({ docs: [], attendance: [] }), "/workspace/sos": { items: [] }, "/workspace/spaces": { spaces: ["pro", "crm"] } }));
  await page.goto("/uz/portal/advocate");
  await page.locator("[data-space-switcher] button").first().click({ timeout: 15_000 });
  await page.getByRole("option", { name: "CRM" }).click();
  await expect(page).toHaveURL(/\/uz\/crm(\/|$)/, { timeout: 15_000 });
});
