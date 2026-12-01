import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ApiError } from "@/lib/http";
import { featuredTierSlug, isAiTierPlan, isFreeTier, tierRank } from "@/lib/planTiers";
import { browserDeviceId, deviceFields, deviceLabelFrom } from "@/lib/deviceIdentity";
import { apiLogin, loginVerify2fa, normSession, registerVerify, revokeSession } from "@/lib/services/backend";
import { EM_DASH, formatChangeValue, isFailedLogin, listLoginHistory, listMyActivityPage, normJournalEntry } from "@/lib/services/accountActivity";
import { canCancelClosure, cannotCancel, closureErrorOf, normClosureOtp, requestAccountClosure, requestClosureOtp } from "@/lib/services/accountClosure";
import { CATALOG } from "../e2e/fixtures/accountSettings";

// TEZKOR_HIMOYA_ACCOUNT_SETTINGS_FRONTEND_MOBILE 2026-11-28: §1 the tiers,
// §2 device identity and grouped devices, §3 login history, §4 the activity
// journal, §5 deletion with a code, consent and a 72-hour window.

type Call = { url: string; method: string; body: unknown; headers: Record<string, string> };
let calls: Call[] = [];
function answer(...replies: [number, unknown?][]) {
  calls = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : undefined, headers: init?.headers ?? {} });
      const [status, json] = replies[Math.min(i++, replies.length - 1)];
      return new Response(json === undefined ? null : JSON.stringify(json), { status });
    }),
  );
}

class MemoryStorage {
  m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return Array.from(this.m.keys())[i] ?? null;
  }
  getItem(k: string) {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
}
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
let store: MemoryStorage;
beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal("localStorage", store);
  vi.stubGlobal("navigator", { userAgent: MAC_CHROME });
});
afterEach(() => vi.unstubAllGlobals());

const plan = (slug: string, monthlyPrice = 49000) => ({ slug, monthlyPrice });

