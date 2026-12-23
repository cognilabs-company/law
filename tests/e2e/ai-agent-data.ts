import type { Routes } from "./mock";
import { agentRoutes } from "./lawyer-agent-data";

// Mocked backend for the global agent window ("LexGo Agent: Web
// implementation guide (FINAL)", backend 530cd5e): orders, tasks, files and
// clients of the pilot advocate, the agent probes and canned /agent/chat
// answers. Nothing reaches a real server.

// The start of today in Asia/Tashkent (UTC+5, no DST), as epoch ms.
export function tashkentDayStart(now = Date.now()): number {
  const shifted = now + 5 * 3600_000;
  return shifted - (shifted % 86_400_000) - 5 * 3600_000;
}
const todayAt = (minsAgo: number) => new Date(Math.max(tashkentDayStart() + 60_000, Date.now() - minsAgo * 60_000)).toISOString();
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
export const ymd = (ms: number) => new Date(ms + 5 * 3600_000).toISOString().slice(0, 10);

const order = (id: string, work: string, title: string, status: string, pay: string, created: string, client: { id: string; name: string }, price: number) => ({
  id,
  work_id: work,
  status,
  payment_status: pay,
  service_title: title,
  price,
  currency: "UZS",
  created_at: created,
  client,
  client_user_id: client.id,
});

export const AKHMAD = { id: "c-akh", name: "Akhmad Karimov" };
export const MALIKA = { id: "c-mal", name: "Malika Namunova" };

export const AGENT_ORDERS = [
  order("ord-t1", "MP-20101", "Mehnat nizosi bo'yicha konsultatsiya", "in_progress", "paid", todayAt(25), AKHMAD, 350000),
  order("ord-t2", "MP-20102", "Ijara shartnomasini tekshirish", "in_progress", "paid", todayAt(70), MALIKA, 250000),
  order("ord-t3", "MP-20103", "Avtoavariya bo'yicha konsultatsiya", "in_progress", "paid", todayAt(110), AKHMAD, 300000),
  order("ord-o1", "MP-20044", "Meros bo'yicha maslahat", "in_progress", "paid", daysAgo(3), MALIKA, 400000),
  order("ord-o2", "MP-20031", "Shartnoma loyihasi", "completed", "paid", daysAgo(6), AKHMAD, 500000),
  order("ord-o3", "MP-20012", "Sud hujjatlarini tayyorlash", "completed", "paid", daysAgo(11), MALIKA, 450000),
  order("ord-o4", "MP-20007", "Oilaviy nizo bo'yicha konsultatsiya", "cancelled", "refunded", daysAgo(14), AKHMAD, 200000),
];

export const AGENT_TASKS = [
  { id: "tk-1", title: "Da'vo arizasini tayyorlash", status: "todo", priority: "high", due_date: ymd(Date.now() + 86_400_000), description: "Akhmad Karimov ishi" },
  { id: "tk-2", title: "Mijozga hujjatlar ro'yxatini yuborish", status: "doing", priority: "medium", due_date: ymd(Date.now() + 2 * 86_400_000) },
  { id: "tk-3", title: "Ijara shartnomasini tekshirish", status: "review", priority: "low" },
  { id: "tk-4", title: "Sud majlisiga tayyorgarlik", status: "done", priority: "medium" },
];

export const AGENT_TREE = {
  folders: [
    { id: "f-akh", name: "Akhmad Karimov", created_at: daysAgo(20), file_count: 2 },
    { id: "f-mal", name: "Malika Namunova", created_at: daysAgo(18), file_count: 1 },
    { id: "f-tpl", name: "Shablonlar", created_at: daysAgo(40), file_count: 1 },
  ],
  files: [
    { id: "fl-1", folder_id: "f-akh", file_name: "Ishonchnoma.pdf", extension: "pdf", mime_type: "application/pdf", size: 182_000, created_at: daysAgo(1) },
    { id: "fl-2", folder_id: "f-akh", file_name: "Mehnat shartnomasi.docx", extension: "docx", size: 64_000, created_at: daysAgo(4) },
    { id: "fl-3", folder_id: "f-mal", file_name: "Ijara shartnomasi.pdf", extension: "pdf", size: 240_000, created_at: daysAgo(2) },
    { id: "fl-4", folder_id: "f-tpl", file_name: "Da'vo arizasi namunasi.docx", extension: "docx", size: 38_000, created_at: daysAgo(30) },
    { id: "fl-5", file_name: "Litsenziya.pdf", extension: "pdf", size: 120_000, created_at: daysAgo(9) },
  ],
  quota: { quota_bytes: 1_073_741_824, used_bytes: 644_000, remaining_bytes: 1_073_097_824, limit_gb: 1 },
};

