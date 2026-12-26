import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http";
import {
  attendanceItemOf,
  attendanceOf,
  attendancePriceIssue,
  attendanceStage,
  canCancelAttendance,
  consentCovers,
  isConsentRequired,
  practiceReviewOf,
  reviewPending,
  canSupportAttendance,
  cancelIssue,
  consentOf,
  consentPending,
  consentWithdrawable,
  directionsForRole,
  docPriceIssue,
  faultOf,
  fmtCountdown,
  inSchedule,
  isOvernight,
  practiceBody,
  practiceOf,
  registrationPractice,
  secondsLeft,
  shiftIssue,
  sosOfferOf,
  specialtyKey,
  urgentDocsOf,
  savePractice,
} from "@/lib/services/workspaceSos";

// The 2026-12-21 web contract: what the screens read and send.

// Tashkent is UTC+5 all year: 22:00 Tashkent on Friday 2026-12-25 is 17:00 UTC.
const tash = (iso: string) => new Date(`${iso}+05:00`);

describe("duty schedule (§3, W05)", () => {
  const night = [{ days: [1, 2, 3, 4, 5], start: "22:00", end: "06:00" }];
  it("a weekday overnight shift covers 22:00 → 05:59 and ends at 06:00", () => {
    expect(inSchedule(night, tash("2026-12-25T21:59:00"))).toBe(false); // Friday 21:59
    expect(inSchedule(night, tash("2026-12-25T22:00:00"))).toBe(true); // Friday 22:00
    expect(inSchedule(night, tash("2026-12-26T05:59:00"))).toBe(true); // Saturday 05:59, from Friday
    expect(inSchedule(night, tash("2026-12-26T06:00:00"))).toBe(false); // Saturday 06:00
    expect(inSchedule(night, tash("2026-12-26T22:00:00"))).toBe(false); // Saturday night: no shift
    expect(inSchedule(night, tash("2026-12-21T05:00:00"))).toBe(false); // Monday 05:00: Sunday had none
  });
  it("rejects equal times and empty days; names overnight shifts", () => {
    expect(shiftIssue({ days: [1], start: "10:00", end: "10:00" })).toBe("same");
    expect(shiftIssue({ days: [], start: "10:00", end: "12:00" })).toBe("days");
    expect(shiftIssue({ days: [1], start: "25:00", end: "12:00" })).toBe("time");
    expect(shiftIssue({ days: [1], start: "22:00", end: "06:00" })).toBe("");
    expect(isOvernight({ days: [1], start: "22:00", end: "06:00" })).toBe(true);
    expect(isOvernight({ days: [1], start: "09:00", end: "18:00" })).toBe(false);
  });
});

