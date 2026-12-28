import type { Routes } from "./mock";

// The 2026-12-21 web contract (workspace source 58effa0): mocked answers for
// the three SOS journeys, the professional's practice settings and the SOS
// price editors. Shapes follow the MD's field names; where the MD names no
// container the fixtures use `items`, which the normalizers also accept.

// Relative to the moment of the call, not of the module's load: a worker
// that ran other spec files first must not get offers that have already run out.
export const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
export const agoMin = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

export const URGENT_DOC_CATALOG = [
  { code: "lighter_measure", title: "Yengilroq ehtiyot chorasini qo'llash haqida iltimosnoma", price: 350000, minutes: 120, enabled: true, revision: 4, direction: "criminal" },
  { code: "prosecutor", title: "Prokuror nomiga shikoyat", price: 300000, minutes: 90, enabled: true, revision: 4, direction: "criminal" },
  { code: "crime_report", title: "Jinoyat haqida xabar berish arizasi", price: 250000, minutes: 60, enabled: true, revision: 4, direction: "criminal" },
  { code: "expert", title: "Ekspertiza tayinlash haqida iltimosnoma", price: 300000, minutes: 120, enabled: true, revision: 4, direction: "criminal" },
  { code: "evidence", title: "Dalillarni talab qilib olish haqida iltimosnoma", price: 300000, minutes: 120, enabled: true, revision: 4, direction: "criminal" },
  { code: "reconciliation", title: "Yarashuv munosabati bilan ishni tugatish haqida ariza", price: 280000, minutes: 90, enabled: true, revision: 4, direction: "criminal" },
  { code: "detention_appeal", title: "Qamoqqa olish to'g'risidagi ajrim ustidan apellyatsiya shikoyati", price: 450000, minutes: 180, enabled: true, revision: 4, direction: "criminal" },
  { code: "sentence_appeal", title: "Sud hukmi ustidan apellyatsiya shikoyati", price: 600000, minutes: 360, enabled: false, revision: 4, direction: "criminal" },
  { code: "other", title: "Boshqa hujjat", price: 500000, minutes: 240, enabled: true, revision: 4, direction: "criminal" },
];

export const ATTENDANCE_CATALOG = [
  { direction: "criminal", enabled: true, fee: 150000, minutes: 30, hold_minutes: 20, revision: 2, options: [{ label: "Tergovga borish (2 soatgacha)", price: 600000 }, { label: "Sud majlisi (1 kun)", price: 900000 }, { label: "Butun kun ishtirok", price: 1400000 }] },
  { direction: "civil", enabled: true, fee: 120000, minutes: 30, hold_minutes: 20, revision: 1, options: [{ label: "Uchrashuvga borish", price: 400000 }, { label: "Sud majlisi", price: 700000 }, { label: "Butun kun ishtirok", price: 1100000 }] },
  { direction: "economic", enabled: false, fee: 0, minutes: 30, hold_minutes: 20, revision: 1, options: [{ label: "", price: 0 }, { label: "", price: 0 }, { label: "", price: 0 }] },
  { direction: "administrative", enabled: true, fee: 100000, minutes: 20, hold_minutes: 15, revision: 1, options: [{ label: "Ma'muriy sud", price: 350000 }, { label: "Davlat organi", price: 300000 }, { label: "Butun kun", price: 800000 }] },
];

export const PROVIDERS = { items: [{ provider: "click", enabled: true, label: "Click" }, { provider: "atmos", enabled: true, label: "ATMOS" }], fallback_provider: "click" };

// The client's own cases: an attendance case waiting for the visit choice,
// and an urgent document being prepared.
export const clientAttendanceHold = () => ({
  uid: "att-71",
  status: "attendance_hold",
  direction: "criminal",
  description: "Akamni tergovga chaqirishdi, ertaga soat 10:00 da.",
  destination: "Toshkent sh., Yunusobod tumani IIB",
  advocate: { id: "u-adv", name: "Sardor Misolov" },
  room_id: "room-att-71",
  active_call_id: null,
  options: ATTENDANCE_CATALOG[0].options,
  selected: null,
  hold_until: inMin(14),
  // The backend's item (attendance.py show): amount and checkout_url, no
  // can_cancel / can_support — those follow its rules (status, by_plan).
  amount: 150000,
  created_at: agoMin(26),
});

export const clientUrgentDoc = () => ({
  key: "ud-31",
  code: "prosecutor",
  title: "Prokuror nomiga shikoyat",
  status: "assigned",
  description: "Tergovchi advokat bilan uchrashishga ruxsat bermayapti.",
  price: 300000,
  minutes: 90,
  deadline_at: inMin(64),
  advocate: { id: "u-adv", name: "Sardor Misolov" },
  revision: 3,
  created_at: agoMin(20),
});

