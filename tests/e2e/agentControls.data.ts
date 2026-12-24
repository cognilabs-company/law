import type { Routes } from "./mock";

// Advocate agent controls (contract "Advocate Agent: Web Backend Completion",
// backend db255a0): made-up answers in the shapes the contract describes, so
// the workflows, scoped authority, document package and meeting briefing
// screens render filled. Order ids are the design ledger's (mocksFor).

const ahead = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString();
const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();
const HASH = "3c9b2f0a7d4e5b6c8a1f2e3d4c5b6a7980716253445566778899aabbccddeeff";
const MANIFEST = "9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddccbbaa99887766554433221100";

export const ORDER_A = "led-MP-10390";
export const ORDER_B = "led-MP-10372";
export const ORDER_C = "led-MP-10368";

// A serial workflow that needs attention (handoff 2026-12-12): one order
// done, one parked on a lawyer question, one parked on an approval.
export const WF_ATTENTION = {
  id: "wf3",
  goal: "Sud majlisiga tayyorgarlik",
  status: "attention",
  execution_policy: "serial",
  dependencies: {},
  completed_count: 1,
  total: 3,
  created_at: ago(15),
  updated_at: ago(2),
  items: [
    { order_id: ORDER_A, attempt: 1, run_id: "run-d", status: "completed", error_code: "", waiting: {} },
    { order_id: ORDER_B, attempt: 1, run_id: "run-q", status: "waiting_lawyer", error_code: "", waiting: { kind: "lawyer_reply", task_id: "t9", step_seq: 4 } },
    { order_id: ORDER_C, attempt: 2, run_id: "run-p", status: "waiting_lawyer", error_code: "", waiting: { kind: "approval", approval_id: "ap2" } },
  ],
};

export const WORKFLOWS = {
  items: [
    WF_ATTENTION,
    {
      id: "wf1",
      goal: "Tanlangan ishlar bo'yicha hujjatlarni tayyorlash",
      status: "running",
      execution_policy: "independent",
      dependencies: { [ORDER_B]: [ORDER_A] },
      waiting_count: 1,
      failed_count: 1,
      blocked_count: 1,
      completed_count: 0,
      total: 3,
      created_at: ago(40),
      items: [
        { order_id: ORDER_A, run_id: "run-a", status: "waiting_lawyer", error_code: "", waiting: { kind: "files_ready" } },
        { order_id: ORDER_B, run_id: null, status: "queued", error_code: "dependency_waiting" },
        { order_id: ORDER_C, run_id: "run-c", status: "failed", error_code: "authority_tool_denied" },
      ],
    },
    {
      id: "wf2",
      goal: "Mijozlarga holat bo'yicha xabar loyihalari",
      status: "completed",
      execution_policy: "serial",
      dependencies: {},
      waiting_count: 0,
      failed_count: 0,
      blocked_count: 0,
      completed_count: 2,
      total: 2,
      created_at: ago(1500),
      items: [
        { order_id: ORDER_A, run_id: "run-x", status: "completed", error_code: "" },
        { order_id: ORDER_B, run_id: "run-y", status: "completed", error_code: "" },
      ],
    },
  ],
  limit: 50,
  offset: 0,
  has_more: true,
};

// The next page of the workflow list (has_more).
export const WORKFLOWS_PAGE_2 = {
  items: [
    {
      id: "wf0",
      goal: "Eski ishlar bo'yicha hujjatlar ro'yxati",
      status: "cancelled",
      execution_policy: "serial",
      dependencies: {},
      completed_count: 1,
      total: 2,
      created_at: ago(6000),
      items: [
        { order_id: ORDER_C, attempt: 1, run_id: "run-o", status: "completed", error_code: "" },
        { order_id: ORDER_A, attempt: 1, run_id: null, status: "cancelled", error_code: "" },
      ],
    },
  ],
  limit: 50,
  offset: 50,
  has_more: false,
};

