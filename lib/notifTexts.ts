// Texts of the inbox rows the server writes in fixed Uzbek sentences
// (workspaces/consent.py, attendance.py, urgent_docs.py, routes.py,
// ai_agent/intake_flow.py, planner.py). Such a row carries only `category`
// (assist.consent, sos.attendance, agent.watch …) and no payload, so the
// sentence itself is recognised here and given its translation key under
// portal.notifications.server. An unknown sentence is shown as it came.

export type ServerText = { key: string; vars?: Record<string, string | number> };

const plain = (s: string) => s.replace(/[‘’ʻʼ`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

const ACTIONS: Record<string, string> = {
  "obuna uchun to'lov so'rovi": "plan",
  "hujjat tayyorlash arizasi": "document",
  "xizmat buyurtmasi": "service",
  "tezkor advokat arizasi": "urgent",
};
const ATTENDANCE: Record<string, string> = {
  "advokat qabul qildi. suhbatni boshlang": "accepted",
  "sos maslahatini boshlang": "startTalk",
  "ishtirok turini tanlang": "chooseVisit",
  "maslahat yakunlandi": "talkDone",
  "ishtirok to'landi. mijoz bilan kelishilgan joyga boring": "visitPaid",
  "to'lov qabul qilindi. advokatga xabar berildi": "paymentTaken",
  "to'lov bo'yicha operator tekshiruvi kerak": "paymentCheck",
  "kechikkan sos to'lovini tekshiring": "latePayment",
  "mijoz ishtirok so'rovini bekor qildi": "visitCancelled",
  "sos maslahat operatorga topshirildi": "toOperator",
};
const INTAKE: Record<string, string> = {
  "buyurtmangiz bo'yicha yangi savol yoki javob bor.": "news",
  "mutaxassisingiz ai yordamchisi savollariga javob berishni taklif qildi.": "invite",
};
const ATTENDANCE_BODY = "tergov yoki sudda ishtirok";

export function serverTexts(event: string, title: string, body: string): { title?: ServerText; body?: ServerText } {
  const t = plain(title);
  const b = plain(body);
  switch (event) {
    case "assist.consent":
    case "assist.decision": {
      const side = event === "assist.consent" ? "consent" : "decision";
      const action = ACTIONS[b];
      return { title: { key: `${side}.title` }, body: action ? { key: `${side}.${action}` } : undefined };
    }
    case "workspace.ready":
      return { title: { key: "workspaceReady" } };
    case "sos.document_ready":
      return { title: { key: "sosDocument" } };
    case "sos.attendance":
      return {
        title: ATTENDANCE[t] ? { key: `attendance.${ATTENDANCE[t]}` } : undefined,
        body: b === ATTENDANCE_BODY ? { key: "attendance.body" } : undefined,
      };
    case "agent.intake":
      return { title: INTAKE[b] ? { key: `intake.${INTAKE[b]}Title` } : undefined, body: INTAKE[b] ? { key: `intake.${INTAKE[b]}` } : undefined };
    case "agent.watch": {
      const n = /—\s*(\d+)\s*\./.exec(body);
      return { title: { key: "watchTitle" }, body: n ? { key: "watch", vars: { n: Number(n[1]) } } : undefined };
    }
    default:
      return {};
  }
}
