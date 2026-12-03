import { afterEach, describe, expect, it, vi } from "vitest";
import {
  changePassword,
  getSecurityLog,
  guessDeviceType,
  listDevices,
  normDevice,
  normSecurityItem,
  securityStatusOf,
  tashkentDay,
  verifyStepUp,
} from "@/lib/services/security";
import {
  checklistKey,
  emptyPlan,
  listAdminProposals,
  minutesOf,
  nextSectionKey,
  normProposal,
  payoutPlanIssues,
  proposalBody,
  sectionsSum,
  type ChecklistItem,
  type PayoutPlan,
} from "@/lib/services/serviceProposals";
import { passwordFormError } from "@/components/account/PasswordChangeModal";

// TEZKOR_HIMOYA_DEVICES_SECURITY_LOG_SERVICE_PROPOSALS_2026_12_03.md.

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
const bodyOf = (c: Call) => JSON.parse(String(c.init?.body ?? "{}"));

describe("§1 devices", () => {
  it("reads a device row: custom name first, type, OS, never an IP", () => {
    const d = normDevice({ id: "d1", name: "Ish telefoni", auto_name: "iPhone 15", custom_name: "Ish telefoni", device_type: "phone", os_name: "iOS", os_version: "18.1", app_version: "2.4.0", is_current: false, trusted: true, active_session_count: 2, status: "active", identity_quality: "stable", ip: "203.0.113.1" });
    expect(d).toMatchObject({ name: "Ish telefoni", autoName: "iPhone 15", type: "phone", os: "iOS 18.1", appVersion: "2.4.0", trusted: true, activeSessions: 2 });
    expect(JSON.stringify(d)).not.toContain("203.0.113.1");
  });
  it("guesses a type for rows that carry none", () => {
    expect(guessDeviceType("Samsung Galaxy Tab S9")).toBe("tablet");
    expect(guessDeviceType("Tezkor Himoya Android")).toBe("phone");
    expect(guessDeviceType("Chrome · macOS")).toBe("desktop");
    expect(guessDeviceType("")).toBe("unknown");
  });
  it("lists devices, marks the current one from current_device_id", async () => {
    const calls = serve({ body: { items: [{ id: "a", name: "Chrome" }, { id: "b", name: "iPhone" }], count: 2, active_count: 2, current_device_id: "b" } });
    const r = await listDevices(true);
    expect(calls[0].url).toContain("/auth/devices?include_inactive=true");
    expect(r.items.find((x) => x.id === "b")?.current).toBe(true);
    expect(r.legacy).toBe(false);
  });
  it("falls back to /auth/sessions before the deploy", async () => {
    const calls = serve({ status: 404, body: { detail: "Not Found" } }, { body: [{ id: "s1", device_name: "Chrome · macOS", is_current: true, session_count: 1 }] });
    const r = await listDevices();
    expect(calls[1].url).toContain("/auth/sessions");
    expect(r.legacy).toBe(true);
    expect(r.items[0]).toMatchObject({ id: "s1", name: "Chrome · macOS", current: true, type: "desktop" });
  });
});

describe("§1.6 password change", () => {
  it("checks the form before sending", () => {
    expect(passwordFormError({ current: "a", next: "short", repeat: "short" })).toBe("weak");
    expect(passwordFormError({ current: "a", next: "NewPass-1", repeat: "NewPass-2" })).toBe("mismatch");
    expect(passwordFormError({ current: "NewPass-1", next: "NewPass-1", repeat: "NewPass-1" })).toBe("same");
    expect(passwordFormError({ current: "old", next: "NewPass-1", repeat: "NewPass-1" })).toBe("");
  });
  it("sends the fields the contract names and returns the new access token", async () => {
    const calls = serve({ body: { changed: true, access_token: "new-at", token_type: "bearer", signed_out_devices: 2, require_new_access_token: true } });
    const r = await changePassword({ currentPassword: "old", newPassword: "NewPass-1", signOutOtherDevices: true });
    expect(bodyOf(calls[0])).toEqual({ current_password: "old", new_password: "NewPass-1", sign_out_other_devices: true });
    expect(r).toEqual({ accessToken: "new-at", refreshToken: "", signedOutDevices: 2 });
  });
  it("carries a step-up token in the body only when the verify answer gave one", async () => {
    const calls = serve({ body: { step_up_token: "su-tok" } }, { body: { changed: true, access_token: "x" } });
    await verifyStepUp("v1", "123456");
    await changePassword({ currentPassword: "a", newPassword: "NewPass-1", signOutOtherDevices: false });
    expect(bodyOf(calls[0])).toEqual({ verification_id: "v1", code: "123456" });
    expect(bodyOf(calls[1]).step_up_token).toBe("su-tok");
  });
});