// Saved commands (workflow templates), one with a weekly schedule.
export const TEMPLATES = {
  items: [
    {
      id: "tp1",
      title: "Haftalik hujjatlar tekshiruvi",
      order_ids: [ORDER_A, ORDER_B],
      goal: "Tanlangan ishlarda yetishmayotgan hujjatlarni aniqlab, mijozga xabar loyihasini tayyorla.",
      created_at: ago(60 * 24 * 3),
      schedule: { first_at: ahead(60 * 24), timezone: "Asia/Tashkent", cadence: "weekly", max_runs: 8, runs_count: 2, next_run_at: ahead(60 * 24), active: true },
    },
    {
      id: "tp2",
      title: "Sud majlisidan oldin",
      order_ids: [ORDER_C],
      goal: "Ish fayllarini ko'rib chiqib, sud majlisi uchun qisqacha ma'lumot tayyorla.",
      created_at: ago(60 * 24 * 10),
      schedule: null,
    },
  ],
  limit: 50,
  offset: 0,
  has_more: false,
};

export const SUPPORTED_TOOLS = ["search_law", "search_files", "get_checklist", "index_case_files", "create_task", "draft_client_message", "send_client_message"];

export const AUTHORITIES = {
  items: [
    {
      id: "ga1",
      title: "Sud hujjatlari bo'yicha ish",
      status: "active",
      order_ids: [ORDER_A, ORDER_B],
      allowed_tools: ["search_law", "search_files", "index_case_files"],
      expires_at: ahead(60 * 24 * 6),
      max_tool_calls: 40,
      created_at: ago(120),
      revoked_at: null,
    },
    {
      id: "ga0",
      title: "Eski ruxsat",
      status: "revoked",
      order_ids: [ORDER_C],
      allowed_tools: ["search_law"],
      expires_at: ahead(60 * 24 * 2),
      max_tool_calls: 10,
      created_at: ago(3000),
      revoked_at: ago(2000),
    },
  ],
  total: 2,
  supported_tools: SUPPORTED_TOOLS,
};

