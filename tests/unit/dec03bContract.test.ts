import { afterEach, describe, expect, it, vi } from "vitest";
import { isV2Schedule, ledgerOf, payoutSectionsOf, payoutTotalsOf } from "@/lib/services/payouts";
import { checklistOnSections, normCompletionPreview, normOrderChecklist } from "@/lib/services/marketRuntime";
import { sectionGroups, sectionMarks, sectionsJustReleased } from "@/components/marketplace/order/payStages";
import { activityBase, activityPageOf, activityQuery, changeLine, exportActivity, hasObjectHistory } from "@/lib/services/activity";
import { normActivity, normRecordingState, recordingFileOf } from "@/lib/services/backend";
import { feedbackHintOf, feedbackMetaOf, ratingBody, ratingOf, sendRating } from "@/lib/services/aiFeedback";
import {
  RECORDING_MAX_BYTES,
  callRecordingOf,
  clock,
  recordingFileName,
  recordingUploadOf,
  recordingUploadPath,
  segmentAt,
  transcriptOf,
  uploadProblemOf,
} from "@/lib/services/callRecordings";
import { ApiError } from "@/lib/http";
import { authorProgressOf, normProposal, privilegePreviewOf, privilegeResultOf, reviewBody, reviewProposal } from "@/lib/services/serviceProposals";

// Part 2 contract of 2026-12-03
// (TEZKOR_HIMOYA_PAYOUTS_AI_FEEDBACK_RECORDINGS_ACTIVITY_2026_12_03.md):
// payouts on the 40% + sections schedule, AI feedback, call recordings, the
// activity journal and the privilege rules. Every value is made up.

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

const SECTIONS = [
  { key: "part1", title: "1-bosqich", percent: 30, release: "on_section_complete" },
  { key: "final", title: "Yakuniy natija", percent: 30, release: "after_completion_window" },
];
const item = (id: string, section: string, status = "pending", required = true) => ({ id, executor_title: id, status, required, section_key: section });

