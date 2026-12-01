import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ApiError } from "@/lib/http";
import {
  CLOSURE_BLOCKER_KINDS,
  blockedOf,
  cancelAccountClosure,
  cannotCancel,
  disableClosureAutoRenew,
  getAccountClosure,
  requestAccountClosure,
} from "@/lib/services/accountClosure";
import { deadlineErrorField, parseDeadline, putMyAvailability, weeklyFrom } from "@/lib/services/availability";
import { createLawyerClient, getLawyerClientDetail, isSituationInvalid, updateLawyerClient } from "@/lib/services/backend";
import { clearPrivateBrowserData, isClosurePending, type Session } from "@/lib/auth";

// TEZKOR_HIMOYA_ACCOUNT_CLOSURE_AVAILABILITY_FRONTEND_MOBILE 2026-11-27:
// §1 account closure, §2 the client's situation, §3 availability.

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
function answer(status: number, json?: unknown) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : undefined });
      return new Response(json === undefined ? null : JSON.stringify(json), { status });
    }),
  );
}
afterEach(() => vi.unstubAllGlobals());

const REQ = { id: "req-1", requested: true, status: "pending", created_at: "2026-11-27T10:00:00Z", requested_at: "2026-11-27T10:00:00Z", scheduled_for: "2026-12-27T10:00:00+00:00", blockers: [] };
const BLOCKED = {
  detail: {
    code: "account_deletion_blocked",
    blockers: [
      { kind: "active_order", id: "o1", title: "Active service" },
      { kind: "active_subscription", id: "s1", title: "Active subscription", ends_at: "2026-12-01T10:00:00+00:00", auto_renew: true },
      { kind: "financial_obligation", id: "f1", title: "Payout" },
    ],
    renewal_settings_url: "/users/me/deletion-request/auto-renew",
  },
};

// 2026-11-28 §5: every request carries the deletion code and the consent.
const OK = { verificationId: "ver-1", code: "123456", consent: true };

describe("account closure (§1)", () => {
  it("sends the code, the consent and the optional reason, and keeps the server's scheduled date", async () => {
    answer(201, REQ);
    const r = await requestAccountClosure({ ...OK, reason: "  Endi kerak emas  " });
    expect(calls[0]).toMatchObject({ method: "POST", body: { verification_id: "ver-1", code: "123456", consent: true, reason: "Endi kerak emas" } });
    expect(calls[0].url).toMatch(/\/users\/me\/deletion-request$/);
    expect(r.ok && r.request.scheduledFor).toBe("2026-12-27T10:00:00+00:00");
  });

  it("leaves out an empty reason and cuts a reason to 500 characters", async () => {
    answer(200, REQ);
    await requestAccountClosure({ ...OK, reason: "" });
    expect(calls[0].body).toEqual({ verification_id: "ver-1", code: "123456", consent: true });
    answer(200, REQ);
    await requestAccountClosure({ ...OK, reason: "x".repeat(600) });
    expect((calls[0].body as { reason: string }).reason).toHaveLength(500);
  });

  it("a 409 is never a sent request: every blocker comes back", async () => {
    answer(409, BLOCKED);
    const r = await requestAccountClosure(OK);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.blockers.map((b) => b.kind)).toEqual(["active_order", "active_subscription", "financial_obligation"]);
    expect(r.blockers[1]).toMatchObject({ endsAt: "2026-12-01T10:00:00+00:00", autoRenew: true });
    expect(r.renewalUrl).toBe("/users/me/deletion-request/auto-renew");
  });

  it("other failures still throw", async () => {
    answer(500, { detail: "boom" });
    await expect(requestAccountClosure(OK)).rejects.toBeInstanceOf(ApiError);
    expect(blockedOf(new ApiError(409, "x", undefined, { code: "something_else", data: { detail: { code: "something_else" } } }))).toBeNull();
  });

  it("reads the latest request; 404 means none", async () => {
    answer(200, { ...REQ, status: "processing", blockers: [{ kind: "open_payment", id: "p1", title: "Payment" }] });
    const r = await getAccountClosure();
    expect(r?.status).toBe("processing");
    expect(r?.blockers[0].kind).toBe("open_payment");
    answer(404, { detail: { code: "account_deletion_request_not_found" } });
    expect(await getAccountClosure()).toBeNull();
  });

  it("cancels with DELETE (204) and knows when it can no longer be cancelled", async () => {
    answer(204);
    await cancelAccountClosure();
    expect(calls[0].method).toBe("DELETE");
    answer(409, { detail: { code: "account_deletion_cannot_cancel" } });
    const e = await cancelAccountClosure().catch((x: unknown) => x);
    expect(cannotCancel(e)).toBe(true);
  });

  it("turns renewal off with a bodiless POST", async () => {
    answer(200, { auto_renew: false, updated: 1 });
    const r = await disableClosureAutoRenew();
    expect(calls[0]).toMatchObject({ method: "POST", body: undefined });
    expect(calls[0].url).toMatch(/\/users\/me\/deletion-request\/auto-renew$/);
    expect(r).toEqual({ autoRenew: false, updated: 1 });
  });

  it("only deletion_pending is the restricted state", () => {
    expect(isClosurePending({ accountStatus: "deletion_pending" } as Session)).toBe(true);
    expect(isClosurePending({ accountStatus: "pending" } as Session)).toBe(false);
    expect(isClosurePending(null)).toBe(false);
  });

  it("wipes the account's private browser data and keeps device choices", () => {
    const store = new Map<string, string>([
      ["lexgo_token", "t"],
      ["lexgo_active_call", "{}"],
      ["lexgo_role_nav:u-1", "[]"],
      ["lexgo_onboarding_v1:u-1", "1"],
      ["lexgo_draft_998901234567", "x"],
      ["lexgo_theme", "dark"],
      ["lexgo_cookie_consent", "{}"],
    ]);
    const local = {
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    let sessionCleared = false;
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", { clear: () => (sessionCleared = true) });
    clearPrivateBrowserData({ id: "u-1", phone: "+998901234567" });
    expect([...store.keys()].sort()).toEqual(["lexgo_cookie_consent", "lexgo_theme"]);
    expect(sessionCleared).toBe(true);
  });

  it("every blocker kind has a label in uz, ru and en", () => {
    for (const lang of ["uz", "ru", "en"]) {
      const m = JSON.parse(readFileSync(join(process.cwd(), "messages", `${lang}.json`), "utf8")) as { accountClosure: { kinds: Record<string, string> } };
      for (const k of [...CLOSURE_BLOCKER_KINDS, "other"]) expect(m.accountClosure.kinds[k], `${lang}.${k}`).toBeTruthy();
    }
  });
});