export const PACKAGE_FILES = {
  items: [
    { file_id: "f1", file_name: "Da'vo arizasi.pdf", size: 482_133, mime_type: "application/pdf", created_at: ago(900) },
    { file_id: "f2", file_name: "Shartnoma nusxasi.docx", size: 91_204, mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", created_at: ago(800) },
    { file_id: "f3", file_name: "Pasport nusxasi.jpg", size: 1_204_331, mime_type: "image/jpeg", created_at: ago(700) },
  ],
  total: 3,
};

export const PACKAGE = {
  id: "pk1",
  order_id: ORDER_A,
  title: "Sudga topshirish uchun to'plam",
  state: "draft",
  manifest_hash: MANIFEST,
  approval_id: "ap1",
  submitted: false,
  total_size: 573_337,
  created_at: ago(5),
  documents: [
    { file_id: "f1", file_name: "Da'vo arizasi.pdf", archive_name: "01_Davo_arizasi.pdf", size: 482_133, sha256: "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90" },
    { file_id: "f2", file_name: "Shartnoma nusxasi.docx", archive_name: "02_Shartnoma_nusxasi.docx", size: 91_204, sha256: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0" },
  ],
};

export const APPROVAL = {
  id: "ap1",
  action_type: "agent.package.confirm",
  risk: "draft",
  summary: "Hujjatlar to'plamini tasdiqlash",
  status: "pending",
  channel: "in_app",
  payload_hash: HASH,
  requested_by_kind: "lawyer",
  requested_at: ago(5),
  expires_at: ahead(25),
  execution_state: "",
  decision_note: "",
  payload: { package_id: "pk1", manifest_hash: MANIFEST, title: PACKAGE.title, documents: PACKAGE.documents },
  result: {},
};

// The approval wf3's third order waits for: a client message draft.
export const APPROVAL_MSG = {
  id: "ap2",
  action_type: "agent.client_message.send",
  risk: "external",
  summary: "Mijozga xabar yuborish",
  status: "pending",
  channel: "in_app",
  payload_hash: "5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f",
  requested_by_kind: "agent",
  requested_at: ago(3),
  expires_at: ahead(60),
  execution_state: "",
  decision_note: "",
  payload: { draft_id: "dr1", content_hash: "ab12" },
  result: {},
};
export const CLIENT_DRAFT = { id: "dr1", status: "draft", language: "uz", body_text: "Assalomu alaykum! Sud majlisi uchun pasport nusxasini ertaga yuboring.", content_hash: "ab12", order_id: ORDER_C };

export const BRIEFING = {
  event_id: "e2",
  case_id: "case-1",
  order_id: ORDER_A,
  starts_at: ahead(60 * 5),
  event_hash: "7d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e",
  title: "Onlayn uchrashuv: hujjatlarni kelishish",
  text: "Mijoz bilan uchrashuvdan oldin: da'vo arizasi tayyor, shartnoma nusxasi bor, pasport nusxasi hali tekshirilmagan. Sud majlisi 3 kundan keyin.",
  spoken_summary: "Uchrashuvdan oldin: da'vo arizasi tayyor, pasport nusxasi tekshirilmagan.",
  spoken_summary_truncated: true,
  lawyer_review_required: true,
  sources: [
    { type: "calendar_event", id: "e2", title: "Onlayn uchrashuv" },
    { type: "case_brief", id: "br1", title: "Ish qisqachasi", cached: true },
    { type: "task", id: "t1", title: "Pasport nusxasini so'rash" },
  ],
};

export function agentRoutes(): Routes {
  return {
    // The page reports usage on a timer: a slow run must not see it as a stray call.
    "POST /analytics/product/events": {},
    "/agent/workflows": (_b: unknown, url: URL) => (url.searchParams.get("offset") === "50" ? WORKFLOWS_PAGE_2 : WORKFLOWS),
    "/agent/workflow-templates": TEMPLATES,
    "/agent/authorities": AUTHORITIES,
    "/agent/document-packages": { items: [PACKAGE], total: 1 },
    "/agent/document-packages/files": PACKAGE_FILES,
    "/agent/document-packages/pk1": PACKAGE,
    "/agent/approvals/ap1": APPROVAL,
    "/agent/approvals/ap2": APPROVAL_MSG,
    "/agent/client-updates/drafts/dr1": CLIENT_DRAFT,
    "/agent/runs/run-q": { id: "run-q", order_id: ORDER_B, status: "waiting_lawyer", waiting: { kind: "lawyer_reply", task_id: "t9", step_seq: 4 }, error_code: "", steps: [{ seq: 4, kind: "tool", tool: "ask_lawyer", status: "waiting", output: { question: "Mijoz pasport nusxasini yubordimi yoki undan qayta so'rash kerakmi?" } }] },
    "/agent/runs/run-a": { id: "run-a", order_id: ORDER_A, status: "waiting_lawyer", waiting: { kind: "files_ready", step_seq: 2 }, error_code: "" },
    "/agent/runs/run-c": { id: "run-c", order_id: ORDER_C, status: "failed", waiting: {}, error_code: "authority_tool_denied" },
    "/agent/runs/run-a/authority": { authority: AUTHORITIES.items[0], legacy_default: false },
    "/agent/runs/run-c/authority": { authority: null, legacy_default: true },
    "/agent/outreach/meetings/e2/briefing": BRIEFING,
  };
}

// The design calendar with its online meeting linked to a case, so the
// meeting briefing is offered on it.
export function calendarWithCase(): Routes {
  return {
    "/calendar-events": { items: [
      { id: "e1", type: "filing_deadline", title: "Da'vo arizasini sudga topshirish", starts_at: ahead(60), status: "scheduled", location: "MP-10398", case_id: "case-1" },
      { id: "e2", type: "meeting", title: "Onlayn uchrashuv: hujjatlarni kelishish", starts_at: ahead(150), status: "scheduled", location: "MP-10411", case_id: "case-1" },
      { id: "e4", type: "meeting", title: "Mijoz bilan uchrashuv", starts_at: ahead(60 * 26), status: "scheduled", location: "" },
    ] },
  };
}
