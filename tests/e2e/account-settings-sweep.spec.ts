import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";

// The account settings screens (2026-12-01 contract) at the owner's 15 widths
// in uz/ru/en, light and dark: no page-level horizontal scroll, nothing past
// the right edge, no text cut without a way to read it.
// Run on demand: ACC_SWEEP=1 npx playwright test tests/e2e/account-settings-sweep
test.skip(!process.env.ACC_SWEEP, "set ACC_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const NOW = "2026-12-01T10:00:00Z";
const AUDIT: Routes = {
  "/auth/sessions": [
    { id: "s-cur", device_name: "Chrome · macOS", ip: "203.0.113.10", is_current: true, session_count: 3, identity_source: "device", last_used_at: NOW },
    { id: "s-old", device_label: "Tezkor Himoya Android · Samsung Galaxy S24 Ultra", ip: "2001:db8:85a3::8a2e:370:7334", identity_source: "session_family", last_used_at: "2026-11-20T09:05:00Z" },
  ],
  "/auth/login-history": [
    { id: "l1", type: "login", title: "Kirish", status: "success", device_name: "Chrome · macOS", ip: "203.0.113.10", authentication_method: "password_2fa", created_at: NOW },
    { id: "l2", type: "login_failed", status: "failed", title: "Kirish amalga oshmadi", device_name: "Tezkor Himoya Android · Samsung Galaxy S24 Ultra", ip: "2001:db8:85a3::8a2e:370:7334", authentication_method: "password", created_at: NOW },
  ],
  "/users/me/activity": {
    items: [{ id: "a1", action: "personal_update", title: "Ma'lumot o'zgartirildi", title_uz: "Ma'lumot o'zgartirildi", section: "Kasbiy profil", outcome: "success", changes: [{ field: "bio", label: "Men haqimda", before: "Oilaviy va fuqarolik ishlari bo'yicha o'n yillik tajribaga ega advokat", after: ["Oilaviy nizolar", "Meros", "Mulk"] }, { field: "region", label: "Hudud", before: null, after: "Qoraqalpog'iston Respublikasi" }], created_at: NOW }],
    has_more: true,
  },
  "/users/me/deletion-request": { status: "pending", scheduled_for: "2026-12-04T10:00:00Z", cancellation_window_hours: 72, notice: "" },
  "POST /users/me/deletion-request/otp": { status: 202, json: { verification_id: "otp-1", expires_in_seconds: 120, delivery_method: "telegram_bot" } },
};

async function check(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
    const root = document.querySelector(sel) ?? document.body;
    for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,em,summary,div.aud-chg__row > *")) {
      const rc = el.getBoundingClientRect();
      if (rc.width <= 1 || rc.height <= 1) continue;
      if (el.closest("[hidden],[aria-hidden='true'],.sr-only,.scroller,.chiprow")) continue;
      // Inside a sideways-scrolling strip (the profile's tab bar): reachable.
      let p = el.parentElement;
      let inScroller = false;
      while (p && p !== root) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === "auto" || ox === "scroll") { inScroller = true; break; }
        p = p.parentElement;
      }
      if (inScroller) continue;
      if (rc.right > vw + 1) out.push(`out ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
      const cs = getComputedStyle(el);
      const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll";
      if (clipped && cs.textOverflow === "ellipsis" && (el.title || el.closest("[title]"))) continue;
      if (clipped && el.children.length === 0) out.push(`clip ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
    }
    return [...new Set(out)].slice(0, 6);
  }, scope);
}

async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(120);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}

for (const lang of ["uz", "ru", "en"]) for (const theme of ["light", "dark"] as const) {
  test(`account settings sweep ${lang} ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.addInitScript((th) => localStorage.setItem("lexgo_theme", th), theme);
    const bad: string[] = [];
    await page.setViewportSize({ width: 1470, height: 900 });

    // Client: security tab, then the deletion dialog (intro and code steps).
    const c = await signIn(page, CLIENT, { "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone }, ...AUDIT, "/users/me/deletion-request": { status: 404, json: { detail: "Not Found" } } });
    await mockBackend(page, c);
    await page.goto(`/${lang}/portal/client/profile?tab=security`, { waitUntil: "networkidle" });
    await page.locator(".aud-chg summary").first().click();
    await sweep(page, "client-security", ".pbody", bad);
    await page.locator(".accdata__del").click();
    const dlg = '[role="dialog"][aria-labelledby]';
    await expect(page.locator(dlg)).toBeVisible();
    await sweep(page, "delete-intro", dlg, bad);
    await page.locator(`${dlg} .adel__danger`).click();
    await expect(page.locator(`${dlg} .adel__code`)).toBeVisible();
    await sweep(page, "delete-code", dlg, bad);
    await page.keyboard.press("Escape");

    // Advocate: the seller profile's security tab (devices in AccountAudit).
    await page.context().clearCookies();
    const a = await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...AUDIT, "/lawyers/me": { lawyer_name: ADVOCATE_S.name, region: "tashkent", bio: "", languages: ["uz"], specializations: [], experience_years: 8 } });
    await mockBackend(page, a);
    await page.goto(`/${lang}/portal/advocate/profile?tab=security`, { waitUntil: "networkidle" });
    await expect(page.locator('[data-ai-target="profile:account-audit"] .aud-act').first()).toBeVisible();
    await sweep(page, "advocate-security", ".pbody", bad);

    // The status screen of an account waiting for deletion.
    await page.goto(`/${lang}/account/deletion`, { waitUntil: "networkidle" });
    await expect(page.locator(".adel__when")).toBeVisible();
    await sweep(page, "deletion-status", "main", bad);

    const dir = join(process.cwd(), "coverage", "acc-shots");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sweep-${lang}-${theme}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
