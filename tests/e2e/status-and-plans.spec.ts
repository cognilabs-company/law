import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// A request's state reads as words and a timeline, never as a backend code;
// the tariff dialog shows only the backend's prices, only tariffs sold to the
// viewer, and says what is about to be bought.

const iso = (minsAgo: number) => new Date(Date.now() - minsAgo * 60_000).toISOString();
const request = (reason: string) => ({
  id: "ur-1",
  work_id: "TH-U-1042",
  service_kind: "ytx_consultation",
  service_title: "YTH bo‘yicha konsultatsiya",
  status: "cancelled",
  created_at: iso(600),
  updated_at: iso(5),
  payload: {
    cancel_reason: reason,
    cancelled_at: iso(5),
    status_history: [
      { from: "", to: "claimed", changed_at: iso(600) },
      { from: "claimed", to: "meeting_active", changed_at: iso(590) },
      { from: "meeting_active", to: "open_pool", changed_at: iso(580) },
      { from: "open_pool", to: "cancelled", changed_at: iso(5) },
    ],
  },
});

for (const [reason, text] of [
  ["caller_cancelled", "Qo‘ng‘iroqni mijoz bekor qildi"],
  ["a_code_nobody_knows", "Boshqa sabab"],
] as const) {
  test(`urgent request: the cancel reason "${reason}" reads as words and the history is a timeline`, async ({ page }) => {
    const req = request(reason);
    await mockBackend(page, await signIn(page, CLIENT, { "/urgent-advokat/requests/me": { items: [req] }, "/urgent-advokat/requests/ur-1": req, "/urgent-advokat/catalog": { services: [] } }));
    await page.goto("/uz/portal/client/urgent?request=ur-1");
    const dialog = page.locator(".amodal__c").filter({ has: page.locator(".stl") });
    await expect(dialog.locator(".stl__i--now")).toContainText(text);
    await expect(dialog).not.toContainText(reason);
    const steps = dialog.locator(".stl__i");
    await expect(steps).toHaveCount(4);
    // Where it stands first, then the way back to the start.
    await expect(steps.first()).toHaveAttribute("aria-current", "step");
    await expect(steps.first()).toContainText("Bekor qilindi");
    await expect(steps.last()).toContainText("Olingan");
    // Said once: not in the header, not in a note of its own.
    await expect(dialog.getByText("Bekor qilindi")).toHaveCount(1);
  });
}

const PLAN = (over: Record<string, unknown>) => ({
  is_active: true,
  billing_type: "subscription",
  audience: "personal",
  allowed_billing_periods: ["monthly", "six_month", "yearly", "prepaid_yearly"],
  entitlements: { manual_document_fill: true },
  features: ["Birinchi imkoniyat", "Ikkinchi imkoniyat", "Uchinchi imkoniyat", "To‘rtinchi imkoniyat", "Beshinchi imkoniyat"],
  ...over,
});

test("tariff dialog: backend prices only, the viewer's tariffs only, a clear summary", async ({ page }) => {
  const plans = [
    PLAN({ id: "p-std", slug: "shaxsiy-advokat-standard", name: "Standard", monthly_price: 149000, six_month_price: 849300, yearly_price: 1609200, prepaid_yearly_price: 1448280 }),
    // No six-month price from the backend: never "149 000 × 6" here.
    PLAN({ id: "p-pre", slug: "shaxsiy-advokat-premium", name: "Premium", monthly_price: 349000, six_month_price: 0, yearly_price: 3769200, prepaid_yearly_price: 3392280 }),
    // Sold to lawyers: never offered to a client.
    PLAN({ id: "p-ai", slug: "tezkor-himoya-ai-pro", name: "AI Pro", audience: "seller", monthly_price: 99000, six_month_price: 564300, yearly_price: 1069200, prepaid_yearly_price: 962280 }),
  ];
  await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "/subscription-plans": plans,
      "/payments/providers": { items: [{ provider: "click", enabled: true, label: "Click", status: "configured" }] },
      "/document-templates/tpl-1": { id: "tpl-1", slug: "tpl-1", title: "Ijara shartnomasi", category: "legal-doc-civil", template_text: "Matn", fields: [] },
      "POST /document-templates/[^/]+/render": { text: "Matn" },
      "/document-requests": { items: [] },
      "POST /document-requests": { status: 402, json: { detail: { code: "manual_document_plan_required", message: "Shablonni yuklab olish va qo'lda to'ldirish uchun paket sotib oling" } } },
    }),
  );
  await page.goto("/uz/portal/client/services/template/tpl-1");
  await page.locator("button", { hasText: /to‘ldir|to'ldir/i }).first().click();
  const dialog = page.locator(".amodal__c").filter({ has: page.locator(".ppk") });
  await expect(dialog.locator(".ppk__card")).toHaveCount(2);
  await expect(dialog).not.toContainText("AI Pro");
  await expect(dialog.locator(".ppk__card").nth(1)).toContainText("Tavsiya etiladi");
  // Three features, the rest on demand.
  await expect(dialog.locator(".ppk__card").first().locator(".ppk__feats li")).toHaveCount(3);
  await dialog.locator(".ppk__card").first().locator(".ppk__more").click();
  await expect(dialog.locator(".ppk__card").first().locator(".ppk__feats li")).toHaveCount(5);
  // Nothing chosen: the button waits.
  await expect(dialog.locator(".ppk-sum__go")).toBeDisabled();
  await dialog.locator(".ppk__term", { hasText: "6 oylik" }).click();
  await expect(dialog.locator(".ppk__card").first()).toContainText("849 300");
  await expect(dialog.locator(".ppk__card").nth(1)).toContainText("Bu muddat uchun narx yo‘q");
  await expect(dialog.locator(".ppk__card").nth(1).locator("input[type=radio]")).toBeDisabled();
  await dialog.locator(".ppk__card").first().locator(".ppk__pick").click();
  await expect(dialog.locator(".ppk-sum")).toContainText("Standard · 6 oylik");
  await expect(dialog.locator(".ppk-sum")).toContainText("849 300");
  await expect(dialog.locator(".ppk-sum__go")).toBeEnabled();
});
