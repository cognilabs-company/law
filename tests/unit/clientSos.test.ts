import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  attendanceReceipts,
  canCancelSos,
  caseSteps,
  docCodeByName,
  documentReceipt,
  isByPlan,
  isLiveCase,
  isLiveSos,
  isSosEvent,
  needsOperator,
  operatorCallOf,
  sosRecordOf,
  sosStage,
  withPlan,
} from "@/lib/services/clientSos";
import { attendanceItemOf, canCancelAttendance, proSosQueueOf, urgentDocItemOf, URGENT_DOC_CODES } from "@/lib/services/workspaceSos";
import { caseHead, docTitle, offerSummary } from "@/components/sos/format";

// The client's SOS cases as sos_record_to_dict sends them.
const rec = (over: Record<string, unknown> = {}) =>
  sosRecordOf({ id: "s1", category: "traffic_accident", title: "SOS traffic_accident", status: "operator_ringing", operator_name: "", payment_status: "not_created", created_at: "2026-12-26T08:00:00Z", timeline: [], ...over });
const tree = (l: string) => JSON.parse(readFileSync(`messages/${l}.json`, "utf8")).wsos as Record<string, unknown>;
const tr = (l: string) => (k: string) => {
  const v = k.split(".").reduce<unknown>((o, x) => (o as Record<string, unknown> | undefined)?.[x], tree(l));
  if (typeof v !== "string") throw new Error(`no text for ${k} (${l})`);
  return v;
};

describe("a call for help, state by state (§4 A)", () => {
  it("an operator on the case is not an advocate assigned", () => {
    expect(sosStage("operator_connected")).toBe("operator");
    expect(sosStage("operator_ringing")).toBe("ringing");
    expect(sosStage("payment_pending")).toBe("pay");
    expect(sosStage("ready_for_assignment")).toBe("search");
    expect(sosStage("lawyer_offered")).toBe("offered");
    expect(sosStage("assigned")).toBe("assigned");
    expect(sosStage("something_new")).toBe("open");
  });
  it("closes a false alarm with the finished and the cancelled ones", () => {
    for (const s of ["completed", "cancelled", "false_alarm", "expired"]) expect(isLiveSos({ status: s })).toBe(false);
    for (const s of ["operator_ringing", "operator_connected", "payment_pending", "lawyer_offered", "arrived", "new_state"]) expect(isLiveSos({ status: s })).toBe(true);
    expect(isLiveCase(rec({ category: "urgent_document", status: "review_required" }))).toBe(true);
  });
  it("keeps the operator's number while nobody else can help", () => {
    expect(needsOperator("search")).toBe(true);
    expect(needsOperator("assigned")).toBe(false);
  });
  it("may be cancelled, or its payment declined, before anything is paid", () => {
    expect(canCancelSos(rec())).toBe(true);
    expect(canCancelSos(rec({ status: "payment_pending", payment_status: "pending" }))).toBe(true);
    expect(canCancelSos(rec({ status: "payment_pending", payment_status: "paid" }))).toBe(false);
    expect(canCancelSos(rec({ status: "assigned" }))).toBe(false);
    // Documents and visits have workflows of their own (409 on this route).
    expect(canCancelSos(rec({ category: "urgent_document", status: "payment_pending" }))).toBe(false);
  });
  it("tells a call that is on from one that ended or never connected", () => {
    expect(operatorCallOf("active")).toBe("live");
    expect(operatorCallOf("ended", "left")).toBe("ended");
    expect(operatorCallOf("ended", "missed")).toBe("missed");
    expect(operatorCallOf("")).toBe("unknown");
  });
  it("has words for every state of every kind in three languages", () => {
    const call = ["operator_ringing", "operator_pending", "operator_connected", "payment_pending", "ready_for_assignment", "lawyer_offered", "assigned", "on_the_way", "arrived", "completed", "cancelled", "false_alarm", "expired", "x"];
    const visit = ["payment_pending", "ready_for_assignment", "lawyer_offered", "consulting", "attendance_hold", "attendance_payment", "assigned", "on_the_way", "arrived", "completed", "review_required", "expired", "cancelled"];
    for (const l of ["uz", "ru", "en"]) {
      for (const status of call) {
        const h = caseHead(tr(l), rec({ status }));
        expect(h.status && h.note && h.title).toBeTruthy();
        expect(h.title).not.toContain("traffic_accident");
        for (const s of caseSteps(rec({ status }))) expect(tr(l)(`case.step.${s.status}`)).toBeTruthy();
      }
      for (const status of visit) {
        expect(caseHead(tr(l), rec({ category: "urgent_attendance", status })).status).toBeTruthy();
        expect(caseHead(tr(l), rec({ category: "urgent_document", status, title: "Prokuror nomiga shikoyat" })).status).toBeTruthy();
        for (const s of caseSteps(rec({ status }))) expect(tr(l)(`case.step.${s.status}`)).toBeTruthy();
      }
    }
  });
});

describe("the case's steps", () => {
  it("starts with the opening, tells a repeated step once and ends with the state", () => {
    const steps = caseSteps(
      rec({
        status: "assigned",
        timeline: [
          { status: "operator_connected", at: "2026-12-26T08:01:00Z", actor_user_id: "u-cc" },
          { status: "lawyer_offered", at: "2026-12-26T08:05:00Z" },
          { status: "lawyer_offered", at: "2026-12-26T08:06:00Z" },
          { status: "internal_mark", at: "2026-12-26T08:07:00Z" },
          { status: "assigned", at: "2026-12-26T08:08:00Z" },
        ],
      }),
    );
    expect(steps.map((s) => s.status)).toEqual(["opened", "operator_connected", "lawyer_offered", "assigned"]);
    expect(steps[2].at).toBe("2026-12-26T08:06:00Z");
  });
  it("adds the current state when the history does not end with it", () => {
    expect(caseSteps(rec({ status: "false_alarm" })).map((s) => s.status)).toEqual(["opened", "false_alarm"]);
  });
});