describe("§2 security log", () => {
  it("maps Uzbek and English statuses to green / red / amber", () => {
    expect(securityStatusOf("muvaffaqiyatli")).toBe("ok");
    expect(securityStatusOf("muvaffaqiyatsiz")).toBe("failed");
    expect(securityStatusOf("ogohlantirish")).toBe("warning");
    expect(securityStatusOf("success")).toBe("ok");
    expect(securityStatusOf("failed")).toBe("failed");
    expect(securityStatusOf("warning")).toBe("warning");
  });
  it("reads the new item and the older bare row alike", () => {
    const a = normSecurityItem({ id: "1", type: "login", category: "kirish", title: "Tizimga kirildi", description: "…", status: "muvaffaqiyatli", device: { name: "iPhone 15", type: "phone", type_label: "Telefon" }, auth_method: "otp", created_at: "2026-12-03T09:12:44Z" });
    expect(a).toMatchObject({ category: "kirish", status: "ok", deviceName: "iPhone 15", deviceType: "phone", deviceTypeLabel: "Telefon", authMethod: "otp" });
    const b = normSecurityItem({ id: "2", type: "login_failed", title: "Kirish amalga oshmadi", status: "failed", device_name: "Chrome · Windows", authentication_method: "password" });
    expect(b).toMatchObject({ category: "kirish", status: "failed", deviceName: "Chrome · Windows", deviceType: "desktop", authMethod: "password" });
    expect(normSecurityItem({ type: "device_not_me" }).category).toBe("chiqish");
    expect(normSecurityItem({ type: "suspicious_refresh_reuse" }).category).toBe("shubhali");
    expect(normSecurityItem({ type: "twofa_enabled" }).category).toBe("xavfsizlik_sozlamasi");
  });
  it("asks the server with category, dates and paging", async () => {
    const calls = serve({ body: { items: [], has_more: false, categories: [{ key: "kirish", label: "Kirish" }] } });
    const r = await getSecurityLog({ category: "kirish", from: "2026-12-01", to: "2026-12-03", offset: 20 });
    const q = new URL(calls[0].url, "http://x").searchParams;
    expect([q.get("category"), q.get("from"), q.get("to"), q.get("limit"), q.get("offset")]).toEqual(["kirish", "2026-12-01", "2026-12-03", "20", "20"]);
    expect(r.categories).toEqual([{ key: "kirish", label: "Kirish" }]);
  });
  it("before the deploy, filters the older list here by category and Tashkent day", async () => {
    serve(
      { status: 404, body: { detail: "Not Found" } },
      { body: [{ id: "1", type: "login", status: "success", created_at: "2026-12-02T20:00:00Z" }, { id: "2", type: "logout", created_at: "2026-12-02T10:00:00Z" }, { id: "3", type: "login", created_at: "2026-11-30T10:00:00Z" }] },
    );
    const r = await getSecurityLog({ category: "kirish", from: "2026-12-03", to: "2026-12-03" });
    expect(r.legacy).toBe(true);
    expect(r.items.map((x) => x.id)).toEqual(["1"]);
  });
  it("a Tashkent day is UTC+5", () => {
    expect(tashkentDay("2026-12-02T19:30:00Z")).toBe("2026-12-03");
    expect(tashkentDay("2026-12-02T18:59:00Z")).toBe("2026-12-02");
  });
});

describe("§3.1 payout plan rules", () => {
  const step = (sectionKey: string): ChecklistItem => ({ key: "s", executorTitle: "a", clientTitle: "b", required: true, verificationMethods: ["checkbox"], sectionKey });
  const plan = (...secs: [number, boolean][]): PayoutPlan => ({ acceptancePercent: 40, sections: secs.map(([percent, late], i) => ({ key: `p${i}`, title: `S${i}`, percent, release: late ? "after_completion_window" : "on_section_complete" })) });
  it("accepts 30 + 30 with the last one after the completion window", () => {
    expect(payoutPlanIssues(plan([30, false], [30, true]), [step("p0"), step("p1")])).toEqual([]);
  });
  it("names each broken rule", () => {
    expect(payoutPlanIssues(plan([30, false], [20, true]), [])).toContain("sum");
    expect(payoutPlanIssues(plan([30, false], [30, false]), [])).toContain("noDelayed");
    expect(payoutPlanIssues(plan([50, false], [10, true]), [])).toContain("delayedBelowCommission");
    expect(payoutPlanIssues(plan([30, false], [30, true]), [step("gone")])).toContain("orphanChecklist");
    expect(payoutPlanIssues({ acceptancePercent: 40, sections: [{ key: "a", title: " ", percent: 60, release: "after_completion_window" }] }, [])).toEqual(["sectionTitle"]);
  });
  it("adds shares without float noise and keys new sections", () => {
    expect(sectionsSum(plan([20.1, false], [39.9, true]))).toBe(60);
    expect(nextSectionKey(emptyPlan().sections)).toBe("part2");
    expect(emptyPlan().acceptancePercent).toBe(40);
  });
  it("makes ASCII step keys from Uzbek titles, unique", () => {
    expect(checklistKey("Hujjatlarni o'rganish", [])).toBe("hujjatlarni_organish");
    expect(checklistKey("Hujjatlarni oʻrganish", ["hujjatlarni_organish"])).toBe("hujjatlarni_organish_2");
    expect(checklistKey("", [])).toBe("step");
  });
  it("turns the duration into minutes", () => {
    expect(minutesOf(1, "day")).toBe(1440);
    expect(minutesOf(3, "hour")).toBe(180);
  });
});