describe("practice settings (§3)", () => {
  const raw = {
    role: "advokat",
    directions: ["criminal", "civil", "bogus"],
    approved: ["criminal"],
    rejected: [],
    specialties: ["YTH"],
    choices: ["YTH", { value: "Meros", label: "Meros" }],
    sos: true,
    on_duty: true,
    ordinary_during_sos: false,
    schedule: [{ days: [5, 1, 9], start: "22:00", end: "06:00" }],
    active: false,
    next_shift: { start: "2026-12-21T17:00:00Z", end: "2026-12-22T01:00:00Z" },
    revision: 7,
    notification_channel: "push",
  };
  it("reads the areas with their own review states and keeps unknown fields aside", () => {
    const p = practiceOf(raw);
    expect(p.role).toBe("advocate");
    expect(p.directions).toEqual(["criminal", "civil"]);
    expect(p.areaStatus).toEqual({ criminal: "approved", civil: "pending" });
    expect(p.schedule).toEqual([{ days: [1, 5], start: "22:00", end: "06:00" }]);
    expect(p.choices.map((c) => c.value)).toEqual(["YTH", "Meros"]);
    expect(p.active).toBe(false);
    expect(p.extra).toEqual({ notification_channel: "push" });
  });
  it("the PUT body is the whole editable object, unrelated fields preserved", () => {
    const p = practiceOf(raw);
    const body = practiceBody(p, { ...p, specialties: [], onDuty: false });
    expect(body).toEqual({
      notification_channel: "push",
      directions: ["criminal", "civil"],
      specialties: [],
      sos: true,
      on_duty: false,
      ordinary_during_sos: false,
      schedule: [{ days: [1, 5], start: "22:00", end: "06:00" }],
    });
  });
  it("a legal specialist never sends SOS or criminal work", () => {
    const p = practiceOf({ ...raw, role: "yurist" });
    const body = practiceBody(p, { ...p, directions: ["criminal", "civil", "economic"], sos: true, ordinaryDuringSos: true });
    expect(body.directions).toEqual(["civil", "economic"]);
    expect(body.sos).toBe(false);
    expect(body.ordinary_during_sos).toBe(false);
  });
  it("registration sends role-appropriate areas; clients send none", () => {
    expect(registrationPractice("advocate", ["criminal", "administrative"], true)).toEqual({ directions: ["criminal", "administrative"], sos: true });
    expect(registrationPractice("lawyer", ["criminal", "civil"], true)).toEqual({ directions: ["civil"] });
    expect(registrationPractice("client", ["civil"], true)).toEqual({});
    expect(directionsForRole("lawyer", ["economic", "economic", "civil"])).toEqual(["economic", "civil"]);
  });
  it("specialty values are translated by their Uzbek or English name", () => {
    expect(specialtyKey("YTH")).toBe("roadAccidents");
    expect(specialtyKey("Ko‘chmas mulk")).toBe("realEstate");
    expect(specialtyKey("Iste’molchilar huquqlari")).toBe("consumer");
    expect(specialtyKey("Something new")).toBe("");
  });
});

describe("savePractice re-reads before the PUT (§3)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("GETs the latest profile, then PUTs the merged object", async () => {
    const calls: { method: string; url: string; body?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? "GET", url: String(url), body: init?.body as string | undefined });
        const json = { role: "advokat", directions: ["civil"], specialties: [], sos: false, on_duty: true, ordinary_during_sos: false, schedule: [], extra_flag: 1 };
        return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    await savePractice({ directions: ["civil", "criminal"], specialties: ["YTH"], sos: true, onDuty: true, ordinaryDuringSos: true, schedule: [] });
    expect(calls.map((c) => `${c.method} ${new URL(c.url, "http://x").pathname.replace(/^\/api\/backend/, "")}`)).toEqual(["GET /workspace/practice", "PUT /workspace/practice"]);
    expect(JSON.parse(calls[1].body ?? "{}")).toEqual({ extra_flag: 1, directions: ["civil", "criminal"], specialties: ["YTH"], sos: true, on_duty: true, ordinary_during_sos: true, schedule: [] });
  });
});

describe("urgent documents (§4 B)", () => {
  it("reads catalog and items apart; placeholders never sell", () => {
    const d = urgentDocsOf({
      role: "client",
      manage: false,
      revision: 3,
      catalog: [
        { code: "prosecutor", title: "Prokuror nomiga shikoyat", price: 300000, minutes: 90, enabled: true },
        { code: "expert", title: "Ekspertiza", price: 0, minutes: 90, enabled: true },
        { code: "other", title: "Boshqa", price: 500000, minutes: 240, enabled: false, revision: 9 },
      ],
      items: [{ key: "ud-1", code: "prosecutor", status: "payment_pending", payment_url: "https://pay.example/x", revision: 2, result: "" }],
      offer_timeout: { seconds: 60, revision: 4 },
    });
    expect(d.catalog.map((c) => [c.code, c.enabled, c.revision])).toEqual([["prosecutor", true, 3], ["expert", false, 3], ["other", false, 9]]);
    expect(d.items[0]).toMatchObject({ key: "ud-1", status: "payment_pending", paymentUrl: "https://pay.example/x", revision: 2 });
    expect(d.offerTimeout).toEqual({ seconds: 60, revision: 4 });
  });
  it("a non-http payment link is never opened", () => {
    expect(urgentDocsOf({ items: [{ key: "a", payment_url: "javascript:alert(1)" }] }).items[0].paymentUrl).toBe("");
  });
});

