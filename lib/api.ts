// AI-chat client for the Tezkor Himoya backend (see FRONTEND_API.md).
import {
  absUrl,
  asDict,
  asStr,
  http,
  httpWithHeaders,
  backendOrigin,
  type Dict,
} from "./http";
import { mimeFromName } from "./download";
import { getGuestToken, getToken, setGuestToken } from "./client";

export { API_BASE, ApiError, isLimitError } from "./http";

export type Source = {
  title?: string;
  url?: string;
  snippet?: string;
};

export type ApiMessage = {
  id?: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  contracts?: Contract[];
  createdAt?: string;
};

// Guest AI quota, echoed on every successful guest reply (2026-09-21 update).
// Absent for a signed-in user — their own monthly quota comes back only on a
// 402 (see aiQuotaOf in lib/http.ts), never alongside a normal reply.
export type GuestLimitStatus = {
  guestDailyLimit: number;
  guestTotalLimit: number;
  usedToday: number;
  usedTotal: number;
  remainingToday: number;
  remainingTotal: number;
  // True on the reply that just used the guest's last question today, or
  // ever — the moment to show the "register for 5 more" card under it.
  registerOffer: boolean;
};

function normLimitStatus(v: unknown): GuestLimitStatus | undefined {
  if (!v || typeof v !== "object") return undefined;
  const d = v as Dict;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  return {
    guestDailyLimit: n(d.guest_daily_limit),
    guestTotalLimit: n(d.guest_total_limit),
    usedToday: n(d.used_today),
    usedTotal: n(d.used_total),
    remainingToday: n(d.remaining_today),
    remainingTotal: n(d.remaining_total),
    registerOffer: d.register_offer === true,
  };
}

export type Contract = {
  id: string;
  contractType: string;
  status: string;
  downloadUrl: string;
  inlineUrl?: string;
  fileName?: string;
  mimeType?: string;
  fileBase64?: string;
};

// Absolute URLs for a contract PDF (paths are backend-relative).
export const contractDownloadUrl = (c: Contract): string => absUrl(c.downloadUrl);
export const contractInlineUrl = (c: Contract): string =>
  absUrl(c.inlineUrl || c.downloadUrl);

export type ApiChat = {
  id: string;
  title: string;
  lastMessage?: string;
  updatedAt?: string;
};

const req = http;

// Guest chat calls carry the X-Guest-Token the backend issued (as the mobile
// app does); without it every call after the first answers 404.
function guestInit(clientId: string, init: RequestInit = {}): RequestInit {
  if (getToken()) return init;
  const tok = getGuestToken(clientId);
  if (!tok) return init;
  return { ...init, headers: { ...((init.headers as Record<string, string>) || {}), "X-Guest-Token": tok } };
}

function normSources(v: unknown): Source[] {
  if (!Array.isArray(v)) return [];
  return v.map((s) => {
    if (typeof s === "string") return { title: s };
    const d = asDict(s);
    return {
      title: asStr(d.title ?? d.name ?? d.document ?? d.source, ""),
      url: typeof d.url === "string" ? d.url : undefined,
      snippet: typeof d.snippet === "string" ? d.snippet : undefined,
    };
  });
}

export function normMessage(v: unknown): ApiMessage {
  const d = asDict(v);
  const role = d.role === "user" ? "user" : "assistant";
  return {
    id: d.id != null ? String(d.id) : undefined,
    role,
    content: asStr(d.content ?? d.text, ""),
    sources: normSources(d.sources),
    contracts: normContracts(d.contracts),
    createdAt: typeof d.created_at === "string" ? d.created_at : undefined,
  };
}

function normChat(v: unknown): ApiChat {
  const d = asDict(v);
  const last = d.last_message ?? d.lastMessage;
  const lastStr =
    typeof last === "string" ? last : asStr(asDict(last).content, "");
  return {
    id: String(d.id ?? d.chat_id ?? ""),
    title: asStr(d.title, ""),
    lastMessage: lastStr || undefined,
    updatedAt: typeof d.updated_at === "string" ? d.updated_at : undefined,
  };
}

function normContract(v: unknown): Contract {
  const d = asDict(v);
  const fileName = asStr(d.file_name ?? d.fileName, "");
  return {
    id: String(d.id ?? ""),
    contractType: asStr(d.contract_type ?? d.contractType, ""),
    status: asStr(d.status, ""),
    downloadUrl: asStr(d.download_url ?? d.downloadUrl, ""),
    inlineUrl: asStr(d.inline_url ?? d.inlineUrl, "") || undefined,
    fileName: fileName || undefined,
    // The backend sends the real mime type; a name-derived guess only covers
    // the rare response that omits it (contracts can be PDF or DOCX).
    mimeType: asStr(d.mime_type ?? d.mimeType) || mimeFromName(fileName),
    fileBase64: asStr(d.file_base64 ?? d.fileBase64, "") || undefined,
  };
}

function normContracts(v: unknown): Contract[] {
  if (!Array.isArray(v)) return [];
  return v.map(normContract).filter((c) => c.id || c.downloadUrl);
}

function listFrom(data: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(data)) return data;
  const d = asDict(data);
  for (const k of keys) if (Array.isArray(d[k])) return d[k] as unknown[];
  return [];
}

export async function listChats(clientId: string): Promise<ApiChat[]> {
  // A guest who has never asked has no token and therefore no chats: asking
  // would only earn a 404 in the console.
  if (!getToken() && !getGuestToken(clientId)) return [];
  const data = await req(`/clients/${clientId}/chats`, guestInit(clientId));
  return listFrom(data, "chats", "items", "data").map(normChat);
}

export async function createChat(
  clientId: string,
  title: string,
): Promise<ApiChat> {
  const { data, headers } = await httpWithHeaders(
    `/clients/${clientId}/chats`,
    guestInit(clientId, { method: "POST", body: JSON.stringify({ title }) }),
  );
  const tok = headers.get("x-guest-token")?.trim();
  if (tok && !getToken()) setGuestToken(clientId, tok);
  return normChat(data);
}

export async function getChatMessages(
  clientId: string,
  chatId: string,
): Promise<ApiMessage[]> {
  const data = await req(`/clients/${clientId}/chats/${chatId}`, guestInit(clientId));
  const messages = listFrom(data, "messages", "items", "data").map(normMessage);
  // Some backends attach contracts at the top level rather than per-message.
  const topContracts = normContracts(asDict(data).contracts);
  if (topContracts.length) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") {
        if (!messages[i].contracts?.length) messages[i].contracts = topContracts;
        break;
      }
    }
  }
  return messages;
}

export async function postMessage(
  clientId: string,
  chatId: string,
  content: string,
): Promise<{ assistant: ApiMessage; sources: Source[]; contracts: Contract[]; limitStatus?: GuestLimitStatus }> {
  const data = await req(
    `/clients/${clientId}/chats/${chatId}/messages`,
    guestInit(clientId, { method: "POST", body: JSON.stringify({ content }) }),
  );
  const d = asDict(data);
  const assistant = normMessage(
    d.assistant_message ?? { role: "assistant", content: d.content },
  );
  const sources = assistant.sources?.length
    ? assistant.sources
    : normSources(d.sources);
  const contracts = normContracts(d.contracts);
  return { assistant: { ...assistant, sources }, sources, contracts, limitStatus: normLimitStatus(d.limit_status) };
}

export function chatSocketUrl(
  clientId: string,
  chatId: string,
  token?: string | null,
): string {
  const q = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${backendOrigin("ws")}/ws/clients/${clientId}/chats/${chatId}${q}`;
}