describe("§1 payouts on the 40% + sections schedule", () => {
  it("reads the plan's sections and tells the new schedule from the old", () => {
    expect(payoutSectionsOf(SECTIONS).map((s) => [s.key, s.percent, s.release])).toEqual([
      ["part1", 30, "on_section_complete"],
      ["final", 30, "after_completion_window"],
    ]);
    expect(isV2Schedule("v2_sections")).toBe(true);
    expect(isV2Schedule("v1")).toBe(false);
  });
  it("reads the checklist's sections, expected payouts, schedule and completion notice", () => {
    const c = normOrderChecklist({ items: [item("a", "part1", "done"), item("b", "final")], sections: SECTIONS, expected_payouts: [{ stage: "section", section_key: "part1", percent: 30, payable_amount: 300000, status: "scheduled" }], schedule_version: "v2_sections", completion_notice: "Yakunlashni tasdiqlaysizmi?" }, "o1");
    expect(c.items.map((i) => i.sectionKey)).toEqual(["part1", "final"]);
    expect(c.sections).toHaveLength(2);
    expect(c.expectedPayouts?.[0]).toMatchObject({ sectionKey: "part1", percent: 30, payable: 300000, status: "scheduled" });
    expect(c.scheduleVersion).toBe("v2_sections");
    expect(c.completionNotice).toBe("Yakunlashni tasdiqlaysizmi?");
    expect(checklistOnSections(c)).toBe(true);
    expect(checklistOnSections(normOrderChecklist({ items: [item("a", "")] }))).toBe(false);
  });
  it("groups items by section: a section is reached once its required items are done or skipped; stray items go to the last", () => {
    const c = normOrderChecklist({ items: [item("a", "part1", "done"), item("b", "part1", "skipped_with_reason"), item("c", "final"), item("x", "nope")], sections: SECTIONS });
    const g = sectionGroups(c.items, c.sections ?? [], null);
    expect(g.map((s) => [s.key, s.done, s.total, s.state])).toEqual([
      ["part1", 2, 2, "reached"],
      ["final", 0, 2, "open"],
    ]);
    expect(g[1].unsectioned).toBe(1);
    // The delayed section waits for the window once the order is completed.
    expect(sectionGroups(c.items, c.sections ?? [], null, true)[1].state).toBe("window");
  });
  it("takes the section's state from the ledger, and tells which sections just got paid", () => {
    const c = normOrderChecklist({ items: [item("a", "part1"), item("c", "final")], sections: SECTIONS });
    const before = sectionMarks(sectionGroups(c.items, c.sections ?? [], null));
    const ledger = ledgerOf([
      { stage: "acceptance", percent: 40, payable_amount: 400000, status: "released" },
      { stage: "section", section_key: "part1", percent: 30, gross_amount: 300000, payable_amount: 300000, status: "released", released_at: "2026-12-03T10:00:00Z" },
      { stage: "section", section_key: "final", percent: 30, gross_amount: 300000, commission_amount: 180000, payable_amount: 120000, status: "held" },
    ]);
    const now = sectionGroups(c.items, c.sections ?? [], ledger);
    expect(now.map((s) => s.state)).toEqual(["released", "held"]);
    expect(now[1].row).toMatchObject({ commission: 180000, payable: 120000 });
    expect(sectionsJustReleased(before, sectionMarks(now))).toEqual(["part1"]);
    expect(sectionsJustReleased(null, sectionMarks(now))).toEqual([]);
  });
  it("reads the completion preview: blockers, notice and amounts", () => {
    const p = normCompletionPreview({ can_complete: false, blocked_items: [{ id: "b", title: "Talabnoma" }], completion_notice: "15 daqiqa", amounts: { released: 400000, on_completion: 0, after_window: 420000, held: 0, currency: "UZS" } });
    expect(p.canComplete).toBe(false);
    expect(p.blockedItems.map((b) => b.title)).toEqual(["Talabnoma"]);
    expect(p.notice).toBe("15 daqiqa");
    expect(p.amounts).toMatchObject({ released: 400000, afterWindow: 420000, held: 0 });
    expect(normCompletionPreview({}).amounts).toBeNull();
  });
  it("reads the payout totals, and nothing from an older backend", () => {
    expect(payoutTotalsOf({ totals: { payout_released_amount: 700000, payout_pending_amount: 120000, payout_held_amount: 0, author_share_released_amount: 0, author_share_pending_amount: 0 } })).toMatchObject({ released: 700000, pending: 120000 });
    expect(payoutTotalsOf({ totals: { orders: 3 } })).toBeNull();
  });
});

describe("§2 AI feedback", () => {
  it("reads the hint of an AI response, and only when it is there", () => {
    expect(feedbackHintOf({ ai_result_id: "r1", feedback: { feature_key: "client_chat", result_id: "r1", ask: true } })).toEqual({ featureKey: "client_chat", resultId: "r1", ask: true });
    expect(feedbackHintOf({ ai_result_id: "r1" })).toBeNull();
    expect(feedbackHintOf({ feedback: { feature_key: "client_chat", ask: true } })).toBeNull();
  });
  it("reads the reasons from meta, falling back to the contract's own list", () => {
    const m = feedbackMetaOf({ reasons: { up: [{ code: "helpful", label: "Foydali" }], down: ["wrong_info", "unsafe"] }, comment_max_length: 500 });
    expect(m.reasons.up).toEqual([{ code: "helpful", label: "Foydali" }]);
    expect(m.reasons.down.map((r) => r.code)).toEqual(["wrong_info", "unsafe"]);
    expect(m.commentMax).toBe(500);
    expect(feedbackMetaOf({}).reasons.down.map((r) => r.code)).toContain("incomplete");
  });
  it("builds the rating body: comment trimmed, left out when empty, capped at 1000", () => {
    expect(ratingBody({ featureKey: "f", resultId: "r" }, { verdict: "down", reasonCode: "unclear", comment: "  " })).toEqual({ feature_key: "f", result_id: "r", verdict: "down", reason_code: "unclear" });
    expect(String(ratingBody({ featureKey: "f", resultId: "r" }, { verdict: "up", reasonCode: "helpful", comment: "x".repeat(1200) }).comment)).toHaveLength(1000);
    expect(ratingOf({ rating: { verdict: "up", reason_code: "helpful", comment: "" }, ask: false })).toEqual({ verdict: "up", reasonCode: "helpful", comment: "", ask: false });
  });
  it("posts a guest's rating with the client id", async () => {
    const calls = serve({ body: { verdict: "up", reason_code: "helpful" } });
    const r = await sendRating({ featureKey: "client_chat", resultId: "r1" }, { verdict: "up", reasonCode: "helpful" });
    expect(r.verdict).toBe("up");
    expect(calls[0].url).toContain("/api/ai/feedback/results");
    expect(bodyOf(calls[0])).toMatchObject({ feature_key: "client_chat", result_id: "r1", verdict: "up", reason_code: "helpful" });
    expect(bodyOf(calls[0])).toHaveProperty("client_id");
  });
});

