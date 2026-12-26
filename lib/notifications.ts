// Notification categories and client-side classification of inbox rows.
//
// The backend inbox (GET /notifications, NotificationInboxOut) stores one row
// per delivery channel: `kind` is the channel (in_app, push, telegram, email,
// sms, secure_chat, meeting_invite) and the event name lives only in
// data.event / meta.event (notification_service.notify puts `event` into the
// meta payload). Rows created by POST /admin/notifications carry no meta at
// all, so the title is the only hint for those — hence the title heuristics.
import { asNum, asStr, type Dict } from "@/lib/http";
import { fmtUzs } from "@/lib/money";
import { profileTabHref } from "@/lib/profileTabs";
import { isPathHidden } from "@/lib/roleNav";
import type { CanOptions } from "@/lib/permissions";
import { agentNotifLink } from "@/lib/services/lawyerAgent";

export const NOTIF_CATEGORIES = ["all", "orders", "payments", "chat", "documents", "system", "marketing"] as const;
export type NotifTab = (typeof NOTIF_CATEGORIES)[number];
export type NotifCategory = Exclude<NotifTab, "all">;
// Categories a row can belong to (the "all" tab is a view, not a category).
export const NOTIF_ROW_CATEGORIES = NOTIF_CATEGORIES.filter((c): c is NotifCategory => c !== "all");

// Channel tokens the backend uses as `kind` on inbox rows.
export const NOTIF_CHANNELS = ["in_app", "push", "telegram", "email", "sms", "secure_chat", "meeting_invite"] as const;
const CHANNEL_SET = new Set<string>(NOTIF_CHANNELS);
export const isNotifChannel = (v: string): boolean => CHANNEL_SET.has(v);

// Exact event → category (marketplace_routes.py notify_user calls).
const EVENT_CATEGORY: Record<string, NotifCategory> = {
  order_created: "orders",
  order_assigned: "orders",
  order_accepted: "orders",
  order_declined: "orders",
  order_status_changed: "orders",
  sos_request: "orders",
  payment_paid: "payments",
  order_payment_updated: "payments",
  milestone_paid: "payments",
  milestone_released: "payments",
  document_payment_created: "payments",
  document_request_created: "documents",
  document_request_file_ready: "documents",
  // LEXGO_DOCUMENT_TITLE_CONSTRUCTOR_PROMPT_UPDATE_2026-09-29.md §6 L132:
  // sent when the client hands a document to the Navbatchi advokat, asking
  // whether they want to carry on filling it in themselves. Listed by name
  // even though the /^document/ rule below would also catch it, because
  // notifLink() treats it specially and a reader looking for it should find
  // it here first.
  document_constructor_continue_prompt: "documents",
  contract_signature_otp: "documents",
  secure_chat_message: "chat",
  meeting_invite: "chat",
  upsell_redeemed: "marketing",
  seller_register_approved: "system",
  seller_register_rejected: "system",
  marketplace_purchase_requested: "orders",
  marketplace_purchase_approved: "orders",
  marketplace_order_paid: "orders",
  marketplace_purchase_rejected: "orders",
  "assist.consent": "system",
  "assist.decision": "system",
  "workspace.ready": "system",
  "sos.document_ready": "documents",
  "sos.attendance": "orders",
  "agent.watch": "system",
  "agent.intake": "orders",
};

const REVIEW_EVENT = /^marketplace[._]cancellation_review(?:_|$)/;

// Prefix / fragment rules for events that are not listed above (future
// backend events such as subscription_*, identity_*, register_request_*).
const EVENT_RULES: [RegExp, NotifCategory][] = [
  [/^marketplace[._]cancellation_review/, "orders"],
  [/^(order|sos|milestone_(created|updated|approved|rejected))/, "orders"],
  [/^(payment|payout|invoice|refund|subscription|milestone|upsell_paid|gift_paid)/, "payments"],
  [/^(secure_chat|chat|message|call|meeting|video|voice)/, "chat"],
  [/^(document|contract|signature|workspace_file|file_)/, "documents"],
  [/^(upsell|promo|campaign|offer|gift|referral|bonus|discount|marketing|academy)/, "marketing"],
  [/^(register|seller_register|identity|security|account|password|2fa|two_factor|login|session|consent|system)/, "system"],
];

