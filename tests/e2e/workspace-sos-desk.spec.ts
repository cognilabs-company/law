import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CALL_CENTER, mockBackend, signIn } from "./mock";

// The operator's SOS desk (2026-12-21 web guide §4 A) against a mocked
// backend that keeps the case's state the way the server does.
type Row = Record<string, unknown> & { id: string; status: string };
const base = (over: Partial<Row> = {}): Row => ({ id: "s-1", status: "operator_ringing", category: "traffic_accident", title: "SOS traffic_accident", region: "samarkand", created_at: new Date(Date.now() - 120_000).toISOString(), operator_user_id: null, assigned_seller_user_id: null, payment_status: "not_created", lawyer_accept_deadline_at: null, direction: null, specialty: null, ...over });
const MINE = { operator_user_id: "u-cc" };
const PRIVATE = { description: "Chorrahada to‘qnashuv, jabrlangan bor.", client_user_id: "u-client", client_name: "Aziz Rahimov", chat_room_id: "room-1", operator_call_id: "call-1" };
function server(first: Row) {
  const s = { row: first, full: {} as Record<string, unknown> };
  const routes = {
    "/workspace/sos": () => ({ items: [s.row], specialties: ["YTH", "Meros"] }),
    "/sos/s-1": () => ({ ...s.row, ...PRIVATE, ...s.full }),
    "/users/[^/]+(/.*)?": { id: "u-client", name: "Aziz Rahimov" },
    "POST /call-center/sos/s-1/claim": () => {
      s.row = { ...s.row, ...MINE, status: "operator_connected" };
      return { id: "s-1", status: "operator_connected", call: { id: "call-1", room_id: "room-1", call_type: "audio", status: "active" }, chat_room_id: "room-1" };
    },
    "POST /call-center/sos/s-1/direction": (b: unknown) => {
      s.row = { ...s.row, ...(b as object) };
      return s.row;
    },
    "POST /call-center/sos/s-1/location-request": () => {
      s.full.location_permission_status = "requested";
      return {};
    },
    "POST /call-center/sos/s-1/payment": () => {
      s.full.payment_id = "pay-1";
      s.row = { ...s.row, status: "payment_pending", payment_status: "pending" };
      return { sos_id: "s-1", status: "payment_pending", payment: {} };
    },
    "/call-center/sos/s-1/candidates": { direction_matched: [{ user_id: "a-1", name: "Malika Yusupova", internal: true, region: "samarkand", distance_km: 3.24, rating: 4.8, total_experience_years: 9, online: true }], other_nearest: [] },
    "POST /call-center/sos/s-1/offer-lawyer": () => {
      s.row = { ...s.row, status: "lawyer_offered", lawyer_accept_deadline_at: new Date(Date.now() + 60_000).toISOString(), assigned_seller_user_id: "a-1" };
      return {};
    },
  };
  return { s, routes };
}
const desk = async (page: Page, first: Row, over: Record<string, unknown> = {}) => {
  const { s, routes } = server(first);
  const mock = await mockBackend(page, await signIn(page, ADMIN, { ...routes, ...over }));
  await page.goto("/uz/admin/call-center/sos");
  await expect(page.locator('[data-sos="s-1"]')).toBeVisible({ timeout: 30_000 });
  return { s, mock };
};
const posts = (m: Awaited<ReturnType<typeof desk>>["mock"], end: string) => m.calls.filter((c) => c.method === "POST" && c.path.endsWith(end)).map((c) => c.body);

test("from the area to the advocate: each step opens the next", async ({ page }) => {
  const { s, mock } = await desk(page, base({ ...MINE, status: "operator_connected" }));
  await page.locator('[data-sos="s-1"] .ws-row__open').click();
  const box = page.locator("[data-stage]");
  await expect(box).toContainText("Chorrahada to‘qnashuv");
  await expect(box).toContainText("Avval yo‘nalishni saqlang");
  await expect(page.locator(".ws")).not.toContainText("traffic_accident");
  await box.getByRole("button", { name: "Joylashuvini so‘rash" }).click();
  await expect(box.getByRole("button", { name: "Joylashuvini qayta so‘rash" })).toBeVisible();
  await box.locator("[aria-haspopup=listbox]").first().click();
  await page.getByRole("option", { name: "Ma’muriy ishlar" }).click();
  await box.locator("[aria-haspopup=listbox]").nth(1).click();
  await page.getByRole("option").nth(1).click();
  await box.getByRole("button", { name: "Yo‘nalishni saqlash" }).click();
  const sum = box.getByRole("textbox", { name: "Summa, so‘m" });
  await sum.pressSequentially("150000");
  await box.getByRole("button", { name: "Havolani yuborish" }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Havolani yuborish" }).click();
  await expect(box).toHaveAttribute("data-stage", "pay");
  expect(posts(mock, "/direction")).toEqual([{ direction: "administrative", specialty: "YTH" }]);
  expect(posts(mock, "/payment")).toEqual([{ amount: 150000, provider: "click" }]);
  // Paid, and nobody free to take it at once: the operator chooses.
  s.row = { ...s.row, status: "ready_for_assignment", payment_status: "paid" };
  await mock.push({ event: "sos.offer_response", sos_id: "s-1" });
  await expect(box.locator('[data-candidate="a-1"]')).toContainText("Malika Yusupova");
  await expect(box.locator('[data-candidate="a-1"]')).toContainText("3,2 km");
  await box.getByRole("button", { name: "Taklif yuborish" }).click();
  await expect(box.getByRole("timer")).toContainText("qoldi");
  expect(posts(mock, "/offer-lawyer")).toEqual([{ seller_user_id: "a-1" }]);
});

test("a call taken by someone else says so; details stay closed until it is taken", async ({ page }) => {
  await desk(page, base(), { "POST /call-center/sos/s-1/claim": { status: 409, json: { detail: { code: "sos_already_claimed" } } } });
  await page.locator('[data-sos="s-1"] .ws-row__open').click();
  await expect(page.locator(".ws-desk__doc")).toContainText("qabul qilganingizdan keyin");
  await page.locator('[data-sos="s-1"]').getByRole("button", { name: "Qabul qilish" }).click();
  await expect(page.locator(".ntf__t").filter({ hasText: "Bu chaqiruvni boshqa operator oldi" })).toBeVisible();
});

test("a new call rings over the operator's other views and opens the desk", async ({ page }) => {
  const { routes } = server(base());
  await page.addInitScript(() => localStorage.setItem("lexgo_ccx_intro", "1"));
  const mock = await mockBackend(page, await signIn(page, CALL_CENTER, routes));
  await page.goto("/uz/admin/call-center?view=tasks");
  const card = page.locator('[data-sos-ring="s-1"]');
  await expect(card).toContainText("Yo‘l-transport hodisasi", { timeout: 40_000 });
  await card.getByRole("link", { name: "Ochish" }).click();
  await expect(page).toHaveURL(/view=sos/);
  await expect(card).toHaveCount(0);
  await page.locator('[data-sos="s-1"]').getByRole("button", { name: "Qabul qilish" }).click();
  await expect.poll(() => posts(mock, "/claim").length).toBe(1);
  await expect(page.getByText("SOS qo‘ng‘irog‘i").first()).toBeAttached();
});