export const AGENT_CLIENTS = [
  { id: "c-akh", name: "Akhmad Karimov", phone: "+998901112233", active_orders: 2, created_at: daysAgo(20) },
  { id: "c-mal", name: "Malika Namunova", phone: "+998905556677", active_orders: 1, created_at: daysAgo(18) },
];

const ALL_SCREENS = ["home", "files", "client_folder", "file", "clients", "client", "orders", "order", "order_offers", "tasks", "task", "calendar", "notifications", "chats", "chat", "doc_requests", "meetings", "cases", "case", "ai", "results", "settings"];

export const UI_CONTRACT = {
  version: "1",
  platforms: ["web", "ios", "android"],
  role_trees: ["advocate", "lawyer"],
  action_types: ["navigate", "apply_filter", "focus", "open_detail", "highlight", "show_card", "show_results", "prefill", "tour", "back", "toast", "confirm_ui"],
  features: ["navigate", "filters", "focus", "cards", "prefill", "tour", "back", "toast"],
  date_presets: ["today", "yesterday", "week", "month"],
  screens: Object.fromEntries(ALL_SCREENS.map((k) => [k, { key: k }])),
  limits: { max_actions: 8, max_filters: 16 },
};

// The orders answer of the contract's table, row 4 ("Bugun tushgan
// buyurtmalarni ekranda ko'rsat"), as the server would send it.
export function ordersToday(mode: "screen" | "chat" = "screen") {
  const from = ymd(Date.now());
  const cards = AGENT_ORDERS.slice(0, 3).map((o) => ({ type: "order", id: o.id, title: o.service_title, status: "active", payment_status: o.payment_status, created_at: o.created_at, amount: o.price }));
  const nav = { id: "a1", type: "navigate", screen: "orders", params: { date: "today", date_from: from, date_to: from } };
  const focus = { id: "a2", type: "focus", screen: "orders", params: { focus: "ord-t1" } };
  return {
    run_id: `run-orders-${mode}`,
    status: "completed",
    reply: "Bugun 3 ta buyurtma tushdi.",
    ui_mode: mode,
    ui_status: "ok",
    ui_actions: mode === "screen" ? [nav, focus] : [],
    ui_render:
      mode === "screen"
        ? {
            web: [
              { id: "a1", action_id: "a1", type: "navigate", href: `/portal/advocate/marketplace-orders?date=today&date_from=${from}&date_to=${from}` },
              { id: "a2", action_id: "a2", type: "highlight", target: "advocate.marketplace-orders.item.ord-t1", duration_ms: 2500 },
            ],
            mobile: [],
          }
        : { web: [], mobile: [] },
    cards,
    suggestions: [],
  };
}

export const FILE_CARD = {
  type: "file",
  id: "fl-1",
  name: "Ishonchnoma.pdf",
  client_id: AKHMAD.id,
  client_name: AKHMAD.name,
  folder_id: "f-akh",
  folder_path: "Akhmad Karimov",
  modified_at: daysAgo(1),
  size: 182_000,
  mime: "application/pdf",
  snippet: "… ishonch bildiraman …",
};

export function fileOnScreen() {
  return {
    run_id: "run-file",
    status: "completed",
    reply: "Akhmad Karimovdan kelgan hujjat: Ishonchnoma.pdf.",
    ui_mode: "screen",
    ui_status: "ok",
    ui_actions: [{ id: "a1", type: "navigate", screen: "client_folder", params: { folder: "f-akh", client: AKHMAD.id, file: "fl-1" } }],
    ui_render: {
      web: [
        { id: "a1", action_id: "a1", type: "navigate", href: "/portal/advocate/files?folder=f-akh&client=c-akh&file=fl-1" },
        { id: "a2", action_id: "a2", type: "highlight", target: "advocate.files.item.fl-1" },
      ],
      mobile: [],
    },
    cards: [FILE_CARD],
    suggestions: [],
  };
}

export function fileAsk() {
  return {
    run_id: "run-ask",
    status: "completed",
    reply: "Akhmad Karimovning hujjati topildi.",
    ui_mode: "ask",
    ui_status: "ok",
    ui_actions: [],
    ui_render: { web: [], mobile: [] },
    cards: [FILE_CARD],
    suggestions: [{ type: "confirm_ui", label: "Ekranda ochaymi?", message: "Akhmadning hujjatini ekranda ko'rsat" }],
  };
}

export function agentChatRoutes(over: Routes = {}): Routes {
  return {
    ...agentRoutes(),
    "/agent/ui/contract": UI_CONTRACT,
    "/marketplace/me/orders": { items: AGENT_ORDERS, count: AGENT_ORDERS.length },
    "/tasks/me": { items: AGENT_TASKS },
    "/workspace/tree": AGENT_TREE,
    "/lawyers/me/clients": { items: AGENT_CLIENTS },
    ...over,
  };
}