describe("§3.1 proposal bodies and answers", () => {
  it("an improvement sends only the changed fields", () => {
    const b = proposalBody({ kind: "improvement", serviceId: "svc", aiNote: " AI yordam ", rationale: " Sabab yetarlicha uzun ", changes: { requiredDocuments: ["Pasport"] } });
    expect(b).toEqual({ kind: "improvement", service_id: "svc", ai_assistance_note: "AI yordam", improvement_rationale: "Sabab yetarlicha uzun", changes: { required_documents: ["Pasport"] } });
  });
  it("a new service always sends acceptance 40 and delivery minutes", () => {
    const b = proposalBody({
      kind: "new_service",
      aiNote: "AI",
      definition: { categoryId: "c", categoryTitle: "", title: " T ", description: "D", basePrice: 300000.4, currency: "UZS", durationValue: 2, durationUnit: "day", executorTypes: ["advokat"], requiredDocuments: [], discoveryTerms: [], checklist: [], payoutPlan: { acceptancePercent: 10, sections: [] } },
    }) as { definition: Record<string, unknown> };
    expect(b.definition).toMatchObject({ title: "T", base_price: 300000, delivery_minutes: 2880, duration_value: 2, duration_unit: "day", payout_plan: { acceptance_percent: 40, sections: [] } });
  });
  it("reads a proposal with a diff given as an object, and outdated fields", () => {
    const p = normProposal({ id: "p", kind: "improvement", status: "submitted", lock_version: "3", service: { id: "s", title: "Ajrashish" }, diff: { description: { base: "a", live: "b", proposed: "c" } }, outdated_fields: ["description"], base_outdated: true, proposer: { id: "u", name: "Dilnoza", seller_type: "yurist" }, proposer_experience: { verified_legal_years: 3.6, verified_advokat_years: 0 } });
    expect(p).toMatchObject({ lockVersion: 3, serviceId: "s", serviceTitle: "Ajrashish", title: "Ajrashish", baseOutdated: true, proposer: { name: "Dilnoza", role: "yurist" }, experience: { legalYears: 3.6, advokatYears: 0 } });
    expect(p.diff).toEqual([{ field: "description", label: "", base: "a", live: "b", proposed: "c", outdated: true }]);
  });
  it("reads a new-service definition with its plan and checklist", () => {
    const p = normProposal({ id: "p", kind: "new_service", definition: { title: "X", delivery_minutes: 2880, duration_unit: "day", checklist: [{ key: "k", executor_title: "E", client_title: "C", verification_methods: ["file"], section_key: "final" }], payout_plan: { acceptance_percent: 40, sections: [{ key: "final", title: "F", percent: 60, release: "after_completion_window" }] } } });
    expect(p.title).toBe("X");
    expect(p.definition?.durationValue).toBe(2);
    expect(p.definition?.checklist[0]).toEqual({ key: "k", executorTitle: "E", clientTitle: "C", required: true, verificationMethods: ["file"], sectionKey: "final" });
    expect(p.definition?.payoutPlan.sections[0].release).toBe("after_completion_window");
  });
});

describe("§3.2 staff queue paging", () => {
  it("trusts has_more, then total, then a full page", async () => {
    serve({ body: { items: [{ id: "a" }], has_more: true, status_counts: { submitted: "4" } } });
    expect(await listAdminProposals({ limit: 1 })).toMatchObject({ hasMore: true, statusCounts: { submitted: 4 } });
    serve({ body: { items: [{ id: "a" }, { id: "b" }], total: 3 } });
    expect((await listAdminProposals({ limit: 2, offset: 0 })).hasMore).toBe(true);
    serve({ body: { items: [{ id: "c" }], total: 3 } });
    expect((await listAdminProposals({ limit: 2, offset: 2 })).hasMore).toBe(false);
    const calls = serve({ body: { items: [{ id: "a" }, { id: "b" }] } });
    expect((await listAdminProposals({ status: "all", limit: 2, offset: 4 })).hasMore).toBe(true);
    expect(calls[0].url).toContain("status=all&limit=2&offset=4");
    serve({ body: [{ id: "a" }] });
    expect((await listAdminProposals({ limit: 2 })).hasMore).toBe(false);
  });
});
