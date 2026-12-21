import { useEffect, useState } from "react";
import { http, ApiError } from "@/lib/http";

export const root = "/agent/assistant";
export const outreach = "/agent/outreach";
export type Rules = {
  intake: boolean;
  voice_approvals: boolean;
  client_calls: boolean;
  screen_guidance: boolean;
  auto_memory: boolean;
  copilot: boolean;
  reminders: boolean;
};
export type Profile = {
  revision: number;
  enabled: boolean;
  display_name: string;
  permissions: Rules;
  telegram_linked: boolean;
  telegram_available: boolean;
};
export type Note = {
  id: string;
  text: string;
  source: string;
  updated_at: string;
  revision: number;
};
export type Case = {
  status: string;
  facts: unknown;
  risks: unknown;
  deadlines: unknown;
  override: boolean | null;
  enabled: boolean | null;
  revision: number;
  items: Note[];
  summary: unknown;
  tasks: unknown;
  missing: unknown;
  advice: unknown;
};
export type Decision = {
  id: string;
  action_type: string;
  summary: string;
  status: string;
  risk: string;
  payload_hash: string;
  expires_at: string;
  client_message?: {
    body_text: string;
    client_id: string;
    client_name?: string;
  };
  payload?: unknown;
};
export type Schedule = {
  work_start: string;
  work_end: string;
  work_days: number[];
  quiet_start: string;
  quiet_end: string;
  calls_enabled: boolean;
  phone_consent: boolean;
  briefing_opt_in: boolean;
  briefing_time: string;
  briefing_channels: string[];
  evening_opt_in: boolean;
  evening_time: string;
  evening_channels: string[];
};
export type Command = {
  type: string;
  href: string;
  target: string;
  text: string;
  payload?: { action_ids?: string[] };
};
export type Reply = {
  reply: string;
  run_id: string;
  conversation_id?: string;
  ui_render?: { web?: Command[] };
  error_code?: string;
  status?: string;
  suggestions?: string[];
};
export type Report = {
  active_users: number;
  advocates: number;
  jurists: number;
  active_now: number;
  runs: number;
  completed: number;
  daily_average: number;
  avg_agent_minutes: number | null;
  avg_advocate_minutes: number | null;
  avg_jurist_minutes: number | null;
  avg_voice_minutes: number | null;
  edited: number;
  unchanged: number;
  avg_change_percent: number | null;
  tasks: number;
  unknown_baseline: number;
  voice_users: number;
  daily: {
    date: string;
    users: number;
    runs: number;
    completed: number;
    voice_minutes: number;
  }[];
};
export function explain(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 404:
        return "Bu imkoniyat hozir sizga ochilmagan yoki yozuv topilmadi.";
      case 403:
        return "Bu amal uchun ruxsat yo‘q.";
      case 409:
        return "Ma’lumot o‘zgargan. Yangilab, qayta tekshiring.";
      case 422:
        return "Kiritilgan qiymatlarni tekshiring.";
      case 429:
        return "So‘rovlar ko‘payib ketdi. Biroz kuting.";
    }
  }
  return "Natijani olib bo‘lmadi. Qayta yuborishdan avval holatni tekshiring.";
}

export function useData<T>(path: string) {
  const [state, set] = useState<{ path: string; data?: T; error?: string }>();
  const [count, tick] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    http<T>(path, { signal: abort.signal })
      .then((data) => {
        if (!abort.signal.aborted) set({ path, data });
      })
      .catch((e) => {
        if (!abort.signal.aborted) set({ path, error: explain(e) });
      });
    return () => abort.abort();
  }, [path, count]);
  return {
    data: state?.path === path ? state.data : undefined,
    error: state?.path === path ? state.error : undefined,
    reload: () => tick((n) => n + 1),
  };
}

export function write<T>(path: string, body: unknown, method = "POST") {
  return http<T>(path, { method, body: JSON.stringify(body) });
}

export function safeDestination(href: string, role: string) {
  if (
    !href ||
    href.includes("#") ||
    /[\\\s#]|%2e|%2f|%5c|\.\./i.test(href.split("?")[0])
  )
    return "";
  const parts = href.split("?");
  if (
    !["advocate", "lawyer"].includes(role) ||
    !(
      parts[0] === "/portal/" + role ||
      parts[0].startsWith("/portal/" + role + "/")
    )
  )
    return "";
  if (!/^\/portal\/[a-z]+(\/[a-zA-Z0-9_-]+)*$/.test(parts[0])) return "";
  if (
    /(?:redirect|returnto|callback|token|next|url|action|submit)/i.test(
      Array.from(new URLSearchParams(parts[1]).keys()).join(" "),
    )
  )
    return "";
  return href;
}

export function intakeEligible(order: string, status: string) {
  return Boolean(order) && ["accepted", "started", "in_progress", "assigned"].includes(status);
}

export function intakePhone(pro: boolean, item?: {
  state: string;
  call_state?: string;
  can_request_call?: boolean;
}) {
  const busy = item?.call_state === "queued" || item?.call_state === "calling";
  return {
    busy,
    allowed: !pro && !busy && item?.state === "active" && item.can_request_call === true,
  };
}

const minutes = new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 2 });

export function agentMinutes(value?: number | null) {
  return value == null ? "—" : minutes.format(value) + " daq.";
}
