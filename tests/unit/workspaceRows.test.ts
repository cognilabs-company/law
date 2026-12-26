import { describe, expect, it } from "vitest";
import { notifLink } from "@/lib/notifications";
import { serverTexts } from "@/lib/notifTexts";
import { richNotificationOf } from "@/lib/services/notify";
import { eventOf } from "@/lib/userSocket";
import uz from "@/messages/uz.json";

// NotificationInboxOut as the backend answers it for a row written straight
// into the inbox: the event is named in `category` only, `data` is empty.
const row = (category: string, title: string, body: string) => ({
  id: "n1", title, body, kind: "in_app", read: false, data: {}, meta: {}, category, status: "unread", created_at: "2026-12-26T06:00:00+00:00",
});
const has = (key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], uz.portal.notifications.server);

describe("rows that name their event in category", () => {
  it("reads the category as the event, and leaves plain categories alone", () => {
    expect(richNotificationOf(row("assist.consent", "Operator ruxsat so‘radi", "Xizmat buyurtmasi"))?.event).toBe("assist.consent");
    expect(richNotificationOf(row("sos.attendance", "Maslahat yakunlandi", "Tergov yoki sudda ishtirok"))?.category).toBe("orders");
    expect(richNotificationOf(row("marketing", "Aksiya", "20%"))?.event).toBe("");
  });

  it("opens the page where the thing is waiting", () => {
    expect(notifLink("assist.consent", "system", {}, "client")).toBe("/portal/client/sos");
    expect(notifLink("assist.decision", "system", {}, "", true, true)).toBe("/admin/call-center/support");
    expect(notifLink("workspace.ready", "system", {}, "", true)).toBe("/admin/reports");
    expect(notifLink("sos.document_ready", "documents", {}, "client")).toBe("/portal/client/sos");
    expect(notifLink("sos.attendance", "orders", {}, "advocate")).toBe("/portal/advocate/urgent");
    expect(notifLink("sos.attendance", "orders", {}, "", true, true)).toBe("/admin/call-center?view=sos");
    expect(notifLink("sos.payment_requested", "orders", { sos_id: "s 1", payment_id: "p" }, "client")).toBe("/portal/client/sos/s%201");
    expect(notifLink("sos.assignment_offer", "orders", { sos_id: "s1" }, "advocate")).toBe("/portal/advocate/urgent");
    expect(notifLink("agent.intake", "orders", {}, "client")).toBe("/portal/client/cases");
    expect(notifLink("agent.intake", "orders", {}, "lawyer")).toBe("/portal/lawyer/agent");
    expect(notifLink("workspace.ready", "system", {}, "", true, false, () => false)).toBe("");
  });

  it("recognises the server's sentences whatever apostrophe they use", () => {
    expect(serverTexts("assist.consent", "Operator ruxsat so‘radi", "Obuna uchun to‘lov so‘rovi").body?.key).toBe("consent.plan");
    expect(serverTexts("sos.attendance", "To'lov qabul qilindi. Advokatga xabar berildi", "Tergov yoki sudda ishtirok").title?.key).toBe("attendance.paymentTaken");
    expect(serverTexts("agent.watch", "TH AI Agent", "E’tibor talab qiladigan holatlar — 3. Ish nazoratini oching.").body).toEqual({ key: "watch", vars: { n: 3 } });
    expect(serverTexts("sos.attendance", "Yangi matn", "Boshqa").title).toBeUndefined();
    expect(serverTexts("order_created", "a", "b")).toEqual({});
  });

  it("has a text for every key it can return", () => {
    const titles = ["Advokat qabul qildi. Suhbatni boshlang", "SOS maslahatini boshlang", "Ishtirok turini tanlang", "Maslahat yakunlandi", "Ishtirok to‘landi. Mijoz bilan kelishilgan joyga boring", "To‘lov qabul qilindi. Advokatga xabar berildi", "To‘lov bo‘yicha operator tekshiruvi kerak", "Kechikkan SOS to‘lovini tekshiring", "Mijoz ishtirok so‘rovini bekor qildi", "SOS maslahat operatorga topshirildi"];
    for (const x of titles) {
      const key = serverTexts("sos.attendance", x, "").title?.key;
      expect(key, x).toBeTruthy();
      expect(has(key!), key).toBeTypeOf("string");
    }
    for (const a of ["Obuna uchun to‘lov so‘rovi", "Hujjat tayyorlash arizasi", "Xizmat buyurtmasi", "Tezkor advokat arizasi"]) {
      for (const ev of ["assist.consent", "assist.decision"]) expect(has(serverTexts(ev, "", a).body!.key)).toBeTypeOf("string");
    }
  });
});

describe("socket messages that name themselves in type", () => {
  it("takes agent.* types as events and nothing else", () => {
    expect(eventOf({ type: "agent.interview.ring", order_id: "o1", call_id: "c1" })?.event).toBe("agent.interview.ring");
    expect(eventOf({ event: "call.incoming", type: "voice" })?.event).toBe("call.incoming");
    expect(eventOf({ type: "voice" })).toBeNull();
  });
});
