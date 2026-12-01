import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceLabelOf } from "@/lib/device";
import { aiPlanKey, aiTierOf, isAiPlanSlug, isSoldAiPlanSlug } from "@/lib/aiPlans";
import { ApiError } from "@/lib/http";
import {
  apiLogin,
  cancelDeletionRequest,
  deletionBlockersOf,
  getDeletionRequest,
  listLoginHistory,
  listMyActivityPage,
  listSessions,
  requestDeletionOtp,
  submitDeletionRequest,
  type ActivityEntry,
  type LoginEvent,
} from "@/lib/services/backend";
import { activityDays, activityWords, dayTitle, loginRowText } from "@/components/portal/AccountAudit";
import uz from "@/messages/uz.json";
import ru from "@/messages/ru.json";

// TEZKOR_HIMOYA_ACCOUNT_SETTINGS_FRONTEND_MOBILE_2026_12_01.md (backend 5994fcb).

type Call = { url: string; init?: RequestInit };
function serve(...answers: { status?: number; body?: unknown }[]): Call[] {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const a = answers[Math.min(i++, answers.length - 1)];
      const status = a.status ?? 200;
      return new Response(a.body === undefined || status === 204 ? null : JSON.stringify(a.body), { status, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe("§1 plans: Standart and Premium by their stable slugs", () => {
  it("reads both the current and the older slugs", () => {
    expect(aiTierOf("tezkor-himoya-ai-lite")).toBe("standard");
    expect(aiTierOf("tezkor-himoya-ai-pro")).toBe("premium");
    expect(aiTierOf("lexgo-ai-pro")).toBe("premium");
    expect(aiTierOf("shaxsiy-advokat-premium")).toBeNull();
    expect(isAiPlanSlug("tezkor-himoya-ai-free")).toBe(true);
  });
  it("sells only Standart and Premium", () => {
    expect(isSoldAiPlanSlug("tezkor-himoya-ai-lite")).toBe(true);
    expect(isSoldAiPlanSlug("tezkor-himoya-ai-pro")).toBe(true);
    expect(isSoldAiPlanSlug("tezkor-himoya-ai-free")).toBe(false);
    expect(isSoldAiPlanSlug("lexgo-ai-free")).toBe(false);
  });
  it("one page key for a legacy and a current slug", () => {
    expect(aiPlanKey("lexgo-ai-pro")).toBe("tezkor-himoya-ai-pro");
    expect(aiPlanKey("tezkor-himoya-ai-lite")).toBe("tezkor-himoya-ai-lite");
    expect(aiPlanKey("biznes-abonent-basic")).toBe("biznes-abonent-basic");
  });
});

describe("§2 active devices", () => {
  it("names this browser by its user agent", () => {
    expect(deviceLabelOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")).toBe("Chrome · macOS");
    expect(deviceLabelOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe("Safari · iPhone");
    expect(deviceLabelOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge · Windows");
    expect(deviceLabelOf("")).toBe("");
  });
  it("sends the device label and platform with the password login", async () => {
    const calls = serve({ body: { access_token: "a", refresh_token: "r", user: { id: "u1", role: "client" } } });
    await apiLogin("+998901112233", "secret");
    const body = JSON.parse(String(calls[0].init?.body));
    expect(calls[0].url).toMatch(/\/auth\/login$/);
    expect(body).toMatchObject({ phone: "+998901112233", password: "secret", platform: "web" });
    expect(typeof body.device_label).toBe("string");
  });
  it("one row per device: name first, IP only as a detail", async () => {
    serve({
      body: [
        { id: "s1", device_name: "iPhone 15 Pro", device_label: "iPhone 15 Pro", ip: "203.0.113.10", status: "active", is_current: true, session_count: 2, identity_source: "device", last_used_at: "2026-12-01T10:00:00Z" },
        { id: "s2", device_label: "Chrome · macOS", ip: "198.51.100.7", identity_source: "session_family" },
      ],
    });
    const [a, b] = await listSessions();
    expect(a).toMatchObject({ id: "s1", deviceName: "iPhone 15 Pro", current: true, sessionCount: 2, identitySource: "device", lastUsedAt: "2026-12-01T10:00:00Z" });
    expect(b).toMatchObject({ deviceName: "Chrome · macOS", sessionCount: 1, identitySource: "session_family", current: undefined });
  });
});

describe("§3 login history", () => {
  it("reads successful and failed sign-ins", async () => {
    const calls = serve({
      body: [
        { id: "l1", type: "login", title: "Kirish", status: "success", device_name: "iPhone 15 Pro", ip: "203.0.113.10", authentication_method: "password", created_at: "2026-12-01T10:00:00Z" },
        { id: "l2", type: "login_failed", status: "failed", title: "Kirish amalga oshmadi", ip: "203.0.113.11" },
      ],
    });
    const [ok, bad] = await listLoginHistory();
    expect(calls[0].url).toMatch(/\/auth\/login-history$/);
    expect(ok).toMatchObject({ failed: false, deviceName: "iPhone 15 Pro", method: "password" });
    expect(bad).toMatchObject({ failed: true, title: "Kirish amalga oshmadi" });
  });
  it("falls back to /auth/security-events when the new route is missing", async () => {
    const calls = serve({ status: 404, body: { detail: "Not Found" } }, { body: { items: [{ id: "x", type: "login" }] } });
    expect(await listLoginHistory()).toHaveLength(1);
    expect(calls[1].url).toMatch(/\/auth\/security-events$/);
  });
});

describe("§4 personal activity journal", () => {
  it("pages with limit/offset and keeps the field changes", async () => {
    const calls = serve({
      body: {
        items: [{ id: "a1", action: "personal_update", title: "Ma'lumot o'zgartirildi", section: "Kasbiy profil", outcome: "success", changes: [{ field: "region", label: "Hudud", before: "Toshkent", after: null }], created_at: "2026-12-01T10:00:00Z" }],
        has_more: true,
        offset: 0,
        limit: 50,
      },
    });
    const page = await listMyActivityPage(50, 500);
    expect(calls[0].url).toMatch(/\/users\/me\/activity\?limit=200&offset=50$/);
    expect(page.hasMore).toBe(true);
    expect(page.items[0]).toMatchObject({ title: "Ma'lumot o'zgartirildi", section: "Kasbiy profil", changes: [{ field: "region", label: "Hudud", before: "Toshkent", after: null }] });
  });
  it("keeps a title or description per language when the server sends one", async () => {
    serve({ body: { items: [{ id: "a1", action: "x", title: "Ma'lumot o'zgartirildi", title_uz: "Ma'lumot o'zgartirildi", title_ru: "Данные изменены", description_en: "Region changed", section: "Kasbiy profil", section_ru: "Профессиональный профиль", changes: [{ field: "region", label: "Hudud", label_en: "Region", before: null, after: "Samarqand" }], created_at: "2026-12-01T10:00:00Z" }], has_more: false } });
    const [a] = (await listMyActivityPage()).items;
    expect(a.titles).toEqual({ uz: "Ma'lumot o'zgartirildi", ru: "Данные изменены" });
    expect(a.descriptions).toEqual({ en: "Region changed" });
    expect(a.sections).toEqual({ ru: "Профессиональный профиль" });
    expect(a.changes?.[0].labels).toEqual({ en: "Region" });
  });
});

// A tiny next-intl `t` over portal.accountAudit, enough for the row helpers.
function tFor(messages: typeof uz) {
  const root = messages.portal.accountAudit as unknown as Record<string, unknown>;
  const get = (k: string) => k.split(".").reduce<unknown>((o, p) => (o && typeof o === "object" ? (o as Record<string, unknown>)[p] : undefined), root);
  const t = (k: string, v?: Record<string, unknown>) => String(get(k) ?? k).replace(/\{(\w+)\}/g, (_, n) => String(v?.[n] ?? ""));
  return Object.assign(t, { has: (k: string) => typeof get(k) === "string" }) as unknown as Parameters<typeof loginRowText>[1];
}

describe("§3/§4 rows read in the page's language", () => {
  const login = (x: Partial<LoginEvent>): LoginEvent => ({ id: "l", type: "login", title: "", status: "success", failed: false, deviceName: "iPhone 15 Pro", ip: "", method: "password", createdAt: "", ...x });
  it("a failed sign-in: the server's Uzbek title on uz, our own words on ru", () => {
    const e = login({ type: "login_failed", status: "failed", failed: true, title: "Kirish amalga oshmadi" });
    expect(loginRowText(e, tFor(uz), "uz").title).toBe("Kirish amalga oshmadi");
    expect(loginRowText(e, tFor(ru), "ru").title).toBe("Вход не выполнен");
    expect(loginRowText(e, tFor(ru), "ru").meta).toContain("по паролю");
  });
  it("a title_<lang> from the server wins", () => {
    expect(loginRowText(login({ title: "Kirish", titles: { uz: "Kirish", ru: "Вход в аккаунт" } }), tFor(ru), "ru").title).toBe("Вход в аккаунт");
  });
  it("an IP change is never named suspicious", () => {
    expect(loginRowText(login({ type: "suspicious_login" }), tFor(uz), "uz").title).not.toMatch(/shubhali/i);
    expect(loginRowText(login({ type: "suspicious_login" }), tFor(ru), "ru").title).not.toMatch(/подозр/i);
  });

  const act = (x: Partial<ActivityEntry>): ActivityEntry => ({ id: "a", action: "personal_update", detail: "", createdAt: "2026-12-01T10:00:00Z", ...x });
  const row = act({ title: "Ma'lumot o'zgartirildi", titleUz: "Ma'lumot o'zgartirildi", descriptionUz: "Ma'lumot o'zgartirildi: Hudud", changes: [{ field: "region", label: "Hudud", before: "A", after: "B" }] });
  it("uz: the server's title and description", () => {
    expect(activityWords(row, "uz", "")).toEqual({ title: "Ma'lumot o'zgartirildi", text: "Ma'lumot o'zgartirildi: Hudud" });
  });
  it("ru: our label for a known action; the Uzbek description stays out when the changes say it", () => {
    expect(activityWords(row, "ru", "Данные изменены")).toEqual({ title: "Данные изменены", text: "" });
    const doc = act({ action: "document_download", title: "Hujjat yuklab olindi", descriptionUz: "Ijara shartnomasi" });
    expect(activityWords(doc, "ru", "")).toEqual({ title: "Hujjat yuklab olindi", text: "Ijara shartnomasi" });
    expect(activityWords({ ...doc, titles: { ru: "Документ скачан" }, descriptions: { ru: "Договор аренды" } }, "ru", "")).toEqual({ title: "Документ скачан", text: "Договор аренды" });
  });
  it("a description that only repeats the title is dropped", () => {
    expect(activityWords(act({ title: "2FA yoqildi", detail: "2FA yoqildi" }), "uz", "").text).toBe("");
  });
});

describe("§4 the journal is a timeline by day", () => {
  it("keeps the order and starts a group at each new day", () => {
    const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).toISOString();
    const days = activityDays([{ id: 1, createdAt: at(1, 9) }, { id: 2, createdAt: at(1, 8) }, { id: 3, createdAt: at(30, 23) }, { id: 4, createdAt: "" }]);
    expect(days.map((d) => d.rows.map((r) => r.id))).toEqual([[1, 2], [3], [4]]);
    expect(days[0].day).toBe("2026-12-01");
  });
  it("names today and yesterday, then the date", () => {
    const now = new Date(2026, 11, 1, 15, 0);
    expect(dayTitle("2026-12-01", tFor(uz), "uz", now)).toBe("Bugun");
    expect(dayTitle("2026-11-30", tFor(ru), "ru", now)).toBe("Вчера");
    expect(dayTitle("2026-11-28", tFor(uz), "uz", now)).toBe("28 Noy 2026");
  });
});

describe("§5 account deletion", () => {
  it("requests a deletion-only code", async () => {
    const calls = serve({ status: 202, body: { verification_id: "otp-1", expires_in_seconds: 120, delivery_method: "sms", consent_required: true, cancellation_window_hours: 72 } });
    const o = await requestDeletionOtp();
    expect(calls[0].url).toMatch(/\/users\/me\/deletion-request\/otp$/);
    expect(calls[0].init?.method).toBe("POST");
    expect(o).toMatchObject({ verificationId: "otp-1", deliveryMethod: "sms", consentRequired: true, cancellationWindowHours: 72 });
  });
  it("reads the blockers of a 409", async () => {
    serve({ status: 409, body: { detail: { code: "account_deletion_blocked", message: "blocked", blockers: ["active_orders", { code: "active_subscription", message: "Obuna faol" }] } } });
    const e = await requestDeletionOtp().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(deletionBlockersOf(e)).toEqual([{ code: "active_orders", text: "" }, { code: "active_subscription", text: "Obuna faol" }]);
  });
  it("submits code and consent, and keeps the server's deadline", async () => {
    const calls = serve({ status: 201, body: { status: "pending", requested: true, scheduled_for: "2026-12-04T10:00:00Z", cancellation_window_hours: 72, notice: "3 kun ichida bekor qilish mumkin" } });
    const r = await submitDeletionRequest({ verificationId: "otp-1", code: "123456", consent: true, reason: "  " });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ verification_id: "otp-1", code: "123456", consent: true });
    expect(r).toMatchObject({ status: "pending", scheduledFor: "2026-12-04T10:00:00Z", notice: "3 kun ichida bekor qilish mumkin" });
  });
  it("no request is a 404; cancel is a DELETE", async () => {
    serve({ status: 404, body: { detail: "Not Found" } });
    expect(await getDeletionRequest()).toBeNull();
    const calls = serve({ status: 204 });
    await cancelDeletionRequest();
    expect(calls[0].init?.method).toBe("DELETE");
    expect(deletionBlockersOf(new ApiError(409, "x"))).toBeNull();
  });
});