describe("consultation and attendance (§4 C)", () => {
  it("maps every server state to one client step", () => {
    expect(["payment_pending", "ready_for_assignment", "lawyer_offered", "consulting", "attendance_hold", "attendance_payment", "assigned", "on_the_way", "arrived", "completed", "review_required", "expired", "cancelled"].map(attendanceStage)).toEqual(["pay", "search", "waiting", "consult", "choose", "visitPay", "confirmed", "travel", "arrived", "done", "review", "closed", "closed"]);
  });
  it("keeps the invoice's selected option, the hold and the room", () => {
    const it0 = attendanceItemOf({ uid: "a1", status: "attendance_payment", selected: 2, hold_until: "2026-12-21T10:00:00Z", room_id: "r1", active_call_id: "c1", options: [{ label: "A", price: 1 }, { label: "B", price: 2 }, { label: "C", price: 3 }] });
    expect(it0).toMatchObject({ uid: "a1", selected: 2, roomId: "r1", activeCallId: "c1", holdUntil: "2026-12-21T10:00:00Z" });
    expect(it0.options).toHaveLength(3);
  });
  it("a catalog entry needs a fee, minutes and three distinct priced options", () => {
    const a = attendanceOf({
      catalog: [
        { direction: "criminal", enabled: true, fee: 150000, minutes: 30, hold_minutes: 20, revision: 2, options: [{ label: "A", price: 1 }, { label: "B", price: 2 }, { label: "C", price: 3 }] },
        { direction: "civil", enabled: true, fee: 150000, minutes: 30, hold_minutes: 20, options: [{ label: "A", price: 1 }, { label: "a", price: 2 }, { label: "C", price: 3 }] },
        { direction: "space", enabled: true },
      ],
      usage: { active: true, remaining_seconds: 600 },
    });
    expect(a.catalog.map((c) => [c.direction, c.enabled])).toEqual([["criminal", true], ["civil", false]]);
    expect(a.usage.remainingSeconds).toBe(600);
  });
  it("cancel is offered before the visit, or as the item says", () => {
    expect(canCancelAttendance(attendanceItemOf({ uid: "a", status: "attendance_hold" }))).toBe(true);
    expect(canCancelAttendance(attendanceItemOf({ uid: "a", status: "on_the_way" }))).toBe(false);
    expect(canCancelAttendance(attendanceItemOf({ uid: "a", status: "consulting", can_cancel: false }))).toBe(false);
  });
  it("follows the backend's rules when the item names no permission (attendance.py)", () => {
    // cancel: before payment, held, being paid; waiting cases only when paid by the plan
    expect(canCancelAttendance(attendanceItemOf({ uid: "a", status: "payment_pending" }))).toBe(true);
    expect(canCancelAttendance(attendanceItemOf({ uid: "a", status: "consulting" }))).toBe(false);
    expect(canCancelAttendance(attendanceItemOf({ uid: "a", status: "ready_for_assignment" }))).toBe(false);
    expect(canCancelAttendance(attendanceItemOf({ uid: "a", status: "ready_for_assignment", by_plan: true }))).toBe(true);
    // support: during the consultation; the client also while it waits
    expect(canSupportAttendance(attendanceItemOf({ uid: "a", status: "consulting" }), "client")).toBe(true);
    expect(canSupportAttendance(attendanceItemOf({ uid: "a", status: "ready_for_assignment" }), "client")).toBe(true);
    expect(canSupportAttendance(attendanceItemOf({ uid: "a", status: "ready_for_assignment" }), "advocate")).toBe(false);
    expect(canSupportAttendance(attendanceItemOf({ uid: "a", status: "payment_pending" }), "client")).toBe(false);
  });
  it("reads the payment link and amount the backend sends (checkout_url, amount)", () => {
    const it = attendanceItemOf({ uid: "a", status: "payment_pending", checkout_url: "https://my.click.uz/x", amount: 150000 });
    expect(it.paymentUrl).toBe("https://my.click.uz/x");
    expect(it.fee).toBe(150000);
  });
});