describe("§3 call recordings", () => {
  it("reads the call's upload fields", () => {
    expect(normRecordingState({ recording_status: "stopped", recording_upload_required: true, recording_upload_url: "/secure-chats/r1/calls/c1/recording/upload", recording_uploaded_at: null })).toMatchObject({ status: "stopped", uploadRequired: true, uploadUrl: "/secure-chats/r1/calls/c1/recording/upload", uploadedAt: "" });
    expect(normRecordingState({ call: { recording_upload_required: true } }).uploadRequired).toBe(true);
  });
  it("posts only to this backend's upload path", () => {
    expect(recordingUploadPath("r1", "c1", "/secure-chats/r1/calls/c1/recording/upload")).toBe("/secure-chats/r1/calls/c1/recording/upload");
    expect(recordingUploadPath("r1", "c1", "https://api.example.test/secure-chats/r1/calls/c1/recording/upload")).toBe("/secure-chats/r1/calls/c1/recording/upload");
    expect(recordingUploadPath("r1", "c1", "https://evil.test/steal")).toBe("/secure-chats/r1/calls/c1/recording/upload");
    expect(recordingUploadPath("r 1", "c1")).toBe("/secure-chats/r%201/calls/c1/recording/upload");
  });
  it("names the file with an extension the backend takes", () => {
    const at = new Date("2026-12-03T14:30:00Z");
    expect(recordingFileName("webm", at)).toBe("call-recording-2026-12-03-14-30.webm");
    expect(recordingFileName("m4a", at)).toMatch(/\.m4a$/);
    expect(recordingFileName("xyz", at)).toMatch(/\.webm$/);
    expect(RECORDING_MAX_BYTES).toBe(100 * 1024 * 1024);
  });
  it("reads the upload answer, duplicates included", () => {
    expect(recordingUploadOf({ duplicate: true, recording_status: "ready", workspace_file_id: "wf1", transcript_status: "queued", upload: { uploaded_at: "2026-12-03T10:00:00Z" } })).toEqual({ duplicate: true, recordingStatus: "ready", workspaceFileId: "wf1", transcriptStatus: "queued", uploadedAt: "2026-12-03T10:00:00Z" });
  });
  it("maps every documented error code to one message", () => {
    const e = (status: number, code: string) => new ApiError(status, code, undefined, { code });
    expect(uploadProblemOf(e(409, "recording_upload_not_supported"))).toBe("skip");
    expect(uploadProblemOf(e(409, "recording_not_started"))).toBe("skip");
    expect(uploadProblemOf(e(403, "recording_consent_denied"))).toBe("consent");
    expect(uploadProblemOf(e(403, "not_participant"))).toBe("forbidden");
    expect(uploadProblemOf(e(409, "recording_in_progress"))).toBe("inProgress");
    expect(uploadProblemOf(e(409, "recording_already_uploaded"))).toBe("already");
    expect(uploadProblemOf(e(413, "recording_too_long"))).toBe("tooBig");
    expect(uploadProblemOf(e(415, "file_signature_mismatch"))).toBe("badType");
    expect(uploadProblemOf(e(422, "file_empty"))).toBe("empty");
    expect(uploadProblemOf(new ApiError(413, "x"))).toBe("tooBig");
    expect(uploadProblemOf(new Error("x"))).toBe("failed");
  });
  it("reads a transcript and finds the segment playing", () => {
    const tr = transcriptOf({ status: "ready", text: "Salom. Xayr.", segments: [{ start: 0, end: 4.2, text: "Salom." }, { start: 65, end: 70, text: "Xayr." }, { start: 70, end: 71, text: " " }], duration_seconds: 724, ai_result_id: "tr1", feedback: { feature_key: "transcription", result_id: "tr1", ask: true } });
    expect(tr?.status).toBe("ready");
    expect(tr?.segments).toHaveLength(2);
    expect(tr?.feedback?.featureKey).toBe("transcription");
    expect(segmentAt(tr!.segments, 2)).toBe(0);
    expect(segmentAt(tr!.segments, 30)).toBe(-1);
    expect(segmentAt(tr!.segments, 66)).toBe(1);
    expect(transcriptOf({ status: "weird" })?.status).toBe("none");
    expect(transcriptOf(null)).toBeNull();
    expect(clock(65)).toBe("1:05");
    expect(clock(3723)).toBe("1:02:03");
  });
  it("reads a filed recording from Files and from a client's card", () => {
    const f = recordingFileOf({ id: "wf1", file_name: "Qo'ng'iroq yozuvi.webm", source: "call_recording", call_recording: { call_id: "c1", room_id: "r1", client: { id: "u1", name: "Dilshod Karimov" }, duration_seconds: 724 }, transcript: { status: "processing" } });
    expect(f).toMatchObject({ id: "wf1", source: "call_recording", callRecording: { callId: "c1", roomId: "r1", clientName: "Dilshod Karimov", durationSeconds: 724 }, transcript: { status: "processing" } });
    const g = recordingFileOf({ call_id: "c2", room_id: "r2", workspace_file_id: "wf2", title: "Qo'ng'iroq yozuvi — 2", transcript_status: "ready" });
    expect(g).toMatchObject({ id: "wf2", fileName: "Qo'ng'iroq yozuvi — 2", callRecording: { callId: "c2" }, transcript: { status: "ready" } });
    expect(callRecordingOf({})).toBeNull();
  });
});