describe("client situation (§2)", () => {
  it("situation and notes are sent as separate fields; an empty situation is left out on create", async () => {
    answer(201, { id: "c1" });
    await createLawyerClient({ name: "Aziz", situation: "Ishdan bo'shatildi", notes: "Qo'ng'iroq qilish" });
    expect(calls[0].body).toMatchObject({ name: "Aziz", situation: "Ishdan bo'shatildi", notes: "Qo'ng'iroq qilish" });
    answer(201, { id: "c2" });
    await createLawyerClient({ name: "Aziz", situation: " ", notes: "" });
    expect(calls[0].body).not.toHaveProperty("situation");
  });

  it("PATCH can clear the situation with an empty string", async () => {
    answer(200, { id: "c1" });
    await updateLawyerClient("c1", { situation: "", notes: "Yangi izoh" });
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { situation: "", notes: "Yangi izoh" } });
    expect(calls[0].url).toMatch(/\/lawyers\/me\/clients\/c1$/);
  });

  it("the detail reads situation apart from notes", async () => {
    answer(200, { type: "manual", client: { id: "c1", name: "Aziz", situation: "Vaziyat", notes: "Izoh" } });
    const d = await getLawyerClientDetail("c1");
    expect(d.client.situation).toBe("Vaziyat");
    expect(d.client.notes).toBe("Izoh");
  });

  it("knows the 422 client_situation_invalid", () => {
    expect(isSituationInvalid(new ApiError(422, "x", undefined, { code: "client_situation_invalid", data: { detail: { code: "client_situation_invalid", max_length: 4000 } } }))).toBe(true);
    expect(isSituationInvalid(new ApiError(422, "x", undefined, { code: "other" }))).toBe(false);
  });
});

describe("availability (§3)", () => {
  it("deadlines are whole minutes from 1 to 30", () => {
    expect(parseDeadline("1")).toBe(1);
    expect(parseDeadline("30")).toBe(30);
    expect(parseDeadline(" 15 ")).toBe(15);
    for (const bad of ["0", "31", "45", "1.5", "", "abc", "-3"]) expect(parseDeadline(bad), bad).toBeNull();
  });

  it("PUT sends 24/7, integer deadlines and the exceptions it read", async () => {
    answer(200, { availability: { always_available: true, weekly: [], exceptions: [{ date: "2026-12-01", enabled: false, start: "", end: "" }], response_deadlines_minutes: { manual: 20, auto: 20, sos: 5 } }, source: "custom" });
    const a = await putMyAvailability({ alwaysAvailable: true, weekly: weeklyFrom(["mon"], "09:00", "18:00"), exceptions: [{ date: "2026-12-01", enabled: false, start: "", end: "" }], deadlines: { manual: 20, auto: 20, sos: 5 } });
    const body = calls[0].body as Record<string, unknown>;
    expect(calls[0].method).toBe("PUT");
    expect(body.always_available).toBe(true);
    expect(body.exceptions).toEqual([{ date: "2026-12-01", enabled: false, start: "", end: "" }]);
    expect(body.response_deadlines_minutes).toEqual({ manual: 20, auto: 20, sos: 5 });
    expect(a.alwaysAvailable).toBe(true);
    expect(a.exceptions).toHaveLength(1);
  });

  it("maps the 422 deadline error to its field", () => {
    const e = (field: string) => new ApiError(422, "x", undefined, { code: "availability_response_deadline_invalid", data: { detail: { code: "availability_response_deadline_invalid", field, minimum: 1, maximum: 30 } } });
    expect(deadlineErrorField(e("sos"))).toBe("sos");
    expect(deadlineErrorField(e("response_deadlines_minutes.auto"))).toBe("auto");
    expect(deadlineErrorField(e("weird"))).toBe("any");
    expect(deadlineErrorField(new ApiError(422, "x", undefined, { code: "other" }))).toBeNull();
  });
});