// The shared window of one document (urgent_docs.py workspace): the client sees
// the case and its room, the advocate the sample, the assistant and the text.
export const clientDocWindow = () => ({ ...clientUrgentDoc(), room_id: "room-ud-31" });
export const DOC_TEMPLATE = "Prokuror nomiga SHIKOYAT\n\n[Arizachining F.I.O.] tomonidan\n\nHolat bayoni: [voqea bayoni]\n\nSana va imzo";
export const advocateDocWindow = (over: Record<string, unknown> = {}) => ({ ...advocateUrgentDoc(), result: advocateUrgentDoc().text, room_id: "room-ud-31", template_text: DOC_TEMPLATE, agent_state: "ready", agent_text: "Prokuror nomiga SHIKOYAT\n\nMijoz tomonidan\n\nHolat bayoni: uchrashuv rad etilgan\n\nSana va imzo", editor_session: null, has_saved_docx: false, ...over });

export function clientWorkspaceRoutes(over: Partial<{ attendance: unknown[]; docs: unknown[]; consents: unknown[]; sos: unknown[] }> = {}): Routes {
  return {
    "/workspace/urgent-documents": { role: "client", manage: false, catalog: URGENT_DOC_CATALOG, items: over.docs ?? [clientUrgentDoc()] },
    "/workspace/attendance": { catalog: ATTENDANCE_CATALOG, items: over.attendance ?? [clientAttendanceHold()], usage: { active: true, remaining_seconds: 1260, limit_seconds: 1800, reset_at: inMin(60 * 24 * 12) } },
    "/workspace/urgent-documents/ud-31/workspace": clientDocWindow(),
    "/secure-chats/room-ud-31/messages": { items: [] },
    "/workspace/consents": { items: over.consents ?? [] },
    "/sos/me": { items: over.sos ?? [] },
    "/payments/providers": PROVIDERS,
    "/clients/me": { id: "u-client", name: "Malika Namunova", phone: "+998900000005", subscription: { plan: "pro", status: "active", sos_usage: { active: true, limit_seconds: 1800, used_seconds: 540, remaining_seconds: 1260, reset_at: inMin(60 * 24 * 12) } } },
  };
}

export const PRACTICE_CHOICES = ["YTH", "Oila va nikoh", "Meros", "Mehnat", "Ko‘chmas mulk", "Yer", "Soliq", "Bojxona", "Bank va kredit", "Sug‘urta", "Korporativ nizolar", "Intellektual mulk", "IT", "Migratsiya", "Iste’molchilar huquqlari"];

export const advocatePractice = () => ({
  role: "advokat",
  directions: ["criminal", "civil", "economic", "administrative"],
  // The backend's review result (practice.py): approved / rejected lists.
  approved: ["criminal", "civil", "economic"],
  rejected: [],
  specialties: [],
  choices: PRACTICE_CHOICES,
  sos: true,
  on_duty: true,
  ordinary_during_sos: false,
  schedule: [{ days: [1, 2, 3, 4, 5], start: "22:00", end: "06:00" }],
  active: false,
  revision: 7,
});

export const advocateAttendance = () => ({
  uid: "att-71",
  sos_id: "sos-71",
  status: "consulting",
  direction: "criminal",
  description: "Akamni tergovga chaqirishdi, ertaga soat 10:00 da.",
  destination: "",
  client: { name: "Malika N." },
  room_id: "room-att-71",
  active_call_id: null,
  call_completed: true,
  options: ATTENDANCE_CATALOG[0].options,
  created_at: agoMin(12),
});

export const advocateUrgentDoc = () => ({
  key: "ud-31",
  sos_id: "sos-31",
  code: "prosecutor",
  title: "Prokuror nomiga shikoyat",
  status: "assigned",
  description: "Tergovchi advokat bilan uchrashishga ruxsat bermayapti.",
  deadline_at: inMin(64),
  revision: 3,
  text: "Toshkent shahar prokuroriga\n\nShikoyat\n\n",
  created_at: agoMin(20),
});

export function advocateWorkspaceRoutes(over: Partial<{ attendance: unknown[]; docs: unknown[]; practice: unknown }> = {}): Routes {
  return {
    "/workspace/practice": over.practice ?? advocatePractice(),
    "/workspace/urgent-documents": { role: "advokat", manage: false, catalog: URGENT_DOC_CATALOG, items: over.docs ?? [advocateUrgentDoc()] },
    "/workspace/urgent-documents/ud-31/workspace": advocateDocWindow(),
    "/secure-chats/room-ud-31/messages": { items: [] },
    "/workspace/attendance": { catalog: ATTENDANCE_CATALOG, items: over.attendance ?? [advocateAttendance()], usage: {} },
    "/urgent-advokat/requests/assigned": { items: [] },
  };
}

export function adminSosRoutes(): Routes {
  return {
    "/workspace/urgent-documents": { role: "admin", manage: true, catalog: URGENT_DOC_CATALOG, items: [], offer_timeout: { seconds: 60, revision: 3 } },
    "/workspace/attendance": { catalog: ATTENDANCE_CATALOG, items: [], usage: {} },
  };
}