describe("cancellation reasons (§5, W13)", () => {
  it("no default, and Other needs a real reason up to 1,500 characters", () => {
    expect(cancelIssue("", "")).toBe("pick");
    expect(cancelIssue("price_high", "")).toBe("");
    expect(cancelIssue("other", "")).toBe("text");
    expect(cancelIssue("other", " .. ")).toBe("text");
    expect(cancelIssue("other", "Boshqa advokat topdim")).toBe("");
    expect(cancelIssue("other", "x".repeat(1501))).toBe("long");
  });
});

describe("operator consent (§4 A, W08)", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  it("reads the consent's own key apart from the ticket", () => {
    const c = consentOf({ key: "cs-1", ticket_id: "t-9", ticket: { work_id: "SUP-120" }, operator: { name: "Dilshod" }, action: "document", scope: "Shikoyat tayyorlash", status: "pending", expires_at: "2026-12-21T10:05:00Z" });
    expect(c).toMatchObject({ key: "cs-1", ticketId: "t-9", ticketRef: "SUP-120", operator: "Dilshod", action: "document" });
    expect(consentPending(c, now)).toBe(true);
    expect(consentPending(c, Date.parse("2026-12-21T10:06:00Z"))).toBe(false);
  });
  it("a live grant can be withdrawn; a used or expired one cannot", () => {
    expect(consentWithdrawable(consentOf({ key: "a", status: "session", expires_at: "2026-12-21T10:05:00Z" }), now)).toBe(true);
    // consent.py keeps the answer as the status: once | session.
    expect(consentWithdrawable(consentOf({ key: "a", status: "once", expires_at: "2026-12-21T10:05:00Z" }), now)).toBe(true);
    expect(consentOf({ key: "a", status: "once" }).decision).toBe("once");
    expect(consentWithdrawable(consentOf({ key: "a", status: "used" }), now)).toBe(false);
    expect(consentWithdrawable(consentOf({ key: "a", status: "consumed", decision: "once" }), now)).toBe(false);
    expect(consentWithdrawable(consentOf({ key: "a", status: "session", expires_at: "2026-12-21T09:59:00Z" }), now)).toBe(false);
  });
});

describe("SOS offer (§3)", () => {
  it("reads the offer from the event in any envelope", () => {
    expect(sosOfferOf({ event: "sos.assignment_offer", sos_id: "s1", kind: "urgent_document", deadline_at: "2026-12-21T10:01:00Z" })).toMatchObject({ sosId: "s1", kind: "urgent_document" });
    expect(sosOfferOf({ event: "notification.created", notification: { data: { event: "sos.assignment_offer", sos_id: "s2" } } })?.sosId).toBe("s2");
    expect(sosOfferOf({ event: "sos.assignment_offer" })).toBeNull();
    expect(sosOfferOf({ event: "marketplace.order_paid", sos_id: "s3" })).toBeNull();
  });
  it("counts down from the server deadline", () => {
    expect(secondsLeft("2026-12-21T10:01:00Z", Date.parse("2026-12-21T10:00:00Z"))).toBe(60);
    expect(secondsLeft("2026-12-21T09:00:00Z", Date.parse("2026-12-21T10:00:00Z"))).toBe(0);
    expect(fmtCountdown(65)).toBe("1:05");
    expect(fmtCountdown(3725)).toBe("1:02:05");
  });
});