describe("§1 tiers come from the catalog", () => {
  it("the AI family is the tezkor-himoya-ai-* slugs (and the older lexgo-ai-* ones), never the personal-advocate family", () => {
    expect(isAiTierPlan(plan("tezkor-himoya-ai-lite"))).toBe(true);
    expect(isAiTierPlan(plan("tezkor-himoya-ai-pro"))).toBe(true);
    expect(isAiTierPlan(plan("lexgo-ai-pro"))).toBe(true);
    expect(isAiTierPlan(plan("shaxsiy-advokat-standard"))).toBe(false);
    expect(isAiTierPlan(plan("shaxsiy-advokat-premium"))).toBe(false);
    expect(isAiTierPlan(plan("biznes-abonent-basic"))).toBe(false);
  });

  it("the live catalog gives exactly Standart and Premium outside the personal family, with the API's prices", () => {
    const tiers = CATALOG.filter((p) => isAiTierPlan(p)).map((p) => [p.name.uz, p.monthly_price]);
    expect(tiers).toEqual([
      ["Standart", 49000],
      ["Premium", 99000],
    ]);
  });

  it("Premium (the former Pro) is recommended; otherwise the last tier", () => {
    expect(featuredTierSlug([plan("tezkor-himoya-ai-lite"), plan("tezkor-himoya-ai-pro", 99000)])).toBe("tezkor-himoya-ai-pro");
    expect(featuredTierSlug([plan("tezkor-himoya-ai-a"), plan("tezkor-himoya-ai-b")])).toBe("tezkor-himoya-ai-b");
    expect(featuredTierSlug([plan("tezkor-himoya-ai-a")])).toBe("");
    expect(tierRank("tezkor-himoya-ai-pro")).toBe("top");
    expect(tierRank("tezkor-himoya-ai-lite")).toBe("base");
    expect(tierRank("shaxsiy-advokat-premium")).toBe("");
  });

  it("a tier is free only when it has no price", () => {
    expect(isFreeTier(plan("tezkor-himoya-ai-lite", 49000))).toBe(false);
    expect(isFreeTier(plan("lexgo-ai-free", 0))).toBe(true);
    expect(isFreeTier(plan("shaxsiy-advokat-standard", 0))).toBe(false);
  });

  it("no page keeps its own Free / Lite / Pro slug list", () => {
    for (const f of ["components/portal/PlansPanel.tsx", "components/portal/desk/apps/SubscriptionApp.tsx", "components/portal/AiPlanUpgradeGate.tsx", "lib/useAiTier.ts", "components/portal/PlanCard.tsx"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8"), f).not.toMatch(/lexgo-ai-(free|lite|pro)/);
    }
  });
});

describe("§2 one persistent device id per browser", () => {
  it("is made once and reused, never per call", () => {
    const a = browserDeviceId();
    expect(a).toMatch(/^[\w-]{16,}$/);
    expect(browserDeviceId()).toBe(a);
    expect(store.getItem("lexgo_device_id")).toBe(a);
  });

  it("keeps an id the browser already has (the live office's)", () => {
    store.setItem("lexgo_device_id", "existing-id-123456789");
    expect(browserDeviceId()).toBe("existing-id-123456789");
  });

  it("sends no id at all when storage is unavailable (never a shared value)", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(browserDeviceId()).toBeNull();
    expect(deviceFields()).toEqual({ platform: "web", device_label: "Chrome · macOS" });
  });

  it("names the browser and system readably", () => {
    expect(deviceLabelFrom(MAC_CHROME)).toBe("Chrome · macOS");
    expect(deviceLabelFrom("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe("Safari · iPhone");
    expect(deviceLabelFrom("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge · Windows");
    expect(deviceLabelFrom("Mozilla/5.0 (Linux; Android 14) Gecko/20100101 Firefox/120.0")).toBe("Firefox · Android");
    expect(deviceLabelFrom("")).toBe("");
  });

  it("login, login/2fa and register/verify carry the same device id, label and platform", async () => {
    answer([200, { access_token: "t", refresh_token: "r", user: { id: "u1", role: "client" } }]);
    await apiLogin("+998901234567", "secret");
    const id = store.getItem("lexgo_device_id");
    expect(calls[0].body).toEqual({ phone: "+998901234567", password: "secret", device_id: id, device_label: "Chrome · macOS", platform: "web" });

    answer([200, { access_token: "t", refresh_token: "r", user: { id: "u1", role: "client" } }]);
    await loginVerify2fa("ver-1", "123456");
    expect(calls[0].url).toMatch(/\/auth\/login\/2fa$/);
    expect(calls[0].body).toEqual({ verification_id: "ver-1", code: "123456", device_id: id, device_label: "Chrome · macOS", platform: "web" });

    answer([200, { access_token: "t", refresh_token: "r", user: { id: "u1", role: "client" } }]);
    await registerVerify("ver-2", "654321");
    expect(calls[0].body).toEqual({ verification_id: "ver-2", code: "654321", device_id: id, device_label: "Chrome · macOS", platform: "web" });
  });
});

describe("§2 a device row", () => {
  it("is called by device_name, knows the current one and keeps the IP secondary", () => {
    const s = normSession({ id: "rep-1", device_label: "My iPhone", device_name: "iPhone 15 Pro", ip: "203.0.113.10", status: "active", is_current: true, session_count: 2, identity_source: "device", last_used_at: "2026-11-28T07:00:00Z", expires_at: "2026-12-28T07:00:00Z", created_at: "2026-11-28T06:00:00Z" });
    expect(s).toMatchObject({ id: "rep-1", deviceLabel: "iPhone 15 Pro", ip: "203.0.113.10", current: true, sessionCount: 2, identitySource: "device", lastUsedAt: "2026-11-28T07:00:00Z" });
    expect(normSession({ id: "x", device_label: "Chrome · macOS" }).deviceLabel).toBe("Chrome · macOS");
    expect(normSession({ id: "x", ip: "1.2.3.4" }).deviceLabel).toBe("");
    expect(normSession({ id: "x" }).current).toBeUndefined();
  });

  it("revokes by the representative id", async () => {
    answer([204]);
    await revokeSession("rep 1");
    expect(calls[0]).toMatchObject({ method: "DELETE" });
    expect(calls[0].url).toMatch(/\/auth\/sessions\/rep%201$/);
  });
});

describe("§3 login history", () => {
  const SUCCESS = { id: "e1", type: "login", title: "Tizimga kirildi", status: "success", device_name: "iPhone", ip: "203.0.113.10", authentication_method: "password", created_at: "2026-11-28T07:00:00Z", token_family: "secret-family", payload: { raw: true } };
  const FAILED = { id: "e2", type: "login_failed", title: "Kirish amalga oshmadi", status: "failed", device_name: "Chrome", ip: "203.0.113.11", authentication_method: "password", created_at: "2026-11-28T06:00:00Z" };

  it("reads GET /auth/login-history and keeps only what is shown", async () => {
    answer([200, [SUCCESS, FAILED]]);
    const list = await listLoginHistory();
    expect(calls.map((c) => c.url)).toEqual([expect.stringMatching(/\/auth\/login-history$/)]);
    expect(list[0]).toEqual({ id: "e1", type: "login", status: "success", title: "Tizimga kirildi", deviceName: "iPhone", ip: "203.0.113.10", method: "password", createdAt: "2026-11-28T07:00:00Z" });
    expect(JSON.stringify(list)).not.toMatch(/secret-family|raw/);
    expect(isFailedLogin(list[0])).toBe(false);
    expect(isFailedLogin(list[1])).toBe(true);
  });

  it("falls back to the compatible /auth/security-events on an older backend", async () => {
    answer([404, { detail: "Not Found" }], [200, { items: [FAILED] }]);
    const list = await listLoginHistory();
    expect(calls[1].url).toMatch(/\/auth\/security-events$/);
    expect(list.map((e) => e.type)).toEqual(["login_failed"]);
  });

  it("does not hide other failures behind the fallback", async () => {
    answer([500, { detail: "boom" }]);
    await expect(listLoginHistory()).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(1);
  });
});

describe("§4 the activity journal", () => {
  const ENTRY = {
    id: "a1",
    action: "personal_update",
    title: "Ma'lumot o'zgartirildi",
    title_uz: "Ma'lumot o'zgartirildi",
    description_uz: "Ma'lumot o'zgartirildi: Hudud",
    detail: "Kasbiy profil",
    section: "Kasbiy profil",
    location: "/lawyers/me",
    method: "PATCH",
    outcome: "success",
    changes: [{ field: "region", label: "Hudud", before: "toshkent", after: "samarqand" }],
    created_at: "2026-11-28T07:00:00Z",
  };

  it("asks one page at a time with limit and offset, and says whether more remain", async () => {
    answer([200, { items: [ENTRY], has_more: true, offset: 50, limit: 50 }]);
    const p = await listMyActivityPage(50);
    expect(calls[0].url).toMatch(/\/users\/me\/activity\?limit=50&offset=50$/);
    expect(p).toMatchObject({ hasMore: true, offset: 50, limit: 50 });
    expect(p.items[0]).toEqual({ id: "a1", action: "personal_update", title: "Ma'lumot o'zgartirildi", description: "Ma'lumot o'zgartirildi: Hudud", section: "Kasbiy profil", outcome: "success", changes: [{ field: "region", label: "Hudud", before: "toshkent", after: "samarqand" }], createdAt: "2026-11-28T07:00:00Z" });
  });

  it("keeps the limit within 1–200 and the offset non-negative", async () => {
    answer([200, { items: [], has_more: false }]);
    await listMyActivityPage(-5, 999);
    expect(calls[0].url).toMatch(/limit=200&offset=0$/);
    answer([200, { items: [], has_more: false }]);
    await listMyActivityPage(0, 0);
    expect(calls[0].url).toMatch(/limit=50&offset=0$/);
  });

  it("an older bare list has no further pages", async () => {
    answer([200, [ENTRY]]);
    expect((await listMyActivityPage()).hasMore).toBe(false);
  });

  it("never uses an API path as the place, and keeps older entries without changes readable", () => {
    const e = normJournalEntry({ id: "a2", action: "order_status_change", title: "Buyurtma holati o'zgardi", detail: "/marketplace/orders/1/status", section: null, location: null, method: null, created_at: "2026-11-27T07:00:00Z" });
    expect(e.section).toBe("");
    expect(e.changes).toEqual([]);
    expect(e.title).toBe("Buyurtma holati o'zgardi");
  });

  it("shows values as plain text: em dash for nothing, Yes/No, lists, no raw JSON", () => {
    const w = { yes: "Ha", no: "Yo'q" };
    expect(formatChangeValue(null, w)).toBe(EM_DASH);
    expect(formatChangeValue(undefined, w)).toBe(EM_DASH);
    expect(formatChangeValue("  ", w)).toBe(EM_DASH);
    expect(formatChangeValue(true, w)).toBe("Ha");
    expect(formatChangeValue(false, w)).toBe("Yo'q");
    expect(formatChangeValue(0, w)).toBe("0");
    expect(formatChangeValue(["uz", "ru", null], w)).toBe("uz, ru");
    expect(formatChangeValue([], w)).toBe(EM_DASH);
    expect(formatChangeValue({ from: "09:00", to: "18:00", off: false }, w)).toBe("from: 09:00; to: 18:00; off: Yo'q");
    expect(formatChangeValue("<b>bold</b>", w)).toBe("<b>bold</b>");
    expect(formatChangeValue("x".repeat(400), w)).toHaveLength(280);
    expect(formatChangeValue({ a: { b: { c: 1 } } }, w)).not.toMatch(/[{}"]/);
  });
});

describe("§5 deletion: code, consent, 72 hours", () => {
  it("asks the deletion code with a bodiless POST and reads its answer", async () => {
    answer([202, { verification_id: "ver-del", expires_in_seconds: 120, delivery_method: "sms", consent_required: true, cancellation_window_hours: 72 }]);
    const before = Date.now();
    const r = await requestClosureOtp();
    expect(calls[0]).toMatchObject({ method: "POST", body: undefined });
    expect(calls[0].url).toMatch(/\/users\/me\/deletion-request\/otp$/);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.otp).toMatchObject({ verificationId: "ver-del", deliveryMethod: "sms", consentRequired: true, cancellationWindowHours: 72 });
    expect(r.otp.expiresAt - before).toBeGreaterThanOrEqual(119_000);
    expect(r.otp.expiresAt - before).toBeLessThanOrEqual(121_000);
  });

  it("a blocked account gets its blockers, not a code", async () => {
    answer([409, { detail: { code: "account_deletion_blocked", blockers: [{ kind: "active_subscription", id: "s1", title: "Premium", auto_renew: true }] } }]);
    const r = await requestClosureOtp();
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.blockers.map((b) => b.kind)).toEqual(["active_subscription"]);
  });

  it("never sends a request without the user's consent", async () => {
    answer([201, {}]);
    await expect(requestAccountClosure({ verificationId: "v", code: "123456", consent: false })).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(0);
  });

  it("names every refusal in words, never as its code", () => {
    const err = (status: number, code: string) => new ApiError(status, code, undefined, { code, data: { detail: { code } } });
    expect(closureErrorOf(err(400, "account_deletion_verification_invalid"))).toBe("verification_invalid");
    expect(closureErrorOf(err(400, "otp_expired_or_blocked"))).toBe("otp_expired");
    expect(closureErrorOf(err(400, "otp_invalid"))).toBe("otp_invalid");
    expect(closureErrorOf(err(422, "account_deletion_consent_required"))).toBe("consent_required");
    expect(closureErrorOf(err(409, "account_deletion_cancellation_expired"))).toBe("cancellation_expired");
    expect(closureErrorOf(new ApiError(429, "slow down"))).toBe("rate_limited");
    expect(closureErrorOf(new ApiError(0, "network_error"))).toBe("network");
    expect(closureErrorOf(new Error("x"))).toBe("other");
    expect(cannotCancel(err(409, "account_deletion_cancellation_expired"))).toBe(true);
    const uz = JSON.parse(readFileSync(join(process.cwd(), "messages/uz.json"), "utf8")).accountClosure.errors;
    for (const k of ["verification_invalid", "otp_expired", "otp_invalid", "consent_required", "cancellation_expired", "rate_limited", "network", "other"]) expect(uz[k], k).toBeTruthy();
  });

  it("offers cancelling only before the server's deadline", () => {
    const at = Date.parse("2026-12-01T10:00:00Z");
    expect(canCancelClosure("2026-12-01T10:00:00Z", at - 1)).toBe(true);
    expect(canCancelClosure("2026-12-01T10:00:00Z", at)).toBe(false);
    expect(canCancelClosure("2026-12-01T10:00:00Z", at + 60_000)).toBe(false);
    expect(canCancelClosure("", at)).toBe(true);
  });

  it("a code answer without its expiry falls back to two minutes", () => {
    const o = normClosureOtp({ verification_id: "v" }, 1_000);
    expect(o.expiresAt).toBe(121_000);
    expect(o.cancellationWindowHours).toBe(72);
  });

  it("the suggested 3-day text is in all three languages", () => {
    const read = (l: string) => JSON.parse(readFileSync(join(process.cwd(), `messages/${l}.json`), "utf8"));
    expect(read("uz").accountClosure.notice.wait).toBe("Hisobingizni o'chirish so'rovi tasdiqlangach, uni 3 kun ichida bekor qilishingiz mumkin. Muddat tugagach, hisobga kirish va uni qayta tiklash imkoni bo'lmaydi.");
    expect(read("ru").accountClosure.notice.wait).toBe("После подтверждения запроса на удаление у вас будет 3 дня, чтобы его отменить. По истечении этого срока войти в аккаунт или восстановить его будет невозможно.");
    expect(read("en").accountClosure.notice.wait).toBe("After confirming your account deletion request, you have 3 days to cancel it. After that deadline, you will no longer be able to sign in or restore the account.");
    expect(read("uz").accountSettings.loginHistory.title).toBe("Kirish tarixi");
    expect(read("ru").accountSettings.loginHistory.title).toBe("История входов");
    expect(read("en").accountSettings.loginHistory.title).toBe("Login history");
  });
});