describe("§4 activity journal", () => {
  it("puts the filters on the query and skips empty ones", () => {
    expect(activityQuery({ section: "buyurtmalar", from: "2026-12-01", to: "", q: " hujjat " }, { limit: 50, offset: 0 })).toBe("?section=buyurtmalar&from=2026-12-01&q=hujjat&limit=50&offset=0");
    expect(activityQuery({})).toBe("");
    expect(activityBase({ kind: "member", orgId: "o1", memberId: "m1" })).toBe("/organizations/o1/members/m1/activity");
    expect(activityBase({ kind: "admin", userId: "u1" })).toBe("/admin/users/u1/activity");
  });
  it("reads section as a key and shows its label (the breaking change)", () => {
    const e = normActivity({ id: "a1", action: "order_status", title: "Buyurtma holati o'zgartirildi", section: "buyurtmalar", section_label: "Buyurtmalar", detail: "Buyurtmalar", description: "Holat: Qabul qilindi → Bajarilmoqda", object: { type: "order", id: "o1", label: "№A1" }, changes: [{ field: "status", label: "Holat", before: "Qabul qilindi", after: "Bajarilmoqda" }] });
    expect(e.section).toBe("Buyurtmalar");
    expect(e.sectionKey).toBe("buyurtmalar");
    expect(e.detail).toBe("Holat: Qabul qilindi → Bajarilmoqda");
    expect(e.object).toMatchObject({ type: "order", id: "o1" });
    expect(changeLine(e.changes![0], (v) => String(v))).toBe("Holat: Qabul qilindi → Bajarilmoqda");
    expect(hasObjectHistory("order")).toBe(true);
    expect(hasObjectHistory("profile")).toBe(false);
  });
  it("pages by next_offset", () => {
    expect(activityPageOf({ items: [{ id: "a" }], has_more: true, next_offset: 50 }, 0)).toMatchObject({ hasMore: true, nextOffset: 50 });
    expect(activityPageOf([{ id: "a" }, { id: "b" }], 10)).toMatchObject({ hasMore: false, nextOffset: 12 });
  });
  it("exports the journal with the same filters", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(String(url));
        return new Response(new Blob(["x"]), { status: 200, headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": 'attachment; filename="faoliyat.xlsx"' } });
      }),
    );
    await exportActivity({ kind: "me" }, { section: "fayllar" });
    expect(calls[0]).toContain("/users/me/activity/export.xlsx?section=fayllar");
  });
});