describe("price editors (§6)", () => {
  it("validates documents, minutes and the three options", () => {
    expect(docPriceIssue({ price: 0, minutes: 10, enabled: true })).toBe("price");
    expect(docPriceIssue({ price: 100, minutes: 43_201, enabled: true })).toBe("minutes");
    expect(docPriceIssue({ price: 100, minutes: 43_200, enabled: true })).toBe("");
    const opts = [{ label: "A", price: 1 }, { label: "B", price: 2 }, { label: "C", price: 3 }];
    expect(attendancePriceIssue({ enabled: true, fee: 1, minutes: 481, holdMinutes: 10, options: opts })).toBe("minutes");
    expect(attendancePriceIssue({ enabled: true, fee: 1, minutes: 30, holdMinutes: 1441, options: opts })).toBe("hold");
    expect(attendancePriceIssue({ enabled: true, fee: 1, minutes: 30, holdMinutes: 10, options: [...opts.slice(0, 2), { label: "", price: 3 }] })).toBe("options");
    expect(attendancePriceIssue({ enabled: true, fee: 1, minutes: 30, holdMinutes: 10, options: opts })).toBe("");
  });
  it("checks an entry that is off sale too: the server takes only a full set", () => {
    expect(docPriceIssue({ price: null, minutes: null, enabled: false })).toBe("price");
    expect(docPriceIssue({ price: 100, minutes: null, enabled: false })).toBe("minutes");
    expect(docPriceIssue({ price: 100, minutes: 60, enabled: false })).toBe("");
    expect(docPriceIssue({ price: 2_147_483_648, minutes: 60, enabled: true })).toBe("price");
    expect(attendancePriceIssue({ enabled: false, fee: null, minutes: null, holdMinutes: null, options: [] })).toBe("fee");
  });
});

describe("errors (§13)", () => {
  it("names the answers the screens treat differently", () => {
    expect(faultOf(new ApiError(409, "stale"))).toBe("conflict");
    expect(faultOf(new ApiError(402, "pay"))).toBe("payment");
    expect(faultOf(new ApiError(404, "gone"))).toBe("gone");
    expect(faultOf(new ApiError(422, "bad"))).toBe("invalid");
    expect(faultOf(new ApiError(500, "boom"))).toBe("retry");
    expect(faultOf(new Error("x"))).toBe("retry");
  });
});

describe("practice area review (staff, §3)", () => {
  it("reads the review list and knows what still waits", () => {
    const r = practiceReviewOf({ user_id: "u1", name: "A", role: "yurist", directions: ["civil", "economic", "bogus"], approved: ["civil"], rejected: [], on_duty: true, revision: 4 });
    expect(r).toMatchObject({ userId: "u1", role: "lawyer", directions: ["civil", "economic"], approved: ["civil"], rejected: [], onDuty: true, revision: 4 });
    expect(reviewPending(r)).toBe(true);
    expect(reviewPending({ ...r, rejected: ["economic"] })).toBe(false);
  });
});

describe("operator permission for an action (§4A)", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const c = (status: string, action = "plan") => consentOf({ key: "k", status, action, expires_at: "2026-12-21T10:05:00Z" });
  it("covers an action once for that action, or every action for the conversation", () => {
    expect(consentCovers(c("once", "plan"), "plan", now)).toBe(true);
    expect(consentCovers(c("once", "plan"), "service", now)).toBe(false);
    expect(consentCovers(c("session", "plan"), "service", now)).toBe(true);
    expect(consentCovers(c("pending"), "plan", now)).toBe(false);
    expect(consentCovers(c("used"), "plan", now)).toBe(false);
    expect(consentCovers(c("session"), "plan", Date.parse("2026-12-21T10:06:00Z"))).toBe(false);
  });
  it("reads the backend's own words for a refusal and a withdrawal", () => {
    // consent.py stores the decision as the state: reject | revoke.
    expect(c("reject").status).toBe("rejected");
    expect(c("revoke").status).toBe("revoked");
    expect(c("revoked").status).toBe("revoked");
    for (const s of ["reject", "revoke"]) {
      expect(consentPending(c(s), now)).toBe(false);
      expect(consentWithdrawable(c(s), now)).toBe(false);
      expect(consentCovers(c(s), "plan", now)).toBe(false);
    }
  });
  it("knows the backend's refusal for a missing permission", () => {
    expect(isConsentRequired(new ApiError(403, "Mijozning ruxsatini oling", undefined, { code: "client_consent_required" }))).toBe(true);
    expect(isConsentRequired(new ApiError(403, "Ruxsat yo'q"))).toBe(false);
  });
});