// Title fallback for rows without an event (admin-sent rows, legacy rows).
// Uzbek (Latin, both apostrophes), Russian and English words.
const TITLE_RULES: [RegExp, NotifCategory][] = [
  [/buyurtma|заказ|order|sos|bosqich|milestone/i, "orders"],
  [/to['‘’ʼ]?lov|оплат|платеж|платёж|payment|obuna|подписк|subscription|chek|чек|receipt|invoice|hisob/i, "payments"],
  [/xabar|сообщени|message|chat|чат|qo['‘’ʼ]?ng['‘’ʼ]?iroq|звонок|звонк|\bcall\b|uchrashuv|встреч|meeting|video|видео/i, "chat"],
  [/hujjat|документ|document|shartnoma|договор|contract|imzo|подпис|sign/i, "documents"],
  [/taklif|предложен|offer|aksiya|акци|promo|chegirma|скидк|discount|sovg['‘’ʼ]?a|подар|gift|referal|referral|реферал|bonus|бонус/i, "marketing"],
];

// Category of a row: the event name wins, then the delivery channel (secure
// chat / meeting invite rows are chat), then the title text; "system" otherwise.
// `data` refines calendar events: a call/meeting entry belongs to chat & calls.
export function categoryOf(event: string, channel: string | string[], title: string, data?: Dict): NotifCategory {
  const ev = (event || "").trim().toLowerCase();
  // An explicit category in the payload of an event-less row (admin sends put
  // data.category there; the backend does not store it yet, but honour it once
  // it does). Event rows keep their own `category` field (sos_request: the SOS type).
  const explicit = ev ? "" : asStr(data?.category).trim().toLowerCase();
  if (NOTIF_ROW_CATEGORIES.includes(explicit as NotifCategory)) return explicit as NotifCategory;
  if (ev) {
    const exact = EVENT_CATEGORY[ev];
    if (exact) return exact;
    if (ev.startsWith("calendar_event")) {
      return /call|meeting|video|uchrashuv|qo.?ng.?iroq|встреч|звон/i.test(asStr(data?.type)) ? "chat" : "system";
    }
    for (const [re, cat] of EVENT_RULES) if (re.test(ev)) return cat;
  }
  const channels = (Array.isArray(channel) ? channel : [channel]).map((c) => (c || "").trim().toLowerCase());
  if (channels.some((c) => c === "secure_chat" || c === "meeting_invite")) return "chat";
  const tt = (title || "").trim();
  if (tt) for (const [re, cat] of TITLE_RULES) if (re.test(tt)) return cat;
  return "system";
}

// The public id a notification may print. LEXGO_PUBLIC_WORK_IDS_FRONTEND.md
// replaced the old "#a1b2c3d4" — the first eight characters of a UUID — with
// a real short id the backend mints (ORD-XXXXX, PAY-K1OWV …), and rules the
// truncation out by name: "fallback sifatida `id.slice(0, 8)` emas". A
// payload that carries no work id therefore yields nothing, and the sentence
// is written without it rather than around a UUID fragment.
export function publicWorkId(data: Dict, ...keys: string[]): string {
  for (const k of keys) {
    const s = asStr(data[k]).trim();
    if (s) return s;
  }
  return "";
}

// Values for the client-side event templates (portal.notifications.events.*).
// Every value is a string; the component translates `status`/`paymentStatus`
// before rendering. `body` is the backend body so a template can quote it.
export type NotifTemplateVars = {
  body: string;
  title: string;
  order: string;
  status: string;
  paymentStatus: string;
  amount: string;
  doc: string;
  milestone: string;
  caller: string;
  service: string;
  category: string;
  region: string;
  offer: string;
  reason: string;
  eventTitle: string;
  sos: string; // "category, region" of an SOS request
};
export function templateVars(data: Dict, title: string, body: string): NotifTemplateVars {
  // Backend `payment_paid` body is "<amount> <currency>"; document_payment_created carries data.amount.
  let amount = "";
  if (typeof data.amount === "number" || (typeof data.amount === "string" && data.amount.trim() !== "")) amount = fmtUzs(asNum(data.amount));
  else {
    const m = body.trim().match(/^(\d+(?:[.,]\d+)?)\s*([A-Za-z]{3})?$/);
    amount = m ? fmtUzs(asNum(m[1].replace(",", "."))) : body;
  }
  return {
    body,
    title,
    order: publicWorkId(data, "order_work_id", "work_id"),
    status: asStr(data.status).trim(),
    paymentStatus: asStr(data.payment_status).trim(),
    amount,
    doc: body,
    milestone: body,
    caller: asStr(data.caller_name).trim() || body,
    service: body,
    category: asStr(data.category).trim() || body,
    region: asStr(data.region).trim(),
    offer: body,
    reason: body,
    eventTitle: asStr(data.title).trim() || body,
    sos: [asStr(data.category).trim() || body, asStr(data.region).trim()].filter(Boolean).join(", "),
  };
}

// The admin pages a staff notification can open, with the permission the
// admin shell gates each on (components/admin/AdminShell.tsx NAV). Longest
// prefix first.
const ADMIN_LINK_GATES: readonly [prefix: string, perm: string | readonly string[], opts: CanOptions][] = [
  ["/admin/call-center/support", "callcenter.access", { roles: ["call_center", "call_center_lawyer"] }],
  ["/admin/reports", ["executive.analytics.view", "crm.analytics.global", "internal_hr.manage", "workspace.expenses", "workspace.approve", "workspace.marketing", "workspace.legal", "workspace.publish", "workspace.developer"], {}],
  ["/admin/call-center", ["leads.manage", "callcenter.access"], { roles: ["call_center_lawyer"] }],
  ["/admin/marketplace", "orders.manage", {}],
];

// Portal route a notification can open, or "" when there is no fitting page.
// `role` is the UI role (client | lawyer | advocate) that prefixes portal URLs.
// Owner law (2026-11-08): a link to a page this account may not open is not
// offered — a page the role profile lost (GET /me/navigation) never is, and
// when `allows` (useCan()'s canDo) is given, neither is an admin page whose
// permission the session lacks.
export function notifLink(
  event: string,
  category: NotifCategory,
  data: Dict,
  role: string,
  staff = false,
  callCenter = false,
  allows?: (perm: string | readonly string[], opts?: CanOptions) => boolean,
): string {
  const link = rawNotifLink(event, category, data, role, staff, callCenter);
  if (!link) return "";
  const path = link.split(/[?#]/)[0];
  if (isPathHidden(path)) return "";
  if (allows) {
    const gate = ADMIN_LINK_GATES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
    if (gate && !allows(gate[1], gate[2])) return "";
  }
  return link;
}

// Rows that name only their category and carry no ids (workspaces/consent.py,
// attendance.py, urgent_docs.py, routes.py; ai_agent/intake_flow.py): each
// opens the page where the thing it speaks of is waiting. null: not one of them.
function workspaceLink(event: string, role: string, staff: boolean): string | null {
  const pro = role === "advocate" || role === "lawyer";
  switch (event) {
    // The client answers on the SOS page, where the open requests are listed.
    case "assist.consent":
      return !staff && role === "client" ? "/portal/client/sos" : "";
    case "assist.decision":
      return staff ? "/admin/call-center/support" : "";
    case "workspace.ready":
      return staff ? "/admin/reports" : "";
    case "sos.document_ready":
    case "sos.attendance":
      if (staff) return "/admin/call-center?view=sos";
      return role === "client" ? "/portal/client/sos" : role === "advocate" ? "/portal/advocate/urgent" : "";
    case "agent.intake":
      if (staff) return "";
      return pro ? `/portal/${role}/agent` : role === "client" ? "/portal/client/cases" : "";
    default:
      return null;
  }
}

function rawNotifLink(event: string, category: NotifCategory, data: Dict, role: string, staff: boolean, callCenter: boolean): string {
  const roomId = asStr(data.room_id).trim();
  // 2026-11-21 contract §7.4: a meeting still running that this user did not
  // answer ("Uchrashuv davom etmoqda — qo'shilish") opens it to join; a missed
  // 1:1 call opens the chat it was in.
  const joinable = event === "meeting_invite" || event === "meeting_in_progress";
  if (roomId && (event === "secure_chat_message" || joinable || event === "call_missed" || category === "chat")) {
    const callId = asStr(data.call_id).trim();
    return `/portal/chat/${roomId}${joinable && callId ? `?join=${encodeURIComponent(callId)}` : ""}`;
  }
  // An SOS row that names its case (sos.payment_requested, sos.operator_call,
  // sos.lawyer_assigned …): the client's page for that case; an advocate's
  // offers and cases are on their urgent work page.
  const sosId = event.startsWith("sos.") && !staff ? asStr(data.sos_id).trim() : "";
  if (sosId && role === "client") return `/portal/client/sos/${encodeURIComponent(sosId)}`;
  if (sosId && role === "advocate") return "/portal/advocate/urgent";
  // §2.3: a refund that needs a person: the call center has it in its
  // queues, other staff (payments.manage) on the payments page.
  if (event === "marketplace.refund_operator_required") return !staff ? "" : callCenter ? "/admin/call-center?tab=refunds" : "/admin/payments#refunds";
  // §8: the order went to another lawyer — it is no longer this one's.
  if (event === "marketplace.assignment_revoked" && role !== "client") return `/portal/${role}/marketplace-orders`;
  const direct = workspaceLink(event, role, staff);
  if (direct !== null) return direct;
  if (!role) return "";
  // FINAL agent contract §5/§6: an approval opens on the AI page, a deadline
  // reminder on its order, an agent call or missed call on the agent tab.
  if (role !== "client") {
    const agent = agentNotifLink(event, data, role);
    if (agent !== null) return agent;
  }
  if (event.startsWith("support.")) {
    const ticket = encodeURIComponent(asStr(data.ticket_id).trim());
    if (event === "support.ticket_created" || event === "support.ticket_transferred_to_you") {
      if (staff && !callCenter) return "";
      return staff ? (ticket ? `/admin/call-center/support/${ticket}` : "/admin/call-center/support") : ticket ? `/portal/${role}/support?ticket=${ticket}` : `/portal/${role}/support`;
    }
    return ticket ? `/portal/${role}/support?ticket=${ticket}` : `/portal/${role}/support`;
  }
  if (event.startsWith("quality_complaint.") && (staff || role === "client")) {
    if (staff) return "/admin/call-center";
    const ref = asStr(data.complaint_id).trim() || asStr(data.work_id).trim();
    return profileTabHref("complaints", ref ? { work: ref } : {});
  }
  if (REVIEW_EVENT.test(event)) {
    if (staff) return callCenter ? "/admin/call-center?tab=cancellations" : "/admin/marketplace";
    const orderId = asStr(data.order_id).trim();
    const base = `/portal/${role}/marketplace-orders`;
    return orderId ? `${base}/${encodeURIComponent(orderId)}` : base;
  }
  // An order assigned to this seller (marketplace.assignment_received and
  // the rest of the dotted marketplace events): straight to that order,
  // where it can be accepted or declined.
  if (/^marketplace[._]/.test(event) && role !== "client" && asStr(data.order_id).trim()) {
    return `/portal/${role}/marketplace-orders/${encodeURIComponent(asStr(data.order_id).trim())}`;
  }
  if (event.startsWith("marketplace_")) {
    if (role !== "client") return `/portal/${role}/marketplace-orders`;
    return event === "marketplace_purchase_approved" && roomId ? `/portal/chat/${roomId}` : "/portal/client/marketplace-orders";
  }
  if (event.startsWith("promotion.") && role !== "client") return `/portal/${role}/promotion`;
  // Lawyer AI call transcripts (ready / failed / offered): the recording,
  // opened on the Lawyer AI page's recordings tab.
  if (event.startsWith("lawyer_recording.") && role !== "client") {
    const rec = asStr(data.recording_id ?? data.id).trim();
    return `/portal/${role}/lawyer-ai?tab=recordings${rec ? `&rec=${encodeURIComponent(rec)}` : ""}`;
  }
  // LEXGO_DOCUMENT_TITLE_CONSTRUCTOR_PROMPT_UPDATE_2026-09-29.md §6 L158:
  // "Frontend notification bosilganda shu modalni ochishi yoki to'g'ridan-
  // to'g'ri konstruktor sahifasiga olib kirishi mumkin." Both routes are
  // here, in that order of preference:
  //   • the payload's own service id goes straight to the constructor page
  //     (that page resumes this very request — see ServiceDocumentRequest);
  //   • otherwise the document list, with ?doc=<request id>, which opens the
  //     same two-button prompt there (ClientDocumentRequests).
  // §6 L144-155 lists document_request_id and the four constructor URLs but
  // no service_id, so the id is also read out of constructor_continue_url
  // ("/document-requests/{id}") as a second source. `service_id` is not
  // guesswork either: the sibling event document_lawyer_request_sent carries
  // one on all 20 of this client's live rows (measured 2026-09-29), and the
  // two are created by the same send.
  if (event === "document_constructor_continue_prompt" && role === "client") {
    const serviceId = asStr(data.service_id).trim();
    if (serviceId) return `/portal/client/services/document/${encodeURIComponent(serviceId)}`;
    const m = /\/document-requests\/([^/?#]+)/i.exec(asStr(data.constructor_continue_url));
    const docId = asStr(data.document_request_id).trim() || (m ? m[1] : "");
    return docId ? `/portal/client/documents?doc=${encodeURIComponent(docId)}` : "/portal/client/documents";
  }
  // Tezkor Advokat. LEXGO_SECOND_OPINION_GROUP_CALLCENTER_FLOW_2026-09-28.md
  // asks that an advocate picked for a group meeting be able to reach the
  // work from the notification ("scheduled meetingni upcoming listga
  // qo'shish"); every urgent_advokat.* event is about one record, and the
  // screen that lists those records is the same one per role. The record id
  // does travel as data.record_id, but no urgent screen reads an id out of
  // the query string yet, so the link lands on the list rather than promising
  // a deep link it cannot honour.
  if (event.startsWith("urgent_advokat.")) {
    return role === "client" ? "/portal/client/urgent" : `/portal/${role}/urgent`;
  }
  // The TH AI Agent work check (2026-12-22): the overview reads current data.
  if ((event === "agent.watch" || asStr(data.type) === "agent.watch") && (role === "advocate" || role === "lawyer")) return `/portal/${role}/agent`;
  if (event.startsWith("calendar_event") && role !== "client") return `/portal/${role}/calendar`;
  if (category === "orders") return `/portal/${role}/cases`;
  if (category === "payments") return role === "client" ? profileTabHref("payments") : `/portal/${role}/cases`;
  if (category === "documents") return role === "client" ? "/portal/client/cases" : `/portal/${role}/document-requests`;
  if (category === "chat") return role === "client" ? "/portal/client/messages" : role === "lawyer" ? "/portal/lawyer/chat" : "/portal/advocate/messages";
  if (event === "upsell_redeemed" && role !== "client") return `/portal/${role}/promotion`;
  return "";
}