describe("§6 privileges", () => {
  it("reads the review screen's author flag and privilege preview", () => {
    const p = normProposal({ id: "p1", kind: "improvement", status: "submitted", proposer_is_service_author: true, proposer_is_service_author_label: "Bu xizmatni ushbu advokat/yuristning o'zi 0 dan yaratgan", privilege_preview: { eligible_users: [{ user_id: "u1", name: "Dilnoza", role: "yurist", current_commission_percent: 18, next_commission_percent: 17, recommended: true }, { user_id: "u2", name: "Sardor", current_commission_percent: 15 }], floor_percent: 15 } });
    expect(p.proposerIsServiceAuthor).toBe(true);
    expect(p.proposerIsServiceAuthorLabel).toContain("0 dan yaratgan");
    expect(p.privilegePreview?.users).toEqual([
      { userId: "u1", name: "Dilnoza", role: "yurist", currentPercent: 18, nextPercent: 17, recommended: true, atFloor: false },
      { userId: "u2", name: "Sardor", role: "", currentPercent: 15, nextPercent: 15, recommended: false, atFloor: true },
    ]);
    expect(privilegePreviewOf(undefined)).toBeNull();
  });
  it("sends the reviewer's privilege choice only on approval", () => {
    expect(reviewBody("approve", 3, "", { grant: true, userId: "u1" })).toEqual({ lock_version: 3, grant_privilege: true, privilege_user_id: "u1" });
    expect(reviewBody("approve", 3, "ok", { grant: false, userId: "u1" })).toEqual({ lock_version: 3, note: "ok", grant_privilege: false });
    expect(reviewBody("reject", 3, "Sabab yozildi", { grant: true, userId: "u1" })).toEqual({ lock_version: 3, note: "Sabab yozildi" });
    expect(reviewBody("approve", 3, "")).toEqual({ lock_version: 3 });
  });
  it("reads the privilege an approval gave", async () => {
    const calls = serve({ body: { id: "p1", kind: "improvement", status: "approved", lock_version: 4, privilege: { id: "pv1", granted: true, user_id: "u1", commission_percent: 17, previous_commission_percent: 18, reason: "reviewer_granted", floor_percent: 15 } } });
    const p = await reviewProposal("p1", "approve", 3, "", { grant: true, userId: "u1" });
    expect(calls[0].url).toContain("/admin/service-proposals/p1/approve");
    expect(bodyOf(calls[0])).toEqual({ lock_version: 3, grant_privilege: true, privilege_user_id: "u1" });
    expect(p.privilege).toMatchObject({ id: "pv1", granted: true, commissionPercent: 17, previousPercent: 18, reason: "reviewer_granted" });
    expect(privilegeResultOf({ reason: "commission_floor_reached", granted: false })).toMatchObject({ granted: false, reason: "commission_floor_reached", floorPercent: 15 });
    expect(privilegeResultOf(null)).toBeNull();
  });
  it("reads the author share progress", () => {
    expect(authorProgressOf({ service_id: "s1", service_title: "Ijara", status: "collecting", activated: false, enabled_sellers: 6, enabled_sellers_required: 10, sales: 3, sales_required: 10, thresholds_met: false, percent: 2 })).toEqual({ serviceId: "s1", serviceTitle: "Ijara", status: "collecting", activated: false, enabledSellers: 6, enabledSellersRequired: 10, sales: 3, salesRequired: 10, thresholdsMet: false, percent: 2 });
  });
});
