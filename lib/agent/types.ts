// The global agent window ("LexGo Agent: Web implementation guide (FINAL)",
// backend 530cd5e, 2026-12-07): request and response shapes of POST
// /agent/chat, POST /agent/ui/results, GET /agent/ui/contract and the voice
// socket's ui additions (sections C, D, E).

export type AgentRoleTree = "advocate" | "lawyer";

export type ScreenKey =
  | "home"
  | "files"
  | "client_folder"
  | "file"
  | "clients"
  | "client"
  | "orders"
  | "order"
  | "order_offers"
  | "tasks"
  | "task"
  | "calendar"
  | "notifications"
  | "chats"
  | "chat"
  | "doc_requests"
  | "meetings"
  | "cases"
  | "case"
  | "ai"
  | "results"
  | "settings";

export type AgentFeature = "navigate" | "filters" | "focus" | "cards" | "prefill" | "tour" | "back" | "toast";

// `ui` of the request (C).
export type AgentUi = {
  platform: "web";
  app_version: string;
  role_tree: AgentRoleTree;
  screens: ScreenKey[];
  features: AgentFeature[];
  locale: string;
};

// `ui_context` of the request (C): what the lawyer is looking at now.
export type AgentUiContext = {
  current_screen: ScreenKey | null;
  selected: { type: string; id: string } | null;
  filters: Record<string, string>;
  can_go_back: boolean;
};

export type AgentChatBody = {
  message: string;
  order_id: string | null;
  stream: boolean;
  ui?: AgentUi;
  ui_context?: AgentUiContext;
};

export type UiMode = "screen" | "chat" | "ask" | "";
export type UiStatus = "ok" | "no_capabilities" | "invalid" | "unsupported_version" | "no_screens" | string;

// One entry of `ui_render.web`, read in the existing AiCommand vocabulary
// plus the canonical action fields the server may add.
export type AgentRender = {
  key: string; // the canonical action id (a1..aN) results are reported under
  id: string;
  type: string;
  href: string;
  screen: string;
  params: Record<string, string>;
  target: string;
  modal: string;
  form: string;
  text: string;
  action: string;
  fields: Record<string, string>;
  steps: TourStep[];
  items: AgentCard[];
  durationMs: number;
  requiresConfirmation: boolean;
};

export type TourStep = { screen: string; target: string; text: string };

export type FileCard = { kind: "file"; id: string; name: string; clientId: string; clientName: string; folderId: string; folderPath: string; modifiedAt: string; size: number; mime: string; snippet: string };
export type OrderCard = { kind: "order"; id: string; title: string; status: string; paymentStatus: string; createdAt: string; amount: number | null };
export type ClientCard = { kind: "client"; id: string; name: string; activeOrders: number | null; lastActivity: string };
export type TaskCard = { kind: "task"; id: string; title: string; dueAt: string; status: string; priority: string };
// Anything else the server lists (a calendar event in the daily plan…).
export type OtherCard = { kind: "other"; type: string; id: string; title: string; subtitle: string; at: string };
export type AgentCard = FileCard | OrderCard | ClientCard | TaskCard | OtherCard;

export type AgentSuggestion = { label: string; message: string; type: string };

export type AgentResults = { id: string; title: string; items: AgentCard[] };

export type AgentReply = {
  runId: string;
  status: string;
  reply: string;
  mode: UiMode;
  uiStatus: UiStatus;
  actions: AgentRender[]; // canonical ui_actions
  web: AgentRender[]; // ui_render.web: what this client executes
  cards: AgentCard[];
  results: AgentResults[];
  suggestions: AgentSuggestion[];
  approvalIds: string[];
};

export type AgentFollowup = { text: string; cards: AgentCard[] };

export type UiResultCode = "screen_not_found" | "target_not_found" | "forbidden" | "timeout" | "unsupported";

export type AgentUiContract = {
  version: string;
  screens: string[];
  actionTypes: string[];
  features: string[];
  maxFilters: number;
};