describe("receipts: the consultation and the visit apart (§2)", () => {
  const options = [{ label: "2 soat", price: 600000 }, { label: "1 kun", price: 900000 }, { label: "Kun bo‘yi", price: 1400000 }];
  const item = (over: Record<string, unknown>) => attendanceItemOf({ id: "a1", status: "consulting", direction: "criminal", options, selected: null, amount: 150000, ...over });
  const visitRec = (over: Record<string, unknown>) => rec({ id: "a1", category: "urgent_attendance", ...over });
  it("one paid consultation, no visit yet", () => {
    expect(attendanceReceipts(item({}), visitRec({ status: "consulting", payment_status: "paid", timeline: [{ status: "payment_pending" }] }))).toEqual([{ kind: "consultation", amount: 150000, state: "paid", label: "" }]);
  });
  it("the visit has its own sum and state; the consultation's sum is not made up", () => {
    const r = attendanceReceipts(item({ status: "attendance_payment", selected: 1, amount: 900000 }), visitRec({ status: "attendance_payment", payment_status: "pending", timeline: [{ status: "payment_pending" }] }));
    expect(r).toEqual([
      { kind: "consultation", amount: null, state: "paid", label: "" },
      { kind: "visit", amount: 900000, state: "due", label: "1 kun" },
    ]);
  });
  it("plan minutes are not a payment, before and after a visit is invoiced", () => {
    const waiting = visitRec({ status: "ready_for_assignment", payment_status: "subscription", timeline: [{ status: "ready_for_assignment" }] });
    expect(isByPlan(waiting)).toBe(true);
    expect(attendanceReceipts(item({ status: "ready_for_assignment", amount: 0 }), waiting)[0]).toMatchObject({ state: "plan", amount: null });
    expect(attendanceReceipts(item({ status: "assigned", selected: 0 }), visitRec({ status: "assigned", payment_status: "paid", timeline: [{ status: "ready_for_assignment" }] })).map((x) => x.state)).toEqual(["plan", "paid"]);
  });
  it("an unpaid document that expired was not paid", () => {
    const d = urgentDocItemOf({ id: "d1", code: "prosecutor", status: "expired", amount: 300000 });
    expect(documentReceipt(d, rec({ category: "urgent_document", status: "expired", payment_status: "pending" }))).toMatchObject({ amount: 300000, state: "none" });
  });
  it("only a plan-paid visit may be cancelled while it waits (§5)", () => {
    const wait = item({ status: "ready_for_assignment" });
    expect(canCancelAttendance(withPlan([wait], [visitRec({ status: "ready_for_assignment", payment_status: "subscription" })])[0])).toBe(true);
    expect(canCancelAttendance(withPlan([wait], [visitRec({ status: "ready_for_assignment", payment_status: "paid", timeline: [{ status: "payment_pending" }] })])[0])).toBe(false);
  });
});

describe("names instead of codes", () => {
  it("names the nine documents by code, and by the server's name alone", () => {
    const names = ["Yengilroq ehtiyot chorasini qo‘llash haqida iltimosnoma", "Prokuror nomiga shikoyat", "Jinoyat haqida xabar berish arizasi", "Ekspertiza tayinlash haqida iltimosnoma", "Dalillarni talab qilib olish haqida iltimosnoma", "Yarashuv munosabati bilan ishni tugatish haqida ariza", "Qamoqqa olish to‘g‘risidagi ajrim ustidan apellyatsiya shikoyati", "Sud hukmi ustidan apellyatsiya shikoyati", "Boshqa hujjatni boshidan tayyorlash"];
    expect(names.map(docCodeByName)).toEqual([...URGENT_DOC_CODES]);
    expect(docTitle(tr("en"), "prosecutor", "Prokuror nomiga shikoyat")).toBe("Complaint to the prosecutor");
    expect(docTitle(tr("ru"), "", "Prokuror nomiga shikoyat")).toBe("Жалоба прокурору");
    expect(docTitle(tr("en"), "brand_new", "Yangi hujjat")).toBe("Yangi hujjat");
  });
  it("an offer says what it is about, never the category's code (§3)", () => {
    const { offers } = proSosQueueOf({
      items: [
        { id: "1", status: "lawyer_offered", category: "traffic_accident", title: "SOS traffic_accident", direction: "administrative" },
        { id: "2", status: "lawyer_offered", category: "urgent_document", title: "Prokuror nomiga shikoyat" },
        { id: "3", status: "lawyer_offered", category: "urgent_attendance", title: "Tergov yoki sudda ishtirok" },
      ],
    });
    expect(offers.map((o) => offerSummary(tr("en"), o))).toEqual(["Road accident", "Complaint to the prosecutor", ""]);
  });
});

describe("what makes the case read again", () => {
  it("every sos event and every notification about a case", () => {
    expect(isSosEvent({ event: "sos.location_permission_requested" })).toBe(true);
    expect(isSosEvent({ event: "notification.created", notification: { kind: "sos.payment_requested", data: { sos_id: "s1" } } })).toBe(true);
    expect(isSosEvent({ event: "notification.created", notification: { category: "sos.attendance" } })).toBe(true);
    expect(isSosEvent({ event: "chat.message" })).toBe(false);
  });
});
